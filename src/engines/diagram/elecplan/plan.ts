/**
 * Plan underlay helpers: room geometry, wall crossings and the read-only import of an
 * archPlan flat (src/engines/cad/archPlan — used, never modified). Units: cm, y down.
 */

import type { PlanModel } from '@/engines/cad/archPlan/model';
import { generateFloorPlan } from '@/engines/cad/archPlan/layout';
import { defaultBuilding, parseBuildingFields } from '@/engines/cad/archPlan/brief';
import { ROOM_LABELS } from '@/engines/cad/archPlan/model';
import type { PlanUnderlay, UnderlayOpening, UnderlayRoom } from '../schema';

export type Pt = [number, number];

export function polyArea(poly: Pt[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

export function bbox(poly: Pt[]): { x0: number; y0: number; x1: number; y1: number } {
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

export function centroid(poly: Pt[]): Pt {
  const b = bbox(poly);
  return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
}

export function pointInPoly([x, y]: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function roomAt(u: PlanUnderlay | undefined, p: Pt): UnderlayRoom | undefined {
  return u?.rooms.find((r) => pointInPoly(p, r.poly));
}

/** Number of room boundaries crossed on the straight line a → b (sampled every 10 cm). */
export function wallCrossings(u: PlanUnderlay | undefined, a: Pt, b: Pt): number {
  if (!u) return 0;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(1, Math.ceil(len / 10));
  let prev = roomAt(u, a)?.id ?? '∅';
  let k = 0;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const cur = roomAt(u, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])?.id ?? '∅';
    if (cur !== prev) {
      k++;
      prev = cur;
    }
  }
  return k;
}

const rectPoly = (r: { x0: number; y0: number; x1: number; y1: number }, s = 0.1, ox = 0, oy = 0): Pt[] => [
  [r.x0 * s - ox, r.y0 * s - oy],
  [r.x1 * s - ox, r.y0 * s - oy],
  [r.x1 * s - ox, r.y1 * s - oy],
  [r.x0 * s - ox, r.y1 * s - oy],
];

/** One flat of an archPlan floor plan as a read-only underlay (mm → cm, flat moved to the origin). */
export function underlayFromArchPlan(plan: PlanModel, unitIndex = 0): PlanUnderlay {
  const unit = plan.units[Math.min(unitIndex, plan.units.length - 1)];
  if (!unit) throw new Error('archPlan has no flats');
  const ids = new Set(unit.roomIds);
  const balconies = plan.balconies.filter((b) => b.unitId === unit.id);
  const ox = Math.min(unit.rect.x0, ...balconies.map((b) => b.rect.x0)) / 10;
  const oy = Math.min(unit.rect.y0, ...balconies.map((b) => b.rect.y0)) / 10;
  const rooms: UnderlayRoom[] = plan.rooms
    .filter((r) => ids.has(r.id))
    .map((r) => ({ id: r.id, kind: r.kind, name: ROOM_LABELS[r.kind] ?? r.label, poly: rectPoly(r.rect, 0.1, ox, oy), areaM2: r.netAreaM2 }));
  for (const b of balconies) rooms.push({ id: b.id, kind: 'balcony', name: { en: 'BALCONY', tr: 'BALKON' }, poly: rectPoly(b.rect, 0.1, ox, oy), areaM2: b.areaM2 });
  const all = new Set(rooms.map((r) => r.id));
  const ext = { x0: unit.rect.x0 - 300, y0: unit.rect.y0 - 300, x1: unit.rect.x1 + 300, y1: unit.rect.y1 + 300 };
  const walls = plan.walls
    .filter((w) => w.rect.x1 > ext.x0 && w.rect.x0 < ext.x1 && w.rect.y1 > ext.y0 && w.rect.y0 < ext.y1)
    .map((w) => ({ x0: w.rect.x0 / 10 - ox, y0: w.rect.y0 / 10 - oy, x1: w.rect.x1 / 10 - ox, y1: w.rect.y1 / 10 - oy, exterior: w.exterior }));
  const openings: UnderlayOpening[] = plan.openings
    .filter((o) => all.has(o.rooms[0]) || all.has(o.rooms[1]))
    .map((o) => {
      const mid = (o.from + o.to) / 2 / 10;
      const at = o.at / 10;
      const kind: UnderlayOpening['kind'] = o.kind === 'entrance' || o.kind === 'window' || o.kind === 'balconyDoor' || o.kind === 'door' ? o.kind : 'opening';
      const rooms = o.rooms.map((r) => (all.has(r) ? r : 'outside')) as [string, string];
      return { id: o.id, kind, axis: o.axis, x: o.axis === 'v' ? at - ox : mid - ox, y: o.axis === 'v' ? mid - oy : at - oy, width: (o.to - o.from) / 10, rooms };
    });
  return { source: `archPlan ${plan.metadata.moduleName} ${plan.metadata.engineVersion} · ${unit.label}`, rooms, walls, openings };
}

/** Deterministic flat from a short brief ("2+1, 90 m²") through the archPlan generator. */
export function underlayFromBrief(bedrooms: number, areaM2: number): PlanUnderlay {
  const fields = parseBuildingFields(`${bedrooms}+1 ${areaM2} m2`);
  const plan = generateFloorPlan({ ...defaultBuilding(), ...fields, bedrooms, unitAreaM2: areaM2, floors: 1 });
  return underlayFromArchPlan(plan, 0);
}

/** Wet rooms (bathroom rules, RCD) */
export const WET_KINDS = new Set(['bath', 'wc']);
export const isBedroom = (k: string) => k === 'bedroom' || k === 'master';
