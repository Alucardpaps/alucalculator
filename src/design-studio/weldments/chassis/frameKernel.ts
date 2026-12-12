/**
 * Welded frame kernel: turns centre-lines + sections (hollow sections or bent
 * sheet) into cut-to-length members, plates, sheet panels, gussets, weld beads,
 * a cut list and flat blanks. Pure math, no React/DOM.
 *
 * Conventions: millimetres, Y up, floor at Y = 0.
 * Members are listed in priority order: a later member is trimmed to the face of
 * an earlier one it ends on, with the saw angle that follows from the geometry.
 * An earlier member runs through the corner it shares with perpendicular ones.
 *
 * Tier and sources
 *  - Section area and corner radii: cold-formed hollow sections, EN 10219-2
 *    (ro = 2t, ri = t for t ≤ 6; ro = 2.5t, ri = 1.5t for 6 < t ≤ 10).
 *    Checked against a published 80x80x5 row: 14.4 cm², 11.3 kg/m.
 *  - Fillet welds: minimum throat 3 mm, EN 1993-1-8 §4.5.2(2). Throat = wall
 *    thickness of the thinner part is a heuristic for full-strength joints.
 *  - Sheet panels: stitch welds 40 mm every 150 mm, heuristic against distortion.
 *  - Width-to-thickness limits (class 3): EN 1993-1-1 Table 5.2, EN 1993-1-4
 *    Table 5.2, EN 1999-1-1 Table 6.2 (class A, with welds).
 *  - Bent sections and blanks: see sheetParts.ts.
 */

import type { DesignPart } from '../../designStore';
import { ISO_METRIC_HOLES, type HoleItem } from '../../holeStandards';
import type { WeldBead, WeldFillerWire } from '../weldmentTypes';

import {
  BlankList, channelOutline, closedOutline, developChannel, polygonProps, rectOutline,
  isRolled, type P2, type SectionForm, type SheetBlank,
} from './sheetParts';
import { IPE_PROFILES, L_ANGLES, UPN_PROFILES } from '@/data/steelProfileStandards';

const centroidY = (p: P2[]) => {
  let [a, cy] = [0, 0];
  p.forEach((q, i) => { const n = p[(i + 1) % p.length]; const c = q.x * n.y - n.x * q.y; a += c; cy += (q.y + n.y) * c; });
  return cy / (3 * a);
};

export type V3 = [number, number, number];

export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const sub = (a: V3, b: V3): V3 => add(a, b, -1);
export const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const len = (a: V3) => Math.sqrt(dot(a, a));
export const unit = (a: V3): V3 => scale(a, 1 / (len(a) || 1));
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const round = (v: number, d = 3) => {
  const r = Number(v.toFixed(d));
  return r === 0 ? 0 : r;
};

// ─── Sections ────────────────────────────────────────────────────────

/** Rectangular section: b = width, h = height, t = wall (mm). */
export interface HollowSection {
  b: number;
  h: number;
  t: number;
  /** Default: tube. */
  form?: SectionForm;
  /** Inner bend radius of bent forms, default t; root radius of rolled forms. */
  r?: number;
  /** Rolled forms: flange thickness (t is the web). */
  tf?: number;
}

/**
 * Catalogue section of a rolled form at least as stiff as the given one (bending over h).
 * Sizes from EN 10365 (UPN, IPE) and EN 10056-1 (angles).
 */
export function rolledSection(form: 'upn' | 'ipe' | 'angle', s: HollowSection): HollowSection {
  const exact = rolledOf({ ...s, form });
  if (exact) return 'Iy' in exact ? { h: exact.h, b: exact.b, t: exact.tw, tf: exact.tf, r: exact.r, form } : { h: exact.a, b: exact.b, t: exact.t, tf: exact.t, r: exact.t, form };
  if (form === 'angle') {
    const want = Math.max(s.h, s.b) * 0.8;
    const q = L_ANGLES.find((a) => a.a >= want) ?? L_ANGLES[L_ANGLES.length - 1];
    return { h: q.a, b: q.b, t: q.t, tf: q.t, r: q.t, form };
  }
  const list = form === 'upn' ? UPN_PROFILES : IPE_PROFILES;
  const need = s.tf ? 0 : sectionProps({ h: s.h, b: s.b, t: s.t }).IyMm4;
  const q = list.find((p) => p.Iy * 1e4 >= need * 0.98) ?? list[list.length - 1];
  return { h: q.h, b: q.b, t: q.tw, tf: q.tf, r: q.r, form };
}

const rolledOf = (s: HollowSection) => {
  if (s.form === 'angle') return L_ANGLES.find((q) => q.a === s.h && q.t === s.t);
  return (s.form === 'upn' ? UPN_PROFILES : IPE_PROFILES).find((q) => q.h === s.h && q.b === s.b);
};

/** Rolled outlines without root radii; area and inertia come from the catalogue. Web of a U at -x, open to +x. */
function rolledOutline(s: HollowSection): P2[] {
  const [h, b, tw, tf] = [s.h / 2, s.b, s.t, s.tf ?? s.t];
  const pts: [number, number][] = s.form === 'angle'
    ? [[0, 0], [b, 0], [b, tw], [tw, tw], [tw, s.h], [0, s.h]].map(([x, y]) => [x - b / 2, y - h])
    : s.form === 'upn'
      ? [[b, -h], [b, -h + tf], [tw, -h + tf], [tw, h - tf], [b, h - tf], [b, h], [0, h], [0, -h]].map(([x, y]) => [x - b / 2, y])
      : [[-b / 2, -h], [b / 2, -h], [b / 2, -h + tf], [tw / 2, -h + tf], [tw / 2, h - tf], [b / 2, h - tf], [b / 2, h], [-b / 2, h], [-b / 2, h - tf], [-tw / 2, h - tf], [-tw / 2, -h + tf], [-b / 2, -h + tf]];
  return pts.map(([x, y]) => ({ x: round(x), y: round(y) }));
}

const bendR = (s: HollowSection) => s.r || s.t;
/** Overall flange of the bent U inside a section. */
const flangeOf = (s: HollowSection) => (s.form === 'box' ? s.b - s.t : s.b);

export interface SectionProps {
  areaMm2: number;
  /** Second moment / elastic modulus about the horizontal axis (bending over h). */
  IyMm4: number;
  WyMm3: number;
}

export const sectionLabel = (s: HollowSection) =>
  s.form === 'angle' ? `L ${s.h}x${s.b}x${s.t}` : s.form === 'upn' ? `UPN ${s.h}` : s.form === 'ipe' ? `IPE ${s.h}` :
  `${s.form === 'channel' ? 'U ' : s.form === 'box' ? 'U+PL ' : ''}${s.h}x${s.b}x${s.t}`;

function cornerRadii(t: number) {
  if (t <= 6) return { ro: 2 * t, ri: t };
  if (t <= 10) return { ro: 2.5 * t, ri: 1.5 * t };
  return { ro: 3 * t, ri: 2 * t };
}

function roundedRect(b: number, h: number, r: number, steps = 3): P2[] {
  const rr = Math.max(0.01, Math.min(r, b / 2 - 0.01, h / 2 - 0.01));
  const pts: P2[] = [];
  const corners: [number, number, number][] = [
    [b / 2 - rr, h / 2 - rr, 0],
    [-b / 2 + rr, h / 2 - rr, 90],
    [-b / 2 + rr, -h / 2 + rr, 180],
    [b / 2 - rr, -h / 2 + rr, 270],
  ];
  for (const [cx, cy, a0] of corners) {
    for (let i = 0; i <= steps; i++) {
      const a = ((a0 + (90 * i) / steps) * Math.PI) / 180;
      pts.push({ x: round(cx + rr * Math.cos(a)), y: round(cy + rr * Math.sin(a)) });
    }
  }
  return pts;
}

export function sectionOutline(s: HollowSection): { outer: P2[]; inner?: P2[] } {
  if (isRolled(s.form)) return { outer: rolledOutline(s) };
  if (s.form === 'channel') return { outer: channelOutline(s.h, s.b, s.t, bendR(s)) };
  if (s.form === 'box') return closedOutline(s.h, s.b, s.t, bendR(s));
  const { ro, ri } = cornerRadii(s.t);
  return {
    outer: roundedRect(s.b, s.h, ro),
    inner: roundedRect(s.b - 2 * s.t, s.h - 2 * s.t, ri),
  };
}

export function sectionProps(s: HollowSection): SectionProps {
  if (isRolled(s.form)) {
    const q = rolledOf(s);
    const o = polygonProps(rolledOutline(s));
    // Angles: about the axis parallel to a leg through the centroid (EN 10056-1 tables give Iy = Iz)
    const cy = s.form === 'angle' ? centroidY(rolledOutline(s)) : 0;
    const I = q && 'Iy' in q ? q.Iy * 1e4 : o.Ix - o.area * cy * cy;
    return { areaMm2: q ? q.A : o.area, IyMm4: I, WyMm3: I / (s.h / 2 + Math.abs(cy)) };
  }
  if (s.form === 'channel' || s.form === 'box') {
    const { outer, inner } = sectionOutline(s);
    const o = polygonProps(outer);
    const i = inner ? polygonProps(inner) : { area: 0, Ix: 0 };
    const I = o.Ix - i.Ix;
    return { areaMm2: o.area - i.area, IyMm4: I, WyMm3: I / (s.h / 2) };
  }
  const { ro, ri } = cornerRadii(s.t);
  const bi = s.b - 2 * s.t;
  const hi = s.h - 2 * s.t;
  const areaMm2 = s.b * s.h - bi * hi - (4 - Math.PI) * (ro * ro - ri * ri);
  // Full rectangles minus the missing corner spandrels (own inertia + Steiner).
  const spandrel = (r: number, half: number) => {
    const A = (1 - Math.PI / 4) * r * r;
    const c = half - ((10 - 3 * Math.PI) / (12 - 3 * Math.PI)) * r;
    const own = (1 / 3 - Math.PI / 16 - 1 / (9 * (4 - Math.PI))) * r ** 4;
    return 4 * (own + A * c * c);
  };
  const IyMm4 =
    (s.b * s.h ** 3 - bi * hi ** 3) / 12 - (spandrel(ro, s.h / 2) - spandrel(ri, hi / 2));
  return { areaMm2, IyMm4, WyMm3: IyMm4 / (s.h / 2) };
}

export function isValidSection(s: HollowSection): boolean {
  if (isRolled(s.form)) return s.t > 0 && s.h >= 20 && s.b >= 20;
  if (s.form === 'channel' || s.form === 'box') {
    const corner = bendR(s) + s.t;
    return s.t >= 1 && s.t <= 12 && s.b >= 15 && s.h >= 15 && flangeOf(s) >= Math.max(7 * s.t, corner + 2) && s.h >= 2 * corner + 2;
  }
  return s.t >= 1 && s.b >= 15 && s.h >= 15 && Math.min(s.b, s.h) > 4 * s.t;
}

// ─── Materials ──────────────────────────────────────────────────────────────

export interface FrameMaterial {
  id: string;
  densityGCm3: number;
  /** Design strength in the welded zone, MPa (characteristic / γM). */
  fdWelded: number;
  E: number;
  filler: WeldFillerWire;
  color: string;
  /** Inner bend radius / thickness for press braking (shop rule). */
  bendFactor: number;
  /** Upper tensile strength for the press-brake force, MPa. */
  rmMax: number;
  /** Class 3 limits c/t: internal flange, outstand flange, web in bending. */
  slender: [number, number, number];
}

/**
 * fdWelded: S235 fy 235 / 1.0 (EN 1993-1-1); 1.4301 fy 210 / 1.1 (EN 1993-1-4);
 * 6061-T6 heat-affected zone fo,haz 115 / 1.1 (EN 1999-1-1).
 */
export const FRAME_MATERIALS: Record<string, FrameMaterial> = {
  'steel-s235': { id: 'steel-s235', densityGCm3: 7.85, fdWelded: 235, E: 210000, filler: 'ER70S-6', color: '#64748b', bendFactor: 1, rmMax: 510, slender: [42, 14, 124] },
  'steel-304': { id: 'steel-304', densityGCm3: 7.93, fdWelded: 190, E: 200000, filler: 'ER308L', color: '#cbd5e1', bendFactor: 1, rmMax: 720, slender: [37, 14, 90] },
  'al-6061-t6': { id: 'al-6061-t6', densityGCm3: 2.7, fdWelded: 104, E: 70000, filler: 'AlMg5_5356', color: '#94a3b8', bendFactor: 3, rmMax: 310, slender: [18, 5, 45] },
};

// ─── Input specs ────────────────────────────────────────────────────────────

export interface MemberSpec {
  /** Stable part key; the part id becomes `${idPrefix}-${key}`. Default: a running number. */
  key?: string;
  name: string;
  from: V3;
  to: V3;
  section: HollowSection;
  /** Explicit saw planes (normal) for ends that do not land on another member. */
  cutFrom?: V3;
  cutTo?: V3;
}

/** Axis-aligned plate given by its centre and full size (X, Y, Z). */
export interface PlateSpec {
  key?: string;
  name: string;
  center: V3;
  size: V3;
  /** Hole pattern on the top face, local X/Z offsets. */
  holes?: { size: HoleItem['size']; type: HoleItem['type']; at: [number, number][] };
  /** Through bore along Z in the plate centre (lifting lugs), mm diameter. */
  boreZ?: number;
}

/** Sheet lying on (dir 1) or under (dir -1) the frame. */
export interface PanelSpec {
  key?: string;
  name: string;
  /** Frame outline it covers. */
  x: [number, number];
  z: [number, number];
  /** Height of the frame face it touches. */
  y: number;
  dir: 1 | -1;
  t: number;
  /** Overall depth of the two long edges bent over the frame; 0 = flat sheet. */
  flange: number;
  /** Clearance between bent edge and frame. */
  gap?: number;
  /** The short edges have no member under them. */
  freeEnds?: boolean;
}

/** Triangular gusset in the corner `at`, along directions a and b. */
export interface GussetSpec {
  key?: string;
  name: string;
  at: V3;
  a: V3;
  b: V3;
  legMm: number;
  thicknessMm: number;
}

export interface FrameSpec {
  members: MemberSpec[];
  plates?: PlateSpec[];
  gussets?: GussetSpec[];
  panels?: PanelSpec[];
  materialId?: string;
  idPrefix?: string;
}

// ─── Output ─────────────────────────────────────────────────────────────────

export interface CutListLine {
  section: string;
  /** Long-point length to set on the saw stop, mm. */
  lengthMm: number;
  /** Saw angle at each end, degrees from square. */
  angles: [number, number];
  qty: number;
  massKg: number;
  names: string[];
}

export interface PlateListLine {
  name: string;
  sizeMm: string;
  qty: number;
  massKg: number;
}

export interface FrameSolid {
  id: string;
  type: 'member' | 'plate' | 'gusset' | 'panel';
  corners: V3[];
}

export interface FrameResult {
  parts: DesignPart[];
  beads: WeldBead[];
  cutList: CutListLine[];
  plateList: PlateListLine[];
  /** Every part cut from sheet, with its flat contour. Bent members and panels appear only here. */
  sheets: SheetBlank[];
  /** U members loaded from both sides, therefore closed with a cover strip. */
  closed: string[];
  stock: { section: string; totalM: number; bars: number; tooLong: boolean }[];
  solids: FrameSolid[];
  massKg: number;
  weldLengthMm: number;
  size: V3;
  issues: string[];
}

export const STOCK_BAR_MM = 6000;
export const SAW_KERF_MM = 3;
/** Stitch weld for sheet panels: segment and centre distance. */
const STITCH_MM = 40;
const STITCH_PITCH_MM = 150;

/** Edge and face directions of a member prism or a box, from the corner order used in this file. */
function solidDirs(s: FrameSolid): { edges: V3[]; faces: V3[] } {
  const e = (i: number, j: number) => unit(sub(s.corners[j], s.corners[i]));
  if (s.type !== 'member') {
    const edges = [e(0, 1), e(0, 2), e(0, 4)];
    return { edges, faces: edges };
  }
  const [u, w, d, u2, w2] = [e(0, 1), e(0, 3), e(0, 4), e(4, 5), e(4, 7)];
  return { edges: [u, w, d, u2, w2], faces: [cross(u, d), cross(w, d), cross(u, w), cross(u2, w2)] };
}

/** Solids of one part share the id before "~". */
export const solidPartId = (id: string) => id.split('~')[0];

/** Pairs of part ids that run through each other by more than `tol` mm (separating axis test). Gussets are not checked. */
export function findOverlaps(solids: FrameSolid[], tol = 1.5): [string, string][] {
  const list = solids.filter((s) => s.type !== 'gusset').map((s) => ({ s, id: solidPartId(s.id), dirs: solidDirs(s) }));
  const out = new Map<string, [string, string]>();
  list.forEach((a, i) => list.slice(i + 1).forEach((b) => {
    if (a.id === b.id) return;
    const apart = (n: V3) => {
      if (len(n) < 0.05) return false;
      const k = unit(n);
      const [p, q] = [a.s.corners.map((v) => dot(v, k)), b.s.corners.map((v) => dot(v, k))];
      return Math.min(Math.max(...p) - Math.min(...q), Math.max(...q) - Math.min(...p)) < tol;
    };
    if (([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as V3[]).some(apart)) return;
    if ([...a.dirs.faces, ...b.dirs.faces].some(apart)) return;
    if (a.dirs.edges.some((p) => b.dirs.edges.some((q) => apart(cross(p, q))))) return;
    out.set(`${a.id}|${b.id}`, [a.id, b.id]);
  }));
  return [...out.values()];
}

// ─── Internals ──────────────────────────────────────────────────────────────

/** Oriented box: centre, three unit axes, three half sizes. */
interface Obb {
  id: string;
  c: V3;
  ax: [V3, V3, V3];
  half: V3;
}

interface Member {
  id: string;
  spec: MemberSpec;
  /** Local axes: X = width (u), Y = length (d), Z = height (w). */
  u: V3;
  d: V3;
  w: V3;
  a: V3;
  b: V3;
  nA: V3;
  nB: V3;
  hitA: number;
  hitB: number;
}

/** World direction of the open side of a bent U. */
const openSide = (m: Member): V3 | undefined => (m.spec.section.form === 'channel' ? m.u : undefined);

/** Euler XYZ (degrees) for a rotation whose columns are the local axes. */
export function eulerFromAxes(x: V3, y: V3, z: V3) {
  const deg = 180 / Math.PI;
  const m13 = Math.max(-1, Math.min(1, z[0]));
  const ry = Math.asin(m13);
  let rx: number;
  let rz: number;
  if (Math.abs(m13) < 0.9999999) {
    rx = Math.atan2(-z[1], z[2]);
    rz = Math.atan2(-y[0], x[0]);
  } else {
    rx = Math.atan2(y[2], y[1]);
    rz = 0;
  }
  return { x: round(rx * deg, 4), y: round(ry * deg, 4), z: round(rz * deg, 4) };
}

function memberAxes(d: V3): { u: V3; w: V3 } {
  const up: V3 = Math.abs(d[1]) > 0.999 ? [0, 0, 1] : [0, 1, 0];
  const w = unit(sub(up, scale(d, dot(up, d))));
  return { u: cross(d, w), w };
}

const memberObb = (m: Member): Obb => ({
  id: m.id,
  c: scale(add(m.a, m.b), 0.5),
  ax: [m.u, m.d, m.w],
  half: [m.spec.section.b / 2, len(sub(m.b, m.a)) / 2, m.spec.section.h / 2],
});

const supportHalf = (m: Member, dir: V3) =>
  (m.spec.section.b / 2) * Math.abs(dot(m.u, dir)) + (m.spec.section.h / 2) * Math.abs(dot(m.w, dir));

/** Distance along `dir` from p (inside the box) to the box surface, with the exit face normal. */
function exitFace(box: Obb, p: V3, dir: V3): { s: number; n: V3 } | null {
  const rel = sub(p, box.c);
  let best: { s: number; n: V3 } | null = null;
  for (let k = 0; k < 3; k++) {
    const q = dot(rel, box.ax[k]);
    if (Math.abs(q) > box.half[k] + 1) return null;
    const v = dot(dir, box.ax[k]);
    if (Math.abs(v) < 1e-6) continue;
    const sign = v > 0 ? 1 : -1;
    const s = (sign * box.half[k] - q) / v;
    if (!best || s < best.s) best = { s, n: scale(box.ax[k], sign) };
  }
  return best;
}

/** How far the box surface continues past an edge at centre c, offset e along t. */
function marginBeyond(box: Obb, c: V3, t: V3, e: number): number {
  for (let k = 0; k < 3; k++) {
    const p = dot(t, box.ax[k]);
    if (Math.abs(p) > 0.95) {
      const along = dot(sub(c, box.c), box.ax[k]) * Math.sign(p);
      return box.half[k] - (along + e);
    }
  }
  return 0;
}

export function filletLeg(tMin: number): number {
  const throat = Math.max(3, tMin);
  return Math.ceil(throat * Math.SQRT2 * 2) / 2;
}

const cutSlope = (m: Member, n: V3) => {
  const dn = dot(m.d, n);
  return { x: -dot(m.u, n) / dn, z: -dot(m.w, n) / dn };
};

function memberCorners(m: Member, box?: [number, number, number, number]): V3[] {
  const { b, h } = m.spec.section;
  const [x0, x1, z0, z1] = box || [-b / 2, b / 2, -h / 2, h / 2];
  const sA = cutSlope(m, m.nA);
  const sB = cutSlope(m, m.nB);
  const out: V3[] = [];
  for (const [p, s] of [[m.a, sA], [m.b, sB]] as const) {
    for (const [x, z] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]) {
      out.push(add(add(add(p, m.u, x), m.w, z), m.d, x * s.x + z * s.z));
    }
  }
  return out;
}

/** Convex pieces of a member for previews and drawings. */
function memberSolids(m: Member): V3[][] {
  const { b, h, t, form } = m.spec.section;
  if (form !== 'channel') return [memberCorners(m)];
  return [
    memberCorners(m, [-b / 2, -b / 2 + t, -h / 2, h / 2]),
    memberCorners(m, [-b / 2 + t, b / 2, h / 2 - t, h / 2]),
    memberCorners(m, [-b / 2 + t, b / 2, -h / 2, -h / 2 + t]),
  ];
}

const boxCorners = (lo: V3, hi: V3): V3[] =>
  [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]] as V3);

export function buildFrame(spec: FrameSpec): FrameResult {
  const mat = FRAME_MATERIALS[spec.materialId || 'steel-s235'] || FRAME_MATERIALS['steel-s235'];
  const prefix = spec.idPrefix || 'frame';
  const issues: string[] = [];

  // 1. Local axes
  const members: Member[] = [];
  spec.members.forEach((raw, i) => {
    const bent = raw.section.form === 'channel' || raw.section.form === 'box';
    const rolled = isRolled(raw.section.form) && !rolledOf(raw.section) ? rolledSection(raw.section.form as 'upn', raw.section) : null;
    const s = bent ? { ...raw, section: { ...raw.section, r: raw.section.r || mat.bendFactor * raw.section.t } } : rolled ? { ...raw, section: rolled } : raw;
    if (!isValidSection(s.section)) {
      issues.push(`${s.name}: invalid section ${sectionLabel(s.section)}`);
      return;
    }
    if (len(sub(s.to, s.from)) < 5) {
      issues.push(`${s.name}: zero length`);
      return;
    }
    const d = unit(sub(s.to, s.from));
    const { u, w } = memberAxes(d);
    members.push({ id: `${prefix}-${raw.key ?? `m${i + 1}`}`, spec: s, u, d, w, a: s.from, b: s.to, nA: d, nB: d, hitA: -1, hitB: -1 });
  });

  // 2. Trim to earlier members, or run through a shared corner
  members.forEach((m, i) => {
    const trimEnd = (p: V3, inward: V3, explicit?: V3): { p: V3; n: V3; hit: number } => {
      if (explicit) return { p, n: unit(explicit), hit: -1 };
      let best: { s: number; n: V3; hit: number } | null = null;
      for (let j = 0; j < i; j++) {
        const o = members[j];
        if (Math.abs(dot(o.d, m.d)) > 0.985) continue;
        const e = exitFace(memberObb(o), p, inward);
        if (e && e.s > 0 && (!best || e.s > best.s + 1e-6)) best = { ...e, hit: j };
      }
      if (best) return { p: add(p, inward, best.s), n: best.n, hit: best.hit };
      let ext = 0;
      for (let j = i + 1; j < members.length; j++) {
        const o = members[j];
        if (Math.abs(dot(o.d, m.d)) > 0.2) continue;
        if (len(sub(o.a, p)) < 1 || len(sub(o.b, p)) < 1) ext = Math.max(ext, supportHalf(o, m.d));
      }
      return { p: add(p, inward, -ext), n: m.d, hit: -1 };
    };
    const A = trimEnd(m.a, m.d, m.spec.cutFrom);
    const B = trimEnd(m.b, scale(m.d, -1), m.spec.cutTo);
    if (dot(sub(B.p, A.p), m.d) < 5) {
      issues.push(`${m.spec.name}: no length left after trimming`);
      return;
    }
    m.a = A.p; m.nA = A.n; m.hitA = A.hit;
    m.b = B.p; m.nB = B.n; m.hitB = B.hit;
  });

  // 2b. Turn the open side of bent sections away from everything that lands on them
  const closed: string[] = [];
  const centre: V3 = members.length
    ? scale(members.reduce<V3>((c, m) => add(add(c, m.a, 0.5), m.b, 0.5), [0, 0, 0]), 1 / members.length)
    : [0, 0, 0];
  members.forEach((m, i) => {
    const sec = m.spec.section;
    if (sec.form !== 'channel' && sec.form !== 'box' && sec.form !== 'upn') return;
    const blocked: V3[] = [];
    members.forEach((o) => {
      if (o.hitA === i) blocked.push(dot(o.nA, o.d) > 0 ? o.nA : scale(o.nA, -1));
      if (o.hitB === i) blocked.push(dot(o.nB, o.d) < 0 ? o.nB : scale(o.nB, -1));
    });
    const obb = memberObb(m);
    const onFace = (p: V3, n: V3) =>
      Math.abs(dot(sub(p, obb.c), n) - supportHalf(m, n)) < 1 &&
      [0, 1, 2].every((k) => Math.abs(dot(sub(p, obb.c), obb.ax[k])) <= obb.half[k] + 1);
    for (const g of spec.gussets || []) {
      const [a, b] = [unit(g.a), unit(g.b)];
      if (onFace(add(g.at, b, g.legMm / 2), a)) blocked.push(a);
      if (onFace(add(g.at, a, g.legMm / 2), b)) blocked.push(b);
    }
    const mc = memberCorners(m);
    const [lo, hi] = [0, 1, 2].map((k) => mc.map((c) => c[k])).reduce<[number[], number[]]>(
      ([l, h], v) => [[...l, Math.min(...v)], [...h, Math.max(...v)]], [[], []]);
    for (const q of spec.panels || []) {
      if (!q.flange) continue;
      const tip = q.y + q.dir * (q.t - q.flange);
      if (Math.min(hi[0], q.x[1]) - Math.max(lo[0], q.x[0]) < 5) continue;
      if (Math.min(hi[1], Math.max(q.y, tip)) - Math.max(lo[1], Math.min(q.y, tip)) < 1) continue;
      if (Math.abs(hi[2] - q.z[1]) < 1) blocked.push([0, 0, 1]);
      if (Math.abs(lo[2] - q.z[0]) < 1) blocked.push([0, 0, -1]);
    }
    const sides: V3[] = [m.u, scale(m.u, -1)];
    if (Math.abs(sec.b - sec.h) < 0.01) sides.push(m.w, scale(m.w, -1));
    const out = sub(obb.c, centre);
    const rank = (n: V3) => (blocked.some((q) => dot(q, n) > 0.5) ? 1e6 : 0) - dot(out, n);
    const best = [...sides].sort((p, q) => rank(p) - rank(q))[0];
    if (sec.form === 'channel' && rank(best) > 1e5) {
      closed.push(m.spec.name);
      m.spec = { ...m.spec, section: { ...sec, form: 'box' } };
    }
    m.u = best;
    m.w = cross(best, m.d);
  });

  const parts: DesignPart[] = [];
  const solids: FrameSolid[] = [];
  const blanks = new BlankList(mat.rmMax);
  const beads: WeldBead[] = [];
  const cut = new Map<string, CutListLine>();
  const plateLines = new Map<string, PlateListLine>();
  let massKg = 0;

  const basePart = { visible: true, locked: false, parentId: null, scale: { x: 1, y: 1, z: 1 }, materialId: mat.id };
  const pos = (p: V3) => ({ x: round(p[0]), y: round(p[1]), z: round(p[2]) });

  // 3. Member solids + cut list
  for (const m of members) {
    const { section } = m.spec;
    const { outer, inner } = sectionOutline(section);
    const L = len(sub(m.b, m.a));
    const sA = cutSlope(m, m.nA);
    const sB = cutSlope(m, m.nB);
    const area = sectionProps(section).areaMm2;
    const mass = (area * L * mat.densityGCm3) / 1e6;
    massKg += mass;
    const corners = memberCorners(m);
    const along = corners.map((c) => dot(sub(c, m.a), m.d));
    const longPoint = Math.max(...along) - Math.min(...along);
    const angle = (n: V3) => round((Math.acos(Math.min(1, Math.abs(dot(m.d, n)))) * 180) / Math.PI, 1);
    const angles = [angle(m.nA), angle(m.nB)].sort((x, y) => x - y) as [number, number];

    parts.push({
      ...basePart,
      id: m.id,
      kind: 'profile',
      name: m.spec.name,
      color: mat.color,
      position: pos(scale(add(m.a, m.b), 0.5)),
      rotation: eulerFromAxes(m.u, m.d, m.w),
      params: {
        width: section.b,
        height: section.h,
        wall: section.t,
        extrudeDepth: round(L),
        length: round(L),
        sectionAreaMm2: round(area, 2),
        cutStartX: round(sA.x, 6), cutStartZ: round(sA.z, 6),
        cutEndX: round(sB.x, 6), cutEndZ: round(sB.z, 6),
      },
      outer,
      inner: inner ? [inner] : undefined,
      solidOp: 'extrude',
      designStandard: `${section.form === 'angle' ? 'EN 10056-1' : isRolled(section.form) ? 'EN 10365' : section.form && section.form !== 'tube' ? 'DIN 6935' : 'EN 10219'} ${sectionLabel(section)}`,
    });
    memberSolids(m).forEach((c, k) => solids.push({ id: k ? `${m.id}~${k}` : m.id, type: 'member', corners: c }));

    if (section.form === 'channel' || section.form === 'box') {
      const { b, h, t } = section;
      const coverKg = section.form === 'box' ? (h * t * L * mat.densityGCm3) / 1e6 : 0;
      const dev = developChannel(h, flangeOf(section), t, bendR(section), L, -b / 2, sA, sB);
      const uLabel = `U ${h}x${flangeOf(section)}x${t} L=${round(longPoint, 1)}`;
      blanks.add('channel', uLabel, m.spec.name, t, dev.outline, mass - coverKg, { bendLines: dev.bendLines });
      if (coverKg) {
        const x = b / 2 - t / 2;
        const end = (q: { x: number; z: number }, y: number, z: number): P2 => ({ x: z + h / 2, y: y + x * q.x + z * q.z });
        const strip = [end(sA, 0, -h / 2), end(sA, 0, h / 2), end(sB, L, h / 2), end(sB, L, -h / 2)];
        const y0 = Math.min(...strip.map((q) => q.y));
        blanks.add('cover', `PL ${round(L, 1)}x${h}x${t}`, m.spec.name, t, strip.map((q) => ({ x: q.x, y: round(q.y - y0) })), coverKg);
      }
      continue;
    }

    const key = `${sectionLabel(section)}|${longPoint.toFixed(1)}|${angles.join('/')}`;
    const line = cut.get(key);
    if (line) {
      line.qty += 1;
      line.massKg += mass;
      if (!line.names.includes(m.spec.name)) line.names.push(m.spec.name);
    } else {
      cut.set(key, { section: sectionLabel(section), lengthMm: round(longPoint, 1), angles, qty: 1, massKg: mass, names: [m.spec.name] });
    }
  }

  // 4. Plates
  const plates = (spec.plates || []).map((pl, i) => ({ id: `${prefix}-${pl.key ?? `p${i + 1}`}`, spec: pl }));
  const plateObb = (p: (typeof plates)[number]): Obb => ({
    id: p.id,
    c: p.spec.center,
    ax: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    half: scale(p.spec.size, 0.5),
  });
  for (const p of plates) {
    const [w, h, d] = p.spec.size;
    const bore = p.spec.boreZ || 0;
    const netMm2 = w * h - (Math.PI * bore * bore) / 4;
    const mass = (netMm2 * d * mat.densityGCm3) / 1e6;
    massKg += mass;
    if (bore) {
      parts.push({
        ...basePart,
        id: p.id,
        kind: 'profile',
        name: p.spec.name,
        color: mat.color,
        position: pos(p.spec.center),
        rotation: { x: 0, y: 0, z: 0 },
        params: { width: w, height: h, extrudeDepth: d, length: d, sectionAreaMm2: round(netMm2, 2), profileAxis: 'normal' },
        outer: [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }],
        inner: [Array.from({ length: 32 }, (_, k) => ({ x: round((bore / 2) * Math.cos((k * Math.PI) / 16)), y: round((bore / 2) * Math.sin((k * Math.PI) / 16)) }))],
        solidOp: 'extrude',
      });
    } else parts.push({
      ...basePart,
      id: p.id,
      kind: 'box',
      name: p.spec.name,
      color: mat.color,
      position: pos(p.spec.center),
      rotation: { x: 0, y: 0, z: 0 },
      params: { width: w, height: h, depth: d },
      holes: p.spec.holes?.at.map(([x, y], k) => ({
        id: `${p.id}-h${k + 1}`, size: p.spec.holes!.size, type: p.spec.holes!.type, face: 'top', x, y, depth: h, isThroughAll: true,
      })) as HoleItem[] | undefined,
    });
    const c: V3[] = [];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      c.push(add(p.spec.center, [(sx * w) / 2, (sy * h) / 2, (sz * d) / 2]));
    }
    solids.push({ id: p.id, type: 'plate', corners: c });
    {
      const tk = Math.min(w, h, d);
      const std = ISO_METRIC_HOLES.find((q) => q.size === p.spec.holes?.size);
      const dia = std ? (p.spec.holes!.type === 'tap' ? std.tapDrillDiameter : std.clearanceMedium) : 0;
      const [pw, pl] = tk === h ? [w, d] : tk === d ? [w, h] : [h, d];
      blanks.add('plate', `PL ${round(Math.max(pw, pl), 1)}x${round(Math.min(pw, pl), 1)}x${round(tk, 1)}`, p.spec.name, tk, rectOutline(pw, pl), mass, {
        holes: bore
          ? [{ x: pw / 2, y: pl / 2, d: bore }]
          : dia && tk === h ? p.spec.holes!.at.map(([x, y]) => ({ x: pw / 2 + x, y: pl / 2 + y, d: dia })) : [],
      });
    }
    const sizeMm = [w, h, d].sort((x, y) => y - x).map((v) => round(v, 1)).join('x');
    const line = plateLines.get(sizeMm);
    if (line) { line.qty += 1; line.massKg += mass; }
    else plateLines.set(sizeMm, { name: p.spec.name, sizeMm, qty: 1, massKg: mass });
  }

  // 5. Welds
  const addBead = (
    kind: 'fillet' | 'butt', leg: number, corner: V3, n1: V3, n2: V3, length: number, aId: string, bId: string, stitch = false
  ) => {
    if (length < 10) return;
    // Bead solids are centred on their bounding box; see weldGeometryFactory.
    const position = kind === 'fillet'
      ? add(add(corner, n1, leg / 2), n2, leg / 2)
      : add(corner, n2, -0.36 * leg);
    beads.push({
      id: `${prefix}-w${beads.length + 1}`,
      name: `${kind === 'fillet' ? 'a' : 'V'}${kind === 'fillet' ? round(leg / Math.SQRT2, 1) : leg} · ${round(length, 0)} mm`,
      type: kind,
      standard: 'ISO 2553',
      partAId: aId,
      partBId: bId,
      position: pos(position),
      rotation: eulerFromAxes(n1, n2, cross(n1, n2)),
      legSizeMm: leg,
      lengthMm: round(length, 1),
      throatThicknessA: kind === 'fillet' ? round(leg / Math.SQRT2, 2) : leg,
      material: mat.filler,
      ...(stitch && length >= STITCH_PITCH_MM * 1.5 ? { intermittent: true, segmentLengthMm: STITCH_MM, pitchMm: STITCH_PITCH_MM } : {}),
      color: '#f59e0b',
      cuts: [],
      holes: [],
      createdAt: 0,
    });
  };

  /**
   * Weld around a contact rectangle. N points from box A into box B; t1/t2 are
   * the half-edge vectors. Fillet where either side continues past the edge,
   * otherwise the faces are flush and get a butt weld.
   */
  const weldContact = (A: Obb, B: Obb, c: V3, N: V3, t1: V3, t2: V3, tMin: number, open?: V3) => {
    const leg = filletLeg(tMin);
    const e1 = len(t1);
    const e2 = len(t2);
    for (const [t, e, other] of [
      [unit(t1), e1, e2], [scale(unit(t1), -1), e1, e2],
      [unit(t2), e2, e1], [scale(unit(t2), -1), e2, e1],
    ] as [V3, number, number][]) {
      // No material on the open side of a bent U
      if (open && dot(t, open) > 0.7) continue;
      const edge = add(c, t, e);
      if (marginBeyond(A, c, t, e) >= leg * 0.6) addBead('fillet', leg, edge, t, N, 2 * other, A.id, B.id);
      else if (marginBeyond(B, c, t, e) >= leg * 0.6) addBead('fillet', leg, edge, t, scale(N, -1), 2 * other, A.id, B.id);
      else addBead('butt', Math.max(3, tMin), edge, N, t, 2 * other, A.id, B.id);
    }
  };

  const endContact = (m: Member, p: V3, n: V3) => {
    const s = cutSlope(m, n);
    return {
      t1: scale(add(m.u, m.d, s.x), m.spec.section.b / 2),
      t2: scale(add(m.w, m.d, s.z), m.spec.section.h / 2),
      c: p,
    };
  };

  for (const m of members) {
    for (const [p, n, hit, inward] of [
      [m.a, m.nA, m.hitA, m.d],
      [m.b, m.nB, m.hitB, scale(m.d, -1)],
    ] as [V3, V3, number, V3][]) {
      const N = dot(n, inward) >= 0 ? n : scale(n, -1);
      const { c, t1, t2 } = endContact(m, p, n);
      if (hit >= 0) {
        const o = members[hit];
        weldContact(memberObb(o), memberObb(m), c, N, t1, t2, Math.min(o.spec.section.t, m.spec.section.t), openSide(m));
        continue;
      }
      for (const pl of plates) {
        const box = plateObb(pl);
        const onFace = [0, 1, 2].some((k) =>
          Math.abs(Math.abs(N[k]) - 1) < 1e-3 &&
          Math.abs(box.c[k] + Math.sign(N[k]) * box.half[k] - p[k]) < 0.6);
        const inside = [0, 1, 2].every((k) => Math.abs(p[k] - box.c[k]) <= box.half[k] + 0.6);
        if (onFace && inside) {
          weldContact(box, memberObb(m), c, N, t1, t2, Math.min(m.spec.section.t, Math.min(...pl.spec.size)), openSide(m));
        }
      }
    }
  }

  // Seams of closed bent sections
  for (const m of members) {
    const { b, h, t, form } = m.spec.section;
    if (form !== 'box') continue;
    const [sA, sB] = [cutSlope(m, m.nA), cutSlope(m, m.nB)];
    const x = b / 2 - t;
    for (const side of [1, -1]) {
      const z = (side * h) / 2;
      const [y0, y1] = [x * sA.x + z * sA.z, len(sub(m.b, m.a)) + x * sB.x + z * sB.z];
      const c = add(add(add(m.a, m.u, x), m.w, z), m.d, (y0 + y1) / 2);
      addBead('butt', t, c, m.u, scale(m.w, side), y1 - y0, m.id, m.id);
    }
  }

  // Plates lying flat on the side of an axis-parallel member
  for (const pl of plates) {
    const box = plateObb(pl);
    for (const m of members) {
      if (Math.max(...m.d.map(Math.abs)) < 0.999) continue;
      const dirAxis = m.d.findIndex((v) => Math.abs(v) > 0.999);
      const mb = memberObb(m);
      const mh: V3 = [0, 1, 2].map((k) => mb.ax.reduce((s, ax, j) => s + Math.abs(ax[k]) * mb.half[j], 0)) as V3;
      const gap = [0, 1, 2].map((k) => Math.abs(mb.c[k] - box.c[k]) - mh[k] - box.half[k]);
      const touch = gap.findIndex((g) => Math.abs(g) < 0.5);
      if (touch < 0 || touch === dirAxis || gap.some((g, k) => k !== touch && g > -5)) continue;
      const N: V3 = [0, 0, 0];
      N[touch] = Math.sign(mb.c[touch] - box.c[touch]);
      const c: V3 = [0, 0, 0];
      const e: V3 = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        const lo = Math.max(mb.c[k] - mh[k], box.c[k] - box.half[k]);
        const hi = Math.min(mb.c[k] + mh[k], box.c[k] + box.half[k]);
        c[k] = k === touch ? box.c[k] + N[k] * box.half[k] : (lo + hi) / 2;
        e[k] = k === touch ? 0 : (hi - lo) / 2;
      }
      const [i, j] = [0, 1, 2].filter((k) => k !== touch);
      const t1: V3 = [0, 0, 0]; t1[i] = e[i];
      const t2: V3 = [0, 0, 0]; t2[j] = e[j];
      weldContact(box, mb, c, N, t1, t2, Math.min(m.spec.section.t, Math.min(...pl.spec.size)));
    }
  }

  // 6. Gussets (snipped inner corner keeps clear of the existing weld)
  (spec.gussets || []).forEach((g, i) => {
    const id = `${prefix}-${g.key ?? `g${i + 1}`}`;
    const a = unit(g.a);
    const b = unit(g.b);
    const n = cross(a, b);
    const L = g.legMm;
    const snip = Math.min(15, L * 0.2);
    const nose = Math.min(10, L * 0.15);
    const outline: P2[] = [
      { x: snip, y: 0 }, { x: L, y: 0 }, { x: L, y: nose },
      { x: nose, y: L }, { x: 0, y: L }, { x: 0, y: snip },
    ];
    let area = 0;
    outline.forEach((p, k) => {
      const q = outline[(k + 1) % outline.length];
      area += (p.x * q.y - q.x * p.y) / 2;
    });
    const mass = (area * g.thicknessMm * mat.densityGCm3) / 1e6;
    massKg += mass;
    parts.push({
      ...basePart,
      id,
      kind: 'profile',
      name: g.name,
      color: mat.color,
      position: pos(g.at),
      rotation: eulerFromAxes(a, b, n),
      params: { width: L, height: L, extrudeDepth: g.thicknessMm, length: g.thicknessMm, sectionAreaMm2: round(area, 2), profileAxis: 'normal' },
      outer: outline,
      solidOp: 'extrude',
    });
    const corners: V3[] = [];
    for (const z of [-1, 1]) for (const p of outline) {
      corners.push(add(add(add(g.at, a, p.x), b, p.y), n, (z * g.thicknessMm) / 2));
    }
    solids.push({ id, type: 'gusset', corners });
    blanks.add('gusset', `PL ${L}x${L}x${g.thicknessMm}`, g.name, g.thicknessMm, outline, mass);
    const leg = filletLeg(Math.min(g.thicknessMm, 4));
    const weldLen = L - snip;
    const mid = snip + weldLen / 2;
    for (const side of [1, -1]) {
      const nn = scale(n, side);
      const off = add(g.at, nn, g.thicknessMm / 2);
      addBead('fillet', leg, add(off, a, mid), nn, b, weldLen, id, id);
      addBead('fillet', leg, add(off, b, mid), nn, a, weldLen, id, id);
    }
    const sizeMm = `${L}x${L}x${g.thicknessMm}`;
    const line = plateLines.get(sizeMm);
    if (line) { line.qty += 1; line.massKg += mass; }
    else plateLines.set(sizeMm, { name: g.name, sizeMm, qty: 1, massKg: mass });
  });

  // 7. Sheet panels
  (spec.panels || []).forEach((q, i) => {
    const id = `${prefix}-${q.key ?? `s${i + 1}`}`;
    // Room for the stitch weld along the edge
    const inset = q.freeEnds ? 2 : 10;
    const [x0, x1] = [q.x[0] + inset, q.x[1] - inset];
    const L = x1 - x0;
    const up: V3 = [0, q.dir, 0];
    const xm = (x0 + x1) / 2;
    const zm = (q.z[0] + q.z[1]) / 2;
    const leg = Math.ceil(Math.min(3, Math.max(1.5, q.t)) * Math.SQRT2 * 2) / 2;
    const common = { ...basePart, id, name: q.name, color: mat.color };
    let halfZ: number;
    if (q.flange > 0) {
      const gap = q.gap ?? 1;
      const H = q.z[1] - q.z[0] + 2 * (gap + q.t);
      const sec: HollowSection = { h: H, b: q.flange, t: q.t, r: mat.bendFactor * q.t, form: 'channel' };
      if (!isValidSection(sec)) { issues.push(`${q.name}: edge ${q.flange} mm is too short to bend`); return; }
      const open: V3 = [0, -q.dir, 0];
      const d: V3 = [1, 0, 0];
      const area = sectionProps(sec).areaMm2;
      const mass = (area * L * mat.densityGCm3) / 1e6;
      massKg += mass;
      const top = q.y + q.dir * q.t;
      const tip = top - q.dir * q.flange;
      parts.push({
        ...common,
        kind: 'profile',
        position: pos([xm, (top + tip) / 2, zm]),
        rotation: eulerFromAxes(open, d, cross(open, d)),
        params: { width: q.flange, height: round(H), wall: q.t, extrudeDepth: round(L), length: round(L), sectionAreaMm2: round(area, 2) },
        outer: sectionOutline(sec).outer,
        solidOp: 'extrude',
        designStandard: `DIN 6935 ${sectionLabel(sec)}`,
      });
      halfZ = H / 2;
      const y = [top, q.y, tip];
      const slab = (ya: number, yb: number, za: number, zb: number) =>
        boxCorners([x0, Math.min(ya, yb), za], [x1, Math.max(ya, yb), zb]);
      solids.push({ id, type: 'panel', corners: slab(y[0], y[1], zm - halfZ, zm + halfZ) });
      solids.push({ id: `${id}~1`, type: 'panel', corners: slab(y[1], y[2], zm - halfZ, zm - halfZ + q.t) });
      solids.push({ id: `${id}~2`, type: 'panel', corners: slab(y[1], y[2], zm + halfZ - q.t, zm + halfZ) });
      const dev = developChannel(H, q.flange, q.t, bendR(sec), L, -q.flange / 2);
      blanks.add('tray', `U ${round(H, 1)}x${q.flange}x${q.t} L=${round(L, 1)}`, q.name, q.t, dev.outline, mass, { bendLines: dev.bendLines });
      for (const side of [1, -1]) {
        addBead('fillet', leg, [xm, tip, side > 0 ? q.z[1] : q.z[0]], scale(up, -1), [0, 0, side], L, id, id, true);
      }
    } else {
      halfZ = (q.z[1] - q.z[0]) / 2 - 10;
      const W = 2 * halfZ;
      const mass = (L * W * q.t * mat.densityGCm3) / 1e6;
      massKg += mass;
      parts.push({
        ...common, kind: 'box', position: pos([xm, q.y + (q.dir * q.t) / 2, zm]), rotation: { x: 0, y: 0, z: 0 },
        params: { width: round(L), height: q.t, depth: round(W) },
      });
      solids.push({ id, type: 'panel', corners: boxCorners([x0, Math.min(q.y, q.y + q.dir * q.t), zm - halfZ], [x1, Math.max(q.y, q.y + q.dir * q.t), zm + halfZ]) });
      blanks.add('flat', `PL ${round(L, 1)}x${round(W, 1)}x${q.t}`, q.name, q.t, rectOutline(round(W), round(L)), mass);
      for (const side of [1, -1]) addBead('fillet', leg, [xm, q.y, zm + side * halfZ], [0, 0, side], up, L, id, id, true);
    }
    if (!q.freeEnds) {
      const run = 2 * (q.flange > 0 ? halfZ - q.t - mat.bendFactor * q.t : halfZ);
      for (const side of [1, -1]) addBead('fillet', leg, [side > 0 ? x1 : x0, q.y, zm], [side, 0, 0], up, run, id, id, true);
    }
  });

  // 8. Stock bars (first-fit decreasing)
  const cutList = [...cut.values()].sort((x, y) => x.section.localeCompare(y.section) || y.lengthMm - x.lengthMm);
  cutList.forEach((l) => { l.massKg = round(l.massKg, 2); });
  const plateList = [...plateLines.values()];
  plateList.forEach((l) => { l.massKg = round(l.massKg, 2); });
  const stock = [...new Set(cutList.map((l) => l.section))].map((section) => {
    const pieces = cutList.filter((l) => l.section === section).flatMap((l) => Array<number>(l.qty).fill(l.lengthMm)).sort((x, y) => y - x);
    const bars: number[] = [];
    for (const piece of pieces) {
      const i = bars.findIndex((left) => left >= piece);
      if (i >= 0) bars[i] -= piece + SAW_KERF_MM;
      else bars.push(STOCK_BAR_MM - piece - SAW_KERF_MM);
    }
    return {
      section,
      totalM: round(pieces.reduce((s, v) => s + v, 0) / 1000, 2),
      bars: bars.length,
      tooLong: pieces.some((p) => p > STOCK_BAR_MM),
    };
  });

  const all = solids.flatMap((s) => s.corners);
  const size = [0, 1, 2].map((k) =>
    all.length ? round(Math.max(...all.map((p) => p[k])) - Math.min(...all.map((p) => p[k])), 1) : 0) as V3;

  return {
    parts,
    beads,
    cutList,
    plateList,
    sheets: blanks.list(),
    closed: [...new Set(closed)],
    stock,
    solids,
    massKg: round(massKg, 2),
    weldLengthMm: round(beads.reduce((s, w) => s + (w.intermittent ? Math.max(1, Math.floor(w.lengthMm / w.pitchMm!)) * w.segmentLengthMm! : w.lengthMm), 0), 0),
    size,
    issues,
  };
}

// ─── Preliminary beam check ─────────────────────────────────────────────────

export interface BeamCheck {
  spanMm: number;
  /** Number of parallel beams sharing the load. */
  beams: number;
  section: HollowSection;
  payloadKg: number;
  /** Self-weight carried by these beams, kg. */
  selfKg: number;
  load: 'uniform' | 'point';
}

export interface BeamCheckResult {
  stressMPa: number;
  limitMPa: number;
  utilisation: number;
  deflectionMm: number;
  deflectionLimitMm: number;
  /** Walls too thin for an elastic check: local buckling governs. */
  slender: boolean;
  ok: boolean;
}

/**
 * Simply supported beam, elastic section check. Normative tier: load factors
 * 1.35 G + 1.5 Q (EN 1990), σ = M/W ≤ fd (EN 1993-1-1 / 1999-1-1).
 * Deflection limit L/300 at service load is a common practice value.
 * A single-beam check, not a full frame analysis: no buckling, torsion,
 * fatigue or connection check.
 */
export function checkBeam(c: BeamCheck, materialId = 'steel-s235'): BeamCheckResult {
  const mat = FRAME_MATERIALS[materialId] || FRAME_MATERIALS['steel-s235'];
  const { IyMm4, WyMm3 } = sectionProps(c.section);
  const g = 9.81;
  const L = c.spanMm;
  const G = (c.selfKg * g) / c.beams;
  const Q = (c.payloadKg * g) / c.beams;
  const kM = c.load === 'point' ? 1 / 4 : 1 / 8;
  const kD = c.load === 'point' ? 1 / 48 : 5 / 384;
  const M = ((1.35 * G) / 8 + 1.5 * Q * kM) * L;
  const deflectionMm = (((G * 5) / 384 + Q * kD) * L ** 3) / (mat.E * IyMm4);
  const stressMPa = M / WyMm3;
  const deflectionLimitMm = L / 300;
  const { b, h, t, form } = c.section;
  const [inner, outstand, web] = mat.slender;
  const corner = t + (c.section.r || t);
  // Hot-rolled UPN and IPE are at least class 3 in bending in S235 (EN 10365 sizes, EN 1993-1-1 Table 5.2)
  const slender = isRolled(form) ? false :
    (form === 'channel' ? (b - corner) / t > outstand : (b - 2 * t - (form === 'box' ? 0 : t)) / t > inner) || (h - 3 * t) / t > web;
  return {
    stressMPa: round(stressMPa, 1),
    limitMPa: mat.fdWelded,
    utilisation: round(stressMPa / mat.fdWelded, 3),
    deflectionMm: round(deflectionMm, 2),
    deflectionLimitMm: round(deflectionLimitMm, 2),
    slender,
    ok: !slender && stressMPa <= mat.fdWelded && deflectionMm <= deflectionLimitMm,
  };
}

export function cutListCsv(r: FrameResult): string {
  const rows = [['Type', 'Section / Size', 'Length (mm)', 'Angle 1 (deg)', 'Angle 2 (deg)', 'Qty', 'Mass (kg)', 'Name']];
  r.cutList.forEach((l) => rows.push(['Profile', l.section, String(l.lengthMm), String(l.angles[0]), String(l.angles[1]), String(l.qty), String(l.massKg), l.names.join(' / ')]));
  r.sheets.filter((b) => b.kind !== 'plate' && b.kind !== 'gusset').forEach((b) =>
    rows.push([b.bends ? `Bent sheet (${b.bends} bends), blank ${b.widthMm}x${b.lengthMm}x${b.tMm}` : 'Sheet', b.label, String(b.lengthMm), '', '', String(b.qty), String(b.massKg), b.names.join(' / ')]));
  r.plateList.forEach((l) => rows.push(['Plate', l.sizeMm, '', '', '', String(l.qty), String(l.massKg), l.name]));
  return rows.map((row) => row.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\r\n');
}
