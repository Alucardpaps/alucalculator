import { describe, it, expect } from 'vitest';
import {
  extractJson,
  validateCadDocument,
  checkGeometry,
  checkUnits,
  checkFeaturesOnHost,
  localBounds,
  worldBounds,
  describeSceneForAi,
  applyEditsToScene,
  buildRepairMessage,
  partsForCheck,
  type ScenePartLike,
  type CheckPart,
} from '@/engines/cad/ai/aiCadSchema';
import { mapToValidDesignKind, normalizePartParams } from '@/engines/cad/AegisGenerativeEngine';

const codes = (issues: { code: string }[]) => issues.map((i) => i.code);

describe('extractJson: tolerant extraction', () => {
  it('parses a clean object', () => {
    const r = extractJson('{"name":"a","kind":"box"}');
    expect(r.ok && (r.value as any).kind).toBe('box');
  });

  it('takes the JSON out of a ```json fence with prose around it', () => {
    const r = extractJson('Sure! Here is your part:\n```json\n{"kind":"cylinder","params":{"diameter":20,"length":50}}\n```\nLet me know.');
    expect(r.ok).toBe(true);
    expect((r as any).value.params.diameter).toBe(20);
  });

  it('removes comments and trailing commas but keeps "//" inside strings', () => {
    const r = extractJson('{ "name": "http://x // y", // note\n "params": { "width": 10, }, /* c */ "holes": [1,2,], }');
    expect(r.ok).toBe(true);
    const v = (r as any).value;
    expect(v.name).toBe('http://x // y');
    expect(v.params.width).toBe(10);
    expect(v.holes).toEqual([1, 2]);
  });

  it('converts unit strings to mm but leaves M-sizes and names alone', () => {
    const r = extractJson('{"name":"25mm plate","params":{"width":"120mm","depth":"1 in","height":"2.5 cm"},"holes":[{"size":"M8","x":"10"}]}');
    expect(r.ok).toBe(true);
    const v = (r as any).value;
    expect(v.name).toBe('25mm plate');
    expect(v.params.width).toBe(120);
    expect(v.params.depth).toBeCloseTo(25.4);
    expect(v.params.height).toBe(25);
    expect(v.holes[0].size).toBe('M8');
    expect(v.holes[0].x).toBe(10);
    expect((r as any).notes.length).toBe(2);
  });

  it('reports truncation when braces never close', () => {
    const r = extractJson('```json\n{"name":"x","parts":[{"kind":"box","params":{"width":10');
    expect(r.ok).toBe(false);
    expect((r as any).truncated).toBe(true);
  });

  it('reports a syntax error (not truncation) for broken JSON', () => {
    const r = extractJson('{"name": "x" "kind": "box"}');
    expect(r.ok).toBe(false);
    expect((r as any).truncated).toBe(false);
    expect((r as any).error).toMatch(/JSON syntax error/);
  });

  it('reports an empty answer', () => {
    const r = extractJson('   ');
    expect(r.ok).toBe(false);
  });

  it('accepts a fence the model forgot to close when the JSON is complete', () => {
    const r = extractJson('```json\n{"kind":"sphere","params":{"diameter":10}}');
    expect(r.ok).toBe(true);
  });
});

describe('validateCadDocument: strict schema with precise paths', () => {
  it('accepts a valid single part', () => {
    const { doc, issues } = validateCadDocument({ name: 'P', kind: 'box', params: { width: 10, height: 5, depth: 8 } });
    expect(issues).toEqual([]);
    expect(doc?.format).toBe('single');
  });

  it('flags missing, NaN and non-positive dimensions with their path', () => {
    const { doc, issues } = validateCadDocument({
      name: 'A',
      parts: [
        { name: 'shaft', kind: 'cylinder', params: { diameter: -5 }, position: { x: 0, y: 0, z: 0 } },
        { name: 'blk', kind: 'box', params: { width: 'wide', height: 5, depth: 5 }, position: { x: 0, y: 2.5, z: 0 } },
      ],
    });
    expect(doc).toBeNull();
    const paths = issues.map((i) => i.path);
    expect(paths).toContain('parts[0].params.diameter');
    expect(paths).toContain('parts[0].params.length');
    expect(paths).toContain('parts[1].params.width');
  });

  it('requires position for assembly parts', () => {
    const { issues } = validateCadDocument({ parts: [{ name: 'a', kind: 'sphere', params: { diameter: 5 } }] });
    expect(issues.find((i) => i.path === 'parts[0].position')?.code).toBe('vec-missing');
  });

  it('rejects unknown kinds, but maps clear aliases with a warning', () => {
    const bad = validateCadDocument({ kind: 'spaceship', params: {} }, { mapKind: (k, n) => mapToValidDesignKind(k, n) });
    expect(bad.doc).toBeNull();
    expect(codes(bad.issues)).toContain('kind');

    const mapped = validateCadDocument({ name: 'drive shaft', kind: 'shaft', params: { diameter: 20, length: 100 } }, { mapKind: (k, n) => mapToValidDesignKind(k, n) });
    expect(mapped.doc?.format).toBe('single');
    expect(codes(mapped.issues)).toEqual(['kind-mapped']);
  });

  it('rejects non-ISO hole sizes, bad hole types and bad cut types', () => {
    const { doc, issues } = validateCadDocument({
      kind: 'box',
      params: { width: 100, height: 10, depth: 100 },
      holes: [{ size: '8 mm', x: 0, y: 0 }, { size: 'M8', x: 0, y: 0, type: 'drilled' }],
      cuts: [{ type: 'pocket', x: 0, y: 0, depth: 3 }],
    });
    expect(doc).toBeNull();
    expect(codes(issues)).toEqual(expect.arrayContaining(['hole-size', 'hole-type', 'cut-type']));
  });

  it('reads hex-bolt "size": "M10" as a 10 mm diameter', () => {
    const { doc } = validateCadDocument({ kind: 'hex-bolt', params: { size: 'M10', length: 40 } });
    expect(doc?.format === 'single' && doc.part.params.diameter).toBe(10);
    expect(normalizePartParams('hex-bolt', { size: 'M10', length: 40 }).diameter).toBe(10);
    expect(normalizePartParams('hex-nut', { size: 'M12' }).nominalDiameter).toBe(12);
  });

  it('checks relations: bore inside tube, gear bore inside root circle', () => {
    const { issues } = validateCadDocument({
      parts: [
        { name: 't', kind: 'tube', params: { diameter: 20, innerDiameter: 25, length: 10 }, position: { x: 0, y: 5, z: 0 } },
        { name: 'g', kind: 'gear-blank', params: { module: 2, teeth: 20, depth: 10, bore: 40 }, position: { x: 50, y: 5, z: 0 } },
      ],
    });
    expect(issues.filter((i) => i.code === 'param-relation').map((i) => i.path)).toEqual(['parts[0].params.innerDiameter', 'parts[1].params.bore']);
  });

  it('asks for the "parts" key instead of guessing aliases', () => {
    const { doc, issues } = validateCadDocument({ components: [{ kind: 'box' }] });
    expect(doc).toBeNull();
    expect(issues[0].code).toBe('parts-alias');
  });

  it('validates edits against the scene', () => {
    const scene: ScenePartLike[] = [{ id: 'p1', name: 'Plate', kind: 'box', params: { width: 100, height: 10, depth: 80 }, position: { x: 0, y: 5, z: 0 } }];
    const ok = validateCadDocument({ edits: [{ target: 'Plate', params: { height: 20 }, position: { y: 10 } }] }, { scene });
    expect(ok.doc?.format).toBe('edit');
    const bad = validateCadDocument({ edits: [{ target: 'p9', params: { height: 20 } }] }, { scene });
    expect(bad.doc).toBeNull();
    expect(bad.issues[0].path).toBe('edits[0].target');
    const noScene = validateCadDocument({ edits: [{ target: 'p1' }] });
    expect(codes(noScene.issues)).toContain('edit-no-scene');
  });
});

const cp = (ref: string, kind: string, params: Record<string, any>, position: { x: number; y: number; z: number }, extra: Partial<CheckPart> = {}): CheckPart => ({
  ref,
  name: ref,
  kind,
  params,
  position,
  ...extra,
});

describe('geometry: bounding boxes follow the kernel orientation', () => {
  it('plates stand upright (thickness on Z), cylinders are Y-axis, keyway shafts Z-axis', () => {
    expect(localBounds({ kind: 'plate', params: { width: 100, height: 60, depth: 8 } })).toEqual({ min: [-50, -30, -4], max: [50, 30, 4] });
    expect(localBounds({ kind: 'cylinder', params: { diameter: 20, length: 100 } })!.max[1]).toBe(50);
    expect(localBounds({ kind: 'keyway-shaft', params: { diameter: 20, length: 100 } })!.max[2]).toBe(50);
  });

  it('rotating a Y-axis cylinder by z = 90° lays it along X', () => {
    const b = worldBounds(localBounds({ kind: 'cylinder', params: { diameter: 20, length: 100 } })!, { x: 0, y: 10, z: 0 }, { x: 0, y: 0, z: 90 });
    expect(b.max[0]).toBeCloseTo(50);
    expect(b.min[1]).toBeCloseTo(0);
  });

  it('the bolt origin is the underside of its head', () => {
    const b = localBounds({ kind: 'hex-bolt', params: { diameter: 8, length: 20 } })!;
    expect(b.min[1]).toBe(-20);
    expect(b.max[1]).toBeCloseTo(5.2);
  });
});

describe('geometry: sanity checks', () => {
  it('finds a floating part and a part below the floor', () => {
    const issues = checkGeometry(
      [
        cp('base', 'box', { width: 100, height: 10, depth: 100 }, { x: 0, y: 5, z: 0 }),
        cp('float', 'box', { width: 20, height: 20, depth: 20 }, { x: 0, y: 100, z: 0 }),
        cp('sunk', 'box', { width: 20, height: 20, depth: 20 }, { x: 300, y: 0, z: 0 }),
      ],
      { assembly: true },
    );
    expect(issues.find((i) => i.code === 'floating')?.path).toBe('float');
    expect(issues.find((i) => i.code === 'below-floor')?.path).toBe('sunk');
  });

  it('accepts a part resting on another one', () => {
    const issues = checkGeometry(
      [
        cp('leg', 'box', { width: 40, height: 720, depth: 40 }, { x: 0, y: 360, z: 0 }),
        cp('top', 'box', { width: 400, height: 25, depth: 300 }, { x: 0, y: 732.5, z: 0 }),
      ],
      { assembly: true },
    );
    expect(issues).toEqual([]);
  });

  it('flags gross interpenetration but not a shaft through a bearing or a bolt in a plate', () => {
    const overlap = checkGeometry(
      [
        cp('a', 'box', { width: 100, height: 100, depth: 100 }, { x: 0, y: 50, z: 0 }),
        cp('b', 'box', { width: 80, height: 80, depth: 80 }, { x: 5, y: 40, z: 0 }),
      ],
      { assembly: true },
    );
    expect(codes(overlap)).toContain('interpenetration');

    const coaxial = checkGeometry(
      [
        cp('blk', 'box', { width: 200, height: 40, depth: 60 }, { x: 0, y: 20, z: 0 }),
        cp('shaft', 'cylinder', { diameter: 25, length: 200 }, { x: 0, y: 66, z: 0 }, { rotation: { x: 0, y: 0, z: 90 } }),
        cp('brg', 'bearing-race', { innerDiameter: 25, outerDiameter: 52, depth: 15 }, { x: 0, y: 66, z: 0 }, { rotation: { x: 0, y: 0, z: 90 } }),
        cp('bolt', 'hex-bolt', { diameter: 8, length: 20 }, { x: 80, y: 40, z: 0 }),
      ],
      { assembly: true },
    );
    expect(codes(coaxial)).not.toContain('interpenetration');
  });

  it('flags holes outside the face, too large, or breaking into a bore', () => {
    const plate = cp('p', 'box', { width: 100, height: 10, depth: 60 }, { x: 0, y: 5, z: 0 }, {
      holes: [
        { id: 'h1', size: 'M8', type: 'clearance', face: 'top', x: 48, y: 0 },
        { id: 'h2', size: 'M12', type: 'clearance', face: 'front', x: 0, y: 0 },
        { id: 'h3', size: 'M8', type: 'clearance', face: 'top', x: 0, y: 0 },
      ],
    });
    const issues = checkFeaturesOnHost(plate);
    expect(issues.map((i) => [i.code, i.path])).toEqual([
      ['hole-outside', 'p.holes[0]'],
      ['hole-too-large', 'p.holes[1]'],
    ]);

    const flange = cp('f', 'tube', { diameter: 160, innerDiameter: 100, length: 18 }, { x: 0, y: 9, z: 0 }, {
      holes: [{ id: 'h1', size: 'M16', type: 'clearance', face: 'top', x: 55, y: 0 }],
    });
    expect(codes(checkFeaturesOnHost(flange))).toEqual(['hole-in-bore']);
  });

  it('flags cuts past the edge and deeper than the part', () => {
    const p = cp('p', 'box', { width: 100, height: 10, depth: 60 }, { x: 0, y: 5, z: 0 }, {
      cuts: [
        { id: 'c1', type: 'circle', face: 'top', x: 40, y: 0, diameter: 30, depth: 5 },
        { id: 'c2', type: 'rect', face: 'top', x: 0, y: 0, width: 20, length: 20, depth: 15 },
      ],
    });
    expect(codes(checkFeaturesOnHost(p))).toEqual(['cut-outside', 'cut-depth']);
  });

  it('detects answers in metres and in inches', () => {
    expect(codes(checkUnits([cp('a', 'box', { width: 0.2, height: 0.01, depth: 0.15 }, { x: 0, y: 0, z: 0 })]))).toEqual(['units-metres']);
    expect(codes(checkUnits([cp('a', 'box', { width: 12.25, height: 0.375, depth: 8.75 }, { x: 0, y: 0, z: 0 })]))).toEqual(['units-inches']);
    expect(checkUnits([cp('a', 'box', { width: 120, height: 12.5, depth: 80 }, { x: 0, y: 0, z: 0 })])).toEqual([]);
  });

  it('focus limits warnings to edited parts', () => {
    const parts = [
      cp('old', 'box', { width: 20, height: 20, depth: 20 }, { x: 0, y: 200, z: 0 }),
      cp('new', 'box', { width: 20, height: 20, depth: 20 }, { x: 100, y: 10, z: 0 }),
    ];
    expect(checkGeometry(parts, { assembly: true, focus: new Set(['new']) })).toEqual([]);
    expect(codes(checkGeometry(parts, { assembly: true }))).toContain('floating');
  });
});

describe('scene description and edits', () => {
  const scene: ScenePartLike[] = [
    {
      id: 'p1',
      name: 'Flange',
      kind: 'tube',
      params: { diameter: 160, innerDiameter: 60, length: 18, depth: 18, height: 18, outerDiameter: 160, junk: 'x' },
      position: { x: 0, y: 9, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      holes: [{ id: 'h1', size: 'M16', x: 62.5, y: 0, type: 'clearance' }],
    },
  ];

  it('describes parts compactly with canonical params only', () => {
    const s = JSON.parse(describeSceneForAi(scene));
    expect(s[0]).toMatchObject({ id: 'p1', kind: 'tube', position: { x: 0, y: 9, z: 0 } });
    expect(s[0].params.junk).toBeUndefined();
    expect(s[0].holes[0].face).toBe('top');
  });

  it('applies a "make it 10 mm thicker and add holes" edit without touching other fields', () => {
    const { doc } = validateCadDocument(
      { edits: [{ target: 'p1', params: { length: 28 }, position: { y: 14 }, addHoles: [{ id: 'h1', size: 'M8', x: 0, y: 70, face: 'top' }] }] },
      { scene },
    );
    expect(doc?.format).toBe('edit');
    const res = applyEditsToScene(scene, doc as any, (k, p) => normalizePartParams(k as any, p));
    const p = res.parts[0];
    expect(p.params.length).toBe(28);
    expect(p.params.diameter).toBe(160);
    expect(p.position).toEqual({ x: 0, y: 14, z: 0 });
    expect(p.holes!.map((h) => h.id)).toEqual(['h1', 'h1-1']);
    expect(res.changedIds).toEqual(['p1']);
    expect(scene[0].params.length).toBe(18); // input untouched
  });
});

describe('repair message', () => {
  it('lists schema errors and geometry warnings with paths', () => {
    const msg = buildRepairMessage([
      { severity: 'error', code: 'param-missing', path: 'parts[0].params.length', message: 'is required' },
      { severity: 'warning', code: 'floating', path: 'parts[2]', message: 'floats' },
    ]);
    expect(msg).toContain('- parts[0].params.length: is required');
    expect(msg).toContain('- parts[2]: floats');
    expect(msg).toContain('Return the full corrected JSON');
    expect(buildRepairMessage([], { truncated: true })).toContain('cut off');
  });

  it('partsForCheck assigns stable refs', () => {
    const { doc } = validateCadDocument({ parts: [{ name: 'a', kind: 'sphere', params: { diameter: 5 }, position: { x: 0, y: 2.5, z: 0 } }] });
    expect(partsForCheck((doc as any).parts)[0].ref).toBe('parts[0]');
  });
});
