import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { MODULE_REGISTRY } from '@/config/modules';
import { CALCULATOR_REGISTRY_V2 } from '@/calculators/registry-v2';
import { buildStations, deskWidth, hubStationPoses, DESK_DEPTH_M, WALKWAY_M } from '@/design-studio/xr/xrStations';
import {
  clampToRoom,
  distanceToWalls,
  insideOutline,
  insideRoom,
  polygonArea,
  rectArea,
  roomLayout,
  roomWalls,
  teleportTargetOk,
  zoneAt,
  type FloorRect,
  type ZoneId,
} from '@/design-studio/xr/xrMedia';
import { BENCH_TOP_Y, roomShellBudget, wallSpan } from '@/design-studio/xr/xrRoomGeo';
import { BOARD_W_M } from '@/lib/sketchpad/sketchStore';

/**
 * Hub room floor plan and layout from the REAL data (station registry + roomLayout): the plan itself
 * (rectilinear outline tiled by functional zones), floor footprints as oriented rectangles checked
 * for overlaps, walkways, walls and zones, walk limits, upright devices resting on their bench.
 * Heuristic Tier (AGENTS.md §6.1): layout rules, locked by these cases.
 */

type V = [number, number];
interface Footprint {
  name: string;
  pts: V[];
}
interface ZonedFootprint extends Footprint {
  zone: ZoneId;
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

function hubFootprints(): ZonedFootprint[] {
  const L = roomLayout();
  const stations = buildStations(MODULE_REGISTRY as never, CALCULATOR_REGISTRY_V2 as never).filter((s) => s.kind !== 'studio');
  const poses = hubStationPoses(stations, L);
  const out: ZonedFootprint[] = stations.map((st) => {
    const p = poses.get(st.id)!;
    return { ...rect(`desk:${st.id}`, p.x, p.z, deskWidth(st), DESK_DEPTH_M, p.rotY), zone: st.kind === 'drafting' ? 'drafting' : 'calc' };
  });
  // holo-table incl. its HUD ring (radius × 2.3 / 2)
  out.push({ ...circleBox('holo-table', L.holo.x, L.holo.z, Math.max(L.holo.radius, (L.holo.radius * 2.3) / 2)), zone: 'hub' });
  for (const [i, b] of L.benches.entries()) out.push({ ...rect(`bench:${i}`, b.x, b.z, b.width, 0.7, b.rotY), zone: b.zone });
  for (const [i, s] of L.seats.entries()) out.push({ ...rect(`seat:${i}`, s.x, s.z, s.width, 0.7, s.rotY), zone: s.zone });
  // standing room in front of the Sketch Pad board (its tool strip is ~1.05 m out; the first 0.35 m is the wall clearance)
  const w = L.sketchWall;
  const fx = Math.sin(w.rotY);
  const fz = Math.cos(w.rotY);
  out.push({ ...rect('sketch-wall-front', w.x + fx * 0.95, w.z + fz * 0.95, BOARD_W_M, 1.2, w.rotY), zone: 'drafting' });
  return out;
}

/** Corners plus edge midpoints of a footprint. */
function samplePts(f: Footprint): V[] {
  const out: V[] = [...f.pts];
  for (let i = 0; i < f.pts.length; i++) {
    const a = f.pts[i];
    const b = f.pts[(i + 1) % f.pts.length];
    out.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  }
  return out;
}

const inRect = (r: FloorRect, x: number, z: number) => x >= r.x0 - 1e-9 && x <= r.x1 + 1e-9 && z >= r.z0 - 1e-9 && z <= r.z1 + 1e-9;

describe('floor plan (data)', () => {
  const L = roomLayout();

  it('is a rectilinear polygon that is not a rectangle', () => {
    expect(L.outline.length).toBeGreaterThan(4);
    expect(polygonArea(L.outline)).toBeGreaterThan(0);
    for (const w of roomWalls(L)) expect(Math.min(Math.abs(w.dir[0]), Math.abs(w.dir[1]))).toBeCloseTo(0, 9);
  });

  it('has its zones tile the outline: no overlaps, no gaps, nothing outside', () => {
    const ids = L.zones.map((z) => z.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(['bay', 'calc', 'drafting', 'fab', 'hub', 'lounge']);
    for (let i = 0; i < L.zones.length; i++)
      for (let j = i + 1; j < L.zones.length; j++) {
        const a = L.zones[i].rect;
        const b = L.zones[j].rect;
        const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
        const oz = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0);
        expect(ox <= 1e-9 || oz <= 1e-9, `${L.zones[i].id} overlaps ${L.zones[j].id}`).toBe(true);
      }
    for (const { rect: r } of L.zones) {
      const cx = (r.x0 + r.x1) / 2;
      const cz = (r.z0 + r.z1) / 2;
      const pts: V[] = [[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1], [cx, cz]];
      // corners lie on the outline: nudge them toward the rectangle centre
      for (const [x, z] of pts) expect(insideOutline(L.outline, x + Math.sign(cx - x) * 1e-3, z + Math.sign(cz - z) * 1e-3)).toBe(true);
    }
    expect(L.zones.reduce((a, z) => a + rectArea(z.rect), 0)).toBeCloseTo(polygonArea(L.outline), 9);
  });

  it('closes every wall: spans reach the corners, openings inside the span', () => {
    for (const w of roomWalls(L)) {
      const [u0, u1] = wallSpan(w);
      expect(u0).toBeLessThanOrEqual(0);
      expect(u1).toBeGreaterThanOrEqual(w.length);
      for (const o of w.openings) {
        expect(o.c - o.w / 2).toBeGreaterThan(u0);
        expect(o.c + o.w / 2).toBeLessThan(u1);
      }
    }
  });

  it('hangs every zone sign overhead inside its zone', () => {
    for (const z of L.zones) {
      expect(zoneAt(L, z.sign.x, z.sign.z)?.id).toBe(z.id);
      expect(insideRoom(L, z.sign.x, z.sign.z, 0.1)).toBe(true);
      expect(z.sign.y).toBeLessThan(L.height - 0.4);
      expect(z.sign.y).toBeGreaterThan(2.6); // above the desks and their panels
    }
  });

  it('mounts the wall fixtures on a wall of their zone', () => {
    expect(distanceToWalls(L, L.sketchWall.x, L.sketchWall.z)).toBeLessThan(0.15);
    expect(zoneAt(L, L.sketchWall.x, L.sketchWall.z)?.id).toBe('drafting');
    expect(distanceToWalls(L, L.liveWall.x, L.liveWall.z)).toBeLessThan(0.15);
    expect(zoneAt(L, L.liveWall.x, L.liveWall.z)?.id).toBe('calc');
    expect(distanceToWalls(L, L.tv.x, L.tv.z)).toBeLessThan(0.15);
    expect(zoneAt(L, L.tv.x, L.tv.z)?.id).toBe('lounge');
    // the Sketch Pad board fits its wall: both board edges stay in the drafting zone, off any window
    const ux = Math.cos(L.sketchWall.rotY);
    const uz = -Math.sin(L.sketchWall.rotY);
    for (const s of [-1, 1]) {
      const x = L.sketchWall.x + (ux * s * BOARD_W_M) / 2;
      const z = L.sketchWall.z + (uz * s * BOARD_W_M) / 2;
      expect(zoneAt(L, x, z)?.id).toBe('drafting');
    }
  });

  it('keeps the room shell inside the Quest budget', () => {
    const b = roomShellBudget(L);
    expect(b.drawCalls).toBe(4); // shell, seams, zone floor, furniture
    expect(b.triangles).toBeLessThan(12_000);
  });
});

describe('walk limits (teleport, smooth move, room-scale steps)', () => {
  const L = roomLayout();

  it('keeps the start points valid', () => {
    expect(insideRoom(L, L.start.x, L.start.z, 0.5)).toBe(true);
    expect(zoneAt(L, L.start.x, L.start.z)?.id).toBe('hub');
    // tabletop stand point in front of the holo-table (XrScene) and the studio pad
    expect(insideRoom(L, L.holo.x, L.holo.z + 0.95, 0.5)).toBe(true);
    expect(insideRoom(L, L.pad.x, L.pad.z, 0.5)).toBe(true);
    expect(clampToRoom(L, L.start.x, L.start.z).moved).toBe(false);
  });

  it('pulls targets in walls, behind walls and in the notches of the plan back inside', () => {
    const probes: V[] = [
      [-12, 0], // in the west wall
      [-14, 0], // behind it, in the garden
      [10, -8], // the notch between the calculator wing and the lounge
      [9, 6], // the notch beside the fabrication benches
      [0, 9.05], // in the south wall
      [-7.5, -10.5], // behind the concave corner by the window bay
      [40, 40],
    ];
    for (const [x, z] of probes) {
      const c = clampToRoom(L, x, z, 0.25);
      expect(c.moved).toBe(true);
      expect(insideRoom(L, c.x, c.z, 0.25 - 1e-9)).toBe(true);
    }
  });

  it('lets the user walk between zones freely (no invisible walls at zone borders)', () => {
    const borders: V[] = [[0, -4.5], [-5.5, 0], [5.5, 0], [0, 4.5], [-7.5, -7], [-9, -4.5]];
    for (const [x, z] of borders) expect(clampToRoom(L, x, z, 0.25).moved).toBe(false);
  });
});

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

  it('keeps everything inside the room with clearance to the walls, each piece in its own zone', () => {
    const L = roomLayout();
    const bad: string[] = [];
    for (const f of hubFootprints()) {
      const zone = L.zones.find((zn) => zn.id === f.zone)!;
      for (const [x, z] of samplePts(f)) {
        if (!insideRoom(L, x, z, 0.3)) bad.push(`${f.name} at (${x.toFixed(2)}, ${z.toFixed(2)}) is in or behind a wall`);
        if (!inRect(zone.rect, x, z)) bad.push(`${f.name} leaves its zone ${f.zone}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('leaves the start point free with a walkway to the stations', () => {
    const L = roomLayout();
    const start = rect('start', L.start.x, L.start.z, 0.6, 0.6, 0);
    for (const f of hubFootprints()) expect(gap(start, f)).toBeGreaterThanOrEqual(WALKWAY_M - 0.01);
  });

  it('stands the laptop and radio upright on their bench tops', () => {
    const L = roomLayout();
    expect(L.laptop.y).toBeCloseTo(BENCH_TOP_Y, 6);
    expect(L.radio.y).toBeCloseTo(BENCH_TOP_Y, 6);
    // both rest on a lounge sideboard
    for (const d of [L.laptop, L.radio]) expect(L.benches.some((b) => b.kind === 'side' && Math.hypot(b.x - d.x, b.z - d.z) < 0.3)).toBe(true);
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

  it('places the TV on the wall facing the sofa, inside the room height', () => {
    const L = roomLayout();
    expect(distanceToWalls(L, L.tv.x, L.tv.z)).toBeLessThan(0.2);
    expect(L.tv.y + (L.tv.width * 9) / 32).toBeLessThan(L.height - 0.2);
    // the TV faces into the room (a point 1 m in front of it is inside)
    expect(insideRoom(L, L.tv.x + Math.sin(L.tv.rotY), L.tv.z + Math.cos(L.tv.rotY), 0.3)).toBe(true);
    const sofa = L.seats.find((s) => s.zone === 'lounge')!;
    // the sofa faces the TV
    const tx = L.tv.x - sofa.x;
    const tz = L.tv.z - sofa.z;
    expect((Math.sin(sofa.rotY) * tx + Math.cos(sofa.rotY) * tz) / Math.hypot(tx, tz)).toBeGreaterThan(0.95);
  });
});

describe('teleport target rule', () => {
  const L = roomLayout();
  it('accepts open floor in the same or a neighbouring zone', () => {
    expect(teleportTargetOk(L, 0, 0.9, 0, -6)).toBe(true); // hub → calculator wing
    expect(teleportTargetOk(L, 0, 0.9, -8, -1)).toBe(true); // hub → drafting zone
    expect(teleportTargetOk(L, 0, 0.9, 0, 7)).toBe(true); // hub → fabrication
  });
  it('rejects targets in a wall, behind a wall or across a notch of the plan', () => {
    expect(teleportTargetOk(L, 0, 0.9, -12, 0)).toBe(false); // in the west wall
    expect(teleportTargetOk(L, 0, 0.9, -14, 0)).toBe(false); // garden
    expect(teleportTargetOk(L, 0, 0.9, 10, -8)).toBe(false); // notch: outside
    // lounge → calculator wing: both ends inside, but the straight path crosses the notch outside
    expect(teleportTargetOk(L, 10, -3, 6, -8)).toBe(false);
    expect(teleportTargetOk(L, 0, 0.9, 0, 8.9)).toBe(false); // too close to the south wall
  });
});
