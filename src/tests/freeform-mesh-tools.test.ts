import { describe, expect, it } from 'vitest';
import { checkTopology, cube, plane, signedVolume } from '@/design-studio/freeform/mesh';
import {
  arrayMesh, duplicateFaces, flipFaces, growFaces, linkedFaces, pokeFaces, smoothVerts, solidify, spinProfile, subdivideFaces,
} from '@/design-studio/freeform/meshTools';

const closed = (m: Parameters<typeof checkTopology>[0]) => {
  const r = checkTopology(m);
  expect(r.manifold).toBe(true);
  expect(r.closed).toBe(true);
  expect(r.oriented).toBe(true);
  expect(r.euler).toBe(2);
};

describe('freeform Blender-style mesh tools', () => {
  it('subdivide keeps a closed cube closed and its volume', () => {
    const c = cube(20);
    const all = subdivideFaces(c);
    closed(all.mesh);
    expect(all.mesh.f.length).toBe(24);
    expect(signedVolume(all.mesh)).toBeCloseTo(signedVolume(c), 6);
    // one face only: neighbours get the midpoints, still watertight
    const one = subdivideFaces(c, [0]);
    closed(one.mesh);
    expect(one.faces.length).toBe(4);
  });

  it('poke, flip and smooth keep the topology', () => {
    const c = cube(20);
    closed(pokeFaces(c, [0, 1]));
    const f = flipFaces(c);
    expect(signedVolume(f)).toBeCloseTo(-signedVolume(c), 6);
    const s = smoothVerts(subdivideFaces(c).mesh, null, 0.5, 2);
    closed(s);
    // smoothing shrinks a cube towards a sphere
    expect(Math.abs(signedVolume(s))).toBeLessThan(Math.abs(signedVolume(c)));
  });

  it('selection helpers: linked covers the whole cube, grow / shrink are inverse on the inside', () => {
    const c = subdivideFaces(cube(20)).mesh;
    expect(linkedFaces(c, [0]).length).toBe(c.f.length);
    const g = growFaces(c, [0], 1);
    expect(g.length).toBeGreaterThan(1);
    expect(growFaces(c, g, -1)).toContain(0);
  });

  it('duplicate adds separate faces with their own vertices', () => {
    const c = cube(20);
    const d = duplicateFaces(c, [0, 1], [0, 0, 30]);
    expect(d.mesh.f.length).toBe(8);
    expect(d.faces).toEqual([6, 7]);
    expect(d.mesh.v.length).toBeGreaterThan(c.v.length);
  });

  it('solidify turns an open plane into a closed slab of the given thickness', () => {
    const p = plane(20, 2);
    const s = solidify(p, 3);
    closed(s);
    expect(Math.abs(signedVolume(s))).toBeCloseTo(20 * 20 * 3, 3);
  });

  it('array welds touching cubes into one closed bar', () => {
    const a = arrayMesh(cube(20), 3, [20, 0, 0]);
    closed(a);
    expect(Math.abs(signedVolume(a))).toBeCloseTo(3 * 20 ** 3, 3);
  });

  it('spin of an open profile around Y gives a closed body of revolution', () => {
    // half-disc profile from pole to pole: a sphere-like solid
    const prof: [number, number, number][] = [[0, 10, 0], [7, 7, 0], [10, 0, 0], [7, -7, 0], [0, -10, 0]];
    const m = spinProfile(prof, 1, 360, 16);
    const r = checkTopology(m);
    expect(r.manifold).toBe(true);
    expect(r.closed).toBe(true);
  });
});
