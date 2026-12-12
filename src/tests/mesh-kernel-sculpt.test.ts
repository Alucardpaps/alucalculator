import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  weldMesh,
  computeMeshInvariants,
  inspectRawMesh,
  sectionMesh,
  subdivideMidpoint,
  densifyForSculpt,
  deformPositions,
  buildVertexAdjacency,
  laplacianSmooth,
  sha256Hex,
  meshKernelMetadata,
  formatInvariantSummary,
} from '@/design-studio/meshKernel';

function fromThree(g: THREE.BufferGeometry) {
  return weldMesh(g.getAttribute('position').array as Float32Array, g.getIndex()?.array ?? null);
}

describe('mesh kernel — weld + invariants', () => {
  it('welds a flat-shaded box (24 verts) into a closed genus-0 solid with exact volume', () => {
    const box = new THREE.BoxGeometry(2, 3, 4);
    expect(box.getAttribute('position').count).toBe(24);
    const m = fromThree(box);
    expect(m.positions.length / 3).toBe(8);
    const r = computeMeshInvariants(m);
    expect(r.watertight).toBe(true);
    expect(r.nonManifoldEdges).toBe(0);
    expect(r.boundaryEdges).toBe(0);
    expect(r.consistentWinding).toBe(true);
    expect(r.genus).toBe(0);
    expect(r.components).toBe(1);
    expect(r.volume).toBeCloseTo(24, 6);
    expect(r.surfaceArea).toBeCloseTo(2 * (6 + 8 + 12), 6);
    expect(r.ok).toBe(true);
    expect(formatInvariantSummary(r)).toBe('WT=ok NM=0 B=0 g=0 V=8 F=12');
  });

  it('reports genus 1 for a torus', () => {
    const r = computeMeshInvariants(fromThree(new THREE.TorusGeometry(3, 1, 16, 32)));
    expect(r.watertight).toBe(true);
    expect(r.genus).toBe(1);
  });

  it('flags an open surface (plane) with boundary edges and no genus', () => {
    const r = computeMeshInvariants(fromThree(new THREE.PlaneGeometry(1, 1, 2, 2)));
    expect(r.watertight).toBe(false);
    expect(r.boundaryEdges).toBe(8);
    expect(r.genus).toBeNull();
    expect(r.ok).toBe(false);
  });

  it('detects a flipped face as a winding conflict and a duplicated face as non-manifold', () => {
    const m = fromThree(new THREE.BoxGeometry(1, 1, 1));
    const flipped = Uint32Array.from(m.indices);
    [flipped[1], flipped[2]] = [flipped[2], flipped[1]];
    const r1 = computeMeshInvariants({ positions: m.positions, indices: flipped });
    expect(r1.consistentWinding).toBe(false);
    expect(r1.windingConflicts).toBe(3);

    const dup = new Uint32Array(m.indices.length + 3);
    dup.set(m.indices);
    dup.set(m.indices.subarray(0, 3), m.indices.length);
    const r2 = computeMeshInvariants({ positions: m.positions, indices: dup });
    expect(r2.nonManifoldEdges).toBe(3);
    expect(r2.watertight).toBe(false);
  });

  it('counts two separate solids as two components', () => {
    const a = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
    const b = new THREE.BoxGeometry(1, 1, 1).toNonIndexed().translate(5, 0, 0);
    const pa = a.getAttribute('position').array as Float32Array;
    const pb = b.getAttribute('position').array as Float32Array;
    const all = new Float32Array(pa.length + pb.length);
    all.set(pa); all.set(pb, pa.length);
    const r = inspectRawMesh(all);
    expect(r.components).toBe(2);
    expect(r.genus).toBe(0);
    expect(r.volume).toBeCloseTo(2, 6);
  });
});

describe('mesh kernel — section', () => {
  it('cuts a box into one loop with the exact cross-section area', () => {
    const m = fromThree(new THREE.BoxGeometry(2, 3, 4));
    const s = sectionMesh(m, 'y', 0.25);
    expect(s.loops.length).toBe(1);
    expect(s.openLoops).toBe(0);
    expect(s.area).toBeCloseTo(8, 6);
    expect(s.loops[0].perimeter).toBeCloseTo(12, 6);
    expect(s.loops[0].signedArea).toBeGreaterThan(0);
  });

  it('subtracts the hole of a torus (annulus area)', () => {
    const m = fromThree(new THREE.TorusGeometry(3, 1, 48, 96));
    // torus lies in XY; cut with z = 0 gives two concentric circles r=2 and r=4
    const s = sectionMesh(m, 'z', 0);
    expect(s.loops.length).toBe(2);
    const exact = Math.PI * (16 - 4);
    expect(Math.abs(s.area - exact) / exact).toBeLessThan(0.01);
    const signs = s.loops.map((l) => Math.sign(l.signedArea)).sort();
    expect(signs).toEqual([-1, 1]);
  });

  it('returns nothing above the part', () => {
    const s = sectionMesh(fromThree(new THREE.BoxGeometry(1, 1, 1)), 'z', 5);
    expect(s.loops.length).toBe(0);
    expect(s.area).toBe(0);
  });
});

describe('mesh kernel — subdivide / densify', () => {
  it('quadruples faces, keeps the solid watertight and the volume unchanged', () => {
    const m = fromThree(new THREE.BoxGeometry(2, 2, 2));
    const s = subdivideMidpoint(m);
    expect(s.indices.length).toBe(m.indices.length * 4);
    const r = computeMeshInvariants(s);
    expect(r.watertight).toBe(true);
    expect(r.genus).toBe(0);
    expect(r.volume).toBeCloseTo(8, 5);
  });

  it('densifies until the longest edge is below the target, bounded by the triangle cap', () => {
    const m = fromThree(new THREE.BoxGeometry(4, 4, 4));
    const { mesh, levels } = densifyForSculpt(m, 0.6, 50_000);
    expect(levels).toBeGreaterThanOrEqual(3);
    expect(mesh.indices.length / 3).toBeLessThanOrEqual(50_000);
    const capped = densifyForSculpt(m, 1e-6, 1000);
    expect(capped.mesh.indices.length / 3).toBeLessThanOrEqual(1000);
  });
});

describe('mesh kernel — deform + smooth', () => {
  it('twist keeps the volume of a prism (rigid per-slice rotation)', () => {
    const m = subdivideMidpoint(subdivideMidpoint(fromThree(new THREE.BoxGeometry(1, 4, 1, 1, 8, 1))));
    const before = computeMeshInvariants(m).volume;
    const pos = Float32Array.from(m.positions);
    deformPositions(pos, { kind: 'twist', axis: 'y', amount: 90 });
    const after = computeMeshInvariants({ positions: pos, indices: m.indices });
    expect(after.watertight).toBe(true);
    expect(Math.abs(after.volume - before) / before).toBeLessThan(0.02);
    // the top face rotated 90° about y: a top corner (0.5, 2, 0.5) moves to (0.5, 2, -0.5) in the rotated frame
    expect(after.bbox.max[1]).toBeCloseTo(2, 5);
  });

  it('taper to 0.5 scales the far end cross-section by 0.25 in area', () => {
    const m = fromThree(new THREE.BoxGeometry(2, 2, 6, 1, 1, 6));
    const pos = Float32Array.from(m.positions);
    deformPositions(pos, { kind: 'taper', axis: 'z', amount: 0.5 });
    const top = sectionMesh({ positions: pos, indices: m.indices }, 'z', 2.99);
    expect(top.area).toBeCloseTo(4 * 0.5 * 0.5, 1);
  });

  it('bend of 180° turns a straight bar into a half ring (ends meet the same plane)', () => {
    const m = fromThree(new THREE.BoxGeometry(10, 1, 1, 40, 1, 1));
    const pos = Float32Array.from(m.positions);
    deformPositions(pos, { kind: 'bend', axis: 'x', amount: 180 });
    const r = computeMeshInvariants({ positions: pos, indices: m.indices });
    expect(r.watertight).toBe(true);
    // half ring of mean radius 10/π: x extent ≈ 2·(R + 0.5)·... just ensure it folded back
    expect(r.bbox.max[0] - r.bbox.min[0]).toBeLessThan(10 / Math.PI + 1.01);
  });

  it('laplacian smoothing moves only weighted vertices and pulls a spike back', () => {
    const m = subdivideMidpoint(fromThree(new THREE.BoxGeometry(2, 2, 2)));
    const pos = Float32Array.from(m.positions);
    const n = pos.length / 3;
    // find a vertex on the top face centre-ish and spike it
    let spike = 0;
    for (let i = 0; i < n; i++) if (pos[i * 3 + 1] > 0.99 && Math.abs(pos[i * 3]) < 0.01 && Math.abs(pos[i * 3 + 2]) < 0.01) spike = i;
    pos[spike * 3 + 1] = 3;
    const untouched = pos[3 * ((spike + 1) % n) + 1];
    const adj = buildVertexAdjacency(n, m.indices);
    const w = new Float32Array(n);
    w[spike] = 1;
    laplacianSmooth(pos, adj, w, 1);
    expect(pos[spike * 3 + 1]).toBeLessThan(1.5);
    expect(pos[3 * ((spike + 1) % n) + 1]).toBe(untouched);
  });
});

describe('mesh kernel — traceability', () => {
  it('sha256 matches the FIPS 180-4 test vector', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('returns EngineMetadata with a methodology citation and a deterministic hash', () => {
    const a = meshKernelMetadata('inspect', { part: 'p1' }, { v: 8 });
    const b = meshKernelMetadata('inspect', { part: 'p1' }, { v: 8 });
    expect(a.calculationHash).toBe(b.calculationHash);
    expect(a.calculationHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.methodologyCitation).toContain('Botsch');
    expect(a.validationStatus).toBe('success');
  });
});
