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
