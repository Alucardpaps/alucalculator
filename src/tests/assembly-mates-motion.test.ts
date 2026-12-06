/**
 * Assembly mates on picked geometry + motion mates. Covers face / cylinder picking on raw
 * meshes, local-frame features that follow their part, joint solving of several mates on one
 * part, and the hinge / slider / screw / gear / rack-pinion / width / lock / angle mates.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import type { DesignPart } from '@/design-studio/designStore';
import type { MateConstraint, MateFeature, HoleAxisFeature, PlanarFaceFeature } from '@/design-studio/assembly/mateTypes';
import { solveAssemblyMates, prepareMate } from '@/design-studio/assembly/mateSolver';
import { detectMeshFeature, liveFeature, partDirToWorld, partQuat, twistAngle, toV, atHoleRim } from '@/design-studio/assembly/mateGeometry';
import { localToWorld } from '@/design-studio/assembly/featureExtractor';

const part = (id: string, over: Partial<DesignPart> = {}): DesignPart => ({
  id, name: id, kind: 'imported' as DesignPart['kind'], color: '#888888', visible: true, locked: false, parentId: null,
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, params: {},
  ...over,
} as DesignPart);

const face = (id: string, o: [number, number, number], n: [number, number, number]): PlanarFaceFeature =>
  ({ kind: 'planar-face', id, name: id, origin: { x: o[0], y: o[1], z: o[2] }, normal: { x: n[0], y: n[1], z: n[2] }, frame: 'local' });
const axis = (id: string, c: [number, number, number], a: [number, number, number], r = 5): HoleAxisFeature =>
  ({ kind: 'hole-axis', id, name: id, center: { x: c[0], y: c[1], z: c[2] }, axis: { x: a[0], y: a[1], z: a[2] }, radius: r, depth: 20, frame: 'local' });

const mate = (kind: MateConstraint['kind'], a: string, fa: MateFeature, b: string, fb: MateFeature, extra: Partial<MateConstraint> = {}): MateConstraint =>
  ({ id: `${kind}-${a}-${b}-${fa.id}`, kind, partAId: a, featureA: fa, partBId: b, featureB: fb, active: true, ...extra });

const solve = (parts: DesignPart[], mates: MateConstraint[]) => {
  const prepared = mates.map((m) => prepareMate(m, parts));
  const r = solveAssemblyMates(parts, prepared);
  return { ...r, mates: prepared, get: (id: string) => r.parts.find((p) => p.id === id)! };
};

const W = (p: DesignPart, f: MateFeature) => liveFeature(p, f);
const vec = (p: { x: number; y: number; z: number }) => toV(p);

describe('Picking faces and cylinders on any mesh', () => {
  it('classifies a box face as a planar face (mm, part-local)', () => {
    const g = new THREE.BoxGeometry(5, 4, 3); // cm
    // find a triangle on the +y face
    const pos = g.getAttribute('position');
    const idx = g.getIndex()!;
    let tri = -1;
    for (let t = 0; t < idx.count / 3; t++) {
      if ([0, 1, 2].every((k) => Math.abs(pos.getY(idx.getX(3 * t + k)) - 2) < 1e-6)) { tri = t; break; }
    }
    const f = detectMeshFeature(g, tri, 'box') as PlanarFaceFeature;
    expect(f.kind).toBe('planar-face');
    expect(f.normal.y).toBeCloseTo(1, 6);
    expect(f.origin.y).toBeCloseTo(20, 4);
    expect(f.frame).toBe('local');
  });

  it('classifies a cylinder side as an axis with the fitted radius', () => {
    const g = new THREE.CylinderGeometry(1.2, 1.2, 4, 48, 1, false); // Ø24 mm, axis Y
    const f = detectMeshFeature(g, 3, 'cyl') as HoleAxisFeature; // first triangles are on the side wall
    expect(f.kind).toBe('hole-axis');
    expect(Math.abs(f.axis.y)).toBeCloseTo(1, 4);
    expect(f.radius).toBeCloseTo(12, 1);
    expect(Math.hypot(f.center.x, f.center.z)).toBeLessThan(0.05);
  });
});

describe('Euler convention', () => {
  it('localToWorld matches the renderer for compound rotations', () => {
    const p = part('p', { rotation: { x: 30, y: 40, z: 50 }, position: { x: 1, y: 2, z: 3 } });
    const w = localToWorld({ x: 10, y: 0, z: 0 }, p);
    const ref = new THREE.Vector3(10, 0, 0).applyEuler(new THREE.Euler(30 * Math.PI / 180, 40 * Math.PI / 180, 50 * Math.PI / 180, 'XYZ')).add(new THREE.Vector3(1, 2, 3));
    expect(w.x).toBeCloseTo(ref.x, 6); expect(w.y).toBeCloseTo(ref.y, 6); expect(w.z).toBeCloseTo(ref.z, 6);
  });
});

describe('Standard mates on picked features', () => {
  const base = () => part('A', { locked: true });

  it('coincident: picked faces end up opposed and flush even from a compound rotation', () => {
    const fa = face('top', [0, 10, 0], [0, 1, 0]);
    const fb = face('bottom', [0, -5, 0], [0, -1, 0]);
    const { get } = solve([base(), part('B', { position: { x: 40, y: 70, z: -20 }, rotation: { x: 33, y: 21, z: 58 } })], [mate('coincident', 'A', fa, 'B', fb)]);
    const A = get('A'), B = get('B');
    const wa = W(A, fa) as PlanarFaceFeature, wb = W(B, fb) as PlanarFaceFeature;
    expect(vec(wa.normal).dot(vec(wb.normal))).toBeCloseTo(-1, 6);
    expect(vec(wa.normal).dot(vec(wb.origin).sub(vec(wa.origin)))).toBeCloseTo(0, 4);
  });

  it('concentric + coincident on the same pair are both satisfied (joint solve)', () => {
    const hole = axis('hole', [20, 0, 0], [0, 1, 0], 6);
    const top = face('top', [0, 10, 0], [0, 1, 0]);
    const pin = axis('pin', [0, 0, 0], [0, 0, 1], 6);
    const head = face('head', [0, 0, -15], [0, 0, -1]);
    const r = solve(
      [base(), part('B', { position: { x: -50, y: 30, z: 80 }, rotation: { x: 10, y: 75, z: -20 } })],
      [mate('concentric', 'A', hole, 'B', pin), mate('coincident', 'A', top, 'B', head)],
    );
    const A = r.get('A'), B = r.get('B');
    const h = W(A, hole) as HoleAxisFeature, p = W(B, pin) as HoleAxisFeature;
    const d = vec(p.center).sub(vec(h.center));
    expect(d.clone().addScaledVector(vec(h.axis), -d.dot(vec(h.axis))).length()).toBeLessThan(0.01);
    expect(Math.abs(vec(h.axis).dot(vec(p.axis)))).toBeCloseTo(1, 6);
    const t = W(A, top) as PlanarFaceFeature, hd = W(B, head) as PlanarFaceFeature;
    expect(vec(t.normal).dot(vec(hd.origin).sub(vec(t.origin)))).toBeCloseTo(0, 3);
    expect(r.result.overconstrainedMates).toHaveLength(0);
  });

  it('angle: holds 30° between two face normals', () => {
    const fa = face('a', [0, 0, 0], [0, 1, 0]);
    const fb = face('b', [0, 0, 0], [1, 0, 0]);
    const { get } = solve([base(), part('B', { position: { x: 30, y: 0, z: 0 } })], [mate('angle', 'A', fa, 'B', fb, { angle: 30 })]);
    const n1 = vec((W(get('A'), fa) as PlanarFaceFeature).normal), n2 = vec((W(get('B'), fb) as PlanarFaceFeature).normal);
    expect((Math.acos(n1.dot(n2)) * 180) / Math.PI).toBeCloseTo(30, 3);
  });

  it('width: centres B between two walls of A', () => {
    const w1 = face('w1', [-20, 0, 0], [1, 0, 0]), w2 = face('w2', [20, 0, 0], [-1, 0, 0]);
    const t1 = face('t1', [-5, 0, 0], [-1, 0, 0]), t2 = face('t2', [5, 0, 0], [1, 0, 0]);
    const { get } = solve([base(), part('B', { position: { x: 13, y: 4, z: 0 } })], [mate('width', 'A', w1, 'B', t1, { featureA2: w2, featureB2: t2 })]);
    expect(get('B').position.x).toBeCloseTo(0, 4);
    expect(get('B').position.y).toBeCloseTo(4, 4);
  });

  it('lock: restores the captured relative pose', () => {
    const fa = face('a', [0, 0, 0], [0, 1, 0]);
    const parts = [base(), part('B', { position: { x: 30, y: 5, z: -7 }, rotation: { x: 10, y: 20, z: 30 } })];
    const m = prepareMate(mate('lock', 'A', fa, 'B', fa), parts);
    const moved = [parts[0], { ...parts[1], position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }];
    const B = solveAssemblyMates(moved, [m]).parts.find((p) => p.id === 'B')!;
    expect(B.position.x).toBeCloseTo(30, 4); expect(B.position.z).toBeCloseTo(-7, 4);
    expect(partQuat(B).angleTo(partQuat(parts[1]))).toBeLessThan(1e-4);
  });

  it('reports conflicting mates as over-constrained', () => {
    const fa = face('a', [0, 0, 0], [0, 1, 0]), fb = face('b', [0, 0, 0], [0, -1, 0]);
    const r = solve([base(), part('B', { position: { x: 0, y: 50, z: 0 } })], [
      mate('distance', 'A', fa, 'B', fb, { offset: 10 }),
      { ...mate('distance', 'A', fa, 'B', fb, { offset: 20 }), id: 'second' },
    ]);
    expect(r.result.overconstrainedMates.length).toBeGreaterThan(0);
  });
});

describe('Mechanical (motion) mates', () => {
  const ground = () => part('G', { locked: true });

  it('hinge: coaxial, axially fixed and driven to 90°', () => {
    const ga = axis('pivot', [0, 0, 0], [0, 0, 1], 5);
    const ba = axis('bore', [0, 0, 0], [0, 0, 1], 5);
    const parts = [ground(), part('B', { position: { x: 3, y: -2, z: 9 } })];
    const m = prepareMate(mate('hinge', 'G', ga, 'B', ba), parts);
    const r0 = solveAssemblyMates(parts, [m]).parts;
    const r90 = solveAssemblyMates(r0, [{ ...m, drive: 90 }]).parts;
    const B0 = r0.find((p) => p.id === 'B')!, B90 = r90.find((p) => p.id === 'B')!;
    expect(B90.position.x).toBeCloseTo(0, 4); expect(B90.position.y).toBeCloseTo(0, 4); expect(B90.position.z).toBeCloseTo(0, 4);
    const a0 = partDirToWorld(B0, { x: 1, y: 0, z: 0 }), a90 = partDirToWorld(B90, { x: 1, y: 0, z: 0 });
    expect(Math.abs((twistAngle(new THREE.Vector3(0, 0, 1), a0, a90) * 180) / Math.PI)).toBeCloseTo(90, 3);
  });

  it('slider: travels along the axis without turning', () => {
    const ga = axis('rail', [0, 0, 0], [1, 0, 0], 4);
    const ba = axis('bush', [0, 0, 0], [1, 0, 0], 4);
    const parts = [ground(), part('B', { position: { x: 5, y: 1, z: 1 } })];
    const m = prepareMate(mate('slider', 'G', ga, 'B', ba), parts);
    const B = solveAssemblyMates(parts, [{ ...m, drive: 25 }]).parts.find((p) => p.id === 'B')!;
    expect(B.position.x).toBeCloseTo(25, 4); expect(B.position.y).toBeCloseTo(0, 4);
    expect(partQuat(B).angleTo(new THREE.Quaternion())).toBeLessThan(1e-4);
  });

  it('screw: one turn advances by the lead', () => {
    const ga = axis('nut', [0, 0, 0], [0, 1, 0], 5);
    const ba = axis('spindle', [0, 0, 0], [0, 1, 0], 5);
    const parts = [ground(), part('B')];
    const m = prepareMate(mate('screw', 'G', ga, 'B', ba, { pitch: 2 }), parts);
    const B = solveAssemblyMates(parts, [{ ...m, drive: 360 }]).parts.find((p) => p.id === 'B')!;
    expect(B.position.y).toBeCloseTo(2, 4);
  });

  it('gear: driving the pinion 90° turns the wheel −45° for rA/rB = 1/2', () => {
    const parts = [ground(), part('P', { position: { x: 0, y: 0, z: 0 } }), part('W', { position: { x: 30, y: 0, z: 0 } })];
    const gP = axis('gp', [0, 0, 0], [0, 0, 1], 10), gW = axis('gw', [30, 0, 0], [0, 0, 1], 20);
    const pa = axis('pa', [0, 0, 0], [0, 0, 1], 10), wa = axis('wa', [0, 0, 0], [0, 0, 1], 20);
    const hingeP = prepareMate(mate('hinge', 'G', gP, 'P', pa), parts);
    const hingeW = prepareMate(mate('hinge', 'G', gW, 'W', wa), parts);
    const gear = prepareMate(mate('gear', 'P', pa, 'W', wa), parts);
    expect(gear.ratio).toBeCloseTo(0.5, 6);
    const out = solveAssemblyMates(parts, [{ ...hingeP, drive: 90 }, hingeW, gear]).parts;
    const W2 = out.find((p) => p.id === 'W')!;
    const th = twistAngle(new THREE.Vector3(0, 0, 1), vec(gear.wRefB!), partDirToWorld(W2, gear.refB!));
    expect((th * 180) / Math.PI).toBeCloseTo(-45, 2);
    expect(W2.position.x).toBeCloseTo(30, 4);
  });

  it('rack & pinion: half a turn moves the rack π·r', () => {
    const parts = [ground(), part('P'), part('R', { position: { x: 0, y: -10, z: 0 } })];
    const gP = axis('gp', [0, 0, 0], [0, 0, 1], 10), pa = axis('pa', [0, 0, 0], [0, 0, 1], 10);
    const rail = axis('rail', [0, -10, 0], [1, 0, 0], 2), ra = axis('ra', [0, 0, 0], [1, 0, 0], 2);
    const hinge = prepareMate(mate('hinge', 'G', gP, 'P', pa), parts);
    const slide = prepareMate(mate('slider', 'G', rail, 'R', ra), parts);
    const rack = prepareMate(mate('rack-pinion', 'P', pa, 'R', ra), parts);
    const out = solveAssemblyMates(parts, [{ ...hinge, drive: 180 }, slide, rack]).parts;
    const R = out.find((p) => p.id === 'R')!;
    expect(Math.abs(R.position.x)).toBeCloseTo(Math.PI * 10, 3);
    expect(R.position.y).toBeCloseTo(-10, 4);
  });
});

describe('Hole-opening snap only for real openings', () => {
  // disc Ø72 with a Ø18 bore, 2 cm thick, axis +Y (scene units = cm)
  const shape = new THREE.Shape().absarc(0, 0, 3.6, 0, Math.PI * 2, false);
  shape.holes.push(new THREE.Path().absarc(0, 0, 0.9, 0, Math.PI * 2, true));
  const g = new THREE.ExtrudeGeometry(shape, { depth: 2, bevelEnabled: false, curveSegments: 48 });
  g.rotateX(-Math.PI / 2); // extrusion along +Y, top face at y = 2
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
  mesh.updateMatrixWorld(true);
  const top = { a: 0, b: 1, c: 2, materialIndex: 0, normal: new THREE.Vector3(0, 1, 0) } as THREE.Face;
  const hole = (r: number): HoleAxisFeature => ({ kind: 'hole-axis', id: 'h', name: 'h', center: { x: 0, y: 10, z: 0 }, axis: { x: 0, y: 1, z: 0 }, radius: r, depth: 20 });

  it('snaps a click next to the bore to the bore', () => {
    expect(atHoleRim(new THREE.Vector3(1.0, 2, 0), top, mesh, hole(9))).toBe(true);
  });
  it('keeps the face when the circle is a pitch circle with material inside', () => {
    expect(atHoleRim(new THREE.Vector3(3.7, 2, 0), top, mesh, hole(36))).toBe(false);
  });
  it('keeps the face for clicks far from the bore', () => {
    expect(atHoleRim(new THREE.Vector3(2.5, 2, 0), top, mesh, hole(9))).toBe(false);
  });
});

describe('Over-constraint detection', () => {
  it('flags a mate between two fixed parts that cannot be met', () => {
    const A = part('A', { grounded: true });
    const B = part('B', { grounded: true, position: { x: 0, y: 50, z: 0 } });
    const r = solve([A, B], [mate('coincident', 'A', face('a', [0, 10, 0], [0, 1, 0]), 'B', face('b', [0, 0, 0], [0, -1, 0]))]);
    expect(r.result.overconstrainedMates).toHaveLength(1);
  });

  it('a second, contradicting distance mate breaks the assembly; a consistent one does not', () => {
    const A = part('A', { grounded: true });
    const B = part('B', { position: { x: 0, y: 40, z: 0 } });
    const top = face('top', [0, 10, 0], [0, 1, 0]);
    const bottom = face('bottom', [0, 0, 0], [0, -1, 0]);
    const first = mate('coincident', 'A', top, 'B', bottom);
    const ok = solve([A, B], [first, mate('parallel', 'A', top, 'B', bottom)]);
    expect(ok.result.overconstrainedMates).toHaveLength(0);
    const bad = solve([A, B], [first, mate('distance', 'A', top, 'B', bottom, { offset: 25 })]);
    expect(bad.result.overconstrainedMates.length).toBeGreaterThan(0);
  });
});
