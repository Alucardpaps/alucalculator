/**
 * AeGiS FORMAT D — feature-based single parts.
 *
 * The AI describes a machined part as a base feature (revolved half-section or extruded
 * outline, with per-vertex fillets/chamfers) plus top-face features (standard holes, bores,
 * pockets, bolt circles). This module validates that description, resolves every standard
 * size from the repo's data tables (never from the model), runs the engineering checks, and
 * converts it into a Part Studio PartDoc (src/cad/part/features.ts) so the part is evaluated by
 * the same feature kernel as hand-modelled parts and stays editable there.
 *
 * Pure: no React, no DOM, no Three.js (the PartDoc is plain data; regeneration happens in the
 * caller). Tests: src/tests/aiFeaturePart.test.ts.
 *
 * Methodology (AGENTS.md §6):
 * - Normative Tier (table-backed): ISO 273 clearance holes (normal/medium series) and DIN 7991
 *   countersinks from src/data/machiningStandards.ts; DIN 974-1 counterbores for ISO 4762 screws
 *   from src/data/boltHeadStandards.ts; DIN 625 / ISO 15 deep-groove bearing d × D × B from
 *   src/data/bearingStandards.ts.
 * - Heuristic Tier: tap drill diameters from src/design-studio/holeStandards.ts (D − P practice,
 *   not re-verified against ISO 2306); engineering rules of thumb in engineeringChecks() are
 *   marked "rule of thumb, unverified" and only ever produce warnings.
 */

import { ISO_273_CLEARANCE, DIN_7991, DIN_6885, DIN_6885_LENGTHS, type KeywayRow } from '@/data/machiningStandards';
import { SOCKET_CAP_DATA } from '@/data/boltHeadStandards';
import { BEARING_DATABASE } from '@/data/bearingStandards';
import { ISO_METRIC_HOLES } from '@/design-studio/holeStandards';
import { emptySketch, addPoint, addLine, addCircle, addPointEntity, type Sketch } from '@/cad/part/sketch';
import type { PartDoc, PlaneFrame, Feature, HoleFeature } from '@/cad/part/features';
import type { AiCadIssue } from './aiCadSchema';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

/** Profile vertex: revolve → x = radius, y = height; extrude → x = world X, y = world Z. Optional fillet r / chamfer c. */
export interface FeatVertex {
  x: number;
  y: number;
  r?: number;
  c?: number;
}

export type AiFeatureBase =
  | { type: 'revolve'; profile: FeatVertex[] }
  | { type: 'extrude'; outline?: FeatVertex[]; circle?: { diameter: number }; rect?: { width: number; depth: number; cornerRadius?: number }; thickness: number };

export type HoleKind = 'clearance' | 'tapped' | 'counterbore' | 'countersink';
/** top = top face (default); front/back/left/right = planar side faces of a rectangular extrude; side = radial on a revolve. */
export type HoleFace = 'top' | 'front' | 'back' | 'left' | 'right' | 'side';

export interface AiHoleSet {
  type: 'holes';
  id: string;
  size: string;
  holeType: HoleKind;
  face: HoleFace;
  /**
   * top: {x, z}; front/back: {x, y}; left/right: {z, y}; side: {angle (deg, from +X towards +Z like pcd startAngle), y}.
   * Stored uniformly as {x, z} for top and as {u, y} for side faces (u = x, z or angle).
   */
  positions: { x: number; z: number }[];
  sidePositions?: { u: number; y: number }[];
  /** set when the positions came from a bolt circle (kept for an editable circular pattern) */
  pcd?: { diameter: number; count: number; startAngle: number };
  /** blind depth (mm); undefined = through all */
  depth?: number;
  /** resolved from tables */
  drill: number;
  cboreDiameter?: number;
  cboreDepth?: number;
  csinkDiameter?: number;
  csinkAngle?: number;
  threadPitch?: number;
}

export interface AiCircleCut {
  type: 'bore';
  id: string;
  x: number;
  z: number;
  diameter: number;
  depth?: number;
  bearing?: string;
}

export interface AiRectPocket {
  type: 'pocket';
  id: string;
  x: number;
  z: number;
  width: number;
  length: number;
  depth: number;
}

/** DIN 6885-1 parallel-key seat on a revolved shaft (form A, rounded ends), sized from the shaft Ø. */
export interface AiKeyway {
  type: 'keyway';
  id: string;
  /** axial extent along Y (mm) */
  from: number;
  to: number;
  /** angular position, deg from +X towards +Z (like pcd startAngle) */
  angle: number;
  shaftDiameter: number;
  /** resolved from DIN 6885-1 */
  width: number;
  depth: number;
}

/** Fillet or chamfer on the whole top or bottom perimeter of an extruded base (picked edge chains). */
export interface AiEdgeFillet {
  type: 'edgeFillet';
  id: string;
  edge: 'top' | 'bottom';
  kind: 'fillet' | 'chamfer';
  size: number;
}

/** Constant-wall shell of an extruded base, with one open face. */
export interface AiShell {
  type: 'shell';
  id: string;
  thickness: number;
  open: 'top' | 'bottom';
}

export type AiTopFeature = AiHoleSet | AiCircleCut | AiRectPocket | AiKeyway | AiEdgeFillet | AiShell;

/** One table lookup, for the generation record. */
export interface StandardResolution {
  path: string;
  quantity: string;
  value: number;
  source: string;
  tier: 'normative' | 'heuristic';
}

export interface AiFeaturePart {
  name: string;
  materialId?: string;
  base: AiFeatureBase;
  features: AiTopFeature[];
  resolutions: StandardResolution[];
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const show = (v: unknown) => {
  const s = JSON.stringify(v);
  return s === undefined ? 'nothing' : s.length > 40 ? `${s.slice(0, 40)}…` : s;
};
const err = (code: string, path: string, message: string): AiCadIssue => ({ severity: 'error', code, path, message });
const warn = (code: string, path: string, message: string): AiCadIssue => ({ severity: 'warning', code, path, message });
const r2 = (n: number) => Math.round(n * 100) / 100;

const MATERIALS = ['al-6061-t6', 'al-7075-t6', 'steel-304', 'steel-s235', 'steel-4140', 'brass-c360', 'ti-6al-4v'];

// ─────────────────────────────────────────────────────────────────────────────
// Standard size resolution (tables only)
// ─────────────────────────────────────────────────────────────────────────────

export interface ResolvedHole {
  drill: number;
  cboreDiameter?: number;
  cboreDepth?: number;
  csinkDiameter?: number;
  csinkAngle?: number;
  threadPitch?: number;
  resolutions: StandardResolution[];
}

/** Hole sizes from the repo tables; null when the size is not in the table for that hole type. */
export function resolveHole(size: string, holeType: HoleKind, path = ''): ResolvedHole | null {
  const res: StandardResolution[] = [];
  if (holeType === 'tapped') {
    const row = ISO_METRIC_HOLES.find((r) => r.size === size);
    if (!row) return null;
    res.push({ path, quantity: `${size} tap drill Ø`, value: row.tapDrillDiameter, source: 'holeStandards.ts ISO_METRIC_HOLES (D − P practice, not re-verified against ISO 2306)', tier: 'heuristic' });
    return { drill: row.tapDrillDiameter, threadPitch: row.coarsePitch, resolutions: res };
  }
  const cl = ISO_273_CLEARANCE.find((r) => r.size === size);
  if (!cl) return null;
  if (holeType === 'clearance') {
    res.push({ path, quantity: `${size} clearance Ø (normal/medium)`, value: cl.normal, source: 'ISO 273 — machiningStandards.ts ISO_273_CLEARANCE', tier: 'normative' });
    return { drill: cl.normal, resolutions: res };
  }
  if (holeType === 'counterbore') {
    const sc = SOCKET_CAP_DATA[size];
    if (!sc?.cbDia || !sc.cbDepth) return null;
    res.push({ path, quantity: `${size} clearance Ø (normal/medium)`, value: cl.normal, source: 'ISO 273 — machiningStandards.ts ISO_273_CLEARANCE', tier: 'normative' });
    res.push({ path, quantity: `${size} counterbore Ø × depth for ISO 4762`, value: sc.cbDia, source: `DIN 974-1 — boltHeadStandards.ts SOCKET_CAP_DATA (depth ${sc.cbDepth})`, tier: 'normative' });
    return { drill: cl.normal, cboreDiameter: sc.cbDia, cboreDepth: sc.cbDepth, resolutions: res };
  }
  const cs = DIN_7991.find((r) => r.size === size);
  if (!cs) return null;
  res.push({ path, quantity: `${size} countersink hole Ø / sink Ø (90°)`, value: cs.d2, source: `DIN 7991 — machiningStandards.ts DIN_7991 (hole ${cs.d1})`, tier: 'normative' });
  return { drill: cs.d1, csinkDiameter: cs.d2, csinkAngle: cs.alpha, resolutions: res };
}

export function resolveBearing(code: string): { d: number; D: number; B: number } | null {
  const b = BEARING_DATABASE.find((r) => r.code === code || r.id === code);
  return b ? { d: b.d, D: b.D, B: b.B } : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Profile geometry (pure 2D)
// ─────────────────────────────────────────────────────────────────────────────

export interface RoundResult {
  points: { x: number; y: number }[];
  issues: AiCadIssue[];
}

/**
 * Replaces vertices that carry `r` (fillet) or `c` (chamfer) by an arc (6 segments) or a bevel.
 * A fillet/chamfer that needs more than half of an adjacent edge is reported and left sharp.
 */
export function roundProfile(pts: FeatVertex[], path: string, segments = 6): RoundResult {
  const out: { x: number; y: number }[] = [];
  const issues: AiCadIssue[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const P = pts[i];
    const A = pts[(i - 1 + n) % n];
    const B = pts[(i + 1) % n];
    const la = Math.hypot(A.x - P.x, A.y - P.y);
    const lb = Math.hypot(B.x - P.x, B.y - P.y);
    const amount = P.r ?? P.c;
    if (!amount || amount <= 0 || la < 1e-9 || lb < 1e-9) {
      out.push({ x: P.x, y: P.y });
      continue;
    }
    const u1 = { x: (A.x - P.x) / la, y: (A.y - P.y) / la };
    const u2 = { x: (B.x - P.x) / lb, y: (B.y - P.y) / lb };
    const cos = Math.max(-1, Math.min(1, u1.x * u2.x + u1.y * u2.y));
    const theta = Math.acos(cos);
    if (theta < 1e-3 || Math.PI - theta < 1e-3) {
      out.push({ x: P.x, y: P.y });
      continue;
    }
    const t = P.r !== undefined ? P.r / Math.tan(theta / 2) : (P.c as number);
    if (t > la / 2 + 1e-9 || t > lb / 2 + 1e-9) {
      issues.push(warn('fillet-too-large', `${path}[${i}]`, `${P.r !== undefined ? `fillet r=${P.r}` : `chamfer c=${P.c}`} needs ${r2(t)} mm along each edge but the adjacent edges are only ${r2(la)} and ${r2(lb)} mm; it was left sharp. Reduce it below ${r2(Math.min(la, lb) / 2 * (P.r !== undefined ? Math.tan(theta / 2) : 1))} mm.`));
      out.push({ x: P.x, y: P.y });
      continue;
    }
    const T1 = { x: P.x + u1.x * t, y: P.y + u1.y * t };
    const T2 = { x: P.x + u2.x * t, y: P.y + u2.y * t };
    if (P.r === undefined) {
      out.push(T1, T2);
      continue;
    }
    const bis = { x: u1.x + u2.x, y: u1.y + u2.y };
    const bl = Math.hypot(bis.x, bis.y);
    const dist = P.r / Math.sin(theta / 2);
    const C = { x: P.x + (bis.x / bl) * dist, y: P.y + (bis.y / bl) * dist };
    const a1 = Math.atan2(T1.y - C.y, T1.x - C.x);
    let a2 = Math.atan2(T2.y - C.y, T2.x - C.x);
    let d = a2 - a1;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    a2 = a1 + d;
    for (let k = 0; k <= segments; k++) {
      const a = a1 + (d * k) / segments;
      out.push({ x: C.x + P.r * Math.cos(a), y: C.y + P.r * Math.sin(a) });
    }
  }
  return { points: out, issues };
}

export function polygonArea(pts: { x: number; y: number }[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** Highest profile y at radius rho (revolve): the top surface a hole at that radius starts from. */
export function revolveTopAt(profile: { x: number; y: number }[], rho: number): number | null {
  let top: number | null = null;
  for (let i = 0; i < profile.length; i++) {
    const p = profile[i];
    const q = profile[(i + 1) % profile.length];
    const lo = Math.min(p.x, q.x);
    const hi = Math.max(p.x, q.x);
    if (rho < lo - 1e-9 || rho > hi + 1e-9) continue;
    const y = Math.abs(q.x - p.x) < 1e-9 ? Math.max(p.y, q.y) : p.y + ((rho - p.x) / (q.x - p.x)) * (q.y - p.y);
    top = top === null ? y : Math.max(top, y);
  }
  return top;
}

/** Largest radius of a revolve profile at height y (outer surface of the shaft there). */
export function revolveRadiusAt(profile: { x: number; y: number }[], y: number): number | null {
  let best: number | null = null;
  for (let i = 0; i < profile.length; i++) {
    const p = profile[i];
    const q = profile[(i + 1) % profile.length];
    const lo = Math.min(p.y, q.y);
    const hi = Math.max(p.y, q.y);
    if (y < lo - 1e-9 || y > hi + 1e-9 || Math.abs(q.y - p.y) < 1e-9) continue;
    const x = p.x + ((y - p.y) / (q.y - p.y)) * (q.x - p.x);
    best = best === null ? x : Math.max(best, x);
  }
  return best;
}

/**
 * DIN 6885-1 row for shaft Ø d using the table's documented "over d1 to d1" ranges
 * (min < d ≤ max). Note: findRangeRow() in machiningStandards.ts uses min ≤ d < max, which
 * picks the next key up at the exact range limits (e.g. Ø30 → 10 mm instead of 8 mm).
 */
export function keywayRow(d: number): KeywayRow | null {
  return DIN_6885.find((r) => d > r.min && d <= r.max) ?? null;
}

/** Lowest profile y at radius rho (revolve): bottom of the material under a hole. */
export function revolveBottomAt(profile: { x: number; y: number }[], rho: number): number | null {
  let bot: number | null = null;
  for (let i = 0; i < profile.length; i++) {
    const p = profile[i];
    const q = profile[(i + 1) % profile.length];
    const lo = Math.min(p.x, q.x);
    const hi = Math.max(p.x, q.x);
    if (rho < lo - 1e-9 || rho > hi + 1e-9 || Math.abs(q.x - p.x) < 1e-9) continue;
    const y = p.y + ((rho - p.x) / (q.x - p.x)) * (q.y - p.y);
    bot = bot === null ? y : Math.min(bot, y);
  }
  return bot;
}

function pointInPolygon(x: number, y: number, pts: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function distToPolygonEdge(x: number, y: number, pts: { x: number; y: number }[]): number {
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const L = dx * dx + dy * dy;
    const t = L > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / L)) : 0;
    best = Math.min(best, Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)));
  }
  return best;
}

/** Rounded base outline in its own 2D coordinates (revolve: x/y = radius/height; extrude: x/z). */
export function baseOutline(base: AiFeatureBase): { x: number; y: number }[] {
  if (base.type === 'revolve') return roundProfile(base.profile, '').points;
  if (base.circle) {
    const r = base.circle.diameter / 2;
    return Array.from({ length: 48 }, (_, i) => ({ x: r * Math.cos((i / 48) * 2 * Math.PI), y: r * Math.sin((i / 48) * 2 * Math.PI) }));
  }
  return roundProfile(base.outline ?? [], '').points;
}

/** Top-face height and material thickness under a point (x, z) of the top view. */
export function surfaceAt(base: AiFeatureBase, x: number, z: number): { top: number; bottom: number } | null {
  if (base.type === 'extrude') return { top: base.thickness, bottom: 0 };
  const prof = baseOutline(base);
  const rho = Math.hypot(x, z);
  const top = revolveTopAt(prof, rho);
  const bottom = revolveBottomAt(prof, rho);
  return top === null || bottom === null ? null : { top, bottom };
}

// ─────────────────────────────────────────────────────────────────────────────
// Validation
// ─────────────────────────────────────────────────────────────────────────────

function validateVertices(raw: unknown, path: string, issues: AiCadIssue[], min = 3): FeatVertex[] | null {
  if (!Array.isArray(raw) || raw.length < min) {
    issues.push(err('profile', path, `needs at least ${min} points [{"x","y"}, …], got ${show(raw)}`));
    return null;
  }
  const out: FeatVertex[] = [];
  raw.forEach((p, i) => {
    if (!isObj(p) || !isNum(p.x) || !isNum(p.y ?? p.z)) {
      issues.push(err('profile-point', `${path}[${i}]`, `must be {"x": number, "y": number}, got ${show(p)}`));
      return;
    }
    const v: FeatVertex = { x: p.x, y: isNum(p.y) ? p.y : p.z };
    if (p.r !== undefined) {
      if (!isNum(p.r) || p.r < 0) issues.push(err('profile-fillet', `${path}[${i}].r`, `fillet radius must be ≥ 0, got ${show(p.r)}`));
      else v.r = p.r;
    }
    if (p.c !== undefined) {
      if (!isNum(p.c) || p.c < 0) issues.push(err('profile-chamfer', `${path}[${i}].c`, `chamfer must be ≥ 0, got ${show(p.c)}`));
      else v.c = p.c;
    }
    out.push(v);
  });
  return out;
}

function validateBase(raw: unknown, issues: AiCadIssue[]): AiFeatureBase | null {
  if (!isObj(raw)) {
    issues.push(err('base', 'base', `must be {"type": "revolve" | "extrude", …}, got ${show(raw)}`));
    return null;
  }
  if (raw.type === 'revolve') {
    const profile = validateVertices(raw.profile, 'base.profile', issues);
    if (!profile) return null;
    if (profile.some((p) => p.x < 0)) issues.push(err('revolve-axis', 'base.profile', 'revolve profile x values are radii and must be ≥ 0 (the axis is x = 0)'));
    if (profile.some((p) => p.y < 0)) issues.push(err('revolve-floor', 'base.profile', 'profile y values are heights above the floor and must be ≥ 0'));
    if (Math.abs(polygonArea(profile)) < 1) issues.push(err('profile-area', 'base.profile', 'the profile encloses no area (points collinear or repeated)'));
    return { type: 'revolve', profile };
  }
  if (raw.type === 'extrude') {
    if (!isNum(raw.thickness) || raw.thickness <= 0) issues.push(err('param-nonpositive', 'base.thickness', `must be > 0 mm, got ${show(raw.thickness)}`));
    const thickness = isNum(raw.thickness) ? raw.thickness : 0;
    if (isObj(raw.circle)) {
      if (!isNum(raw.circle.diameter) || raw.circle.diameter <= 0) {
        issues.push(err('param-nonpositive', 'base.circle.diameter', `must be > 0, got ${show(raw.circle.diameter)}`));
        return null;
      }
      return { type: 'extrude', circle: { diameter: raw.circle.diameter }, thickness };
    }
    if (isObj(raw.rect)) {
      const { width, depth, cornerRadius } = raw.rect;
      if (!isNum(width) || width <= 0 || !isNum(depth) || depth <= 0) {
        issues.push(err('param-nonpositive', 'base.rect', `needs positive "width" (X) and "depth" (Z), got ${show(raw.rect)}`));
        return null;
      }
      const r = isNum(cornerRadius) && cornerRadius > 0 ? cornerRadius : undefined;
      const outline: FeatVertex[] = [
        { x: -width / 2, y: -depth / 2, r },
        { x: width / 2, y: -depth / 2, r },
        { x: width / 2, y: depth / 2, r },
        { x: -width / 2, y: depth / 2, r },
      ];
      return { type: 'extrude', outline, rect: { width, depth, cornerRadius: r }, thickness };
    }
    const outline = validateVertices(raw.outline, 'base.outline', issues);
    if (!outline) return null;
    if (Math.abs(polygonArea(outline)) < 1) issues.push(err('profile-area', 'base.outline', 'the outline encloses no area'));
    return { type: 'extrude', outline, thickness };
  }
  issues.push(err('base-type', 'base.type', `must be "revolve" or "extrude", got ${show(raw.type)}`));
  return null;
}

function validatePositions(raw: Record<string, any>, path: string, issues: AiCadIssue[]): { positions: { x: number; z: number }[]; pcd?: AiHoleSet['pcd'] } | null {
  if (isObj(raw.pcd)) {
    const { diameter, count } = raw.pcd;
    const startAngle = isNum(raw.pcd.startAngle) ? raw.pcd.startAngle : 0;
    if (!isNum(diameter) || diameter <= 0 || !Number.isInteger(count) || count < 1) {
      issues.push(err('pcd', `${path}.pcd`, `needs "diameter" > 0 and an integer "count" ≥ 1, got ${show(raw.pcd)}`));
      return null;
    }
    const positions = Array.from({ length: count }, (_, i) => {
      const a = ((startAngle + (i * 360) / count) * Math.PI) / 180;
      return { x: r2((diameter / 2) * Math.cos(a)), z: r2((diameter / 2) * Math.sin(a)) };
    });
    return { positions, pcd: { diameter, count, startAngle } };
  }
  if (!Array.isArray(raw.positions) || raw.positions.length === 0) {
    issues.push(err('positions', `${path}.positions`, 'give "positions": [{"x","z"}, …] (top view, mm) or "pcd": {"diameter","count","startAngle"}'));
    return null;
  }
  const positions: { x: number; z: number }[] = [];
  raw.positions.forEach((p: any, i: number) => {
    if (!isObj(p) || !isNum(p.x) || !isNum(p.z)) issues.push(err('position', `${path}.positions[${i}]`, `must be {"x": number, "z": number}, got ${show(p)}`));
    else positions.push({ x: p.x, z: p.z });
  });
  return { positions };
}

/**
 * Validates FORMAT D and resolves all standard sizes from the tables. Errors (schema or a size
 * that is not in a table) make the document invalid; they go to the repair round.
 */
export function validateFeaturePart(v: Record<string, any>): { part: AiFeaturePart | null; issues: AiCadIssue[] } {
  const issues: AiCadIssue[] = [];
  const base = validateBase(v.base, issues);
  const features: AiTopFeature[] = [];
  const resolutions: StandardResolution[] = [];
  const rawFeatures = v.features === undefined ? [] : v.features;
  if (!Array.isArray(rawFeatures)) issues.push(err('features', 'features', `must be an array, got ${show(rawFeatures)}`));
  else
    rawFeatures.forEach((f: unknown, i: number) => {
      const path = `features[${i}]`;
      if (!isObj(f)) {
        issues.push(err('feature', path, `must be an object, got ${show(f)}`));
        return;
      }
      const id = typeof f.id === 'string' && f.id ? f.id : `f${i + 1}`;
      if (f.type === 'holes') {
        const holeType: HoleKind = f.holeType ?? 'clearance';
        if (!['clearance', 'tapped', 'counterbore', 'countersink'].includes(holeType)) {
          issues.push(err('hole-type', `${path}.holeType`, `must be clearance | tapped | counterbore | countersink, got ${show(f.holeType)}`));
          return;
        }
        const size = typeof f.size === 'string' ? f.size.trim().toUpperCase() : '';
        const resolved = size ? resolveHole(size, holeType, path) : null;
        if (!resolved) {
          issues.push(err('hole-size', `${path}.size`, `${show(f.size)} is not in the repo table for ${holeType} holes; use a metric size such as "M6", "M8", "M10", "M12", "M16" (countersink: M3–M20, counterbore: M2–M36)`));
          return;
        }
        if (f.depth !== undefined && (!isNum(f.depth) || f.depth <= 0)) {
          issues.push(err('hole-depth', `${path}.depth`, `blind depth must be > 0 mm (omit it for through holes), got ${show(f.depth)}`));
          return;
        }
        const face: HoleFace = f.face ?? 'top';
        if (!['top', 'front', 'back', 'left', 'right', 'side'].includes(face)) {
          issues.push(err('hole-face', `${path}.face`, `must be top | front | back | left | right (rectangular extrude) | side (revolve), got ${show(f.face)}`));
          return;
        }
        if (face === 'side' && base?.type !== 'revolve') {
          issues.push(err('hole-face', `${path}.face`, '"side" (radial) holes need a revolve base'));
          return;
        }
        if (face !== 'top' && face !== 'side' && !(base?.type === 'extrude' && base.rect)) {
          issues.push(err('hole-face', `${path}.face`, `"${face}" holes need an extrude base given as "rect" (planar side faces)`));
          return;
        }
        let pos: { positions: { x: number; z: number }[]; pcd?: AiHoleSet['pcd']; sidePositions?: { u: number; y: number }[] } | null;
        if (face === 'top') pos = validatePositions(f, path, issues);
        else {
          const key = face === 'side' ? 'angle' : face === 'front' || face === 'back' ? 'x' : 'z';
          if (!Array.isArray(f.positions) || f.positions.length === 0) {
            issues.push(err('positions', `${path}.positions`, `give "positions": [{"${key}", "y"}, …] for ${face} holes`));
            return;
          }
          const sidePositions: { u: number; y: number }[] = [];
          f.positions.forEach((p: any, k: number) => {
            if (!isObj(p) || !isNum(p[key]) || !isNum(p.y)) issues.push(err('position', `${path}.positions[${k}]`, `must be {"${key}": number, "y": number} on the ${face} face, got ${show(p)}`));
            else sidePositions.push({ u: p[key], y: p.y });
          });
          pos = { positions: [], sidePositions };
        }
        if (!pos) return;
        resolutions.push(...resolved.resolutions);
        features.push({ type: 'holes', id, size, holeType, face, ...pos, depth: isNum(f.depth) ? f.depth : undefined, ...resolved });
        return;
      }
      if (f.type === 'keyway') {
        if (base?.type !== 'revolve') {
          issues.push(err('keyway', path, 'a keyway needs a revolve (shaft) base'));
          return;
        }
        if (!isNum(f.from) || !isNum(f.to) || f.to <= f.from || f.from < 0) {
          issues.push(err('keyway', path, `needs axial "from" < "to" (mm along Y, ≥ 0), got from=${show(f.from)}, to=${show(f.to)}`));
          return;
        }
        const prof = baseOutline(base);
        const R = revolveRadiusAt(prof, (f.from + f.to) / 2);
        const d = R === null ? NaN : 2 * R;
        const row = Number.isFinite(d) ? keywayRow(d) : null;
        if (!row) {
          issues.push(err('keyway', path, `no DIN 6885-1 key for a Ø${Number.isFinite(d) ? r2(d) : '?'} shaft at that height (table covers Ø6–500)`));
          return;
        }
        if (f.to - f.from < row.b) {
          issues.push(err('keyway', path, `length ${r2(f.to - f.from)} mm is shorter than the key width ${row.b} mm`));
          return;
        }
        resolutions.push({ path, quantity: `Ø${r2(d)} shaft key ${row.b} × ${row.h}, shaft groove depth t1`, value: row.t1, source: 'DIN 6885-1 — machiningStandards.ts DIN_6885 (over–to ranges)', tier: 'normative' });
        features.push({ type: 'keyway', id, from: f.from, to: f.to, angle: isNum(f.angle) ? f.angle : 0, shaftDiameter: r2(d), width: row.b, depth: row.t1 });
        return;
      }
      if (f.type === 'edgeFillet') {
        if (base?.type !== 'extrude') {
          issues.push(err('edge-fillet', path, 'edge fillets apply to extrude bases; on a revolve put "r"/"c" on the profile vertices instead'));
          return;
        }
        const kind = f.kind === 'chamfer' ? 'chamfer' : 'fillet';
        if (f.edge !== 'top' && f.edge !== 'bottom') {
          issues.push(err('edge-fillet', `${path}.edge`, `must be "top" or "bottom" (the whole perimeter), got ${show(f.edge)}`));
          return;
        }
        if (!isNum(f.size) || f.size <= 0) {
          issues.push(err('edge-fillet', `${path}.size`, `must be > 0 mm, got ${show(f.size)}`));
          return;
        }
        features.push({ type: 'edgeFillet', id, edge: f.edge, kind, size: f.size });
        return;
      }
      if (f.type === 'shell') {
        if (base?.type !== 'extrude') {
          issues.push(err('shell', path, 'shell applies to extrude bases; for a revolved cup model the wall in the profile'));
          return;
        }
        if (!isNum(f.thickness) || f.thickness <= 0) {
          issues.push(err('shell', `${path}.thickness`, `must be > 0 mm, got ${show(f.thickness)}`));
          return;
        }
        features.push({ type: 'shell', id, thickness: f.thickness, open: f.open === 'bottom' ? 'bottom' : 'top' });
        return;
      }
      if (f.type === 'bore') {
        let diameter: number | undefined = isNum(f.diameter) ? f.diameter : undefined;
        if (typeof f.bearing === 'number') f.bearing = String(f.bearing);
        if (typeof f.bearing === 'string') {
          const b = resolveBearing(f.bearing.trim());
          if (!b) {
            issues.push(err('bearing', `${path}.bearing`, `"${f.bearing}" is not in the bearing table (6000–6008, 6200–6208, …); give "diameter" instead`));
            return;
          }
          diameter = b.D;
          resolutions.push({ path, quantity: `${f.bearing} outer ring Ø D (seat Ø, fit tolerance not applied)`, value: b.D, source: 'ISO 15 — bearingStandards.ts BEARING_DATABASE', tier: 'normative' });
        }
        if (!isNum(diameter) || diameter <= 0) {
          issues.push(err('bore', path, 'a bore needs "diameter" > 0 or a "bearing" code'));
          return;
        }
        if (f.depth !== undefined && (!isNum(f.depth) || f.depth <= 0)) {
          issues.push(err('bore-depth', `${path}.depth`, `must be > 0 mm (omit it for a through bore), got ${show(f.depth)}`));
          return;
        }
        features.push({ type: 'bore', id, x: isNum(f.x) ? f.x : 0, z: isNum(f.z) ? f.z : 0, diameter, depth: isNum(f.depth) ? f.depth : undefined, bearing: typeof f.bearing === 'string' ? f.bearing : undefined });
        return;
      }
      if (f.type === 'pocket') {
        if (!isNum(f.width) || f.width <= 0 || !isNum(f.length) || f.length <= 0 || !isNum(f.depth) || f.depth <= 0) {
          issues.push(err('pocket', path, `a pocket needs positive "width" (X), "length" (Z) and "depth", got ${show(f)}`));
          return;
        }
        features.push({ type: 'pocket', id, x: isNum(f.x) ? f.x : 0, z: isNum(f.z) ? f.z : 0, width: f.width, length: f.length, depth: f.depth });
        return;
      }
      issues.push(err('feature-type', `${path}.type`, `must be "holes", "bore", "pocket", "keyway", "edgeFillet" or "shell", got ${show(f.type)}`));
    });

  if (v.materialId !== undefined && !MATERIALS.includes(v.materialId)) {
    issues.push(err('material', 'materialId', `must be one of ${MATERIALS.join(', ')}, got ${show(v.materialId)}`));
  }
  if (!base || issues.some((i) => i.severity === 'error')) return { part: null, issues };
  return {
    part: {
      name: typeof v.name === 'string' && v.name.trim() ? v.name.trim() : 'AI part',
      materialId: MATERIALS.includes(v.materialId) ? v.materialId : undefined,
      base,
      features,
      resolutions,
    },
    issues,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Engineering checks (warnings; fed into the repair round)
// ─────────────────────────────────────────────────────────────────────────────

interface Circle2 {
  ref: string;
  x: number;
  z: number;
  r: number;
}

function featureCircles(part: AiFeaturePart): Circle2[] {
  const out: Circle2[] = [];
  for (const f of part.features) {
    if (f.type === 'holes' && f.face === 'top') {
      const rr = (f.cboreDiameter ?? f.csinkDiameter ?? f.drill) / 2;
      f.positions.forEach((p, i) => out.push({ ref: `${f.id}#${i + 1}`, x: p.x, z: p.z, r: rr }));
    } else if (f.type === 'bore') out.push({ ref: f.id, x: f.x, z: f.z, r: f.diameter / 2 });
  }
  return out;
}

/** Checks for side-face holes, keyways, edge fillets and shells (same rules of thumb as below). */
function otherFeatureChecks(part: AiFeaturePart, f: AiTopFeature, path: string): AiCadIssue[] {
  const out: AiCadIssue[] = [];
  const base = part.base;
  const shell = part.features.find((x): x is AiShell => x.type === 'shell');
  if (f.type === 'holes' && f.face !== 'top') {
    const pts = f.sidePositions ?? [];
    const r = f.drill / 2;
    const nominal = parseFloat(f.size.slice(1));
    pts.forEach((p, i) => {
      const at = `${path}${pts.length > 1 ? ` hole ${i + 1}` : ''}`;
      let halfU = Infinity;
      let wall: number;
      let top: number;
      let bottom = 0;
      if (base.type === 'revolve') {
        const prof = baseOutline(base);
        const R = revolveRadiusAt(prof, p.y);
        const ys = prof.map((q) => q.y);
        top = Math.max(...ys);
        bottom = Math.min(...ys);
        if (R === null || R <= r) {
          out.push(warn('hole-outside', at, `no material for a Ø${f.drill} radial hole at y = ${p.y}`));
          return;
        }
        wall = shell ? shell.thickness : 2 * R;
        if (f.drill > 0.5 * R) out.push(warn('cross-hole', at, `Ø${f.drill} cross hole in a Ø${r2(2 * R)} section removes much of it (hole > 0.25 × D, rule of thumb, unverified); check the shaft strength`));
      } else {
        const rect = base.type === 'extrude' ? base.rect : undefined;
        if (!rect || base.type !== 'extrude') return;
        halfU = f.face === 'front' || f.face === 'back' ? rect.width / 2 : rect.depth / 2;
        wall = shell ? shell.thickness : f.face === 'front' || f.face === 'back' ? rect.depth : rect.width;
        top = base.thickness;
      }
      const edge = Math.min(halfU - Math.abs(base.type === 'revolve' ? 0 : p.u), p.y - bottom, top - p.y);
      if (edge < r) {
        out.push(warn('hole-outside', at, `centre (${p.u}, ${p.y}) on the ${f.face} face is ${r2(edge)} mm from an edge but the hole radius is ${r2(r)} mm`));
        return;
      }
      if (edge < f.drill) out.push(warn('edge-distance', at, `edge distance ${r2(edge)} mm on the ${f.face} face is below 1 × hole Ø = ${f.drill} mm (rule of thumb, unverified)`));
      if (f.depth !== undefined && f.depth > wall + 1e-6) out.push(warn('depth-exceeds', at, `blind depth ${f.depth} mm exceeds the ${r2(wall)} mm of material behind the ${f.face} face`));
      if (f.depth !== undefined && f.depth > 10 * f.drill) out.push(warn('deep-hole', at, `depth ${f.depth} mm is more than 10 × the Ø${f.drill} drill (rule of thumb, unverified)`));
      if (f.holeType === 'tapped' && (f.depth ?? wall) < nominal) out.push(warn('thread-engagement', at, `${f.size} thread engagement ${r2(f.depth ?? wall)} mm is below 1 × d = ${nominal} mm (rule of thumb, unverified)`));
    });
  } else if (f.type === 'keyway' && base.type === 'revolve') {
    const prof = baseOutline(base);
    const R0 = revolveRadiusAt(prof, f.from);
    const R1 = revolveRadiusAt(prof, f.to);
    if (R0 === null || R1 === null || Math.abs(2 * R0 - f.shaftDiameter) > 0.01 || Math.abs(2 * R1 - f.shaftDiameter) > 0.01) {
      out.push(warn('keyway-shoulder', path, `the keyway (y ${f.from}…${f.to}) runs into a diameter change; keep it on the Ø${f.shaftDiameter} step`));
    }
    const std = DIN_6885_LENGTHS[f.width] ?? [];
    const len = f.to - f.from;
    if (std.length && !std.includes(len)) out.push(warn('keyway-length', path, `key length ${r2(len)} mm is not a DIN 6885-1 standard length for b = ${f.width} (${std.join(', ')})`));
  } else if (f.type === 'edgeFillet' && base.type === 'extrude') {
    if (f.size >= base.thickness / 2) out.push(warn('fillet-too-large', path, `${f.kind} ${f.size} mm is not less than half the ${base.thickness} mm thickness`));
  } else if (f.type === 'shell' && base.type === 'extrude') {
    if (f.thickness < 1) out.push(warn('thin-feature', path, `shell wall ${f.thickness} mm is below 1 mm (rule of thumb)`));
    const outline = baseOutline(base);
    const xs = outline.map((p) => p.x);
    const zs = outline.map((p) => p.y);
    const minSpan = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs), base.thickness * 2);
    if (2 * f.thickness >= minSpan) out.push(warn('shell-too-thick', path, `a ${f.thickness} mm wall leaves no cavity in this part`));
  }
  return out;
}

/**
 * Engineering sanity checks on a resolved feature part. Rules of thumb (Heuristic Tier,
 * unverified against a standard): bolt-hole centre-to-edge distance ≥ 1 × hole Ø (EN 1993-1-8 asks 1.2 d0 for steel structures, quoted from memory and unverified); wall between two
 * holes (or hole and bore) ≥ 0.5 × the smaller Ø and ≥ 1 mm; blind drilled depth ≤ 10 × Ø;
 * tapped thread engagement ≥ 1 × nominal Ø; base thickness ≥ 1 mm.
 */
export function engineeringChecks(part: AiFeaturePart): AiCadIssue[] {
  const issues: AiCadIssue[] = [];
  if (!part.materialId) issues.push(warn('material-missing', 'materialId', 'no material assigned; mass and machinability cannot be checked. Set "materialId".'));
  const outline = baseOutline(part.base);
  issues.push(...(part.base.type === 'revolve' ? roundProfile(part.base.profile, 'base.profile').issues : part.base.outline ? roundProfile(part.base.outline, 'base.outline').issues : []));
  if (part.base.type === 'extrude' && part.base.thickness < 1) {
    issues.push(warn('thin-feature', 'base.thickness', `${part.base.thickness} mm is too thin to machine or print reliably (< 1 mm, rule of thumb)`));
  }
  const outerR = part.base.type === 'revolve' ? Math.max(...outline.map((p) => p.x)) : 0;

  // inside the part and edge distance
  const shell = part.features.find((x): x is AiShell => x.type === 'shell');
  for (const f of part.features) {
    const path = `features[${part.features.indexOf(f)}]`;
    if (f.type === 'keyway' || f.type === 'edgeFillet' || f.type === 'shell' || (f.type === 'holes' && f.face !== 'top')) {
      issues.push(...otherFeatureChecks(part, f, path));
      continue;
    }
    const pts = f.type === 'holes' ? f.positions : [{ x: f.x, z: f.z }];
    const featR = f.type === 'holes' ? f.drill / 2 : f.type === 'bore' ? f.diameter / 2 : Math.hypot(f.width, f.length) / 2;
    pts.forEach((p, i) => {
      const at = `${path}${pts.length > 1 ? ` hole ${i + 1}` : ''}`;
      // distance from centre to the outer edge
      let edge: number;
      if (part.base.type === 'revolve') edge = outerR - Math.hypot(p.x, p.z);
      else if (part.base.circle) edge = part.base.circle.diameter / 2 - Math.hypot(p.x, p.z);
      else edge = pointInPolygon(p.x, p.z, outline) ? distToPolygonEdge(p.x, p.z, outline) : -distToPolygonEdge(p.x, p.z, outline);
      if (f.type !== 'pocket' && edge < featR) {
        issues.push(warn('hole-outside', at, `centre (${p.x}, ${p.z}) is ${r2(edge)} mm from the outer edge but the hole radius is ${r2(featR)} mm: it breaks out of the part`));
        return;
      }
      if (f.type === 'holes' && edge < f.drill) {
        issues.push(warn('edge-distance', at, `edge distance ${r2(edge)} mm is below 1 × hole Ø = ${r2(f.drill)} mm (rule of thumb, unverified); move the hole inwards or use a smaller size`));
      }
      const s = surfaceAt(part.base, p.x, p.z);
      if (!s) {
        if (f.type !== 'pocket') issues.push(warn('hole-outside', at, `there is no material under (${p.x}, ${p.z})`));
        return;
      }
      // inside a shelled part the material under a top-face feature is the shell wall
      const thick = shell && edge > shell.thickness ? shell.thickness : s.top - s.bottom;
      if (f.type === 'holes') {
        if (f.depth !== undefined && f.depth > thick + 1e-6) issues.push(warn('depth-exceeds', at, `blind depth ${f.depth} mm exceeds the ${r2(thick)} mm of material; make it a through hole or reduce the depth`));
        if (f.depth !== undefined && f.depth > 10 * f.drill) issues.push(warn('deep-hole', at, `depth ${f.depth} mm is more than 10 × the Ø${f.drill} drill (rule of thumb for twist drills, unverified)`));
        const nominal = parseFloat(f.size.slice(1));
        const engagement = f.depth ?? thick;
        if (f.holeType === 'tapped' && engagement < nominal) issues.push(warn('thread-engagement', at, `${f.size} thread engagement ${r2(engagement)} mm is below 1 × d = ${nominal} mm (rule of thumb for steel; aluminium needs more, unverified)`));
        if (f.cboreDepth !== undefined && f.cboreDepth >= thick) issues.push(warn('counterbore-depth', at, `counterbore depth ${f.cboreDepth} mm (DIN 974-1) is not less than the ${r2(thick)} mm wall`));
      } else if (f.depth !== undefined && f.depth >= thick) {
        issues.push(warn('pocket-breaks-through', at, `depth ${f.depth} mm reaches through the ${r2(thick)} mm of material; omit "depth" for a through cut`));
      }
    });
  }

  // wall between features
  const circles = featureCircles(part);
  for (let i = 0; i < circles.length; i++) {
    for (let j = i + 1; j < circles.length; j++) {
      const a = circles[i];
      const b = circles[j];
      const wall = Math.hypot(a.x - b.x, a.z - b.z) - a.r - b.r;
      const need = Math.max(1, 0.5 * Math.min(a.r, b.r) * 2);
      if (wall < need) {
        issues.push(warn('min-wall', `${a.ref} / ${b.ref}`, wall < 0 ? `features ${a.ref} and ${b.ref} overlap by ${r2(-wall)} mm` : `wall between ${a.ref} and ${b.ref} is ${r2(wall)} mm, below ${r2(need)} mm (0.5 × Ø, rule of thumb, unverified)`));
      }
    }
  }
  return issues;
}

// ─────────────────────────────────────────────────────────────────────────────
// PartDoc conversion (editable in Part Studio)
// ─────────────────────────────────────────────────────────────────────────────

const PLANE_XY: PlaneFrame = { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] };
const topPlane = (y: number): PlaneFrame => ({ origin: [0, y, 0], normal: [0, 1, 0], xDir: [1, 0, 0] });

/**
 * Sketch plane on a side face and the sketch coordinates of a point on it (Part Studio plane
 * basis: v = normal × xDir). Rect faces: u is world x (front/back) or z (left/right), v = world y.
 * Revolve "side": u is the angle (deg, +X towards +Z), plane tangent to the shaft at height y.
 */
export function sideFrame(base: AiFeatureBase, face: HoleFace, u: number, y: number): { plane: PlaneFrame; center: { x: number; y: number } } | null {
  if (face === 'side') {
    if (base.type !== 'revolve') return null;
    const R = revolveRadiusAt(baseOutline(base), y);
    if (R === null) return null;
    const a = (u * Math.PI) / 180;
    const c = Math.cos(a);
    const s = Math.sin(a);
    // normal (c,0,s), xDir (−s,0,c) → v axis = (0,−1,0)
    return { plane: { origin: [R * c, 0, R * s], normal: [c, 0, s], xDir: [-s, 0, c] }, center: { x: 0, y: -y } };
  }
  if (base.type !== 'extrude' || !base.rect) return null;
  const { width: w, depth: d } = base.rect;
  if (face === 'front') return { plane: { origin: [0, 0, d / 2], normal: [0, 0, 1], xDir: [1, 0, 0] }, center: { x: u, y } };
  if (face === 'back') return { plane: { origin: [0, 0, -d / 2], normal: [0, 0, -1], xDir: [-1, 0, 0] }, center: { x: -u, y } };
  if (face === 'right') return { plane: { origin: [w / 2, 0, 0], normal: [1, 0, 0], xDir: [0, 0, -1] }, center: { x: -u, y } };
  if (face === 'left') return { plane: { origin: [-w / 2, 0, 0], normal: [-1, 0, 0], xDir: [0, 0, 1] }, center: { x: u, y } };
  return null;
}

/** World points on every perimeter edge of an extruded base at height y (one per outline segment). */
export function edgeProbes(base: AiFeatureBase, y: number): [number, number, number][] {
  if (base.type !== 'extrude') return [];
  if (base.circle) return [[base.circle.diameter / 2, y, 0]];
  const pts = baseOutline(base);
  return pts.map((p, i) => {
    const q = pts[(i + 1) % pts.length];
    return [(p.x + q.x) / 2, y, (p.y + q.y) / 2] as [number, number, number];
  });
}

function polygonSketch(id: string, name: string, pts: { x: number; y: number }[]): Sketch {
  let s = emptySketch(id, name);
  const ids: string[] = [];
  for (const p of pts) {
    const r = addPoint(s, p.x, p.y, 1e-6);
    s = r.sketch;
    ids.push(r.id);
  }
  for (let i = 0; i < ids.length; i++) s = addLine(s, ids[i], ids[(i + 1) % ids.length]).sketch;
  return s;
}

/**
 * Converts a resolved part into a PartDoc: base sketch + revolve/extrude, then one sketch + hole
 * (or cut) per top-face feature. Bolt circles become one hole plus an editable circular pattern.
 * World frame: Y up, base starts on the floor (y = 0); top-view sketch v = −Z (Part Studio convention).
 */
export function featurePartToPartDoc(part: AiFeaturePart): PartDoc {
  const features: Feature[] = [];
  let n = 0;
  const id = (p: string) => `ai-${p}-${++n}`;

  if (part.base.type === 'revolve') {
    const sk = id('sk');
    features.push({ id: sk, type: 'sketch', name: 'Profile', plane: PLANE_XY, planeLabel: 'Front plane (XY)', sketch: polygonSketch(sk, 'Profile', baseOutline(part.base)), visible: false });
    features.push({ id: id('rev'), type: 'revolve', name: 'Revolve', sketchId: sk, regionKeys: [], axis: 'Y', angle: 360, operation: 'new' });
  } else {
    const sk = id('sk');
    let sketch: Sketch;
    if (part.base.circle) sketch = addCircle(emptySketch(sk, 'Outline'), { x: 0, y: 0 }, part.base.circle.diameter / 2).sketch;
    else sketch = polygonSketch(sk, 'Outline', baseOutline(part.base).map((p) => ({ x: p.x, y: -p.y })));
    features.push({ id: sk, type: 'sketch', name: 'Outline', plane: topPlane(0), planeLabel: 'Top plane (XZ)', sketch, visible: false });
    features.push({ id: id('ext'), type: 'extrude', name: 'Extrude', sketchId: sk, regionKeys: [], distance: part.base.thickness, direction: 'normal', operation: 'new' });
  }

  // dress features right after the base: perimeter fillets/chamfers, then the shell
  for (const f of part.features) {
    if (f.type === 'edgeFillet' && part.base.type === 'extrude') {
      const feat = { id: id('fil'), type: 'fillet' as const, name: `${f.kind === 'fillet' ? 'Fillet' : 'Chamfer'} ${f.size} (${f.edge} edges)`, kind: f.kind, radius: f.size, edges: [] };
      // probes on every outline edge; aiFeatureBuild turns them into picked edge chains
      (feat as unknown as { aiEdgeProbes: [number, number, number][] }).aiEdgeProbes = edgeProbes(part.base, f.edge === 'top' ? part.base.thickness : 0);
      features.push(feat);
    }
  }
  for (const f of part.features) {
    if (f.type === 'shell') features.push({ id: id('shell'), type: 'shell', name: `Shell ${f.thickness} (open ${f.open})`, thickness: f.thickness, openFaces: [f.open === 'top' ? '+Y' : '-Y'] });
  }

  for (const f of part.features) {
    if (f.type === 'edgeFillet' || f.type === 'shell') continue;
    if (f.type === 'holes') {
      const holeBase = (center: { x: number; y: number }, plane: PlaneFrame, name: string, sketchId?: string): HoleFeature => ({
        id: id('hole'),
        type: 'hole',
        name,
        holeType: f.holeType === 'clearance' ? 'simple' : f.holeType,
        standardSize: f.size,
        diameter: f.drill,
        depth: f.depth ?? 1,
        isThroughAll: f.depth === undefined,
        direction: 'reverse',
        cboreDiameter: f.cboreDiameter,
        cboreDepth: f.cboreDepth,
        csinkDiameter: f.csinkDiameter,
        csinkAngle: f.csinkAngle,
        threadPitch: f.threadPitch,
        plane,
        planeLabel: f.face === 'top' ? 'Top face' : `${f.face} face`,
        center,
        sketchId,
      });
      const label = `${f.size} ${f.holeType} (${f.id})`;
      if (f.face !== 'top') {
        for (const p of f.sidePositions ?? []) {
          const sp = sideFrame(part.base, f.face, p.u, p.y);
          if (sp) features.push(holeBase(sp.center, sp.plane, label));
        }
        continue;
      }
      const tops = f.positions.map((p) => surfaceAt(part.base, p.x, p.z)?.top ?? 0);
      if (f.pcd && f.pcd.count > 1 && tops.every((t) => Math.abs(t - tops[0]) < 1e-6)) {
        const first = f.positions[0];
        const hole = holeBase({ x: first.x, y: -first.z }, topPlane(tops[0]), label);
        features.push(hole);
        features.push({ id: id('pat'), type: 'circularPattern', name: `PCD ${f.pcd.diameter} × ${f.pcd.count}`, targetFeatureId: hole.id, axis: 'Y', count: f.pcd.count, totalAngle: 360 });
        continue;
      }
      // group by top height so each group drills from its own face
      const groups = new Map<number, { x: number; z: number }[]>();
      f.positions.forEach((p, i) => {
        const key = Math.round(tops[i] * 1000) / 1000;
        groups.set(key, [...(groups.get(key) ?? []), p]);
      });
      for (const [top, pts] of groups) {
        const sk = id('sk');
        let sketch = emptySketch(sk, `${f.id} points`);
        for (const p of pts) sketch = addPointEntity(sketch, p.x, -p.z).sketch;
        features.push({ id: sk, type: 'sketch', name: `${f.id} points`, plane: topPlane(top), planeLabel: 'Top face', sketch, visible: false });
        features.push(holeBase({ x: pts[0].x, y: -pts[0].z }, topPlane(top), label, sk));
      }
      continue;
    }
    if (f.type === 'keyway') {
      const sp = sideFrame(part.base, 'side', f.angle, (f.from + f.to) / 2);
      if (!sp) continue;
      const b = f.width;
      const pts: { x: number; y: number }[] = [];
      const cTop = -f.from - b / 2; // sketch v = −y
      const cBot = -f.to + b / 2;
      const seg = 8;
      for (let k = 0; k <= seg; k++) {
        const a = (k / seg) * Math.PI;
        pts.push({ x: (b / 2) * Math.cos(a), y: cTop + (b / 2) * Math.sin(a) });
      }
      for (let k = 0; k <= seg; k++) {
        const a = Math.PI + (k / seg) * Math.PI;
        pts.push({ x: (b / 2) * Math.cos(a), y: cBot + (b / 2) * Math.sin(a) });
      }
      const sk = id('sk');
      features.push({ id: sk, type: 'sketch', name: `${f.id} key seat`, plane: sp.plane, planeLabel: 'Shaft side', sketch: polygonSketch(sk, `${f.id} key seat`, pts), visible: false });
      features.push({ id: id('cut'), type: 'extrude', name: `Keyway ${b} × ${f.to - f.from} (DIN 6885-1, t1 ${f.depth})`, sketchId: sk, regionKeys: [], distance: f.depth, direction: 'reverse', operation: 'cut' });
      continue;
    }
    const top = surfaceAt(part.base, f.x, f.z)?.top ?? 0;
    const sk = id('sk');
    let sketch = emptySketch(sk, f.id);
    if (f.type === 'bore') sketch = addCircle(sketch, { x: f.x, y: -f.z }, f.diameter / 2).sketch;
    else sketch = polygonSketch(sk, f.id, [
      { x: f.x - f.width / 2, y: -(f.z - f.length / 2) },
      { x: f.x + f.width / 2, y: -(f.z - f.length / 2) },
      { x: f.x + f.width / 2, y: -(f.z + f.length / 2) },
      { x: f.x - f.width / 2, y: -(f.z + f.length / 2) },
    ]);
    const depth = f.depth ?? top + 2;
    features.push({ id: sk, type: 'sketch', name: f.id, plane: topPlane(top), planeLabel: 'Top face', sketch, visible: false });
    features.push({ id: id('cut'), type: 'extrude', name: f.type === 'bore' ? `Bore Ø${f.diameter}${f.bearing ? ` (${f.bearing})` : ''}` : `Pocket ${f.width}×${f.length}`, sketchId: sk, regionKeys: [], distance: depth, direction: 'reverse', operation: 'cut' });
  }
  return { name: part.name, features };
}

/** Editable parameter summary stored on the scene part. */
export function featurePartParams(part: AiFeaturePart): Record<string, number> {
  const out = baseOutline(part.base);
  if (part.base.type === 'revolve') {
    const R = Math.max(...out.map((p) => p.x));
    return { diameter: r2(2 * R), height: r2(Math.max(...out.map((p) => p.y)) - Math.min(...out.map((p) => p.y))) };
  }
  if (part.base.circle) return { diameter: part.base.circle.diameter, height: part.base.thickness };
  const xs = out.map((p) => p.x);
  const zs = out.map((p) => p.y);
  return { width: r2(Math.max(...xs) - Math.min(...xs)), depth: r2(Math.max(...zs) - Math.min(...zs)), height: part.base.thickness };
}

/**
 * FORMAT D source of a resolved part (round-trips through validateFeaturePart). Stored on the
 * scene part as params.aiFeatureSource and sent back to the AI so follow-up prompts edit it.
 * Resolved table values are not included: they are looked up again on every rebuild.
 */
export function featurePartToSource(part: AiFeaturePart): Record<string, unknown> {
  const b = part.base;
  const base =
    b.type === 'revolve'
      ? { type: 'revolve', profile: b.profile }
      : b.rect
        ? { type: 'extrude', rect: b.rect.cornerRadius ? b.rect : { width: b.rect.width, depth: b.rect.depth }, thickness: b.thickness }
        : b.circle
          ? { type: 'extrude', circle: b.circle, thickness: b.thickness }
          : { type: 'extrude', outline: b.outline, thickness: b.thickness };
  const features = part.features.map((f) => {
    switch (f.type) {
      case 'holes': {
        const common = { type: 'holes', id: f.id, size: f.size, holeType: f.holeType, ...(f.depth !== undefined ? { depth: f.depth } : {}) };
        if (f.face === 'top') return f.pcd ? { ...common, pcd: f.pcd } : { ...common, positions: f.positions };
        const key = f.face === 'side' ? 'angle' : f.face === 'front' || f.face === 'back' ? 'x' : 'z';
        return { ...common, face: f.face, positions: (f.sidePositions ?? []).map((p) => ({ [key]: p.u, y: p.y })) };
      }
      case 'bore':
        return { type: 'bore', id: f.id, x: f.x, z: f.z, ...(f.bearing ? { bearing: f.bearing } : { diameter: f.diameter }), ...(f.depth !== undefined ? { depth: f.depth } : {}) };
      case 'pocket':
        return { type: 'pocket', id: f.id, x: f.x, z: f.z, width: f.width, length: f.length, depth: f.depth };
      case 'keyway':
        return { type: 'keyway', id: f.id, from: f.from, to: f.to, angle: f.angle };
      case 'edgeFillet':
        return { type: 'edgeFillet', id: f.id, edge: f.edge, kind: f.kind, size: f.size };
      case 'shell':
        return { type: 'shell', id: f.id, thickness: f.thickness, open: f.open };
    }
  });
  return { format: 'part', name: part.name, ...(part.materialId ? { materialId: part.materialId } : {}), base, features };
}
