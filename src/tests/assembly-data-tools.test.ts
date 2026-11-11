import { describe, it, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import type { DesignPart } from '@/design-studio/designStore';
import type { MateConstraint, MateFeature } from '@/design-studio/assembly/mateTypes';
import { prepareMate, solveAssemblyMates } from '@/design-studio/assembly/mateSolver';
import { measureEntities } from '@/design-studio/assembly/tools/measure';
import { assemblyMassProperties, principalMoments } from '@/design-studio/assembly/tools/massProps';
import { buildBomRollup, bomToCsv, bomToXlsx } from '@/design-studio/assembly/tools/bomRollup';
import { assemblyToStep, assemblyToStlAscii, assemblyToStlBinary } from '@/design-studio/assembly/tools/assemblyExport';
import { sampleDrives, studyTime, runMotionStudy, type MotionStudy } from '@/design-studio/assembly/tools/motion';

const box = (id: string, x: number, y: number, z: number, w = 20, h = 20, d = 20, over: Partial<DesignPart> = {}): DesignPart => ({
  id, name: id, kind: 'box', color: '#888', visible: true, locked: false, parentId: null,
  position: { x, y, z }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
  params: { width: w, height: h, depth: d }, ...over,
} as DesignPart);

describe('measure', () => {
  it('point-point, point-face, parallel faces', () => {
    expect(measureEntities({ kind: 'point', p: [0, 0, 0] }, { kind: 'point', p: [3, 4, 0] }).distanceMm).toBeCloseTo(5, 9);
    const pf = measureEntities({ kind: 'point', p: [1, 7, 2] }, { kind: 'face', origin: [0, 2, 0], normal: [0, 1, 0] });
    expect(pf.distanceMm).toBeCloseTo(5, 9);
    const ff = measureEntities({ kind: 'face', origin: [0, 0, 0], normal: [0, 1, 0] }, { kind: 'face', origin: [0, 12, 0], normal: [0, -1, 0] });
    expect(ff.distanceMm).toBeCloseTo(12, 9); expect(ff.parallel).toBe(true); expect(ff.angleDeg).toBeCloseTo(0, 6);
  });
  it('skew axes: distance and angle', () => {
    const r = measureEntities({ kind: 'axis', origin: [0, 0, 0], dir: [1, 0, 0] }, { kind: 'axis', origin: [0, 0, 9], dir: [0, 1, 0] });
    expect(r.distanceMm).toBeCloseTo(9, 9); expect(r.angleDeg).toBeCloseTo(90, 6);
  });
  it('edge vs face and angle line-plane', () => {
    const r = measureEntities({ kind: 'edge', a: [0, 5, 0], b: [10, 10, 0] }, { kind: 'face', origin: [0, 0, 0], normal: [0, 1, 0] });
    expect(r.distanceMm).toBeCloseTo(5, 9);
    expect(r.angleDeg).toBeCloseTo(Math.atan2(5, 10) * 180 / Math.PI, 6);
    expect(measureEntities({ kind: 'edge', a: [0, -1, 0], b: [0, 1, 0] }, { kind: 'face', origin: [0, 0, 0], normal: [0, 1, 0] }).distanceMm).toBe(0);
  });
  it('point to finite edge clamps to the end', () => {
    expect(measureEntities({ kind: 'point', p: [20, 0, 0] }, { kind: 'edge', a: [0, 0, 0], b: [10, 0, 0] }).distanceMm).toBeCloseTo(10, 9);
  });
});

describe('mass properties', () => {
  const al = { materialId: 'al-6061-t6' };
  it('box: volume, mass, centre of gravity and principal moments', () => {
    const p = box('a', 100, 0, 0, 20, 30, 40, al);
    const m = assemblyMassProperties([p]);
    expect(m.volumeMm3).toBeCloseTo(24000, 3);
    const rho = m.parts[0].densityGcm3 * 1e-6;
    expect(m.massKg).toBeCloseTo(24000 * rho, 6);
    expect(m.cog[0]).toBeCloseTo(100, 6);
    const exp = [(30 ** 2 + 40 ** 2), (20 ** 2 + 40 ** 2), (20 ** 2 + 30 ** 2)].map((s) => (m.massKg * s) / 12).sort((a, b) => a - b);
    m.principal.moments.forEach((v, i) => expect(v).toBeCloseTo(exp[i], 5));
  });
  it('two parts: combined CoG is mass weighted and parallel-axis applies', () => {
    const a = box('a', 0, 0, 0, 20, 20, 20, al), b = box('b', 60, 0, 0, 20, 20, 20, al);
    const m = assemblyMassProperties([a, b]);
    expect(m.cog[0]).toBeCloseTo(30, 6);
    const mi = m.massKg / 2;
    // about x axis through CoG: no offset in y/z, so Ixx = 2·m(a²+a²)/12
    expect(m.inertiaCog[0][0]).toBeCloseTo(2 * mi * (400 + 400) / 12, 5);
    // about y: each part adds m·30²
    expect(m.inertiaCog[1][1]).toBeCloseTo(2 * (mi * (400 + 400) / 12 + mi * 900), 5);
  });
  it('mirrored (negative scale) parts keep positive mass; hidden parts are skipped', () => {
    const p = box('a', 0, 0, 0, 20, 20, 20, { ...al, scale: { x: -1, y: -1, z: -1 } });
    expect(assemblyMassProperties([p]).volumeMm3).toBeCloseTo(8000, 3);
    expect(assemblyMassProperties([box('h', 0, 0, 0, 20, 20, 20, { visible: false })]).massKg).toBe(0);
  });
  it('jacobi eigenvalues of a rotated tensor', () => {
    const { moments } = principalMoments([[2, 1, 0], [1, 2, 0], [0, 0, 5]]);
    expect(moments[0]).toBeCloseTo(1, 9); expect(moments[1]).toBeCloseTo(3, 9); expect(moments[2]).toBeCloseTo(5, 9);
  });
});

describe('BOM roll-up and export', () => {
  const parts = [box('a', 0, 0, 0), box('b', 50, 0, 0), box('c', 0, 50, 0, 40, 10, 10, { materialId: 'steel-s235jr' }), box('d', 99, 0, 0, 20, 20, 20, { params: { width: 20, height: 20, depth: 20, drawingNumber: 'DWG-7' } })];
  it('rolls identical parts up into quantities', () => {
    const r = buildBomRollup(parts);
    expect(r.totalQty).toBe(4);
    const big = r.lines.find((l) => l.qty === 3);
    expect(big).toBeTruthy();
    expect(big!.totalMassKg).toBeCloseTo(big!.unitMassKg * 3, 3);
    expect(r.lines).toHaveLength(2);
    expect(r.totalMassKg).toBeCloseTo(r.lines.reduce((s, l) => s + l.totalMassKg, 0), 6);
  });
  it('drawing numbers: from the part and from overrides', () => {
    const lines = buildBomRollup([parts[3]]).lines;
    expect(lines[0].drawingNumber).toBe('DWG-7');
    expect(buildBomRollup([parts[0]], { [buildBomRollup([parts[0]]).lines[0].key]: 'X-1' }).lines[0].drawingNumber).toBe('X-1');
  });
  it('CSV and XLSX contain the rows', () => {
    const { lines } = buildBomRollup(parts);
    const csv = bomToCsv(lines);
    expect(csv.split('\r\n')).toHaveLength(lines.length + 1);
    const files = unzipSync(bomToXlsx(lines));
    expect(Object.keys(files)).toContain('xl/worksheets/sheet1.xml');
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('<row r="1">');
    expect(sheet).toContain(`<v>${lines[0].qty}</v>`);
  });
});

describe('assembly export', () => {
  const parts = [box('a', 0, 0, 0), box('b', 50, 0, 0)];
  it('STL: 12 triangles per box, selection respected', () => {
    const bin = assemblyToStlBinary(parts);
    expect(new DataView(bin.buffer).getUint32(80, true)).toBe(24);
    expect(new DataView(assemblyToStlBinary(parts, ['b']).buffer as ArrayBuffer).getUint32(80, true)).toBe(12);
    const ascii = assemblyToStlAscii(parts, ['a']);
    expect((ascii.match(/facet normal/g) || []).length).toBe(12);
  });
  it('STEP: valid frame, one product and brep per part, shared vertices', () => {
    const s = assemblyToStep(parts);
    expect(s.startsWith('ISO-10303-21;')).toBe(true);
    expect(s.trim().endsWith('END-ISO-10303-21;')).toBe(true);
    expect((s.match(/=FACETED_BREP\(/g) || []).length).toBe(2);
    expect((s.match(/=PRODUCT\(/g) || []).length).toBe(2);
    expect((s.match(/=FACE\(/g) || []).length).toBe(24);
    expect((s.match(/=CARTESIAN_POINT\('',\(/g) || []).length).toBeLessThan(2 * 12 + 10);
    expect((assemblyToStep(parts, ['a']).match(/=FACETED_BREP\(/g) || []).length).toBe(1);
  });
});

const feat = (kind: 'axis' | 'face', o: [number, number, number], d: [number, number, number]): MateFeature =>
  kind === 'axis'
    ? { kind: 'hole-axis', id: 'ax', name: 'ax', center: { x: o[0], y: o[1], z: o[2] }, axis: { x: d[0], y: d[1], z: d[2] }, radius: 4, depth: 20, frame: 'local' }
    : { kind: 'planar-face', id: 'f', name: 'f', origin: { x: o[0], y: o[1], z: o[2] }, normal: { x: d[0], y: d[1], z: d[2] }, frame: 'local' };

describe('motion study and limit mates', () => {
  const G = box('G', 0, 0, 0, 10, 10, 10, { locked: true });
  const B = box('B', 0, 0, 0, 10, 10, 10);
  const slider = (extra: Partial<MateConstraint> = {}): MateConstraint => prepareMate({ id: 's', kind: 'slider', partAId: 'G', partBId: 'B', featureA: feat('axis', [0, 0, 0], [1, 0, 0]), featureB: feat('axis', [0, 0, 0], [1, 0, 0]), active: true, ...extra } as MateConstraint, [G, B]);
  const study: MotionStudy = { id: 'm', name: 'm', duration: 2, loop: false, collisionStop: false, fps: 2, keys: [{ t: 0, values: { s: 0 } }, { t: 2, values: { s: 40 } }] };

  it('interpolates keyframes, holds ends, loops time', () => {
    expect(sampleDrives(study, 1).s).toBeCloseTo(20, 9);
    expect(sampleDrives(study, 5).s).toBe(40);
    expect(sampleDrives(study, -1).s).toBe(0);
    expect(studyTime({ duration: 2, loop: true }, 5)).toBeCloseTo(1, 9);
    expect(studyTime({ duration: 2, loop: false }, 5)).toBe(2);
  });
  it('records positions of every frame', () => {
    const run = runMotionStudy([G, B], [slider()], study);
    expect(run.frames).toHaveLength(5);
    expect(run.frames[2].poses.B.position.x).toBeCloseTo(20, 3);
    expect(run.frames[4].poses.B.position.x).toBeCloseTo(40, 3);
  });
  it('collision stop ends the run at the first new clash', () => {
    const C = box('C', 25, 0, 0, 10, 10, 10, { locked: true });
    const run = runMotionStudy([G, B, C], [slider()], { ...study, collisionStop: true });
    expect(run.collision).toBeTruthy();
    expect(run.stoppedAt!).toBeGreaterThan(0.5);
    expect(run.stoppedAt!).toBeLessThan(2);
    expect(run.frames.length).toBeLessThan(5);
  });
  it('slider limits clamp the driven travel', () => {
    const m = slider({ drive: 60, limitMin: 0, limitMax: 30 });
    expect(solveAssemblyMates([G, B], [m]).parts.find((p) => p.id === 'B')!.position.x).toBeCloseTo(30, 3);
  });
  it('distance limit mate is free inside the range and acts at the bound outside', () => {
    const A = box('A', 0, 0, 0, 20, 20, 20, { locked: true });
    const mk = (y: number) => box('B', 0, y, 0, 20, 20, 20);
    const m: MateConstraint = { id: 'd', kind: 'distance', partAId: 'A', partBId: 'B', active: true, offset: 0, limitMin: 5, limitMax: 15,
      featureA: feat('face', [0, 10, 0], [0, 1, 0]), featureB: feat('face', [0, -10, 0], [0, -1, 0]) };
    // gap = y − 20; at y = 30 the gap is 10 → inside, stays
    expect(solveAssemblyMates([A, mk(30)], [m]).parts[1].position.y).toBeCloseTo(30, 3);
    // y = 50 → gap 30 → pulled to 15
    expect(solveAssemblyMates([A, mk(50)], [m]).parts[1].position.y).toBeCloseTo(35, 2);
    // y = 15 → faces pass through each other (gap −5) → pushed out to the minimum
    expect(solveAssemblyMates([A, mk(15)], [m]).parts[1].position.y).toBeCloseTo(25, 2);
    // y = 22 → gap 2 → pushed to 5
    expect(solveAssemblyMates([A, mk(22)], [m]).parts[1].position.y).toBeCloseTo(25, 2);
  });
});
