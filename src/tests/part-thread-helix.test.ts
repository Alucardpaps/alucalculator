/**
 * Profiled / tapered helix and taper pipe threads in Part Studio.
 * A meridional section swept along a helix sweeps volume A·∫r_c dθ (Pappus for a screw
 * motion: the axial travel lies in the section plane), so with r_c = R0 + z·tanα and
 * z = Pθ/2π: V = A·(R0·Θ + tanα·P·Θ²/4π). NPT ½″ values from ASME B1.20.1
 * (14 TPI, E0 = 0.75843″, L2 = 0.5337″, 1:16 taper).
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { regenerate, volumeOf, ORIGIN_PLANES, type Feature, type PartDoc, type PlaneFrame, type SketchFeature } from '@/cad/part/features';
import { emptySketch, addPoint, addLine, addCircle, type Sketch } from '@/cad/part/sketch';
import { conformTJunctions } from '@/cad/part/advancedFeatures';
import { helixSectionSolid, threadSection, THREAD_FORMS, pipeThreadPreset, PIPE_TAPER_DEG } from '@/cad/part/threadFeatures';

function polySketch(pts: [number, number][]): Sketch {
  let s = emptySketch('sk', 'sk');
  const ids: string[] = [];
  for (const [x, y] of pts) { const r = addPoint(s, x, y); s = r.sketch; ids.push(r.id); }
  for (let i = 0; i < ids.length; i++) s = addLine(s, ids[i], ids[(i + 1) % ids.length]).sketch;
  return s;
}
const sketchF = (id: string, plane: PlaneFrame, sketch: Sketch): SketchFeature => ({ id, type: 'sketch', name: id, plane, planeLabel: id, sketch, visible: false });
const near = (v: number, ref: number, tol: number) => expect(Math.abs(v - ref) / Math.abs(ref)).toBeLessThan(tol);

function closedManifold(g: THREE.BufferGeometry, conform = false): boolean {
  const src = g.index ? g.toNonIndexed() : g;
  const c = conform ? conformTJunctions(src, 1e-4) : src;
  const p = c.getAttribute('position');
  const k = (i: number) => `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
  const count = new Map<string, number>();
  for (let i = 0; i < p.count; i += 3) {
    const v = [k(i), k(i + 1), k(i + 2)];
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    for (let j = 0; j < 3; j++) { const e = `${v[j]}|${v[(j + 1) % 3]}`; count.set(e, (count.get(e) || 0) + 1); }
  }
  for (const [e, n] of count) { const [a, b] = e.split('|'); if (n !== 1 || count.get(`${b}|${a}`) !== 1) return false; }
  return true;
}

/**
 * Closure residual |Σ nᵢAᵢ| / ΣAᵢ: zero for any closed surface (T-junctions and float noise
 * included), while a real slit or hole leaves its own area behind. Used for CSG results on
 * dense helical surfaces, where exact edge matching is defeated by float32 intersections.
 */
function closureResidual(g: THREE.BufferGeometry): number {
  const p = g.getAttribute('position');
  const sum = new THREE.Vector3();
  let area = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).multiplyScalar(0.5);
    sum.add(n);
    area += n.length();
  }
  return sum.length() / area;
}

const coil = (over: Partial<Extract<Feature, { type: 'coil' }>>): Feature => ({
  id: 'cl', type: 'coil', name: 'cl', mode: 'helix', radius: 10, pitch: 2.5, turns: 6, wireDiameter: 1, taperDeg: 0, leftHand: false,
  plane: ORIGIN_PLANES.XZ, planeLabel: 'XZ', center: { x: 0, y: 0 }, operation: 'new', ...over,
});

describe('Profiled helix sweep', () => {
  it('sweeps a section with the given pitch and taper (screw-motion Pappus volume, end radius)', () => {
    const sq = [{ x: -0.5, y: -0.5 }, { x: 0.5, y: -0.5 }, { x: 0.5, y: 0.5 }, { x: -0.5, y: 0.5 }];
    const P = 4, turns = 3, R0 = 10, taper = 5;
    const g = helixSectionSolid(sq, { radius: R0, pitch: P, turns, taperDeg: taper, leftHand: false })!;
    expect(closedManifold(g)).toBe(true);
    const Th = turns * 2 * Math.PI, tanA = Math.tan((taper * Math.PI) / 180);
    near(volumeOf(g), 1 * (R0 * Th + (tanA * P * Th * Th) / (4 * Math.PI)), 0.002);
    g.computeBoundingBox();
    expect(g.boundingBox!.min.z).toBeCloseTo(-0.5, 6);
    expect(g.boundingBox!.max.z).toBeCloseTo(turns * P + 0.5, 6); // pitch × turns
    // last section sits at radius R0 + L·tanα (taper) on the +X axis (θ = 3 full turns)
    const pos = g.getAttribute('position');
    let maxX = -Infinity;
    for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getY(i)) < 1e-6 && pos.getZ(i) > turns * P - 0.6) maxX = Math.max(maxX, pos.getX(i));
    expect(maxX).toBeCloseTo(R0 + turns * P * tanA + 0.5, 5);
  });

  it('cuts an ISO 60° thread groove into a rod and stays watertight', () => {
    let s = emptySketch('c', 'c');
    s = addCircle(s, { x: 0, y: 0 }, 10).sketch;
    const doc: PartDoc = { name: 't', features: [
      sketchF('s1', ORIGIN_PLANES.XZ, s),
      { id: 'e1', type: 'extrude', name: 'e1', sketchId: 's1', regionKeys: [], distance: 30, direction: 'normal', operation: 'new' },
      coil({ profile: 'iso60', operation: 'cut', turns: 8, center: { x: 0, y: 0 } }),
    ] };
    const r = regenerate(doc);
    expect(r.errors.cl).toBeUndefined();
    expect(closedManifold(r.tools.cl)).toBe(true);
    expect(closureResidual(r.bodies[0].geometry)).toBeLessThan(1e-5);
    // groove section area × centroid path ≈ removed volume (± the part of the groove outside Ø20)
    const sec = threadSection(THREAD_FORMS.iso60, 2.5, 'groove');
    // ISO 68-1: depth 0.61343 P below the crest line, flanks at 30° to the radial direction
    expect(Math.min(...sec.map((q) => q.x))).toBeCloseTo(-0.61343 * 2.5, 9);
    const [root, flank] = [sec[1], sec[2]];
    expect((flank.y - root.y) / (flank.x - root.x)).toBeCloseTo(Math.tan(Math.PI / 6), 9);
    const removed = Math.PI * 100 * 30 - volumeOf(r.bodies[0].geometry);
    expect(removed).toBeGreaterThan(0);
    expect(r.threads.cl.std).toBe('ISO 68-1');
  }, 30000);

  it('sweeps a closed sketch profile as a boss', () => {
    const doc: PartDoc = { name: 't', features: [
      sketchF('p', ORIGIN_PLANES.XY, polySketch([[9, -0.5], [11, -0.5], [11, 0.5], [9, 0.5]])),
      coil({ profile: 'sketch', profileSketchId: 'p', pitch: 3, turns: 2 }),
    ] };
    const r = regenerate(doc);
    expect(r.errors.cl).toBeUndefined();
    near(volumeOf(r.bodies[0].geometry), 2 * 1 * 10 * 2 * 2 * Math.PI, 0.003);
  });

  it('rejects a section taller than the pitch', () => {
    const doc: PartDoc = { name: 't', features: [
      sketchF('p', ORIGIN_PLANES.XY, polySketch([[9, -2], [11, -2], [11, 2], [9, 2]])),
      coil({ profile: 'sketch', profileSketchId: 'p', pitch: 3, turns: 2 }),
    ] };
    expect(regenerate(doc).errors.cl).toBe('coil-pitch');
  });
});

describe('Taper pipe threads', () => {
  it('NPT ½″: 14 TPI, 1:16 taper, ASME B1.20.1 small-end and length', () => {
    const p = pipeThreadPreset('npt', '1/2')!;
    expect(p.size.tpi).toBe(14);
    expect(p.pitch).toBeCloseTo(25.4 / 14, 9);
    expect(PIPE_TAPER_DEG).toBeCloseTo(1 + 47 / 60 + 24 / 3600, 3); // 1°47′24″
    expect(2 * p.radius).toBeCloseTo(0.75843 * 25.4 + 0.8 * (25.4 / 14), 6); // major Ø at the small end
    expect(p.length).toBeCloseTo(0.5337 * 25.4, 6); // L2
    expect(p.turns).toBeCloseTo(0.5337 * 14, 6);
  });

  it('cuts a ½″ NPT end on a 0.840″ pipe: crests lie on the 1:16 major cone', () => {
    let s = emptySketch('c', 'c');
    s = addCircle(s, { x: 0, y: 0 }, (0.84 * 25.4) / 2).sketch;
    const doc: PartDoc = { name: 'npt', features: [
      sketchF('s1', ORIGIN_PLANES.XZ, s),
      { id: 'e1', type: 'extrude', name: 'e1', sketchId: 's1', regionKeys: [], distance: 30, direction: 'normal', operation: 'new' },
      coil({ profile: 'npt', pipeStd: 'npt', pipeSize: '1/2', operation: 'cut' }),
    ] };
    const r = regenerate(doc);
    expect(r.errors.cl).toBeUndefined();
    expect(r.threads.cl.std).toBe('ASME B1.20.1');
    expect(r.threads.cl.taperDeg).toBeCloseTo(PIPE_TAPER_DEG, 9);
    const p = pipeThreadPreset('npt', '1/2')!;
    const g = r.bodies[0].geometry;
    const pos = g.getAttribute('position');
    const tanA = Math.tan((PIPE_TAPER_DEG * Math.PI) / 180);
    let worst = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < 0 || y > p.length - 0.5) continue;
      const rr = Math.hypot(pos.getX(i), pos.getZ(i));
      worst = Math.max(worst, rr - (p.radius + y * tanA));
    }
    expect(worst).toBeLessThan(0.02); // nothing stands proud of the major cone in the threaded length
    expect(closureResidual(g)).toBeLessThan(1e-5);
  }, 30000); // dense helical boolean: allow for a loaded CI box

  it('BSPT ½″: 14 TPI, 55° form, ISO 7-1 gauge diameter', () => {
    const p = pipeThreadPreset('bspt', '1/2')!;
    expect(p.size.tpi).toBe(14);
    expect(2 * p.radius + 8.2 / 16).toBeCloseTo(20.955, 6);
    expect(THREAD_FORMS.bspt.angle).toBe(55);
  });
});
