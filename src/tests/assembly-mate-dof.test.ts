/**
 * Assembly mates: whole-face picking on boolean meshes, remaining DOF per mate type,
 * constrained drag that keeps the mate satisfied, and range (limit) mates clamping at bounds.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg';
import type { DesignPart } from '@/design-studio/designStore';
import type { MateConstraint, MateFeature, MateKind } from '@/design-studio/assembly/mateTypes';
import { detectMeshFeature, featureRegion, liveFeature, toV } from '@/design-studio/assembly/mateGeometry';
import { partDof, constrainDrag, limitValue } from '@/design-studio/assembly/mateDof';
import { solveAssemblyMates, mateResidual } from '@/design-studio/assembly/mateSolver';
import { dragBlock } from '@/design-studio/assembly/partDrag';
import { repairPartName, stepProductNames, decodeStepString } from '@/design-studio/fileio/partNames';

const part = (id: string, over: Partial<DesignPart> = {}): DesignPart => ({
  id, name: id, kind: 'box' as DesignPart['kind'], color: '#888888', visible: true, locked: false, parentId: null,
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, params: {},
  ...over,
} as DesignPart);
const plane = (id: string, origin: [number, number, number], normal: [number, number, number]): MateFeature => ({
  kind: 'planar-face', id, name: id, frame: 'local',
  origin: { x: origin[0], y: origin[1], z: origin[2] }, normal: { x: normal[0], y: normal[1], z: normal[2] },
});
const axis = (id: string, center: [number, number, number], dir: [number, number, number], radius = 5): MateFeature => ({
  kind: 'hole-axis', id, name: id, frame: 'local', radius, depth: 20,
  center: { x: center[0], y: center[1], z: center[2] }, axis: { x: dir[0], y: dir[1], z: dir[2] },
});
const mate = (kind: MateKind, fa: MateFeature, fb: MateFeature, extra: Partial<MateConstraint> = {}): MateConstraint =>
  ({ id: `m-${kind}`, kind, partAId: 'disc', partBId: 'prof', featureA: fa, featureB: fb, active: true, ...extra } as MateConstraint);

/** Disc (grounded) top face at y = 0, profile bottom face at y = 0 in its own frame. */
const discTop = plane('disc-top', [0, 0, 0], [0, 1, 0]);
const profBottom = plane('prof-bottom', [0, 0, 0], [0, -1, 0]);
const profSide = plane('prof-side', [10, 5, 0], [1, 0, 0]);
const discSide = plane('disc-side', [50, -5, 0], [1, 0, 0]);
const parts = (over: Partial<DesignPart> = {}) => [part('disc', { grounded: true }), part('prof', { position: { x: 30, y: 20, z: -10 }, ...over })];

describe('remaining DOF per mate type', () => {
  const cases: [MateKind, MateFeature, MateFeature, number][] = [
    ['coincident', discTop, profBottom, 3],
    ['distance', discTop, profBottom, 3],
    ['parallel', discTop, profBottom, 4],
    ['perpendicular', discTop, profSide, 5],
    ['angle', discTop, profSide, 5],
    ['concentric', axis('a', [0, 0, 0], [0, 1, 0]), axis('b', [0, 0, 0], [0, 1, 0]), 2],
    ['lock', discTop, profBottom, 0],
  ];
  for (const [kind, fa, fb, dof] of cases) {
    it(`${kind} leaves ${dof}`, () => {
      expect(partDof(parts(), [mate(kind, fa, fb, { offset: kind === 'distance' ? 5 : 0, angle: 60 })], 'prof').dof).toBe(dof);
    });
  }
  it('grounded parts have none; two mates add up (coincident + side flush = 1 slide + 0 … )', () => {
    expect(partDof(parts(), [], 'disc')).toMatchObject({ dof: 0, fixed: true });
    const ms = [mate('coincident', discTop, profBottom), { ...mate('coincident', discSide, profSide), id: 'm2' }];
    // floor flush removes y, tilt x/z; side flush removes x and rotation about y → slide along z only
    const d = partDof(parts(), ms, 'prof');
    expect(d.dof).toBe(1);
    expect(Math.abs(d.tFree[0].z)).toBeCloseTo(1, 6);
  });
});

describe('planar coincident: the part stays free in the plane', () => {
  it('is draggable, the drag slides in the plane and the mate stays satisfied', () => {
    const ms = [mate('coincident', discTop, profBottom)];
    const solved = solveAssemblyMates(parts(), ms).parts;
    const prof = solved.find((p) => p.id === 'prof')!;
    expect(prof.position.y).toBeCloseTo(0, 6); // flush on the disc top
    expect(dragBlock({ parts: solved, mates: ms, subAssemblies: [] }, 'prof')).toBeNull();
    const d = constrainDrag(solved, ms, 'prof', new THREE.Vector3(40, 25, -15));
    expect(d.y).toBeCloseTo(0, 9);
    expect(d.x).toBeCloseTo(40, 9);
    expect(d.z).toBeCloseTo(-15, 9);
    const moved = solved.map((p) => (p.id === 'prof' ? { ...p, position: { x: p.position.x + d.x, y: p.position.y + d.y, z: p.position.z + d.z } } : p));
    const after = solveAssemblyMates(moved, ms).parts;
    const p2 = after.find((p) => p.id === 'prof')!;
    expect(p2.position.x).toBeCloseTo(prof.position.x + 40, 6); // the slide was kept, not snapped back
    expect(p2.position.z).toBeCloseTo(prof.position.z - 15, 6);
    const r = mateResidual(ms[0], after[0], p2)!;
    expect(r.mm).toBeLessThan(1e-6);
    expect(r.rad).toBeLessThan(1e-6);
    // rotation about the face normal is still free
    expect(partDof(after, ms, 'prof').rFree.map((v) => Math.abs(v.y))).toContainEqual(expect.closeTo(1, 6));
  });

  it('a fully locked part is still blocked', () => {
    const ms = [mate('lock', discTop, profBottom, { lockPose: { position: { x: 0, y: 0, z: 0 }, quaternion: [0, 0, 0, 1] } })];
    expect(dragBlock({ parts: parts(), mates: ms, subAssemblies: [] }, 'prof')).toBe('mated');
  });
});

describe('range (limit) mates', () => {
  const ranged = () => [mate('distance', discTop, profBottom, { offset: 5, limitMin: 0, limitMax: 10 })];
  const gapOf = (ps: DesignPart[]) => limitValue(ranged()[0], ps[0], ps[1])!;
  const at = (y: number, over: Partial<DesignPart> = {}) => parts({ position: { x: 30, y, z: -10 }, ...over });

  it('is free inside the range (gap kept), clamps at both bounds', () => {
    expect(gapOf(solveAssemblyMates(at(4), ranged()).parts)).toBeCloseTo(4, 3);
    expect(gapOf(solveAssemblyMates(at(25), ranged()).parts)).toBeCloseTo(10, 3);
    expect(gapOf(solveAssemblyMates(at(-8), ranged()).parts)).toBeCloseTo(0, 3);
  });

  it('keeps the faces parallel inside the range', () => {
    const solved = solveAssemblyMates(at(4, { rotation: { x: 12, y: 0, z: 0 } }), ranged()).parts;
    const n = toV((liveFeature(solved[1], profBottom) as Extract<MateFeature, { kind: 'planar-face' }>).normal);
    expect(Math.abs(n.y)).toBeCloseTo(1, 4);
  });

  it('DOF: the gap is free inside the range and removed on a bound', () => {
    expect(partDof(solveAssemblyMates(at(4), ranged()).parts, ranged(), 'prof').dof).toBe(4);
    expect(partDof(solveAssemblyMates(at(25), ranged()).parts, ranged(), 'prof').dof).toBe(3);
  });

  it('dragging stays within the range', () => {
    let ps = solveAssemblyMates(at(4), ranged()).parts;
    for (const dy of [3, 3, 3, 3, -20, 2]) {
      const d = constrainDrag(ps, ranged(), 'prof', new THREE.Vector3(1, dy, 0));
      ps = ps.map((p) => (p.id === 'prof' ? { ...p, position: { x: p.position.x + d.x, y: p.position.y + d.y, z: p.position.z + d.z } } : p));
      ps = solveAssemblyMates(ps, ranged()).parts;
      const g = gapOf(ps);
      expect(g).toBeGreaterThanOrEqual(-1e-6);
      expect(g).toBeLessThanOrEqual(10 + 1e-6);
    }
  });

  it('concentric bolt in a hole: axes coincide, axial travel clamps to its limits', () => {
    const hole = axis('hole', [20, 0, 20], [0, 1, 0], 4.5);
    const bolt = axis('bolt', [0, 0, 0], [0, 1, 0], 4);
    const ms = [mate('concentric', hole, bolt, { limitMin: 0, limitMax: 10 })];
    const ax = (ps: DesignPart[]) => limitValue(ms[0], ps[0], ps[1])!;
    const s1 = solveAssemblyMates(parts({ position: { x: 3, y: 4, z: -7 } }), ms).parts;
    const b = liveFeature(s1[1], bolt) as Extract<MateFeature, { kind: 'hole-axis' }>;
    expect(b.center.x).toBeCloseTo(20, 4);
    expect(b.center.z).toBeCloseTo(20, 4);
    expect(ax(s1)).toBeCloseTo(4, 3); // inside the range: kept
    expect(ax(solveAssemblyMates(parts({ position: { x: 3, y: 30, z: -7 } }), ms).parts)).toBeCloseTo(10, 3);
    expect(ax(solveAssemblyMates(parts({ position: { x: 3, y: -9, z: -7 } }), ms).parts)).toBeCloseTo(0, 3);
    expect(partDof(s1, ms, 'prof').dof).toBe(2); // slide + spin
  });
});

describe('whole-face grouping on boolean meshes', () => {
  const ev = () => { const e = new Evaluator(); e.attributes = ['position', 'normal']; e.useGroups = false; return e; };

  it('a 64-segment cylinder is one cylindrical face with the right axis and radius', () => {
    const g = new THREE.CylinderGeometry(2, 2, 3, 64).toNonIndexed(); // scene cm: Ø40 mm × 30 mm
    const side = (() => { const n = g.getAttribute('normal'); for (let i = 0; i < n.count; i += 3) if (Math.abs(n.getY(i)) < 0.1) return i / 3; return 0; })();
    const f = detectMeshFeature(g, side, 'p', 10)!;
    expect(f.kind).toBe('hole-axis');
    if (f.kind !== 'hole-axis') return;
    expect(Math.abs(f.axis.y)).toBeCloseTo(1, 4);
    expect(f.radius).toBeCloseTo(20, 1);
    expect(Math.hypot(f.center.x, f.center.z)).toBeLessThan(0.05);
    const reg = featureRegion(g, f, side, 10)!;
    expect(reg.fill.length / 9).toBe(128); // every side triangle, not a wedge
  });

  it('the top of a disc cut by a boolean (T-junctions) highlights as one planar face', () => {
    const disc = new THREE.CylinderGeometry(25, 25, 10, 64).toNonIndexed();
    const box = new THREE.BoxGeometry(8, 20, 8).translate(15, 0, 0).toNonIndexed();
    const g = (ev().evaluate(new Brush(disc), new Brush(box), SUBTRACTION) as Brush).geometry;
    const n = g.getAttribute('normal'), p = g.getAttribute('position');
    let seed = -1;
    for (let i = 0; i < n.count; i += 3) if (n.getY(i) > 0.99 && p.getY(i) > 4.9) { seed = i / 3; break; }
    const f = detectMeshFeature(g, seed, 'p', 1)!;
    expect(f.kind).toBe('planar-face');
    const reg = featureRegion(g, f, seed, 1)!;
    let area = 0;
    for (let i = 0; i < reg.fill.length; i += 9) {
      const a = new THREE.Vector3(reg.fill[i], reg.fill[i + 1], reg.fill[i + 2]);
      const b = new THREE.Vector3(reg.fill[i + 3], reg.fill[i + 4], reg.fill[i + 5]);
      const c = new THREE.Vector3(reg.fill[i + 6], reg.fill[i + 7], reg.fill[i + 8]);
      area += b.sub(a).cross(c.sub(a)).length() / 2;
    }
    const polyDisc = 0.5 * 64 * 25 * 25 * Math.sin((2 * Math.PI) / 64);
    expect(area / (polyDisc - 64)).toBeCloseTo(1, 3); // the whole top minus the 8 × 8 pocket opening
  });
});

describe('imported part names', () => {
  it('decodes STEP escapes and recovers a name mangled by a wrong decoder', () => {
    expect(decodeStepString("D\\X2\\0130015F\\X0\\li '' A")).toBe("Dİşli ' A");
    expect(decodeStepString('\\X\\E7ark')).toBe('çark');
    const text = "#5=PRODUCT('Input Shaft_Dişli','Input Shaft_Dişli','',(#2));";
    const names = stepProductNames(text);
    expect(names).toContain('Input Shaft_Dişli');
    expect(repairPartName('Input Shaft_Di�li', names)).toBe('Input Shaft_Dişli');
    expect(repairPartName('Input Shaft_DiÅŸli')).toBe('Input Shaft_Dişli'); // UTF-8 read as Windows-1252
    expect(repairPartName('Bolt� M8')).toBe('Bolt M8'); // unrecoverable box removed
  });
});
