/**
 * Freeform cage engine: topology invariants after every operation (closed, manifold,
 * consistently oriented, Euler characteristic), Catmull–Clark vertex / face counts and
 * limit positions, creases, mirror, undo / redo round trip, cage save / reopen, brushes.
 */
import { describe, it, expect } from 'vitest';
import {
  cube, cylinder, sphere, torus, plane, checkTopology, extrudeFaces, insetFaces, loopCut, edgeKey, edgeRing, edgeLoop,
  bevelLoop, bridgeFaces, fillHoles, deleteFaces, mergeVertices, weld, mirror, signedVolume, serializeCage, parseCage,
  fromTriangles, triangulate, faceNormal, type FMesh, type V3,
} from '@/design-studio/freeform/mesh';
import { subdivide, catmullClark, limitPosition } from '@/design-studio/freeform/subdivide';
import { brush, roughness, softWeights, applyTransform, IDENTITY, minWallThickness } from '@/design-studio/freeform/sculpt';
import { startHistory, push, undo, redo } from '@/design-studio/freeform/history';

const solid = (m: FMesh, euler = 2) => {
  const r = checkTopology(m);
  expect(r.closed).toBe(true);
  expect(r.oriented).toBe(true);
  expect(r.degenerateFaces).toBe(0);
  expect(r.unusedVertices).toBe(0);
  expect(r.euler).toBe(euler);
  expect(signedVolume(m)).toBeGreaterThan(0);
};
const near = (a: number, b: number, tol: number) => expect(Math.abs(a - b) / Math.max(Math.abs(b), 1e-9)).toBeLessThan(tol);

describe('Primitives', () => {
  it('cube, cylinder, sphere are closed genus-0 cages; torus has χ = 0; plane is open', () => {
    const c = cube(20);
    solid(c);
    expect([c.v.length, c.f.length]).toEqual([8, 6]);
    near(signedVolume(c), 8000, 1e-9);
    solid(cube(20, 3));
    solid(cylinder(10, 20, 8, 2));
    solid(sphere(10, 12, 6));
    solid(torus(15, 5, 12, 8), 0);
    const p = checkTopology(plane(20, 2));
    expect(p.boundaryEdges).toBe(8);
    expect(faceNormal(plane(20, 1), 0)[1]).toBeCloseTo(1, 9);
  });
});

describe('Modelling operations keep the cage a valid solid', () => {
  it('extrudes a face (V 12, F 10, +volume) and a two-face region', () => {
    const c = cube(20);
    const top = c.f.findIndex((_, i) => faceNormal(c, i)[1] > 0.9);
    const e = extrudeFaces(c, [top], 10);
    solid(e.mesh);
    expect([e.mesh.v.length, e.mesh.f.length]).toEqual([12, 10]);
    near(signedVolume(e.mesh), 8000 + 20 * 20 * 10, 1e-9);
    const c3 = cube(20, 2);
    const ups = c3.f.map((_, i) => i).filter((i) => faceNormal(c3, i)[1] > 0.9).slice(0, 2);
    solid(extrudeFaces(c3, ups, 5).mesh);
  });

  it('insets a face', () => {
    const c = cube(20);
    const r = insetFaces(c, [0], 3);
    solid(r.mesh);
    expect([r.mesh.v.length, r.mesh.f.length]).toEqual([12, 10]);
    near(signedVolume(r.mesh), 8000, 1e-9); // flat inset keeps the volume
  });

  it('loop cut across a cube ring (slide 0.25) and edge loop / ring selection', () => {
    const c = cube(20);
    const k = edgeKey(c.f[0][0], c.f[0][1]);
    expect(edgeRing(c, k).faces).toHaveLength(4);
    const r = loopCut(c, k, 0.25);
    solid(r.mesh);
    expect([r.mesh.v.length, r.mesh.f.length]).toEqual([12, 10]);
    near(signedVolume(r.mesh), 8000, 1e-9);
    // after the cut its vertices form a closed loop of 4 edges
    const loop = edgeLoop(r.mesh, edgeKey(r.verts[0], r.verts[1]));
    expect(loop.closed).toBe(true);
    expect(loop.verts).toHaveLength(4);
  });

  it('bevels a closed edge loop into a chamfer strip', () => {
    const c = cylinder(10, 20, 8, 2);
    const mid = c.v.findIndex((p) => Math.abs(p[1]) < 1e-9);
    const t = c.f.flatMap((f) => f.map((v, i) => [v, f[(i + 1) % f.length]])).find(([a, b]) => a === mid && Math.abs(c.v[b][1]) < 1e-9)!;
    const b = bevelLoop(c, edgeKey(t[0], t[1]), 2)!;
    expect(b).not.toBeNull();
    solid(b);
    expect(b.v.length).toBe(24 - 8 + 16);
    expect(bevelLoop(cube(20), edgeKey(0, 1), 2)).toBeNull(); // cube edges end at valence-3 corners
  });

  it('bridges two faces of separate blocks into one closed body', () => {
    const a = cube(10);
    const b = cube(10);
    const both: FMesh = { v: [...a.v, ...b.v.map((p) => [p[0] + 30, p[1], p[2]] as V3)], f: [...a.f, ...b.f.map((f) => f.map((i) => i + 8))], crease: {} };
    const fa = both.f.findIndex((_, i) => i < 6 && faceNormal(both, i)[0] > 0.9);
    const fb = both.f.findIndex((_, i) => i >= 6 && faceNormal(both, i)[0] < -0.9);
    const r = bridgeFaces(both, fa, fb)!;
    solid(r);
    near(signedVolume(r), 1000 + 1000 + 20 * 100, 1e-9);
  });

  it('delete + fill, merge and weld', () => {
    const open = deleteFaces(cube(20), [0]);
    expect(checkTopology(open).boundaryEdges).toBe(4);
    solid(fillHoles(open));
    const c = cube(20, 2);
    const top = c.f.findIndex((_, i) => faceNormal(c, i)[1] > 0.9);
    const merged = mergeVertices(c, c.f[top]);
    expect(checkTopology(merged).manifold).toBe(true);
    const soup = triangulate(cube(20));
    const w = fromTriangles(soup);
    solid(w);
    expect(w.f).toHaveLength(6); // coplanar triangles joined back into quads
    expect(weld(c).v.length).toBe(c.v.length);
  });
});

describe('Subdivision', () => {
  it('Catmull–Clark on a cube: 26 / 98 / 386 vertices, 24 / 96 / 384 quads, closed', () => {
    const c = cube(2);
    const counts = [1, 2, 3].map((l) => { const s = subdivide(c, l); solid(s); return [s.v.length, s.f.length]; });
    expect(counts).toEqual([[26, 24], [98, 96], [386, 384]]);
  });

  it('limit position of a smooth vertex matches deep subdivision', () => {
    const s1 = catmullClark(cube(2));
    const lim = limitPosition(s1, 0); // original corner, valence 3
    const deep = subdivide(s1, 5).v[0]; // vertex points keep their index at every level
    for (let i = 0; i < 3; i++) expect(deep[i]).toBeCloseTo(lim[i], 3);
    // the cube corner shrinks towards the centre but stays inside the cage
    expect(Math.abs(lim[0])).toBeLessThan(1);
    expect(Math.abs(lim[0])).toBeGreaterThan(0.4);
  });

  it('fully creased edges keep the cube sharp; a crease fades with its weight', () => {
    const c = cube(2);
    for (const f of c.f) for (let i = 0; i < 4; i++) c.crease[edgeKey(f[i], f[(i + 1) % 4])] = 5;
    const s = subdivide(c, 2);
    solid(s);
    near(signedVolume(s), 8, 1e-9);
    const soft = signedVolume(subdivide(cube(2), 2));
    expect(soft).toBeLessThan(8 * 0.8);
  });
});

describe('Mirror, history, cage file, brushes', () => {
  it('mirror X welds on the plane and doubles the half', () => {
    const half = cube(20);
    half.v = half.v.map((p) => [p[0] + 10, p[1], p[2]] as V3); // x 0…20
    const m = mirror(half, 0);
    solid(m);
    expect(m.v.length).toBe(12);
    near(signedVolume(m), 16000, 1e-9);
  });

  it('undo / redo round trip restores every state', () => {
    let h = startHistory(cube(20));
    const a = extrudeFaces(h.present, [0], 5).mesh;
    h = push(h, a);
    const b = insetFaces(h.present, [0], 2).mesh;
    h = push(h, b);
    h = undo(undo(h));
    expect(h.present).toEqual(cube(20));
    h = redo(h);
    expect(h.present).toEqual(a);
    h = redo(h);
    expect(h.present).toEqual(b);
    expect(redo(h)).toBe(h);
  });

  it('saves and reopens the cage with creases, subdivision level and mirror axes', () => {
    const c = cube(20);
    c.crease[edgeKey(0, 1)] = 2;
    const back = parseCage(serializeCage(c, 2, [0]))!;
    expect(back.mesh).toEqual(c);
    expect(back.subdiv).toBe(2);
    expect(back.mirror).toEqual([0]);
    expect(parseCage('{"kind":"other"}')).toBeNull();
  });

  it('brushes: smooth lowers roughness, draw pushes out, symmetry mirrors the dab', () => {
    const s = subdivide(cube(20, 2), 1);
    const noisy = { ...s, v: s.v.map((p, i) => [p[0] + ((i * 7919) % 5) * 0.2, p[1], p[2]] as V3) };
    const smoothed = { ...noisy, v: brush(noisy, { kind: 'smooth', centre: [0, 0, 0], radius: 100, strength: 0.8 }) };
    expect(roughness(smoothed)).toBeLessThan(roughness(noisy));
    const sp = sphere(10, 16, 8);
    const drawn = brush(sp, { kind: 'draw', centre: [10, 0, 0], radius: 6, strength: 1, symmetry: [0] });
    const right = drawn.reduce((m, p) => Math.max(m, p[0]), -Infinity), left = drawn.reduce((m, p) => Math.min(m, p[0]), Infinity);
    expect(right).toBeGreaterThan(10);
    expect(right).toBeCloseTo(-left, 6);
    const grabbed = brush(sp, { kind: 'grab', centre: [0, 10, 0], radius: 4, strength: 1, drag: [0, 5, 0] });
    expect(grabbed[0][1]).toBeCloseTo(15, 6); // the pole follows the drag fully
  });

  it('proportional editing: weights fall off with distance', () => {
    const c = cube(20, 4);
    const w = softWeights(c, [0], 15);
    expect(w[0]).toBe(1);
    const moved = applyTransform(c.v, w, [0, 0, 0], IDENTITY, [0, 10, 0]);
    const far = c.v.findIndex((p) => p.every((x, i) => Math.abs(x - -c.v[0][i]) < 1e-9));
    expect(moved[far]).toEqual(c.v[far]);
    expect(minWallThickness(cube(20))).toBeCloseTo(20, 3);
    // a subdivided (non-planar) surface must not measure its own facets as a wall
    const sub = subdivide(cylinder(10, 20, 8, 1), 2);
    expect(minWallThickness(sub)).toBeGreaterThan(5);
  });
});
