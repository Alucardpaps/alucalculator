import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { MODULE_REGISTRY } from '@/config/modules';
import { CALCULATOR_REGISTRY_V2 } from '@/calculators/registry-v2';
import { buildStations, hubArcLayout, DESK_DEPTH_M, WALKWAY_M } from '@/design-studio/xr/xrStations';
import { roomLayout } from '@/design-studio/xr/xrMedia';

/**
 * Hub room layout from the REAL data (station registry + roomLayout): floor footprints as oriented
 * rectangles, checked for overlaps, walkways, room bounds, upright devices and devices resting on
 * their bench.
 */

type V = [number, number];
interface Footprint {
  name: string;
  pts: V[];
}

/** Rectangle w × d centred at (x, z), yawed by rotY (three.js convention, +Y up). */
function rect(name: string, x: number, z: number, w: number, d: number, rotY: number): Footprint {
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  const local: V[] = [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [w / 2, d / 2],
    [-w / 2, d / 2],
  ];
  // rotation about +Y: x' = x cos + z sin, z' = −x sin + z cos
  return { name, pts: local.map(([lx, lz]) => [x + lx * c + lz * s, z - lx * s + lz * c]) };
}

function circleBox(name: string, x: number, z: number, r: number): Footprint {
  return rect(name, x, z, 2 * r, 2 * r, 0);
}

function segDist(p: V, a: V, b: V): number {
  const abx = b[0] - a[0];
  const abz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * abx + (p[1] - a[1]) * abz) / (abx * abx + abz * abz || 1)));
  return Math.hypot(p[0] - (a[0] + t * abx), p[1] - (a[1] + t * abz));
}

function overlaps(A: V[], B: V[]): boolean {
  for (const poly of [A, B]) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const n: V = [-(b[1] - a[1]), b[0] - a[0]];
      const proj = (P: V[]) => P.map((p) => p[0] * n[0] + p[1] * n[1]);
      const pa = proj(A);
      const pb = proj(B);
      if (Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa)) return false;
    }
  }
  return true;
}

function gap(A: Footprint, B: Footprint): number {
  if (overlaps(A.pts, B.pts)) return 0;
  let d = Infinity;
  for (const [P, Q] of [
    [A.pts, B.pts],
    [B.pts, A.pts],
  ])
    for (const p of P) for (let i = 0; i < Q.length; i++) d = Math.min(d, segDist(p, Q[i], Q[(i + 1) % Q.length]));
  return d;
}

function hubFootprints(): Footprint[] {
  const L = roomLayout();
  const stations = buildStations(MODULE_REGISTRY as never, CALCULATOR_REGISTRY_V2 as never).filter((s) => s.kind !== 'studio');
  const widths = stations.map((s) => (s.kind === 'drafting' ? 1.3 : 0.9));
  const slots = hubArcLayout(widths);
  const out: Footprint[] = slots.map((p, i) => rect(`desk:${stations[i].id}`, p.x, p.z, widths[i], DESK_DEPTH_M, p.rotY));
  // holo-table incl. its HUD ring (radius × 2.3 / 2) and the floor pad
  out.push(circleBox('holo-table', L.holo.x, L.holo.z, Math.max(L.holo.radius, (L.holo.radius * 2.3) / 2)));
  for (const [i, b] of L.benches.entries()) out.push(rect(`bench:${i}`, b.x, b.z, b.width, 0.7, b.rotY));
  return out;
}

describe('hub layout (real station list)', () => {
  it('has no overlapping furniture and a walkway between every pair', () => {
    const fp = hubFootprints();
    const bad: string[] = [];
    for (let i = 0; i < fp.length; i++)
      for (let j = i + 1; j < fp.length; j++) {
        const g = gap(fp[i], fp[j]);
        if (g < WALKWAY_M - 0.01) bad.push(`${fp[i].name} ↔ ${fp[j].name}: ${g.toFixed(2)} m`);
      }
    expect(bad).toEqual([]);
  });

  it('keeps everything inside the room with clearance to the walls', () => {
    const L = roomLayout();
    for (const f of hubFootprints())
      for (const [x, z] of f.pts) {
        expect(x).toBeGreaterThan(L.minX + 0.3);
        expect(x).toBeLessThan(L.maxX - 0.3);
        expect(z).toBeGreaterThan(L.minZ + 0.3);
        expect(z).toBeLessThan(L.maxZ - 0.3);
      }
  });

  it('leaves the start point free with a walkway to the stations', () => {
    const start = rect('start', 0, 0.9, 0.6, 0.6, 0);
    for (const f of hubFootprints()) expect(gap(start, f)).toBeGreaterThanOrEqual(WALKWAY_M - 0.01);
  });

  it('stands the laptop and radio upright on their bench tops', () => {
    const L = roomLayout();
    const benchTop = 0.82 + 0.05 / 2; // bench top centre y + half its thickness (XrRoom Benches)
    expect(L.laptop.y).toBeCloseTo(benchTop, 6);
    expect(L.radio.y).toBeCloseTo(benchTop, 6);
    // laptop: yaw on the outer group, hinge tilt on the inner one — the screen must not roll sideways
    const outer = new THREE.Object3D();
    outer.rotation.set(0, L.laptop.rotY, 0);
    const hinge = new THREE.Object3D();
    hinge.rotation.set(L.laptop.tilt, 0, 0);
    outer.add(hinge);
    outer.updateMatrixWorld(true);
    const up = new THREE.Vector3(0, 1, 0).transformDirection(outer.matrixWorld);
    expect(up.y).toBeCloseTo(1, 6); // base upright
    const right = new THREE.Vector3(1, 0, 0).transformDirection(hinge.matrixWorld);
    expect(Math.abs(right.y)).toBeLessThan(Math.sin((2 * Math.PI) / 180)); // no roll (< 2°)
    // the old single-Euler placement [tilt, yaw, 0] rolled the laptop when the bench is yawed 90°
    const old = new THREE.Object3D();
    old.rotation.set(-0.15, -Math.PI / 2, 0);
    old.updateMatrixWorld(true);
    const oldRight = new THREE.Vector3(1, 0, 0).transformDirection(old.matrixWorld);
    expect(Math.abs(oldRight.y)).toBeGreaterThan(Math.sin((2 * Math.PI) / 180));
  });

  it('places the TV on the wall, inside the room height', () => {
    const L = roomLayout();
    expect(Math.abs(L.tv.x - L.minX)).toBeLessThan(0.2);
    expect(L.tv.y + (L.tv.width * 9) / 32).toBeLessThan(L.height - 0.2);
  });
});
