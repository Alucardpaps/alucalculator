import { describe, it, expect } from 'vitest';
import { generateTechnicalDrawingSVG } from '@/design-studio/technicalDrawingGenerator';
import { extractPartManufacturingSpec } from '@/design-studio/drawingManufacturingDims';
import {
  chooseSectionPlane, threadOfCallout, applyDimOverride, validateDimensionPlan, rulesPlan, buildDimensionPlanPrompt,
  weldsFromBeads, heatTreatmentLines, emptyOverrides, labelWithFit, type SheetOverrides,
} from '@/design-studio/drawingAnnotations';
import { calculateAssemblyMassProperties } from '@/design-studio/materialsEngine';
import type { DesignPart } from '@/design-studio/designStore';

const tr = (en: string) => en;

function part(id: string, kind: string, params: Record<string, unknown>, extra: Partial<DesignPart> = {}): DesignPart {
  return {
    id, name: id, kind, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
    color: '#94a3b8', visible: true, params, ...extra,
  } as DesignPart;
}
const sheet = (p: DesignPart, overrides?: SheetOverrides) =>
  generateTechnicalDrawingSVG([p], calculateAssemblyMassProperties([p]), { lang: 'en', sheetSize: 'A3', showSectionView: true, overrides });

const tappedPlate = () => part('plate', 'box', { width: 120, height: 15, depth: 80 }, {
  holes: [
    { id: 'a', size: 'M8', type: 'tap', face: 'top', x: 20, y: -20, depth: 12, isThroughAll: false },
    { id: 'b', size: 'M8', type: 'tap', face: 'top', x: 20, y: 20, depth: 12, isThroughAll: false },
    { id: 'c', size: 'M8', type: 'tap', face: 'top', x: 20, y: 0, depth: 12, isThroughAll: false },
    { id: 'd', size: 'M10', type: 'clearance', face: 'top', x: -40, y: 0, isThroughAll: true },
  ],
} as Partial<DesignPart>);

describe('Section plane choice (ISO 128-3, Heuristic Tier)', () => {
  it('cuts through the x position shared by most hole axes', () => {
    const spec = extractPartManufacturingSpec(tappedPlate(), 'en', { min: [-60, -7.5, -40], max: [60, 7.5, 40] });
    expect(chooseSectionPlane(spec, { min: [-60, -7.5, -40], max: [60, 7.5, 40] }).offset).toBe(20);
  });
  it('falls back to the centre without features', () => {
    expect(chooseSectionPlane({ callouts: [] }).offset).toBe(0);
  });
  it('draws the cutting-plane line at the chosen plane and keeps a manual plane', () => {
    const svg = sheet(tappedPlate());
    expect(svg).toContain('data-section-offset="20"');
    const o = emptyOverrides();
    o.section = { offset: -40, manual: true };
    expect(sheet(tappedPlate(), o)).toContain('data-section-offset="-40"');
  });
});

describe('Threads and callouts (ISO 6410-1, ISO 965, ISO 273)', () => {
  it('builds the tapped-hole callout and reads its thread back', () => {
    const spec = extractPartManufacturingSpec(tappedPlate(), 'en');
    const tap = spec.callouts.find((c) => c.lines[0].startsWith('3× M8'))!;
    expect(tap.lines[0]).toBe('3× M8×1.25-6H ↧ 12');
    const th = threadOfCallout(tap)!;
    expect(th).toMatchObject({ major: 8, pitch: 1.25, depth: 12, through: false });
    expect(th.minor).toBeCloseTo(6.65, 2);
    expect(spec.callouts.find((c) => c.lines[0].startsWith('Ø11'))?.lines[0]).toBe('Ø11 H13 THRU');
  });
  it('draws the 3/4 thread arcs in the end view and thread lines in section A-A', () => {
    const svg = sheet(tappedPlate());
    expect((svg.match(/class="thread-arc"/g) || []).length).toBe(3);
    expect(svg).toContain('class="section-threads"');
  });
});

describe('Detail view (ISO 128-3)', () => {
  it('enlarges a feature too small to read at sheet scale', () => {
    const big = part('big', 'box', { width: 400, height: 10, depth: 300 }, {
      holes: [{ id: 'h', size: 'M3', type: 'tap', face: 'top', x: 150, y: 120, depth: 6, isThroughAll: false }],
    } as Partial<DesignPart>);
    const svg = sheet(big);
    expect(svg).toContain('class="detail-view"');
    expect(svg).toMatch(/DETAIL B \(\d+(\.\d+)?:\d+(\.\d+)?\)/);
  });
});

describe('Manual overrides (ISO 129-1)', () => {
  it('replaces text, marks it and tags heat-treatment state', () => {
    expect(applyDimOverride('60', 'ISO 2768-m', { text: '60.5' }, tr)).toEqual({ label: '60.5', tol: 'ISO 2768-m', overridden: true });
    expect(applyDimOverride('Ø20 h6', '0/−0.013', { ht: 'before', grind: 0.3 }, tr).label).toBe('Ø20 h6 (before HT +0.3 grind)');
    expect(applyDimOverride('20', undefined, { prefix: '2× ', suffix: ' TYP' }, tr)).toMatchObject({ label: '2× 20 TYP', overridden: false });
  });
  it('applies hide, text, drag, manual dimensions and notes on the sheet', () => {
    const shaft = part('shaft', 'keyway-shaft', { diameter: 20, length: 60, keyWidth: 6, keyDepth: 3.5 });
    const o = emptyOverrides();
    o.dims['key-b'] = { hidden: true };
    o.dims['shaft-l'] = { text: '60.2', dy: -10 };
    o.added.push({ id: 'm1', a: [100, 100], b: [160, 100], value: 25, offset: 10 });
    o.notes.push({ id: 'n1', x: 300, y: 500, text: 'Deburr all edges' });
    const svg = sheet(shaft, o);
    expect(svg).not.toContain('data-dim="key-b"');
    expect(svg).toMatch(/data-dim="shaft-l"[\s\S]*?data-overridden="1">60\.2/);
    expect(svg).toContain('data-dim="manual:m1"');
    expect(svg).toMatch(/data-dim="manual:m1"[\s\S]*?>25</);
    expect(svg).toContain('Deburr all edges');
  });
  it('survives in the sheet store (persisted per part + sheet)', async () => {
    const { useDrawingDetailsStore, drawingSheetKey, sheetOverrides } = await import('@/design-studio/v2/drawingDetailsStore');
    const k1 = drawingSheetKey('P', 'part-1'), k2 = drawingSheetKey('P', 'part-2');
    useDrawingDetailsStore.getState().updateOverrides(k1, (o) => ({ ...o, dims: { ...o.dims, 'shaft-d': { text: 'Ø20.3' } } }));
    useDrawingDetailsStore.getState().updateOverrides(k2, (o) => ({ ...o, notes: [{ id: 'x', x: 1, y: 2, text: 'B' }] }));
    const s = useDrawingDetailsStore.getState().byKey;
    expect(sheetOverrides(s[k1]).dims['shaft-d'].text).toBe('Ø20.3');
    expect(sheetOverrides(s[k1]).notes).toHaveLength(0);
    expect(sheetOverrides(s[k2]).notes[0].text).toBe('B');
    // what is written to localStorage round-trips through JSON
    expect(JSON.parse(JSON.stringify(s[k1])).overrides.dims['shaft-d'].text).toBe('Ø20.3');
  });
});

describe('Manufacturing annotations (ISO 1302, ISO 2553 / ISO 4063, ISO 15787, ISO 2768)', () => {
  it('maps Weld Studio beads to ISO 2553 symbols', () => {
    const w = weldsFromBeads([{ id: 'b1', type: 'fillet', legSizeMm: 5, lengthMm: 120, side: 'both' }])[0];
    expect(w).toMatchObject({ type: 'fillet', size: 3.5, length: 120, process: '135', bothSides: true });
  });
  it('writes heat treatment and the operations before it', () => {
    expect(heatTreatmentLines({ process: 'Case hardened', hardness: '58–62 HRC', caseDepth: '0.8', opsBefore: ['Rough machining', '', 'Stress relief'] }, tr))
      .toEqual(['HEAT TREATMENT: Case hardened · 58–62 HRC · CHD 0.8', 'Before HT: 1) Rough machining  2) Stress relief']);
  });
  it('draws surface, weld, heat-treatment and general tolerance on the sheet', () => {
    const o = emptyOverrides();
    o.annotations = {
      surfaces: [{ id: 's1', value: 'Ra 1.6', process: 'removal-required', general: true }, { id: 's2', value: 'Rz 6.3', process: 'removal-prohibited', general: false }],
      welds: [{ id: 'w1', type: 'fillet', size: 4, length: 80, process: '141', allAround: true }],
      heatTreatment: { process: 'Hardened and tempered', hardness: '28–32 HRC', opsBefore: ['Rough machining'] },
      generalTolerance: 'mK',
    };
    const svg = sheet(part('blk', 'box', { width: 80, height: 40, depth: 60 }), o);
    expect(svg).toContain('class="surface-general"');
    expect(svg).toContain('Rz 6.3');
    expect(svg).toMatch(/class="weld-symbol"[\s\S]*?>a4<[\s\S]*?>80<[\s\S]*?>141</);
    expect(svg).toContain('HEAT TREATMENT: Hardened and tempered · 28–32 HRC');
    expect(svg).toContain('General tolerances ISO 2768-mK');
  });
});

describe('AI dimension plan (validated, rule-based fallback)', () => {
  const shaft = part('shaft', 'keyway-shaft', { diameter: 20, length: 60, keyWidth: 6, keyDepth: 3.5 });
  const spec = extractPartManufacturingSpec(shaft, 'en');

  it('keeps only real ids, known views / sides and ISO 286 classes; numbers are ignored', () => {
    const raw = 'Here you go: {"datum":"min","entries":[{"id":"shaft-d","view":"top","side":"up","fit":"k6","value":25},{"id":"shaft-l","side":"left"},{"id":"invented","view":"top"},{"id":"key-b","fit":"P9"}],"note":"ok"}';
    const plan = validateDimensionPlan(raw, spec)!;
    expect(plan.source).toBe('ai');
    expect(plan.entries).toEqual([
      { id: 'shaft-d', view: 'top', side: 'up' },
      { id: 'shaft-l', side: 'left' },
      { id: 'key-b', fit: 'P9' },
    ]);
  });
  it('rejects unusable answers so the caller falls back to rules', () => {
    expect(validateDimensionPlan('no json here', spec)).toBeNull();
    expect(validateDimensionPlan('{"entries":[{"id":"nope"}]}', spec)).toBeNull();
    expect(rulesPlan()).toEqual({ source: 'rules', datum: 'min', entries: [] });
  });
  it('applies a planned class with ISO 286 limits computed from the model value', () => {
    expect(labelWithFit('6 N9', 6, 'P9')).toEqual({ label: '6 P9', tol: '−0.012/−0.042' });
    const o = emptyOverrides();
    o.plan = { source: 'ai', entries: [{ id: 'key-b', fit: 'P9' }, { id: 'shaft-l', hide: true }] };
    const svg = sheet(shaft, o);
    expect(svg).toMatch(/data-dim="key-b"[\s\S]*?6 P9/);
    expect(svg).not.toContain('data-dim="shaft-l"');
  });
  it('gives the AI the real feature values in the prompt', () => {
    const prompt = buildDimensionPlanPrompt(spec, 'Shaft', 'en');
    expect(prompt).toContain('"id":"shaft-d"');
    expect(prompt).toContain('"value":20');
  });
});
