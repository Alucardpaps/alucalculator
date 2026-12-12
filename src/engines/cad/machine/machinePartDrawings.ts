/**
 * Detail drawing of every made part of a machine project: plates with holes and
 * hole spacing, bars with saw angles and section, turned parts. One cell per part
 * list line. The figures are not to scale, the dimension texts are the true sizes;
 * the 1:1 contours are in the laser DXF (machinePlates.ts).
 * Tier: heuristic layout, ISO 128 line roles.
 */

import type { Point } from '@/cad/kernel/types';
import type { DesignPart } from '@/design-studio/designStore';
import { r1 } from '../local/localPartBase';
import type { Sheet } from '../local/draftSheet';
import { sawLength } from './machineModel';
import { flatPart, type FlatPart } from './machinePlates';
import type { MachineDesign } from './machineTypes';

const CELL = { w: 27, h: 20 }; // in text heights
const deg = 180 / Math.PI;

interface Area { x: number; y: number; w: number; h: number } // top left corner
const span = (v: number[]) => [Math.min(...v), Math.max(...v)] as const;
const same = (a: number, b: number) => Math.abs(a - b) < 0.5;

/** Chain along one axis: edge to first hole, then the hole spacing. */
function chain(values: number[], from: number): { a: number; b: number; text: string }[] {
  const v = [...new Set(values.map((q) => r1(q)))].sort((a, b) => a - b);
  if (!v.length) return [];
  const steps = v.slice(1).map((q, i) => q - v[i]);
  const out = [{ a: from, b: v[0], text: `${r1(v[0] - from)}` }];
  if (!steps.length) return out;
  if (steps.length > 1 && steps.every((q) => Math.abs(q - steps[0]) < 0.6)) out.push({ a: v[0], b: v[v.length - 1], text: `${steps.length}x${r1(steps[0])}=${r1(v[v.length - 1] - v[0])}` });
  else if (steps.length <= 3) steps.forEach((q, i) => out.push({ a: v[i], b: v[i + 1], text: `${r1(q)}` }));
  else out.push({ a: v[0], b: v[v.length - 1], text: `${r1(v[v.length - 1] - v[0])}` });
  return out.filter((q) => q.b - q.a > 0.5);
}

function drawPlate(s: Sheet, f: FlatPart, box: Area, fs: number): string[] {
  const raw = (pick: (p: Point) => number) => span(f.outline.map(pick));
  const [rx, ry] = [raw((p) => p.x), raw((p) => p.y)];
  // The long side lies horizontally
  const turn = ry[1] - ry[0] > (rx[1] - rx[0]) * 1.05;
  const t = (p: Point): Point => (turn ? { x: p.y, y: -p.x } : { x: p.x, y: p.y });
  const outline = f.outline.map(t);
  const holes = f.holes.map((h) => ({ ...h, ...t(h) }));
  const [x0, x1] = span(outline.map((p) => p.x));
  const [y0, y1] = span(outline.map((p) => p.y));
  const k = Math.min(box.w / (x1 - x0), box.h / (y1 - y0));
  const ox = box.x + (box.w - (x1 - x0) * k) / 2;
  const oy = box.y - box.h + (box.h - (y1 - y0) * k) / 2;
  const at = (p: Point): Point => ({ x: ox + (p.x - x0) * k, y: oy + (p.y - y0) * k });
  s.poly(outline.map(at));
  for (const h of holes) {
    const c = at(h);
    s.circle(c.x, c.y, h.d * k);
    s.cross(c.x, c.y, Math.max(h.d * k * 0.75, fs * 0.3));
  }
  for (const o of f.openings) s.poly(o.map(t).map(at));
  const notes: string[] = [];
  const off = fs * 1.5;
  s.dim(at({ x: x0, y: y0 }), at({ x: x1, y: y0 }), -off, `${r1(x1 - x0)}`);
  s.dim(at({ x: x0, y: y0 }), at({ x: x0, y: y1 }), off, `${r1(y1 - y0)}`);
  for (const q of chain(holes.map((h) => h.x), x0)) s.dim(at({ x: q.a, y: y1 }), at({ x: q.b, y: y1 }), off, q.text);
  for (const q of chain(holes.map((h) => h.y), y0)) s.dim(at({ x: x1, y: q.a }), at({ x: x1, y: q.b }), -off, q.text);
  const groups = new Map<string, number>();
  for (const h of holes) {
    const key = h.tap ? `${h.tap} diş (matkap Ø${h.d})` : `Ø${r1(h.d)}`;
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  if (groups.size) notes.push(`Delik: ${[...groups].map(([g, n]) => `${n}x ${g}`).join(', ')}`);
  for (const o of f.openings) {
    const q = o.map(t);
    const [a, b] = [span(q.map((p) => p.x)), span(q.map((p) => p.y))];
    notes.push(`Açıklık ${r1(a[1] - a[0])}x${r1(b[1] - b[0])}: soldan ${r1(a[0] - x0)}, alttan ${r1(b[0] - y0)}`);
  }
  // Edges of a cut-off outline; long contours come from the DXF
  const rect = outline.every((p) => (same(p.x, x0) || same(p.x, x1)) && (same(p.y, y0) || same(p.y, y1)));
  if (!rect && outline.length <= 10) {
    const area = outline.reduce((sum, p, i) => { const n = outline[(i + 1) % outline.length]; return sum + p.x * n.y - n.x * p.y; }, 0);
    outline.forEach((p, i) => {
      const n = outline[(i + 1) % outline.length];
      const l = Math.hypot(n.x - p.x, n.y - p.y);
      const full = (same(p.y, n.y) && same(l, x1 - x0)) || (same(p.x, n.x) && same(l, y1 - y0));
      if (!full && l * k > fs * 0.4) s.dim(at(p), at(n), (area > 0 ? -1 : 1) * fs * 0.5, `${r1(l)}`);
    });
  }
  return notes;
}

function drawBar(s: Sheet, p: DesignPart, box: Area, fs: number): string[] {
  const q = p.params as Record<string, number | undefined>;
  const L = q.depth ?? q.extrudeDepth ?? q.length ?? 0;
  const slopes = [q.cutStartX, q.cutStartZ, q.cutEndX, q.cutEndZ].map((v) => v ?? 0) as [number, number, number, number];
  const outer = p.outer!;
  // Look along the section axis in which the cuts slope
  const inX = Math.abs(slopes[0]) + Math.abs(slopes[2]) > Math.abs(slopes[1]) + Math.abs(slopes[3]);
  const u = (v: Point) => (inX ? v.x : v.y);
  const [a, b] = inX ? [slopes[0], slopes[2]] : [slopes[1], slopes[3]];
  const [lo, hi] = span(outer.map(u));
  const cy = box.y - box.h / 2;
  const k = (fs * 3) / (hi - lo);
  const barW = box.w - fs * 6.5;
  const broken = L * k > barW;
  const x0 = box.x;
  const x1 = x0 + (broken ? barW : L * k);
  const P = (x: number, v: number): Point => ({ x, y: cy + (v - (lo + hi) / 2) * k });
  const ends = { l: (v: number) => x0 + (v - lo) * a * k + Math.max(0, -(hi - lo) * a * k), r: (v: number) => x1 + (v - lo) * b * k - Math.max(0, (hi - lo) * b * k) };
  if (broken) {
    const [m0, m1] = [(x0 + x1) / 2 - fs * 0.5, (x0 + x1) / 2 + fs * 0.5];
    s.poly([P(m0, lo), P(ends.l(lo), lo), P(ends.l(hi), hi), P(m0, hi)], false);
    s.poly([P(m1, lo), P(ends.r(lo), lo), P(ends.r(hi), hi), P(m1, hi)], false);
    for (const m of [m0, m1]) s.hidden(m - fs * 0.25, P(m, lo).y - fs * 0.5, m + fs * 0.25, P(m, hi).y + fs * 0.5);
  } else s.poly([P(ends.l(lo), lo), P(ends.r(lo), lo), P(ends.r(hi), hi), P(ends.l(hi), hi)]);
  // Walls seen from the side
  const inner = p.inner?.[0] ? span(p.inner[0].map(u)) : null;
  const cut = (m: number) => (broken ? [[ends.l(m), (x0 + x1) / 2 - fs * 0.5], [(x0 + x1) / 2 + fs * 0.5, ends.r(m)]] : [[ends.l(m), ends.r(m)]]);
  for (const v of inner ?? []) for (const [m, n] of cut(v)) s.hidden(m, P(0, v).y, n, P(0, v).y);
  const total = sawLength(outer, L, slopes);
  s.dim({ x: Math.min(ends.l(lo), ends.l(hi)), y: cy - fs * 1.5 }, { x: Math.max(ends.r(lo), ends.r(hi)), y: cy - fs * 1.5 }, -fs * 1.5, `${r1(total)}`);
  const notes: string[] = [];
  const angles = [a, b].map((v) => r1(Math.atan(Math.abs(v)) * deg));
  if (angles.some((v) => v >= 0.1)) {
    angles.forEach((v, i) => s.text(i ? x1 - fs * 2.6 : x0, cy + fs * 3.4, `${v}°`, fs));
    notes.push(`Kesim (dik kesimden): ${angles.map((v) => `${v}°`).join(' / ')}; boy uzun uçtan uzun uca`);
  }
  // Section
  const [sx, sy] = [span(outer.map((v) => v.x)), span(outer.map((v) => v.y))];
  const ks = (fs * 3.2) / Math.max(sx[1] - sx[0], sy[1] - sy[0]);
  const cx = box.x + box.w - fs * 1.8;
  for (const loop of [outer, ...(p.inner ?? [])]) s.poly(loop.map((v) => ({ x: cx + (v.x - (sx[0] + sx[1]) / 2) * ks, y: cy + (v.y - (sy[0] + sy[1]) / 2) * ks })));
  return notes;
}

function drawRound(s: Sheet, D: number, L: number, bore: number, box: Area, fs: number) {
  const k = Math.min((box.w * 0.8) / L, box.h / D);
  const [x, y] = [box.x + (box.w - L * k) / 2, box.y - box.h / 2];
  const r = (D * k) / 2;
  s.poly([{ x, y: y - r }, { x: x + L * k, y: y - r }, { x: x + L * k, y: y + r }, { x, y: y + r }]);
  if (bore) for (const e of [-1, 1]) s.hidden(x, y + (e * bore * k) / 2, x + L * k, y + (e * bore * k) / 2);
  s.axis(x - fs * 0.6, y, x + L * k + fs * 0.6, y);
  s.dim({ x, y: y - r }, { x: x + L * k, y: y - r }, -fs * 1.5, `${r1(L)}`);
  s.dim({ x, y: y - r }, { x, y: y + r }, fs * 1.5, `Ø${r1(D)}`);
}

const cutTo = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

function wrap(text: string, width: number): string[] {
  const out = [''];
  for (const w of text.split(' ')) {
    const last = out.length - 1;
    if (out[last] && out[last].length + w.length + 1 > width) out.push(w);
    else out[last] += (out[last] ? ' ' : '') + w;
  }
  return out;
}

/** One cell of the part drawing sheet: a made part, or a flat blank given directly. */
export interface PartCell {
  title: string;
  sub: string;
  part?: DesignPart;
  flat?: FlatPart;
  note?: string;
}

/** Draws the cells from (x, top) downwards, in as many columns as fit the width. Returns the height used. */
export function drawPartCells(s: Sheet, cells: PartCell[], x: number, top: number, fs: number, width: number, heading = 'Sac konturları 1:1 olarak DXF dosyasındadır.'): number {
  if (!cells.length) return 0;
  const [cw, ch] = [CELL.w * fs, CELL.h * fs];
  const cols = Math.max(Math.floor(width / cw), Math.ceil(Math.sqrt(cells.length * 1.3)));
  s.text(x, top + fs * 2.6, 'PARÇA RESİMLERİ', fs * 1.4, true);
  s.text(x + fs * 16, top + fs * 2.3, `Şekiller ölçeksizdir, yazılı ölçüler geçerlidir. ${heading}`, fs);
  cells.forEach((c, i) => {
    const [cx, cy] = [x + (i % cols) * cw, top - Math.floor(i / cols) * ch];
    s.frame(cx, cy - ch, cw, ch);
    const chars = Math.floor((cw - fs) / (fs * 0.62));
    s.text(cx + fs * 0.5, cy - fs * 0.5, cutTo(c.title, Math.floor(chars / 1.1)), fs * 1.1, true);
    s.text(cx + fs * 0.5, cy - fs * 2.1, cutTo(c.sub, chars), fs);
    const box: Area = { x: cx + fs * 3.2, y: cy - fs * 5.8, w: cw - fs * 6.4, h: ch - fs * 13 };
    const p = c.part ?? ({ params: {}, kind: 'box' } as unknown as DesignPart);
    const q = p.params as Record<string, number | undefined>;
    const flat = c.flat ?? (c.part ? flatPart(p) : null);
    let notes: string[] = [];
    const bar = !c.flat && p.kind === 'profile' && p.solidOp === 'extrude' && p.outer && (p.inner?.length || (q.depth ?? q.extrudeDepth ?? q.length ?? 0) > Math.min(q.width ?? 0, q.height ?? 0)) && !(flat && flat.t <= 40);
    if (bar) notes = drawBar(s, p, { ...box, x: cx + fs * 2, w: cw - fs * 4 }, fs);
    else if (flat) notes = drawPlate(s, flat, box, fs);
    else if (p.kind === 'cylinder' || p.kind === 'tube') drawRound(s, q.diameter ?? 1, q.length ?? 1, q.innerDiameter ?? 0, box, fs);
    else if (p.outer) {
      const [y0, y1] = span(p.outer.map((v) => v.y));
      drawRound(s, 2 * Math.max(...p.outer.map((v) => v.x)), y1 - y0, 0, box, fs);
    }
    const text = [...notes, ...(c.note ? [c.note] : [])].flatMap((t) => wrap(t, chars)).slice(0, 4);
    text.forEach((t, k) => s.text(cx + fs * 0.5, cy - ch + fs * (1.5 * (text.length - k) + 0.2), t, fs * 0.9));
  });
  return Math.ceil(cells.length / cols) * ch;
}

export function drawMachineParts(s: Sheet, d: MachineDesign, x: number, top: number, fs: number, width: number): void {
  const byId = new Map(d.parts.map((p) => [p.id, p]));
  const cells = d.bom.filter((l) => !l.bought && l.partId && byId.has(l.partId)).map((l): PartCell => ({
    title: `${l.item}  ${l.name}`, sub: `${l.qty} adet, ${l.material}, ${l.size}`, part: byId.get(l.partId!), note: l.note,
  }));
  drawPartCells(s, cells, x, top, fs, width, 'Sac konturları 1:1 olarak lazer DXF dosyasındadır.');
}
