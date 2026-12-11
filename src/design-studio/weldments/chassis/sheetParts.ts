/**
 * Press-braked frame members and sheet panels: cross-sections, flat blanks with
 * bend lines, press-brake force and a laser-ready DXF.
 *
 * Tier and sources
 *  - Bend allowance and K-factor: DIN 6935, shared with the sheet-metal module.
 *  - Air-bending force F = 1.42 Rm t² L / V with V = 8t: shared with the same module.
 *  - Shortest flange 0.7 V (about 6t, 7t used here): shop rule (heuristic).
 *  - Mitred ends are developed on the neutral fibre; the bevel across the sheet
 *    thickness is ignored (heuristic).
 */

import { generateDXF } from '@/cad/dxf/DxfGenerator';
import type { CadEntity, Layer } from '@/cad/kernel/types';
import { calcPressBrakeTonnage, calcSheetMetalBA, lookupSheetMetalKFactor } from '../../sheetMetalEngine';

export type P2 = { x: number; y: number };

/**
 * tube = bought hollow section, channel = bent U, box = bent U closed by a welded cover strip,
 * upn / ipe / angle = hot-rolled U, I and equal-leg angle (EN 10365, EN 10056-1).
 */
export type SectionForm = 'tube' | 'channel' | 'box' | 'upn' | 'ipe' | 'angle';

export const ROLLED_FORMS: SectionForm[] = ['upn', 'ipe', 'angle'];
export const isRolled = (f?: SectionForm) => f === 'upn' || f === 'ipe' || f === 'angle';

const r3 = (v: number) => {
  const r = Number(v.toFixed(3));
  return r === 0 ? 0 : r;
};

/** Points on an arc, angles in degrees. */
const arc = (cx: number, cy: number, r: number, a0: number, a1: number, steps = 5): P2[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const a = ((a0 + ((a1 - a0) * i) / steps) * Math.PI) / 180;
    return { x: r3(cx + r * Math.cos(a)), y: r3(cy + r * Math.sin(a)) };
  });

/** Bent U, web at -x, open towards +x. h = height (y), b = flange width, r = inner radius. */
export function channelOutline(h: number, b: number, t: number, r: number): P2[] {
  const cx = -b / 2 + r + t;
  const cy = h / 2 - r - t;
  return [
    { x: b / 2, y: h / 2 },
    ...arc(cx, cy, r + t, 90, 180),
    ...arc(cx, -cy, r + t, 180, 270),
    { x: b / 2, y: -h / 2 },
    { x: b / 2, y: -h / 2 + t },
    ...arc(cx, -cy, r, 270, 180),
    ...arc(cx, cy, r, 180, 90),
    { x: b / 2, y: h / 2 - t },
  ];
}

/** Bent U plus a flat cover strip on the open side (+x). */
export function closedOutline(h: number, b: number, t: number, r: number): { outer: P2[]; inner: P2[] } {
  const cx = -b / 2 + r + t;
  const cy = h / 2 - r - t;
  return {
    outer: [{ x: b / 2, y: -h / 2 }, { x: b / 2, y: h / 2 }, ...arc(cx, cy, r + t, 90, 180), ...arc(cx, -cy, r + t, 180, 270)],
    inner: [{ x: b / 2 - t, y: -h / 2 + t }, { x: b / 2 - t, y: h / 2 - t }, ...arc(cx, cy, r, 90, 180), ...arc(cx, -cy, r, 180, 270)],
  };
}

/** Area and second moment about the x axis (through y = 0). */
export function polygonProps(p: P2[]): { area: number; Ix: number } {
  let area = 0;
  let Ix = 0;
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length];
    const c = a.x * b.y - b.x * a.y;
    area += c / 2;
    Ix += (c * (a.y * a.y + a.y * b.y + b.y * b.y)) / 12;
  });
  return { area: Math.abs(area), Ix: Math.abs(Ix) };
}

// ─── Flat blanks ────────────────────────────────────────────────────────────

export type SheetKind = 'channel' | 'cover' | 'flat' | 'tray' | 'plate' | 'gusset';

export interface SheetBlank {
  kind: SheetKind;
  /** Finished shape, e.g. "U 100x50x4". */
  label: string;
  names: string[];
  /** Grade for the cutting label. */
  material?: string;
  tMm: number;
  /** Bounding size of the flat blank. */
  widthMm: number;
  lengthMm: number;
  bends: number;
  qty: number;
  massKg: number;
  outline: P2[];
  bendLines: [P2, P2][];
  holes: { x: number; y: number; d: number }[];
  /** Inner contours other than round holes. */
  openings?: P2[][];
  /** Extra line of the cutting label. */
  note?: string;
  /** Air-bending force for the longest bend, metric tons. */
  brakeTon: number;
}

/** Cut plane at one member end: y = x·slope.x + z·slope.z. */
export interface EndSlope { x: number; z: number }

const SQUARE: EndSlope = { x: 0, z: 0 };

/**
 * Develops a bent U. `s` runs along the neutral fibre from one flange tip to the
 * other, y along the member, so mitred ends become curved blank edges.
 */
export function developChannel(
  h: number, flange: number, t: number, r: number, length: number, webX: number, sA = SQUARE, sB = SQUARE
): { outline: P2[]; bendLines: [P2, P2][]; widthMm: number } {
  const k = lookupSheetMetalKFactor(r / t);
  const ba = calcSheetMetalBA(90, r, k, t);
  const leg = flange - (r + t);
  const web = h - 2 * (r + t);
  const cx = webX + r + t;
  const cz = h / 2 - r - t;
  const rn = r + k * t;
  const at = (a: number, sign: number) => ({ x: cx - rn * Math.sin(a), z: sign * (cz + rn * Math.cos(a)) });
  // Stations along the neutral fibre: s, and the position in the bent section
  const st: { s: number; x: number; z: number }[] = [{ s: 0, x: webX + flange, z: -(cz + rn) }];
  const steps = 4;
  for (let i = 0; i <= steps; i++) st.push({ s: leg + (ba * i) / steps, ...at((i / steps) * (Math.PI / 2), -1) });
  for (let i = 0; i <= steps; i++) st.push({ s: leg + ba + web + (ba * i) / steps, ...at((1 - i / steps) * (Math.PI / 2), 1) });
  const widthMm = 2 * leg + web + 2 * ba;
  st.push({ s: widthMm, x: webX + flange, z: cz + rn });

  const lo = (p: { x: number; z: number }) => p.x * sA.x + p.z * sA.z;
  const hi = (p: { x: number; z: number }) => length + p.x * sB.x + p.z * sB.z;
  const isSquare = (q: EndSlope) => Math.abs(q.x) + Math.abs(q.z) < 1e-6;
  const ends = [st[0], st[st.length - 1]];
  const bottom = (isSquare(sA) ? ends : st).map((p) => ({ x: p.s, y: lo(p) }));
  const top = (isSquare(sB) ? ends : st).map((p) => ({ x: p.s, y: hi(p) })).reverse();
  const y0 = Math.min(...bottom.map((p) => p.y));
  const shift = (p: P2): P2 => ({ x: r3(p.x), y: r3(p.y - y0) });
  const bend = (sign: number, s: number): [P2, P2] => {
    const p = at(Math.PI / 4, sign);
    return [shift({ x: s, y: lo(p) }), shift({ x: s, y: hi(p) })];
  };
  return {
    outline: [...bottom, ...top].map(shift),
    bendLines: [bend(-1, leg + ba / 2), bend(1, leg + ba * 1.5 + web)],
    widthMm,
  };
}

export const rectOutline = (w: number, l: number): P2[] => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: l }, { x: 0, y: l }];

/**
 * Same text for a contour and its mirror images: a blank turned over and bent
 * the same way gives the opposite-hand part, so both are cut as one item.
 */
function contourKey(outline: P2[]): string {
  const w = Math.max(...outline.map((p) => p.x));
  const l = Math.max(...outline.map((p) => p.y));
  const text = (f: (p: P2) => P2) =>
    outline.map(f).map((p) => `${Math.abs(p.x).toFixed(0)},${Math.abs(p.y).toFixed(0)}`).sort().join(' ');
  return [
    text((p) => p),
    text((p) => ({ x: w - p.x, y: p.y })),
    text((p) => ({ x: p.x, y: l - p.y })),
    text((p) => ({ x: w - p.x, y: l - p.y })),
  ].sort()[0];
}

/** Groups equal blanks and sums quantity and mass. */
export class BlankList {
  private map = new Map<string, SheetBlank>();

  constructor(private readonly rmMPa: number) {}

  add(
    kind: SheetKind, label: string, name: string, tMm: number, outline: P2[], massKg: number,
    extra: { bendLines?: [P2, P2][]; holes?: SheetBlank['holes'] } = {}
  ) {
    const key = `${kind}|${tMm}|${label}|${contourKey(outline)}`;
    const hit = this.map.get(key);
    if (hit) {
      hit.qty += 1;
      hit.massKg += massKg;
      if (!hit.names.includes(name)) hit.names.push(name);
      return;
    }
    const xs = outline.map((p) => p.x);
    const ys = outline.map((p) => p.y);
    const bendLines = extra.bendLines || [];
    const longest = Math.max(0, ...bendLines.map(([a, b]) => Math.hypot(a.x - b.x, a.y - b.y)));
    this.map.set(key, {
      kind, label, names: [name], tMm, outline, massKg, bendLines,
      widthMm: Number((Math.max(...xs) - Math.min(...xs)).toFixed(1)),
      lengthMm: Number((Math.max(...ys) - Math.min(...ys)).toFixed(1)),
      bends: bendLines.length,
      qty: 1,
      holes: extra.holes || [],
      brakeTon: Number(calcPressBrakeTonnage(tMm, longest, 8 * tMm, this.rmMPa).toFixed(1)),
    });
  }

  list(): SheetBlank[] {
    return [...this.map.values()].map((b) => ({ ...b, massKg: Number(b.massKg.toFixed(2)) }));
  }
}

// ─── Cutting allowance ───────────────────────────────────────────────────────

/**
 * Thermal cutting. Laser parts are cut to size. Plasma parts are cut with an
 * allowance on every edge and machined to size afterwards: outer contours grow,
 * openings and holes shrink. Holes smaller than 1.5 t (or 10 mm) are not cut,
 * only marked, and drilled.
 * Tier: heuristic shop rule; plasma kerf and bevel per ISO 9013 tolerance classes 4–5
 * reach ±1…±2 mm, the default 3 mm per edge covers them with a cleaning cut.
 */
export interface CutSpec { process: 'laser' | 'plasma'; allowanceMm: number }

const signedArea = (p: P2[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0) / 2;

/** Moves every edge of a closed loop outwards by d (inwards when d < 0), mitred corners. */
export function offsetLoop(loop: P2[], d: number): P2[] {
  const p = loop.filter((q, i) => { const n = loop[(i + 1) % loop.length]; return Math.hypot(n.x - q.x, n.y - q.y) > 1e-6; });
  if (p.length < 3 || !d) return loop;
  const k = signedArea(p) > 0 ? 1 : -1; // outward normal of an edge: k·(dy, -dx)
  const normal = (a: P2, b: P2) => { const l = Math.hypot(b.x - a.x, b.y - a.y); return { x: (k * (b.y - a.y)) / l, y: (-k * (b.x - a.x)) / l }; };
  return p.map((q, i) => {
    const [a, b] = [p[(i - 1 + p.length) % p.length], p[(i + 1) % p.length]];
    const [n1, n2] = [normal(a, q), normal(q, b)];
    // Mitred corner: q + d·(n1 + n2) / (1 + cos), limited at very sharp corners
    const f = d / Math.max(0.25, 1 + n1.x * n2.x + n1.y * n2.y);
    return { x: r3(q.x + (n1.x + n2.x) * f), y: r3(q.y + (n1.y + n2.y) * f) };
  });
}

/** Blank as it is cut: the finished one with the allowance of the process. */
export function cutBlank(b: SheetBlank, cut?: CutSpec): SheetBlank & { marked: P2[] } {
  if (!cut || cut.process === 'laser' || cut.allowanceMm <= 0) return { ...b, marked: [] };
  const a = cut.allowanceMm;
  const small = Math.max(10, 1.5 * b.tMm);
  const holes = b.holes.filter((h) => h.d - 2 * a >= small).map((h) => ({ ...h, d: r3(h.d - 2 * a) }));
  const marked = b.holes.filter((h) => h.d - 2 * a < small).map((h) => ({ x: h.x, y: h.y }));
  const outline = offsetLoop(b.outline, a);
  const xs = outline.map((q) => q.x);
  const ys = outline.map((q) => q.y);
  return {
    ...b, outline, holes, marked, openings: (b.openings ?? []).map((o) => offsetLoop(o, -a)),
    widthMm: r3(Math.max(...xs) - Math.min(...xs)), lengthMm: r3(Math.max(...ys) - Math.min(...ys)),
    note: [`Plazma: her kenarda ${a} mm pay, kesimden sonra işlenerek ölçüye getirilir${marked.length ? `; ${marked.length} delik yalnız işaretli, delinecek` : ''}`, b.note].filter(Boolean).join('. '),
  };
}

// ─── DXF ────────────────────────────────────────────────────────────────────

const layer = (id: string, color: string, lineType = 'CONTINUOUS'): Layer =>
  ({ id, name: id, color, visible: true, locked: false, frozen: false, lineType, lineWeight: 0.25 });

/**
 * One of each blank side by side. Layers: CUT (contour, holes), BEND (bend lines),
 * NOTE (label with material, thickness, quantity and weight, so that nobody has to
 * type them again in the nesting program).
 */
export function sheetBlanksDxf(blanks: SheetBlank[], material = '', cut?: CutSpec): string {
  const layers = [layer('CUT', '#ffffff'), layer('BEND', '#ff0000'), layer('NOTE', '#00ff00'), layer('MARK', '#ffff00')];
  const out: CadEntity[] = [];
  const push = (layerId: string, geometry: unknown) =>
    out.push({
      id: `blank-${out.length}`, layerId, color: layers.find((l) => l.id === layerId)!.color, geometry, isVisible: true, isSelected: false,
    } as CadEntity);
  let x = 0;
  for (const b of [...blanks].map((q) => cutBlank(q, cut)).sort((p, q) => p.tMm - q.tMm)) {
    const mx = Math.min(...b.outline.map((p) => p.x));
    const my = Math.min(...b.outline.map((p) => p.y));
    const at = (p: P2): P2 => ({ x: x + p.x - mx, y: p.y - my });
    push('CUT', { type: 'POLYLINE', vertices: b.outline.map(at), closed: true });
    for (const h of b.holes) push('CUT', { type: 'CIRCLE', center: at(h), radius: h.d / 2 });
    for (const o of b.openings ?? []) push('CUT', { type: 'POLYLINE', vertices: o.map(at), closed: true });
    // Centre marks of holes that are drilled, not cut
    for (const m of b.marked) for (const [dx, dy] of [[1, 0], [0, 1]]) push('MARK', { type: 'LINE', start: at({ x: m.x - 4 * dx, y: m.y - 4 * dy }), end: at({ x: m.x + 4 * dx, y: m.y + 4 * dy }) });
    for (const [p, q] of b.bendLines) push('BEND', { type: 'LINE', start: at(p), end: at(q) });
    const grade = b.material ?? material;
    const notes = [
      `${b.qty}x ${b.label} t=${b.tMm}`,
      ...(grade ? [`Malzeme: ${grade}`] : []),
      `Kalınlık: ${b.tMm} mm`, `Adet: ${b.qty}`, `Toplam ağırlık: ${b.massKg.toFixed(2)} kg`, `Kontur: ${Number(b.widthMm.toFixed(1))}x${Number(b.lengthMm.toFixed(1))} mm`,
      ...(b.note ? [`Not: ${b.note}`] : []),
    ];
    // Labels grow with the blank, so that large plates stay readable in the overview
    const fs = Math.max(12, Math.min(36, Math.max(b.widthMm, b.lengthMm) * 0.02));
    notes.forEach((content, i) => push('NOTE', {
      type: 'TEXT', position: { x, y: -fs * (2.5 + 1.7 * i) }, content, fontSize: fs, fontFamily: 'monospace', rotation: 0, justification: 'left', bold: false, italic: false,
    }));
    x += Math.max(b.widthMm, ...notes.map((q) => q.length * fs * 0.75)) + 40;
  }
  return generateDXF(out, layers);
}
