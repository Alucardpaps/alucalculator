/**
 * Closed plan outline from 2D CAD entities, for the "frame from a drawn outline" chassis.
 *
 * Takes the selected entities when there are any, otherwise every visible one, and returns
 * the largest closed loop: a closed polyline, a rectangle, or lines / open polylines whose
 * ends meet (within 0.5 mm). Arc segments are taken as their chords.
 * Pure data, no React or DOM; the hand-off to the 3D studio goes through localStorage.
 */

export interface OutlinePoint { x: number; y: number }

/** The few entity fields this reads; matches the 2D CAD store's CadEntity. */
export interface OutlineEntity {
  id: string;
  isVisible?: boolean;
  isSelected?: boolean;
  sheet?: unknown;
  geometry: { type: string; [k: string]: any };
}

const TOL = 0.5;
const same = (a: OutlinePoint, b: OutlinePoint) => Math.hypot(a.x - b.x, a.y - b.y) <= TOL;
const area = (p: OutlinePoint[]) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0) / 2);

function rectangle(g: { center: OutlinePoint; width: number; height: number; rotation?: number }): OutlinePoint[] {
  const [c, s] = [Math.cos(g.rotation ?? 0), Math.sin(g.rotation ?? 0)];
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
    const [x, y] = [(u * g.width) / 2, (v * g.height) / 2];
    return { x: g.center.x + x * c - y * s, y: g.center.y + x * s + y * c };
  });
}

/** Joins open pieces end to end into closed loops. */
function chain(pieces: OutlinePoint[][]): OutlinePoint[][] {
  const left = pieces.map((p) => [...p]);
  const loops: OutlinePoint[][] = [];
  while (left.length) {
    let path = left.shift()!;
    for (let grew = true; grew && !same(path[0], path[path.length - 1]);) {
      grew = false;
      const end = path[path.length - 1];
      const i = left.findIndex((q) => same(q[0], end) || same(q[q.length - 1], end));
      if (i >= 0) {
        const q = left.splice(i, 1)[0];
        path = [...path, ...(same(q[0], end) ? q : [...q].reverse()).slice(1)];
        grew = true;
      }
    }
    if (path.length >= 4 && same(path[0], path[path.length - 1])) loops.push(path.slice(0, -1));
  }
  return loops;
}

export function outlineFromEntities(entities: OutlineEntity[]): OutlinePoint[] | null {
  const shown = entities.filter((e) => e.isVisible !== false && !e.sheet);
  const picked = shown.some((e) => e.isSelected) ? shown.filter((e) => e.isSelected) : shown;
  const loops: OutlinePoint[][] = [];
  const open: OutlinePoint[][] = [];
  for (const e of picked) {
    const g = e.geometry;
    if (g.type === 'POLYLINE' && Array.isArray(g.vertices) && g.vertices.length >= 2) {
      const v = g.vertices.map((p: OutlinePoint) => ({ x: p.x, y: p.y }));
      if (g.closed && v.length >= 3) loops.push(v);
      else open.push(v);
    } else if (g.type === 'RECTANGLE' && g.center) {
      loops.push(rectangle(g as any));
    } else if (g.type === 'LINE' && g.start && g.end) {
      open.push([{ x: g.start.x, y: g.start.y }, { x: g.end.x, y: g.end.y }]);
    }
  }
  loops.push(...chain(open));
  const best = loops.filter((l) => l.length >= 3).sort((a, b) => area(b) - area(a))[0];
  return best && area(best) > 1 ? best : null;
}

/** Key for handing an outline from the 2D page to the 3D studio. */
export const OUTLINE_HANDOFF_KEY = 'alucalc-chassis-outline-v1';

export function saveOutlineHandoff(points: OutlinePoint[]): void {
  try { localStorage.setItem(OUTLINE_HANDOFF_KEY, JSON.stringify({ points, t: Date.now() })); } catch { /* private mode */ }
}

/** Outline handed over in the last day, or null. */
export function readOutlineHandoff(): OutlinePoint[] | null {
  try {
    const raw = localStorage.getItem(OUTLINE_HANDOFF_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as { points?: OutlinePoint[]; t?: number };
    if (!Array.isArray(data.points) || Date.now() - (data.t ?? 0) > 86_400_000) return null;
    return data.points;
  } catch {
    return null;
  }
}
