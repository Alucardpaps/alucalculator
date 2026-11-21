import { describe, it, expect } from 'vitest';
import {
  generateTechnicalDrawingSVG,
  fitSvgText,
  formatDrawingScale,
  extractAssemblyBom,
} from '@/design-studio/technicalDrawingGenerator';
import { calculateAssemblyMassProperties } from '@/design-studio/materialsEngine';
import { resolvePartMaterial, defaultProcessSpec } from '@/design-studio/partMaterial';
import { generateDeterministicDrawingDetails } from '@/design-studio/aiDrawingCopilot';
import type { DesignPart } from '@/design-studio/designStore';

function boxPart(id: string, name: string, w: number, h: number, d: number, pos = { x: 0, y: 0, z: 0 }, extra: Partial<DesignPart> = {}): DesignPart {
  return {
    id,
    name,
    kind: 'box',
    position: pos,
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#94a3b8',
    visible: true,
    params: { width: w, height: h, depth: d },
    ...extra,
  } as DesignPart;
}

/** Visible (solid) edge lines inside one view group of the SVG. */
function lineCoords(svg: string): Array<[number, number, number, number]> {
  const out: Array<[number, number, number, number]> = [];
  const re = /<line x1="(-?[\d.]+)" y1="(-?[\d.]+)" x2="(-?[\d.]+)" y2="(-?[\d.]+)" stroke="[^"]+" stroke-width="(0\.8|1\.05|0\.99|1\.41)" stroke-linecap="round" \/>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg))) out.push([+m[1], +m[2], +m[3], +m[4]]);
  return out;
}

describe('Part material resolution (Scientific Tier: EN 1561 / EN 10083 / EN 573-3 densities)', () => {
  it('reads the grade from the part name before materialId / kind', () => {
    expect(resolvePartMaterial({ name: 'Gövde Taban Kaidesi 210x18x230 (EN-GJL-250)' })).toMatchObject({ designation: 'EN-GJL-250 (EN 1561)', density: 7.2, source: 'name' });
    expect(resolvePartMaterial({ name: 'Çıkış Mili Ø30 (C45E - DIN 6885)' }).designation).toContain('C45');
    expect(resolvePartMaterial({ name: 'Bracket', materialId: 'steel-42crmo4' })).toMatchObject({ density: 7.85, source: 'materialId' });
    expect(resolvePartMaterial({ name: 'SKF 6204 Rulman', kind: 'bearing' }).designation).toContain('100Cr6');
    expect(resolvePartMaterial({ name: 'Plate' })).toMatchObject({ designation: 'EN AW-6061-T6 (EN 573-3)', source: 'default' });
  });

  it('never prescribes a T6 temper for cast iron or plain steel', () => {
    expect(defaultProcessSpec(resolvePartMaterial({ name: 'Housing EN-GJL-250' })).heatTreatment).not.toContain('T6');
    expect(defaultProcessSpec(resolvePartMaterial({ name: 'Shaft C45' })).heatTreatment).not.toContain('T6');
  });

  it('mass uses the resolved density and the real box depth', () => {
    // 210 × 18 × 230 mm grey cast iron: 869.4 cm³ × 7.2 g/cm³ = 6259.7 g
    const m = calculateAssemblyMassProperties([boxPart('b', 'Base (EN-GJL-250)', 210, 18, 230)]);
    expect(m.massGrams).toBeCloseTo(6259.7, 0);
    // materialId outside the small catalogue no longer falls back to aluminium (7.85 vs 2.70)
    const s = calculateAssemblyMassProperties([boxPart('s', 'Block', 100, 100, 100, undefined, { materialId: 'steel-c45' })]);
    expect(s.massKg).toBeCloseTo(7.85, 2);
  });

  it('BOM rows carry the per-part material instead of a sheet-wide default', () => {
    const rows = extractAssemblyBom([
      boxPart('a', 'Base (EN-GJL-250)', 210, 18, 230),
      boxPart('b', 'Cover 6082-T6', 100, 10, 100, { x: 0, y: 50, z: 0 }),
    ], 'Mixed');
    expect(rows.map((r) => r.material)).toEqual(['EN-GJL-250', 'EN AW-6082-T6']);
  });

  it('AI detailing keeps a designer-stated grade and re-derives treatments', () => {
    const res = generateDeterministicDrawingDetails(boxPart('h', 'Gövde Housing (EN-GJL-250)', 200, 120, 160), 'en');
    expect(res.materialName).toContain('EN-GJL-250');
    expect(res.heatTreatment).not.toContain('T6');
  });
});

describe('Drawing sheet layout & linework (ISO 128-2 / ISO 5455 / ISO 5456-2)', () => {
  const plate = boxPart('p', 'Gövde Taban Kaidesi 210x18x230 (EN-GJL-250)', 210, 18, 230);
  const mass = calculateAssemblyMassProperties([plate]);

  it('prints a standard scale and the resolved material, with fitted title-block text', () => {
    const svg = generateTechnicalDrawingSVG(plate, mass, { lang: 'en', sheetSize: 'A3' });
    const scale = /SCALE: <tspan font-weight="700" fill="[^"]+">([^<]+)<\/tspan>/.exec(svg)?.[1];
    expect(['1:1', '1:2', '1:2.5', '1:5']).toContain(scale);
    expect(svg).toContain('EN-GJL-250 (EN 1561)');
    expect(svg).not.toContain('NaN');
    expect(svg).not.toMatch(/T6 \(95-110 HB\)/);
  });

  it('isometric view of a flat plate contains no tessellation chords across its faces', () => {
    const svg = generateTechnicalDrawingSVG(plate, mass, { lang: 'en', sheetSize: 'A3' });
    const isoGroup = svg.slice(svg.indexOf('<!-- 5. 3D ISOMETRIC'));
    // A box has 9 visible edges in isometric; each may be split into a few collinear runs, never more.
    const lines = lineCoords(isoGroup);
    expect(lines.length).toBeGreaterThanOrEqual(9);
    expect(lines.length).toBeLessThanOrEqual(24);
  });

  it('places the plan view below the front view in first-angle and above it in third-angle', () => {
    const groupY = (svg: string, marker: string) => {
      const i = svg.indexOf(marker);
      return Number(/translate\(([\d.]+), ([\d.]+)\)/.exec(svg.slice(i))?.[2]);
    };
    const first = generateTechnicalDrawingSVG(plate, mass, { projection: 'first-angle' });
    const third = generateTechnicalDrawingSVG(plate, mass, { projection: 'third-angle' });
    expect(groupY(first, '<!-- 2. TOP VIEW -->')).toBeGreaterThan(groupY(first, '<!-- 1. FRONT VIEW -->'));
    expect(groupY(third, '<!-- 2. TOP VIEW -->')).toBeLessThan(groupY(third, '<!-- 1. FRONT VIEW -->'));
  });

  it('falls back to a fitting scale when the requested one overflows the sheet', () => {
    const big = boxPart('big', 'Frame', 2000, 600, 800);
    const svg = generateTechnicalDrawingSVG(big, calculateAssemblyMassProperties([big]), { scale: 1, lang: 'en' });
    expect(svg).not.toContain('>1:1<');
  });

  it('fitSvgText shrinks then truncates; formatDrawingScale uses ISO notation', () => {
    expect(fitSvgText('short', 200, 10)).toEqual({ text: 'short', size: 10 });
    const t = fitSvgText('x'.repeat(200), 100, 10, 8);
    expect(t.size).toBe(8);
    expect(t.text.endsWith('…')).toBe(true);
    expect(formatDrawingScale(0.4)).toBe('1:2.5');
    expect(formatDrawingScale(5)).toBe('5:1');
  });
});

describe('Exported SVG is well-formed XML', () => {
  it('escapes ampersands in schedule / view titles', () => {
    const p = boxPart('h', 'Plate & Cover', 120, 10, 80);
    p.holes = [{ id: 'h1', face: 'top', x: 0, y: 0, standard: 'ISO 273', size: 'M8', type: 'through', diameter: 9 } as any];
    const svg = generateTechnicalDrawingSVG([p, boxPart('q', 'Q', 20, 20, 20, { x: 100, y: 0, z: 0 })], calculateAssemblyMassProperties([p]), { lang: 'tr', showExplodedView: true });
    // Every '&' must start an entity reference.
    expect(svg.match(/&(?!(amp|lt|gt|quot|#\d+);)/g)).toBeNull();
  });
});
