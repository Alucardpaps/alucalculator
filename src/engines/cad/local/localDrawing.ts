/**
 * 2D drawings of the local part library.
 *
 * Draws the same LocalSpec the 3D solid is built from: main view at the origin,
 * second view to the right, dimensions and a short note. Simplified symbols
 * follow ISO 128 (views), ISO 2203 (gears) and ISO 6410 (threads).
 * Tier: normative sizes from the part, heuristic sheet layout.
 */

import * as THREE from 'three';
import type { Point } from '@/cad/kernel/types';
import type { DesignPart } from '@/design-studio/designStore';
import type { V3 } from '@/design-studio/weldments/chassis/frameKernel';
import { partPoints } from '../AegisAssemblyReview';
import { threeViews, type Sheet, type ViewBody } from './draftSheet';
import { r1, type LocalPart, type LocalSpec, type PlateHole } from './localPartBase';

type Spec<T extends LocalSpec['t']> = Extract<LocalSpec, { t: T }>;

const mirrorX = (p: Point[]) => p.map((q) => ({ x: q.x, y: -q.y }));

/** Sheet distances that grow with the part. */
const scale = (size: number) => ({ gap: size * 0.35 + 25, off: size * 0.06 + 12, fs: size * 0.018 + 3 });

function holes(s: Sheet, list: PlateHole[]) {
  for (const h of list) {
    s.circle(h.x, h.y, h.d);
    s.cross(h.x, h.y, h.d * 0.75);
  }
}

const holeNote = (list: PlateHole[]) => {
  const groups = new Map<string, number>();
  list.forEach((h) => {
    const k = h.metric && h.type === 'tap' ? `M${h.metric}` : h.metric ? `Ø${h.d} (M${h.metric})` : `Ø${h.d}`;
    groups.set(k, (groups.get(k) || 0) + 1);
  });
  return [...groups].map(([k, n]) => `${n}x ${k}`);
};

function plate(s: Sheet, p: Spec<'plate'>) {
  const { w, h, th } = p;
  const { gap, off, fs } = scale(Math.max(w, h));
  if (p.outline) s.poly(p.outline.map((q) => ({ ...q })));
  else {
    s.rect(w, h);
    s.axis(-w / 2 - 8, 0, w / 2 + 8, 0);
    s.axis(0, -h / 2 - 8, 0, h / 2 + 8);
  }
  holes(s, p.holes);
  if (p.pcd) s.circle(0, 0, p.pcd, 'center');
  s.dim({ x: -w / 2, y: h / 2 }, { x: w / 2, y: h / 2 }, off);
  s.dim({ x: -w / 2, y: -h / 2 }, { x: -w / 2, y: h / 2 }, off);
  // Side view with the hole edges behind the surface
  const x = w / 2 + gap;
  s.rect(th, h, x + th / 2, 0);
  for (const y of new Set(p.holes.flatMap((q) => [q.y - q.d / 2, q.y + q.d / 2].map((v) => r1(v))))) s.hidden(x, y, x + th, y);
  s.dim({ x, y: h / 2 }, { x: x + th, y: h / 2 }, off);
  // Pattern spacing between the outer bolt holes
  const bolts = p.holes.filter((q) => Math.hypot(q.x, q.y) > 0.5);
  if (bolts.length > 1 && !p.pcd) {
    const xs = bolts.map((q) => q.x);
    const ys = bolts.map((q) => q.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    if (x1 - x0 > 1) s.dim({ x: x0, y: y0 }, { x: x1, y: y0 }, -(h / 2 + y0 + off));
    if (y1 - y0 > 1) s.dim({ x: x1, y: y0 }, { x: x1, y: y1 }, -(w / 2 - x1 + off * 0.8));
  }
  [...holeNote(p.holes), ...(p.pcd ? [`PCD Ø${p.pcd}`] : [])].forEach((t, i) => s.text(x, -h / 2 - off - i * fs * 1.8, t, fs));
}

function turned(s: Sheet, p: Spec<'turned'>, sectionOnly: boolean) {
  const D = Math.max(...p.steps.map((q) => q.d));
  const L = p.steps.reduce((k, q) => k + q.l, 0);
  const { off, fs } = scale(Math.max(D, Math.min(L, 4 * D)));
  const R = D / 2;
  // End view at the origin
  if (p.key) {
    const { b, t1 } = p.key;
    const y0 = Math.sqrt(R * R - (b / 2) ** 2);
    const a0 = Math.atan2(y0, b / 2);
    const pts: Point[] = [{ x: b / 2, y: R - t1 }, { x: b / 2, y: y0 }];
    const sweep = Math.PI + 2 * a0;
    for (let i = 1; i < 72; i++) pts.push({ x: R * Math.cos(a0 - (sweep * i) / 72), y: R * Math.sin(a0 - (sweep * i) / 72) });
    pts.push({ x: -b / 2, y: y0 }, { x: -b / 2, y: R - t1 });
    s.poly(pts);
    s.dim({ x: -R, y: 0 }, { x: R, y: 0 }, -(R + off), `Ø${D}`);
    s.dim({ x: -b / 2, y: R - t1 }, { x: b / 2, y: R - t1 }, t1 + off, `${b} P9`);
    s.dim({ x: R, y: R - t1 }, { x: R, y: -R }, off, `${r1(D - t1)}`);
  } else {
    for (const d of new Set(p.steps.map((q) => q.d))) s.circle(0, 0, d);
    s.dim({ x: -R, y: 0 }, { x: R, y: 0 }, R + off, `Ø${D}`);
  }
  if (p.bore) {
    s.circle(0, 0, p.bore);
    s.dim({ x: -p.bore / 2, y: 0 }, { x: p.bore / 2, y: 0 }, -(R + off), `Ø${p.bore}`);
  }
  if (p.pcd) s.circle(0, 0, p.pcd, 'center');
  s.cross(0, 0, R + 8);
  holes(s, p.holes);
  if (sectionOnly) return;
  // Longitudinal view
  const x0 = R + off * 3 + 15;
  const pts: Point[] = [];
  let x = x0;
  for (const q of p.steps) {
    pts.push({ x, y: q.d / 2 }, { x: x + q.l, y: q.d / 2 });
    x += q.l;
  }
  s.poly([...pts, ...mirrorX(pts).reverse()]);
  x = x0;
  p.steps.forEach((q, i) => {
    if (i) s.line(x, -Math.min(q.d, p.steps[i - 1].d) / 2, x, Math.min(q.d, p.steps[i - 1].d) / 2);
    if (p.steps.length > 1) {
      s.dim({ x, y: -q.d / 2 }, { x: x + q.l, y: -q.d / 2 }, -(R - q.d / 2 + off));
      s.text(x + q.l / 2 - fs, q.d / 2 + fs * 0.6, `Ø${q.d}`, fs);
    }
    x += q.l;
  });
  for (const y of p.bore ? [-p.bore / 2, p.bore / 2] : []) s.hidden(x0, y, x0 + L, y);
  if (p.key) s.line(x0, R - p.key.t1, x0 + L, R - p.key.t1);
  s.axis(x0 - 8, 0, x0 + L + 8, 0);
  s.dim({ x: x0, y: R }, { x: x0 + L, y: R }, off + (p.steps.length > 1 ? fs * 2 : 0));
  [...holeNote(p.holes), ...(p.pcd ? [`PCD Ø${p.pcd}`] : [])].forEach((t, i) => s.text(x0, -R - off * 1.4 - i * fs * 1.8, t, fs));
}

/** Outline of a rolled or built section, centred on the origin. */
function sectionLoop(p: Spec<'section'>): Point[] {
  const { h, b, tw, tf, r } = p;
  const root = (x: number, y: number, from: number) =>
    r ? Array.from({ length: 7 }, (_, i) => ({ x: x + r + r * Math.cos(from + (i * Math.PI) / 12), y: y - r + r * Math.sin(from + (i * Math.PI) / 12) })) : [{ x, y }];
  if (p.shape === 'I') {
    const q: Point[] = [{ x: b / 2, y: h / 2 }, { x: b / 2, y: h / 2 - tf }, ...root(tw / 2, h / 2 - tf, Math.PI / 2)];
    const flip = (l: Point[], sx: number, sy: number) => l.map((v) => ({ x: v.x * sx, y: v.y * sy }));
    return [...q, ...flip([...q].reverse(), 1, -1), ...flip(q, -1, -1), ...flip([...q].reverse(), -1, 1)];
  }
  if (p.shape === 'U') {
    const q: Point[] = [{ x: -b / 2, y: h / 2 }, { x: b / 2, y: h / 2 }, { x: b / 2, y: h / 2 - tf }, ...root(tw - b / 2, h / 2 - tf, Math.PI / 2)];
    return [...q, ...mirrorX(q).reverse()];
  }
  if (p.shape === 'L') return [[0, 0], [b, 0], [b, tw], [tw, tw], [tw, h], [0, h]].map(([x, y]) => ({ x: x - b / 2, y: y - h / 2 }));
  if (p.shape === 'T') {
    const q = [{ x: b / 2, y: h / 2 }, { x: b / 2, y: h / 2 - tf }, { x: tw / 2, y: h / 2 - tf }, { x: tw / 2, y: -h / 2 }];
    return [...q, ...q.map((v) => ({ x: -v.x, y: v.y })).reverse()];
  }
  // T-slot profile: slot openings only
  const [g, e] = [Math.min(h, b) * 0.1, Math.min(h, b) * 0.3];
  const side = (w: number): Point[] => [{ x: -g, y: w / 2 }, { x: -g, y: w / 2 - e }, { x: g, y: w / 2 - e }, { x: g, y: w / 2 }];
  const turn = (l: Point[], a: number) => l.map((v) => ({ x: r1(v.x * Math.cos(a) + v.y * Math.sin(a)), y: r1(v.y * Math.cos(a) - v.x * Math.sin(a)) }));
  return [
    { x: -b / 2, y: h / 2 }, ...side(h), { x: b / 2, y: h / 2 }, ...turn(side(b), Math.PI / 2),
    { x: b / 2, y: -h / 2 }, ...turn(side(h), Math.PI), { x: -b / 2, y: -h / 2 }, ...turn(side(b), -Math.PI / 2),
  ];
}

function section(s: Sheet, p: Spec<'section'>, sectionOnly: boolean) {
  const { h, b } = p;
  const { off, fs } = scale(Math.max(h, b, sectionOnly ? 0 : Math.min(p.L, 6 * h) / 3));
  if (p.outer) {
    s.poly(p.outer.map((q) => ({ ...q })));
    if (p.inner) s.poly(p.inner.map((q) => ({ ...q })));
  } else s.poly(sectionLoop(p));
  if (p.shape === 'SLOT') s.circle(0, 0, Math.min(h, b) * 0.17);
  if (p.shape !== 'L') s.cross(0, 0, h / 2 + 8);
  s.dim({ x: -b / 2, y: h / 2 }, { x: b / 2, y: h / 2 }, off);
  s.dim({ x: -b / 2, y: -h / 2 }, { x: -b / 2, y: h / 2 }, off);
  const note = [p.label, ...(p.tw ? [p.tf !== p.tw ? `tw = ${p.tw}  tf = ${p.tf}${p.r ? `  r = ${p.r}` : ''}` : `t = ${p.tw}`] : []), `L = ${r1(p.L)}`];
  note.forEach((t, i) => s.text(b / 2 + off, h / 2 + off - i * fs * 1.8, t, fs, !i));
  if (sectionOnly) return;
  // Side view; a long bar is drawn at its true length
  const x = b / 2 + off + fs * 14;
  s.rect(p.L, h, x + p.L / 2, 0);
  const inner = p.shape === 'L' ? [-h / 2 + p.tw] : p.tf ? [h / 2 - p.tf, ...(p.shape === 'T' ? [] : [-h / 2 + p.tf])] : [];
  for (const y of inner) {
    if (p.shape === 'RHS') s.hidden(x, y, x + p.L, y);
    else s.line(x, y, x + p.L, y);
  }
  s.dim({ x, y: -h / 2 }, { x: x + p.L, y: -h / 2 }, -off);
}

function bracket(s: Sheet, p: Spec<'bracket'>) {
  const { w, h, th, len } = p;
  const { gap, off, fs } = scale(Math.max(w, h));
  s.poly([[0, 0], [w, 0], [w, th], [th, th], [th, h], [0, h]].map(([x, y]) => ({ x, y })));
  const side = w + gap; // left view: looking at the wall
  const plan = -gap - len;
  s.rect(len, h, side + len / 2, h / 2);
  s.hidden(side, th, side + len, th);
  s.rect(w, len, w / 2, plan + len / 2);
  s.line(th, plan, th, plan + len);
  for (const q of p.holes) {
    const r = q.d / 2;
    if (q.leg === 'base') {
      s.hidden(q.at - r, 0, q.at - r, th);
      s.hidden(q.at + r, 0, q.at + r, th);
      s.axis(q.at, -5, q.at, th + 5);
      s.circle(q.at, plan + len / 2 - q.z, q.d);
      s.cross(q.at, plan + len / 2 - q.z, q.d * 0.75);
    } else {
      s.hidden(0, q.at - r, th, q.at - r);
      s.hidden(0, q.at + r, th, q.at + r);
      s.axis(-5, q.at, th + 5, q.at);
      s.circle(side + len / 2 + q.z, q.at, q.d);
      s.cross(side + len / 2 + q.z, q.at, q.d * 0.75);
    }
  }
  s.dim({ x: 0, y: 0 }, { x: w, y: 0 }, -off);
  s.dim({ x: 0, y: 0 }, { x: 0, y: h }, off);
  s.dim({ x: w, y: 0 }, { x: w, y: th }, -off);
  s.dim({ x: side, y: h }, { x: side + len, y: h }, off);
  const b = p.holes.find((q) => q.leg === 'base');
  const v = p.holes.find((q) => q.leg === 'wall');
  if (b) s.dim({ x: 0, y: plan }, { x: b.at, y: plan }, -off);
  if (v) s.dim({ x: side + len, y: 0 }, { x: side + len, y: v.at }, -off);
  if (p.holes.length) s.text(side, plan + len / 2, `${p.holes.length}x Ø${p.holes[0].d}`, fs);
}

function gear(s: Sheet, p: Spec<'gear'>) {
  const d = p.m * p.z;
  const da = d + 2 * p.m;
  const df = d - 2.5 * p.m;
  const { gap, off, fs } = scale(da);
  s.circle(0, 0, da);
  s.circle(0, 0, d, 'center');
  s.circle(0, 0, p.bore);
  s.cross(0, 0, da / 2 + 8);
  const x = da / 2 + gap;
  s.rect(p.b, da, x + p.b / 2, 0);
  for (const y of [-d / 2, 0, d / 2]) s.axis(x - 5, y, x + p.b + 5, y);
  for (const k of [-1, 1]) {
    s.line(x, (k * df) / 2, x + p.b, (k * df) / 2); // tooth root, shown in section
    s.hidden(x, (k * p.bore) / 2, x + p.b, (k * p.bore) / 2);
  }
  s.dim({ x: -da / 2, y: 0 }, { x: da / 2, y: 0 }, da / 2 + off, `Ø${r1(da)}`);
  s.dim({ x: -p.bore / 2, y: 0 }, { x: p.bore / 2, y: 0 }, -(da / 2 + off), `Ø${p.bore}`);
  s.dim({ x, y: da / 2 }, { x: x + p.b, y: da / 2 }, off);
  ['Düz dişli', `m = ${p.m}`, `z = ${p.z}`, `d = ${r1(d)}`, `da = ${r1(da)}`, `df = ${r1(df)}`, 'α = 20°'].forEach((t, i) =>
    s.text(x + p.b + off, da / 2 - i * fs * 1.8, t, fs, !i));
}

/** Round part given by a half section {x: radius, y: axial}; axis drawn horizontally. */
function revolved(s: Sheet, profile: Point[], bore: number, notes: string[]) {
  const D = 2 * Math.max(...profile.map((q) => q.x));
  const L = Math.max(...profile.map((q) => q.y));
  const { gap, off, fs } = scale(Math.max(D, L));
  s.circle(0, 0, D);
  if (bore) s.circle(0, 0, bore);
  s.cross(0, 0, D / 2 + 8);
  s.dim({ x: -D / 2, y: 0 }, { x: D / 2, y: 0 }, D / 2 + off, `Ø${r1(D)}`);
  if (bore) s.dim({ x: -bore / 2, y: 0 }, { x: bore / 2, y: 0 }, -(D / 2 + off), `Ø${bore}`);
  const x = D / 2 + gap;
  const top = profile.map((q) => ({ x: r1(x + q.y), y: r1(q.x) }));
  s.poly(top);
  s.poly(mirrorX(top));
  s.axis(x - 8, 0, x + L + 8, 0);
  s.dim({ x, y: D / 2 }, { x: x + L, y: D / 2 }, off);
  notes.forEach((t, i) => s.text(x + L + off, D / 2 - i * fs * 1.8, t, fs, !i));
}

const hexagon = (sw: number, x = 0, y = 0): Point[] =>
  Array.from({ length: 6 }, (_, i) => ({ x: x + (sw / Math.sqrt(3)) * Math.cos((i * Math.PI) / 3), y: y + (sw / Math.sqrt(3)) * Math.sin((i * Math.PI) / 3) }));

/** Side view of a hexagon prism with its axis horizontal. */
function hexSide(s: Sheet, sw: number, x: number, L: number) {
  const R = sw / Math.sqrt(3);
  s.rect(L, 2 * R, x + L / 2, 0);
  for (const k of [-1, 1]) s.line(x, (k * R) / 2, x + L, (k * R) / 2);
}

function bolt(s: Sheet, p: Spec<'bolt'>) {
  const { off, fs } = scale(p.L + p.k);
  const R = p.m / 2;
  // Head starts at x = 0, the shank runs to the right
  if (p.head === 'hex') hexSide(s, p.s, 0, p.k);
  else if (p.head === 'socket') s.rect(p.k, p.s, p.k / 2, 0);
  else s.poly([{ x: 0, y: p.s / 2 }, { x: p.k, y: R }, { x: p.k, y: -R }, { x: 0, y: -p.s / 2 }]);
  // ISO 10642 measures the length over the head
  const tip = p.head === 'countersunk' ? p.L : p.k + p.L;
  s.rect(tip - p.k, p.m, (tip + p.k) / 2, 0);
  for (const k of [-1, 1]) s.line(p.k, k * R * 0.85, tip, k * R * 0.85); // thread core, ISO 6410
  s.axis(-6, 0, tip + 6, 0);
  s.dim({ x: p.head === 'countersunk' ? 0 : p.k, y: -p.s / 2 }, { x: tip, y: -p.s / 2 }, -off);
  if (p.head !== 'countersunk') s.dim({ x: 0, y: p.s / 2 }, { x: p.k, y: p.s / 2 }, off);
  s.dim({ x: tip, y: -R }, { x: tip, y: R }, -off, `M${p.m}`);
  const x = -p.s / 2 - off * 2.5;
  if (p.head === 'hex') s.poly(hexagon(p.s, x));
  else {
    s.circle(x, 0, p.s);
    s.poly(hexagon(p.m * (p.head === 'socket' ? 0.8 : 0.65), x));
  }
  s.cross(x, 0, p.s / 2 + 5);
  s.dim({ x: x - p.s / 2, y: 0 }, { x: x + p.s / 2, y: 0 }, p.s / 2 + off, p.head === 'hex' ? `AA ${p.s}` : `Ø${p.s}`);
  s.text(x - p.s / 2, p.s / 2 + off + fs * 2, `M${p.m}x${r1(p.L)}`, fs, true);
}

function nut(s: Sheet, p: Spec<'nut'>) {
  const { off } = scale(p.s);
  s.poly(hexagon(p.s));
  s.circle(0, 0, p.s * 0.95);
  s.circle(0, 0, p.m * 0.85);
  s.circle(0, 0, p.m, 'center');
  s.cross(0, 0, p.s / 2 + 5);
  s.dim({ x: 0, y: -p.s / 2 }, { x: 0, y: p.s / 2 }, p.s * 0.6 + off, `AA ${p.s}`);
  s.dim({ x: -p.m / 2, y: 0 }, { x: p.m / 2, y: 0 }, -(p.s / 2 + off), `M${p.m}`);
  const x = p.s + off * 1.5;
  hexSide(s, p.s, x, p.h);
  s.axis(x - 5, 0, x + p.h + 5, 0);
  s.dim({ x, y: p.s / Math.sqrt(3) }, { x: x + p.h, y: p.s / Math.sqrt(3) }, off);
}

function bearing(s: Sheet, p: Spec<'bearing'>) {
  const { d, D, B } = p;
  const { gap, off, fs } = scale(D);
  const pm = (d + D) / 2;
  const ball = (D - d) * 0.3; // proportion for the symbol only
  for (const q of [D, pm + ball * 0.6, pm - ball * 0.6, d]) s.circle(0, 0, q);
  const n = Math.max(6, Math.floor((Math.PI * pm) / (ball * 1.45)));
  for (let i = 0; i < n; i++) s.circle(r1((pm / 2) * Math.cos((2 * Math.PI * i) / n)), r1((pm / 2) * Math.sin((2 * Math.PI * i) / n)), r1(ball));
  s.cross(0, 0, D / 2 + 8);
  const x = D / 2 + gap;
  for (const k of [-1, 1]) {
    for (const [a, b] of [[d / 2, pm / 2 - ball * 0.3], [pm / 2 + ball * 0.3, D / 2]]) s.rect(B, b - a, x + B / 2, (k * (a + b)) / 2);
    s.circle(x + B / 2, (k * pm) / 2, r1(ball));
  }
  s.axis(x - 8, 0, x + B + 8, 0);
  s.dim({ x: -D / 2, y: 0 }, { x: D / 2, y: 0 }, D / 2 + off, `Ø${D}`);
  s.dim({ x: -d / 2, y: 0 }, { x: d / 2, y: 0 }, -(D / 2 + off), `Ø${d}`);
  s.dim({ x, y: D / 2 }, { x: x + B, y: D / 2 }, off);
  s.text(x + B + off, D / 2, p.code || 'Rulman', fs, true);
}

function enclosure(s: Sheet, p: Spec<'enclosure'>) {
  const { w, h, d, wall } = p;
  const { gap, off, fs } = scale(Math.max(w, h));
  const i = wall + 6;
  s.rect(w, h);
  s.rect(w - 2 * wall, h - 2 * wall);
  s.axis(0, -h / 2 - 8, 0, h / 2 + 8);
  for (const a of [-1, 1]) for (const b of [-1, 1]) {
    s.circle(a * (w / 2 - i), b * (h / 2 - i), 3.4);
    s.cross(a * (w / 2 - i), b * (h / 2 - i), 4);
  }
  const x = w / 2 + gap;
  s.rect(d, h, x + d / 2, 0);
  for (const k of [-1, 1]) s.hidden(x + wall, k * (h / 2 - wall), x + d, k * (h / 2 - wall));
  s.hidden(x + wall, -h / 2 + wall, x + wall, h / 2 - wall);
  s.dim({ x: -w / 2, y: h / 2 }, { x: w / 2, y: h / 2 }, off);
  s.dim({ x: -w / 2, y: -h / 2 }, { x: -w / 2, y: h / 2 }, off);
  s.dim({ x, y: h / 2 }, { x: x + d, y: h / 2 }, off);
  s.text(x, -h / 2 - off, `t = ${wall} · 4x Ø3.4 (M3)`, fs);
}

function spring(s: Sheet, p: Spec<'spring'>) {
  const { D, wire, L, turns } = p;
  const { off, fs } = scale(Math.max(L, D));
  const x0 = wire / 2;
  const pitch = (L - wire) / turns;
  const zig: Point[] = [];
  for (let i = 0; i <= 2 * turns; i++) zig.push({ x: r1(x0 + (i * pitch) / 2), y: i % 2 ? -D / 2 : D / 2 });
  s.poly(zig, false);
  zig.forEach((q) => s.circle(q.x, q.y, wire));
  s.axis(-8, 0, L + 8, 0);
  s.dim({ x: 0, y: (D + wire) / 2 }, { x: L, y: (D + wire) / 2 }, off, `L0 = ${r1(L)}`);
  s.dim({ x: 0, y: -(D + wire) / 2 }, { x: 0, y: (D + wire) / 2 }, off, `Ø${r1(D + wire)}`);
  [`d = Ø${wire}`, `Dm = ${D}`, `n = ${turns}`].forEach((t, i) => s.text(L + off, D / 2 - i * fs * 1.8, t, fs));
}

const ROUND_BORE = new Set(['tube', 'washer', 'bearing-race', 'gear-blank', 'pulley']);

/** World contour of an extruded profile that runs along a world axis; null when the mesh does not confirm it. */
function worldOutline(p: DesignPart, points: V3[]): ViewBody['outline'] {
  if (p.kind !== 'profile' || p.solidOp !== 'extrude' || !p.outer || p.outer.length < 3) return undefined;
  const e = new THREE.Euler(...([p.rotation.x, p.rotation.y, p.rotation.z].map((v) => (v * Math.PI) / 180) as [number, number, number]), 'XYZ');
  const [ex, d, ez] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((v) => new THREE.Vector3(...(v as V3)).applyEuler(e));
  const axis = ([0, 1, 2] as const).find((k) => Math.abs(d.getComponent(k)) > 0.9999);
  if (axis == null) return undefined;
  const at = new THREE.Vector3(p.position.x, p.position.y, p.position.z);
  const others = [0, 1, 2].filter((k) => k !== axis);
  for (const sign of [1, -1]) {
    const loop = p.outer.map((q) => at.clone().addScaledVector(ex, q.x).addScaledVector(ez, sign * q.y).toArray() as V3);
    if (loop.every((q) => points.some((r) => others.every((k) => Math.abs(q[k] - r[k]) < 0.5)))) return { axis, points: loop };
  }
  return undefined;
}

/** Real part meshes as view bodies. */
export function bodiesOf(parts: DesignPart[]): ViewBody[] {
  return parts.map((p) => {
    const bore = Number(p.params.innerDiameter ?? p.params.bore ?? 0);
    const { x, y, z } = p.rotation;
    const axis = x === 0 && z === 0 ? 1 : Math.abs(x) === 90 && z === 0 ? 2 : Math.abs(z) === 90 && x === 0 ? 0 : null;
    const points = partPoints(p);
    return {
      points,
      outline: worldOutline(p, points),
      bore: ROUND_BORE.has(p.kind) && bore > 0 && axis != null && (axis === 1 || y % 90 === 0 || axis === 2)
        ? { axis, at: [p.position.x, p.position.y, p.position.z], d: bore }
        : undefined,
    };
  });
}

/** Three views of an assembly with a numbered part list. */
export function drawAssembly(s: Sheet, title: string, parts: DesignPart[]) {
  const v = threeViews(s, bodiesOf(parts));
  const count = new Map<string, number>();
  parts.forEach((p) => count.set(p.name, (count.get(p.name) || 0) + 1));
  let y = -v.gap * 0.6;
  s.text(v.sideX, y, title, v.fs, true);
  [...count].slice(0, 30).forEach(([name, n], i) => {
    y -= v.fs * 1.9;
    s.text(v.sideX, y, `${i + 1}. ${n}x ${name}`, v.fs);
  });
}

/** Draws one library part on the sheet. `sectionOnly` leaves out the side view. */
export function drawLocalPart(s: Sheet, part: LocalPart, sectionOnly: boolean) {
  const p = part.spec;
  switch (p.t) {
    case 'plate': return plate(s, p);
    case 'turned': return turned(s, p, sectionOnly);
    case 'section': return section(s, p, sectionOnly);
    case 'bracket': return bracket(s, p);
    case 'gear': return gear(s, p);
    case 'pulley': return revolved(s, p.profile, p.bore, ['V kasnak', p.groove, `Ø${p.datum} hesap çapı`, 'DIN 2211']);
    case 'vase': return revolved(s, p.profile, 0, []);
    case 'bolt': return bolt(s, p);
    case 'nut': return nut(s, p);
    case 'bearing': return bearing(s, p);
    case 'enclosure': return enclosure(s, p);
    case 'spring': return spring(s, p);
    case 'hexbar': {
      const { off } = scale(p.s);
      s.poly(hexagon(p.s));
      s.cross(0, 0, p.s / 2 + 6);
      s.dim({ x: 0, y: -p.s / 2 }, { x: 0, y: p.s / 2 }, p.s * 0.6 + off, `AA ${p.s}`);
      const x = p.s + off * 1.5;
      hexSide(s, p.s, x, p.L);
      s.dim({ x, y: p.s / Math.sqrt(3) }, { x: x + p.L, y: p.s / Math.sqrt(3) }, off);
      return;
    }
    case 'sphere':
      s.circle(0, 0, p.d);
      s.cross(0, 0, p.d / 2 + 8);
      return s.dim({ x: -p.d / 2, y: 0 }, { x: p.d / 2, y: 0 }, p.d / 2 + scale(p.d).off, `SØ${p.d}`);
    case 'cone': {
      const { off, gap } = scale(Math.max(p.d, p.h));
      s.poly([{ x: -p.d / 2, y: 0 }, { x: p.d / 2, y: 0 }, { x: 0, y: p.h }]);
      s.axis(0, -8, 0, p.h + 8);
      s.dim({ x: -p.d / 2, y: 0 }, { x: p.d / 2, y: 0 }, -off, `Ø${p.d}`);
      s.dim({ x: -p.d / 2, y: 0 }, { x: -p.d / 2, y: p.h }, off);
      s.circle(0, -gap - p.d / 2, p.d);
      return s.cross(0, -gap - p.d / 2, p.d / 2 + 8);
    }
    case 'torus': {
      const D = p.inner + 2 * p.cord;
      const { off, gap } = scale(D);
      s.circle(0, 0, D);
      s.circle(0, 0, p.inner);
      s.cross(0, 0, D / 2 + 8);
      s.dim({ x: -p.inner / 2, y: 0 }, { x: p.inner / 2, y: 0 }, -(D / 2 + off), `Ø${p.inner}`);
      const x = D / 2 + gap;
      for (const k of [-1, 1]) s.circle(x + p.cord / 2, (k * (p.inner + p.cord)) / 2, p.cord);
      return s.dim({ x, y: D / 2 - p.cord / 2 }, { x: x + p.cord, y: D / 2 - p.cord / 2 }, off, `Ø${p.cord}`);
    }
    case 'assembly': return drawAssembly(s, part.name.tr, part.parts || []);
  }
}
