import { describe, it, expect } from 'vitest';
import { generateTechnicalDrawingSVG } from '@/design-studio/technicalDrawingGenerator';
import { extractPartManufacturingSpec, iso286Limits, formatLimits } from '@/design-studio/drawingManufacturingDims';
import { calculateAssemblyMassProperties } from '@/design-studio/materialsEngine';
import type { DesignPart } from '@/design-studio/designStore';

function part(id: string, kind: string, params: Record<string, unknown>, extra: Partial<DesignPart> = {}): DesignPart {
  return {
    id, name: id, kind,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
    color: '#94a3b8', visible: true, params, ...extra,
  } as DesignPart;
}

const sheet = (p: DesignPart) => generateTechnicalDrawingSVG([p], calculateAssemblyMassProperties([p]), { lang: 'en', sheetSize: 'A3' });
const dimText = (svg: string, id: string) => {
  const m = svg.match(new RegExp(`<g class="mfg-dim" data-dim="${id}">([\\s\\S]*?)</g>`));
  return m ? m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : null;
};

describe('ISO 286 limits (Normative Tier: ISO 286-2)', () => {
  it('matches the published table values', () => {
    expect(iso286Limits(20, 'h6')).toEqual({ upper: 0, lower: -0.013 });
    expect(iso286Limits(12, 'H7')).toEqual({ upper: 0.018, lower: 0 });
    expect(iso286Limits(6, 'N9')).toEqual({ upper: 0, lower: -0.03 });
    expect(iso286Limits(6, 'P9')).toEqual({ upper: -0.012, lower: -0.042 });
    expect(formatLimits(...Object.values(iso286Limits(6, 'JS9')) as [number, number])).toBe('±0.015');
  });
});

describe('Manufacturing dimensions on part drawings (ISO 129-1)', () => {
  it('dimensions a keyway shaft: Ø with fit, length and DIN 6885-1 keyway', () => {
    const shaft = part('shaft', 'keyway-shaft', { diameter: 20, length: 60, keyWidth: 6, keyDepth: 3.5 });
    const svg = sheet(shaft);
    expect(dimText(svg, 'shaft-d')).toContain('Ø20 h6 0/−0.013');
    expect(dimText(svg, 'shaft-l')).toContain('60');
    expect(dimText(svg, 'key-b')).toContain('6 N9 0/−0.03');
    expect(dimText(svg, 'key-t1')).toContain('16.5 0/−0.1');
    // journal surface texture per ISO 1302
    expect(svg).toContain('Ra 0.8');
    // the 60 mm overall size is not dimensioned a second time
    expect(svg).not.toContain('>60 mm<');
  });

  it('draws a gear data table and gear feature dimensions from the involute geometry', () => {
    const gear = part('gear', 'gear-blank', { module: 2, teeth: 30, depth: 20, bore: 20, pressureAngle: 20 });
    const svg = sheet(gear);
    expect(svg).toContain('class="mfg-data-table"');
    expect(svg).toContain('GEAR DATA (ISO 21771 / ISO 1328-1)');
    expect(svg).toMatch(/Reference diameter[\s\S]*?Ø60</);
    expect(svg).toMatch(/Tip diameter[\s\S]*?Ø64</);
    expect(svg).toMatch(/Root diameter[\s\S]*?Ø55</);
    expect(svg).toContain('7 (ISO 1328-1)');
    // DIN 3960: z = 30, α = 20° → k = 4, Wk = 2·cos20°·(π·3.5 + 30·inv20°) = 21.505
    expect(svg).toMatch(/Base tangent length \(k = 4\)[\s\S]*?21\.505 mm/);
    expect(dimText(svg, 'gear-da')).toContain('Ø64 h11');
    expect(dimText(svg, 'gear-bore')).toContain('Ø20 H7 +0.021/0');
  });

  it('places hole positions as running dimensions from the datum edges', () => {
    const plate = part('plate', 'box', { width: 100, height: 10, depth: 60 }, {
      holes: [
        { id: 'h1', size: 'M6', type: 'tap', face: 'top', x: -30, y: -10, depth: 8, isThroughAll: true },
        { id: 'h2', size: 'M6', type: 'tap', face: 'top', x: 30, y: 15, depth: 8, isThroughAll: true },
      ],
    } as Partial<DesignPart>);
    const spec = extractPartManufacturingSpec(plate, 'en', { min: [-50, -5, -30], max: [50, 5, 30] });
    expect(spec.ordinates).toHaveLength(2);
    const svg = sheet(plate);
    expect(svg).toContain('class="mfg-ordinate"');
    // x from the left edge: −30 → 20, +30 → 80; y from the back edge: −10 → 20, 15 → 45
    expect(svg).toMatch(/>20</);
    expect(svg).toMatch(/>80</);
    expect(svg).toMatch(/>45</);
  });

  it('keeps assembly sheets free of single-part feature dimensions', () => {
    const a = part('a', 'keyway-shaft', { diameter: 20, length: 60 });
    const b = part('b', 'box', { width: 40, height: 40, depth: 40 }, { position: { x: 80, y: 0, z: 0 } });
    const svg = generateTechnicalDrawingSVG([a, b], calculateAssemblyMassProperties([a, b]), { lang: 'en' });
    expect(svg).not.toContain('class="mfg-dim"');
  });
});

describe('Per-sheet drawing details', () => {
  it('keeps each part sheet\'s own AI details after switching parts', async () => {
    const { useDrawingDetailsStore, drawingSheetKey, detailsFromAi, sheetTitleBlockConfig } = await import('@/design-studio/v2/drawingDetailsStore');
    const { generateDeterministicDrawingDetails } = await import('@/design-studio/aiDrawingCopilot');
    const shaft = part('shaft-1', 'keyway-shaft', { diameter: 20, length: 60 }, { name: 'Keyway Shaft' });
    const gear = part('gear-1', 'gear-blank', { module: 2, teeth: 30, depth: 20 }, { name: 'Pinyon Dişli' });
    const kShaft = drawingSheetKey('P1', shaft.id);
    const kGear = drawingSheetKey('P1', gear.id);
    const store = useDrawingDetailsStore.getState();

    store.setSheetDetails(kShaft, detailsFromAi(generateDeterministicDrawingDetails([shaft], 'en')));
    store.setSheetDetails(kShaft, { material: 'C45E (EN 10083-2)' });
    const shaftBefore = useDrawingDetailsStore.getState().byKey[kShaft];
    // "switch" to the gear sheet and detail it
    store.setSheetDetails(kGear, detailsFromAi(generateDeterministicDrawingDetails([gear], 'en')));
    store.setSheetDetails(kGear, { material: '42CrMo4 (EN 10083-3)', notes: ['Case hardened 58 HRC'] });

    const { byKey } = useDrawingDetailsStore.getState();
    expect(byKey[kShaft]).toEqual(shaftBefore);
    expect(byKey[kShaft].material).toBe('C45E (EN 10083-2)');
    expect(byKey[kGear].material).toBe('42CrMo4 (EN 10083-3)');
    expect(byKey[kShaft].notes).not.toEqual(byKey[kGear].notes);

    const defaults = { material: 'EN AW-6061', heatTreatment: '-', surfaceTreatment: '-' };
    const shaftSvg = generateTechnicalDrawingSVG([shaft], calculateAssemblyMassProperties([shaft]), { lang: 'en', ...sheetTitleBlockConfig(byKey[kShaft], defaults) });
    const gearSvg = generateTechnicalDrawingSVG([gear], calculateAssemblyMassProperties([gear]), { lang: 'en', ...sheetTitleBlockConfig(byKey[kGear], defaults) });
    expect(shaftSvg).toContain('C45E (EN 10083-2)');
    expect(shaftSvg).not.toContain('42CrMo4 (EN 10083-3)');
    expect(gearSvg).toContain('42CrMo4 (EN 10083-3)');
    expect(gearSvg).toContain('Case hardened 58 HRC');
  });
});

describe('Feature dimensions for prismatic, Part Studio and imported parts (ISO 129-1)', () => {
  const anyDimText = (svg: string, id: string) => {
    const m = svg.match(new RegExp(`<g class="mfg-dim" data-dim="${id}"[^>]*>([\\s\\S]*?)</g>`));
    return m ? m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : null;
  };
  const calloutTexts = (svg: string) =>
    [...svg.matchAll(/<g class="mfg-callout"[^>]*>([\s\S]*?)<\/g>/g)].map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  const ordinateValues = (svg: string) =>
    [...svg.matchAll(/<g class="mfg-ordinate"[^>]*>([\s\S]*?)<\/g>/g)].flatMap((m) => [...m[1].matchAll(/>([\d.]+)</g)].map((t) => Number(t[1])));

  it('dimensions a plate with four holes and a slot: hole callout, positions and slot size', () => {
    const plate = part('plate4', 'box', { width: 140, height: 12, depth: 160 }, {
      holes: [[-50, -60], [50, -60], [-50, 60], [50, 60]].map(([x, y], i) => ({ id: `h${i}`, size: 'M12', type: 'clearance', face: 'top', x, y, isThroughAll: true })),
      cuts: [{ id: 's1', type: 'slot', face: 'top', x: 0, y: 0, length: 50, width: 14, depth: 6 }],
    } as Partial<DesignPart>);
    const svg = sheet(plate);
    const callouts = calloutTexts(svg);
    expect(callouts.some((t) => t.includes('4× Ø13.5 H13 THRU'))).toBe(true);
    expect(callouts.some((t) => t.includes('2× R7') && t.includes('↧ 6'))).toBe(true);
    expect(anyDimText(svg, 'cut1-w')).toBe('50');
    expect(anyDimText(svg, 'cut1-l')).toBe('14');
    // running dimensions from the left / back edges: x = 20, 70 (slot), 120; z = 20, 80 (slot), 140
    const ord = ordinateValues(svg);
    for (const v of [20, 70, 120, 80, 140]) expect(ord).toContain(v);
    // four centre marks on the holes
    expect((svg.match(/stroke-dasharray="6,2,1,2"/g) || []).length).toBeGreaterThanOrEqual(8);
  });

  it('reads cut dimensions from the Part Studio feature history', async () => {
    const THREE = await import('three');
    const plane = { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] };
    const doc = {
      name: 'Bracket',
      features: [
        {
          id: 'sk2', type: 'sketch', name: 'Sketch 2', plane, planeLabel: 'XY', visible: false,
          sketch: {
            id: 's', name: 's',
            points: {
              O: { id: 'O', x: 0, y: 0, fixed: true }, c: { id: 'c', x: 20, y: 10 },
              a: { id: 'a', x: -30, y: -20 }, b: { id: 'b', x: -10, y: -20 }, d: { id: 'd', x: -10, y: -8 }, e: { id: 'e', x: -30, y: -8 },
            },
            entities: [
              { id: 'ci', type: 'circle', c: 'c', r: 5 },
              { id: 'l1', type: 'line', p1: 'a', p2: 'b' }, { id: 'l2', type: 'line', p1: 'b', p2: 'd' },
              { id: 'l3', type: 'line', p1: 'd', p2: 'e' }, { id: 'l4', type: 'line', p1: 'e', p2: 'a' },
            ],
            constraints: [],
          },
        },
        { id: 'cut1', type: 'extrude', name: 'Cut-Extrude 1', sketchId: 'sk2', regionKeys: [], distance: 4, direction: 'reverse', operation: 'cut' },
        { id: 'f1', type: 'fillet', name: 'Fillet 1', kind: 'fillet', radius: 2, edges: [] },
      ],
    };
    const geom = new THREE.BoxGeometry(8, 6, 1); // 80 × 60 × 10 mm in scene units (mm / 10)
    const ps = part('ps-part', 'imported-model', { width: 80, height: 60, depth: 10 }, { customGeometry: geom, partDoc: doc } as Partial<DesignPart>);
    const spec = extractPartManufacturingSpec(ps, 'en', { min: [-40, -30, -5], max: [40, 30, 5] }, geom);
    expect(spec.source).toBe('part-studio');
    expect(spec.callouts.find((c) => c.lines[0] === 'Ø10 ↧ 4')).toBeTruthy();
    expect(spec.dims.map((d) => d.label)).toEqual(expect.arrayContaining(['20', '12']));
    expect(spec.notes.join(' ')).toContain('Fillets R2');
    const svg = sheet(ps);
    expect(calloutTexts(svg).some((t) => t.includes('Ø10 ↧ 4'))).toBe(true);
    expect(anyDimText(svg, 'ps-cut1-w')).toBe('20');
    expect(anyDimText(svg, 'ps-cut1-l')).toBe('12');
  });

  it('measures the bore of an imported mesh without history', async () => {
    const THREE = await import('three');
    // 80 × 60 × 10 mm plate with a Ø20 through bore, scene units (mm / 10)
    const shape = new THREE.Shape();
    shape.moveTo(-4, -3); shape.lineTo(4, -3); shape.lineTo(4, 3); shape.lineTo(-4, 3); shape.closePath();
    const hole = new THREE.Path();
    hole.absarc(1, 0, 1, 0, Math.PI * 2, true);
    shape.holes.push(hole);
    const geom = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, curveSegments: 48 });
    geom.center();
    const mesh = part('mesh-part', 'imported-model', { width: 80, height: 60, depth: 10 }, { customGeometry: geom } as Partial<DesignPart>);
    const spec = extractPartManufacturingSpec(mesh, 'en', { min: [-40, -30, -5], max: [40, 30, 5] }, geom);
    expect(spec.source).toBe('mesh');
    const bore = spec.callouts.find((c) => c.lines[0].startsWith('Ø'));
    expect(bore?.lines[0]).toBe('Ø20 THRU');
    expect(bore!.at[0][0]).toBeCloseTo(10, 0);
    const svg = sheet(mesh);
    expect(calloutTexts(svg).some((t) => t.includes('Ø20 THRU'))).toBe(true);
  });
});
