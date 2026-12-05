/**
 * AluCAD — shared plan helpers: walls from room edges (classified ext / int / rc), net room
 * areas, model assembly. Used by the residential point block (layout.ts) and the
 * double-loaded bar (layoutBar.ts). Pure, integer mm.
 */

import { computeDeterministicHash } from '@/lib/calculations/engineTrace';
import { center, rect, type Rect } from './geometry';
import { RC_KINDS, type PlanModel, type PlanRoom, type PlanWall } from './model';
import { WALLS } from './rules';

export interface WallThickness {
  tExt: number;
  tInt: number;
  tParty: number;
  tCore: number;
}

export const WALL_T: WallThickness = {
  tExt: WALLS.exteriorM * 1000,
  tInt: WALLS.interiorM * 1000,
  tParty: WALLS.partyM * 1000,
  tCore: WALLS.coreM * 1000,
};

export const R10 = (v: number) => Math.round(v / 10) * 10;
export const m2 = (mm2: number) => Math.round(mm2 / 1e4) / 100;

/**
 * Walls along every room edge. Class and thickness from what lies on the other side:
 * nothing → envelope (ext, or rc when a core room); a core room on either side → rc core
 * wall; another suite / flat → party wall; same suite → partition.
 */
export function buildWalls(rooms: PlanRoom[], t: WallThickness = WALL_T): PlanWall[] {
  const walls: PlanWall[] = [];
  const noWall = (a: PlanRoom, b: PlanRoom) => a.spaceId === b.spaceId || a.openTo?.includes(b.id) || b.openTo?.includes(a.id);
  const findAt = (x: number, y: number, self: PlanRoom) => rooms.find((r) => r !== self && x > r.rect.x0 && x < r.rect.x1 && y > r.rect.y0 && y < r.rect.y1);
  // breakpoint coordinates per axis, collected once
  const xsAll = Array.from(new Set(rooms.flatMap((o) => [o.rect.x0, o.rect.x1]))).sort((a, b) => a - b);
  const ysAll = Array.from(new Set(rooms.flatMap((o) => [o.rect.y0, o.rect.y1]))).sort((a, b) => a - b);
  const seen = new Set<string>();
  for (const r of rooms) {
    const { x0, y0, x1, y1 } = r.rect;
    const edges: Array<{ axis: 'h' | 'v'; at: number; from: number; to: number; out: number }> = [
      { axis: 'h', at: y0, from: x0, to: x1, out: -1 },
      { axis: 'h', at: y1, from: x0, to: x1, out: 1 },
      { axis: 'v', at: x0, from: y0, to: y1, out: -1 },
      { axis: 'v', at: x1, from: y0, to: y1, out: 1 },
    ];
    for (const e of edges) {
      const pool = e.axis === 'h' ? xsAll : ysAll;
      const cs = [e.from, ...pool.filter((c) => c > e.from && c < e.to), e.to];
      for (let i = 0; i < cs.length - 1; i++) {
        const a = cs[i], b = cs[i + 1];
        const m = (a + b) / 2;
        const probe = e.axis === 'h' ? findAt(m, e.at + e.out, r) : findAt(e.at + e.out, m, r);
        if (probe && noWall(r, probe)) continue;
        const key = `${e.axis}:${e.at}:${a}:${b}`;
        if (seen.has(key)) continue;
        seen.add(key);
        let th: number;
        let exterior = false;
        let cls: PlanWall['cls'];
        if (!probe) {
          th = t.tExt;
          exterior = true;
          cls = RC_KINDS.has(r.kind) ? 'rc' : 'ext';
        } else if (RC_KINDS.has(r.kind) || RC_KINDS.has(probe.kind)) {
          th = t.tCore;
          cls = 'rc';
        } else if (r.unitId !== probe.unitId) {
          th = t.tParty;
          cls = 'int';
        } else {
          th = t.tInt;
          cls = 'int';
        }
        const ext = th / 2;
        walls.push({
          rect: e.axis === 'h' ? rect(a - ext, e.at - th / 2, b + ext, e.at + th / 2) : rect(e.at - th / 2, a - ext, e.at + th / 2, b + ext),
          thickness: th,
          exterior,
          cls,
        });
      }
    }
  }
  return walls;
}

/** Thickness of the wall lying on a room's side (max of walls on that line). */
export function wallThicknessAt(walls: PlanWall[], r: Rect, side: 'x0' | 'x1' | 'y0' | 'y1'): number {
  const c = center(r);
  let best = 0;
  for (const w of walls) {
    const wc = center(w.rect);
    if (side === 'x0' || side === 'x1') {
      const x = side === 'x0' ? r.x0 : r.x1;
      if (Math.abs(wc.x - x) < 1 && w.rect.y0 <= c.y && w.rect.y1 >= c.y && w.rect.y1 - w.rect.y0 > w.rect.x1 - w.rect.x0) best = Math.max(best, w.thickness);
    } else {
      const y = side === 'y0' ? r.y0 : r.y1;
      if (Math.abs(wc.y - y) < 1 && w.rect.x0 <= c.x && w.rect.x1 >= c.x && w.rect.x1 - w.rect.x0 > w.rect.y1 - w.rect.y0) best = Math.max(best, w.thickness);
    }
  }
  return best;
}

/** Clear (inner) rectangle of a room: its rectangle shrunk by half the wall on each side. */
export function clearRect(walls: PlanWall[], r: Rect): Rect {
  return rect(
    r.x0 + wallThicknessAt(walls, r, 'x0') / 2,
    r.y0 + wallThicknessAt(walls, r, 'y0') / 2,
    r.x1 - wallThicknessAt(walls, r, 'x1') / 2,
    r.y1 - wallThicknessAt(walls, r, 'y1') / 2,
  );
}

/** Net areas: each room rectangle shrunk by half the wall thickness on each side. */
export function computeNetAreas(rooms: PlanRoom[], walls: PlanWall[]) {
  for (const r of rooms) {
    const c = clearRect(walls, r.rect);
    r.netAreaM2 = m2(Math.max(0, c.x1 - c.x0) * Math.max(0, c.y1 - c.y0));
  }
}

/** Fills the deterministic hash of a plan model (AGENTS.md §6 traceability). */
export function sealModel(model: PlanModel): PlanModel {
  model.metadata.calculationHash = computeDeterministicHash({
    program: model.program,
    level: model.level,
    rooms: model.rooms.map((r) => [r.kind, r.rect]),
    openings: model.openings.map((o) => [o.kind, o.at, o.from, o.to]),
    columns: model.columns,
  });
  return model;
}

/** Sequential id factory. */
export function idFactory() {
  let seq = 0;
  return (pfx: string) => `${pfx}${++seq}`;
}
