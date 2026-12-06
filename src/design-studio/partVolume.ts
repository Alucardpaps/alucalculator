/**
 * Real solid volume of mesh parts (imported CAD and AI feature parts) for the assembly totals.
 * AI feature parts carry the kernel volume in their generation record; other meshes are measured
 * from their geometry (signed-tetrahedron sum, exact for a closed mesh). Gear / sprocket / pulley
 * primitives are measured from their generated solid, since a box estimate ignores the tooth gaps. Scene geometry is in
 * studio units (mm / 10), so cm³ × 1000 = mm³.
 */

import type * as THREE from 'three';
import { customCADGeometries, type DesignPart } from './designStore';
import { createCustomGeometry, createRawBaseShapeGeometry } from './geometryFactory';
import { ISO_METRIC_HOLES, type HoleItem } from './holeStandards';

const cache = new WeakMap<object, number | null>();

export function meshVolumeMm3(g: THREE.BufferGeometry | null | undefined): number | null {
  if (!g || !g.attributes?.position) return null;
  const hit = cache.get(g);
  if (hit !== undefined) return hit;
  const pos = g.attributes.position;
  const idx = g.index;
  const n = idx ? idx.count : pos.count;
  let v = 0;
  for (let i = 0; i + 2 < n; i += 3) {
    const a = idx ? idx.getX(i) : i;
    const b = idx ? idx.getX(i + 1) : i + 1;
    const c = idx ? idx.getX(i + 2) : i + 2;
    const ax = pos.getX(a), ay = pos.getY(a), az = pos.getZ(a);
    const bx = pos.getX(b), by = pos.getY(b), bz = pos.getZ(b);
    const cx = pos.getX(c), cy = pos.getY(c), cz = pos.getZ(c);
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  const mm3 = Math.abs(v) * 1000;
  const out = mm3 > 0 ? mm3 : null;
  cache.set(g, out);
  return out;
}

/**
 * Volume input for calculateAssemblyMassProperties: undefined for primitives (keep the
 * parametric estimate), a number for meshes with a known volume, null when a mesh's
 * geometry is not loaded or measurable.
 */
/** Kinds whose box estimate is far off (tooth gaps, bores, rims): measured from their real solid. */
const MEASURED_KINDS = new Set(['gear-blank', 'pulley']);
const solidCache = new Map<string, number | null>();

/**
 * Volume of a toothed parametric solid (gear, sprocket, pulley) measured from the same mesh the
 * viewport draws (exact kernel tooth form), cached by kind + params + hole / cut features.
 * V_net = V_body − Σ V_hole. Plain axial drill holes (top / bottom face, tap or clearance) are
 * subtracted exactly: area(hole disc ∩ solid cross-section) × drilled depth, the cross-section
 * being the body's own top cap triangles. Other features (counterbores, countersinks, side holes,
 * cuts) fall back to measuring the CSG result, which is less reliable on toothed sections.
 */
export function parametricSolidVolumeMm3(part: DesignPart): number | null {
  const key = part.kind + '|' + JSON.stringify(part.params ?? {}) + '|' + JSON.stringify(part.holes ?? []) + '|' + JSON.stringify(part.cuts ?? []);
  const hit = solidCache.get(key);
  if (hit !== undefined) return hit;
  let out: number | null = null;
  try {
    const solid = { ...part, customGeometry: undefined } as DesignPart;
    const hasFeatures = (part.holes?.length ?? 0) > 0 || (part.cuts?.length ?? 0) > 0 || Boolean(part.params?.hasSurfaceCut);
    const axial = hasFeatures ? axialDrillVolumeMm3(solid) : null;
    if (axial) {
      const g = createRawBaseShapeGeometry(solid);
      const body = meshVolumeMm3(g);
      g.dispose();
      out = body === null ? null : Math.max(0, body - axial.removedMm3);
    } else if (hasFeatures) {
      // The CSG result is shared through the cache with the viewport: measure it, never dispose it.
      out = meshVolumeMm3(createCustomGeometry(solid));
    } else {
      const g = createRawBaseShapeGeometry(solid);
      out = meshVolumeMm3(g);
      g.dispose();
    }
  } catch {
    out = null;
  }
  if (solidCache.size > 200) solidCache.clear();
  solidCache.set(key, out);
  return out;
}

type V2 = { x: number; y: number };

/** Sutherland–Hodgman: clip a polygon by a convex CCW polygon. */
function clipConvex(poly: V2[], clip: V2[]): V2[] {
  let out = poly;
  for (let i = 0; i < clip.length && out.length > 0; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length];
    const inside = (p: V2) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) >= 0;
    const cut = (p: V2, q: V2): V2 => {
      const d1 = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
      const d2 = (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x);
      const t = d1 / (d1 - d2);
      return { x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) };
    };
    const src = out;
    out = [];
    for (let k = 0; k < src.length; k++) {
      const p = src[k], q = src[(k + 1) % src.length];
      const pin = inside(p), qin = inside(q);
      if (pin) out.push(p);
      if (pin !== qin) out.push(cut(p, q));
    }
  }
  return out;
}

function polyArea(p: V2[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const u = p[i], v = p[(i + 1) % p.length];
    a += u.x * v.y - v.x * u.y;
  }
  return a / 2;
}

/** Drill diameter (mm) exactly as the CSG hole pass picks it. */
function drillDiameterMm(h: HoleItem): number {
  if (h.diameter && h.diameter > 0) return h.diameter;
  const std = ISO_METRIC_HOLES.find((x) => x.size === h.size);
  return h.type === 'tap' ? (std?.tapDrillDiameter ?? 5) : (std?.clearanceMedium ?? 6.6);
}

/**
 * Exact removed volume of plain axial drill holes (top / bottom face) in a body extruded along
 * studio +Y: Σ area(disc ∩ top-cap section) × min(depth, body length). Returns null when any
 * feature is outside that case (the caller then measures the CSG mesh). Discs are 256-gons.
 */
export function axialDrillVolumeMm3(part: DesignPart): { removedMm3: number } | null {
  const holes = part.holes ?? [];
  if ((part.cuts?.length ?? 0) > 0 || part.params?.hasSurfaceCut || holes.length === 0) return null;
  if (holes.some((h) => (h.face ?? 'top') !== 'top' && h.face !== 'bottom')) return null;
  if (holes.some((h) => h.type === 'counterbore' || h.type === 'countersink')) return null;
  const discs = holes.map((h) => ({ c: { x: h.x, y: h.y }, r: drillDiameterMm(h) / 2, h }));
  for (let i = 0; i < discs.length; i++)
    for (let j = i + 1; j < discs.length; j++)
      if (Math.hypot(discs[i].c.x - discs[j].c.x, discs[i].c.y - discs[j].c.y) < discs[i].r + discs[j].r) return null;

  const g = createRawBaseShapeGeometry({ ...part, customGeometry: undefined } as DesignPart);
  try {
    const pos = g.attributes.position;
    const idx = g.index;
    g.computeBoundingBox();
    const bb = g.boundingBox!;
    const L = (bb.max.y - bb.min.y) * 10; // mm
    const n = idx ? idx.count : pos.count;
    const eps = 1e-5;
    const section: V2[][] = [];
    for (let i = 0; i + 2 < n; i += 3) {
      const ids = [0, 1, 2].map((k) => (idx ? idx.getX(i + k) : i + k));
      if (!ids.every((v) => Math.abs(pos.getY(v) - bb.max.y) < eps)) continue;
      // Face coordinates of a top-face hole: (x, y) ↔ studio (x, z), mm.
      const tri = ids.map((v) => ({ x: pos.getX(v) * 10, y: pos.getZ(v) * 10 }));
      section.push(polyArea(tri) < 0 ? tri.reverse() : tri);
    }
    if (section.length === 0 || !(L > 0)) return null;
    let removed = 0;
    for (const { c, r, h } of discs) {
      const N = 256;
      const disc = Array.from({ length: N }, (_, k) => ({ x: c.x + r * Math.cos((2 * Math.PI * k) / N), y: c.y + r * Math.sin((2 * Math.PI * k) / N) }));
      let area = 0;
      for (const tri of section) {
        const minX = Math.min(tri[0].x, tri[1].x, tri[2].x), maxX = Math.max(tri[0].x, tri[1].x, tri[2].x);
        const minY = Math.min(tri[0].y, tri[1].y, tri[2].y), maxY = Math.max(tri[0].y, tri[1].y, tri[2].y);
        if (maxX < c.x - r || minX > c.x + r || maxY < c.y - r || minY > c.y + r) continue;
        const piece = clipConvex(tri, disc);
        if (piece.length >= 3) area += Math.abs(polyArea(piece));
      }
      const depth = h.isThroughAll !== false ? L : Math.min(L, h.depth || 15);
      removed += area * depth;
    }
    return { removedMm3: removed };
  } finally {
    g.dispose();
  }
}

export function partVolumeForTotals(part: DesignPart, storeGeometries?: Record<string, unknown>): number | null | undefined {
  if (MEASURED_KINDS.has(part.kind) && !part.customGeometry && !customCADGeometries.has(part.id)) {
    // A failed measurement falls back to the parametric estimate rather than dropping the part.
    return parametricSolidVolumeMm3(part) ?? undefined;
  }
  if (part.kind !== 'imported-model') return undefined;
  const rec = part.params?.aiGeneration as { volumeMm3?: number } | undefined;
  if (rec && typeof rec.volumeMm3 === 'number' && rec.volumeMm3 > 0) return rec.volumeMm3;
  const geom =
    customCADGeometries.get(part.id) ??
    (storeGeometries?.[part.id] as THREE.BufferGeometry | undefined) ??
    ((part.customGeometry as THREE.BufferGeometry | undefined)?.isBufferGeometry ? (part.customGeometry as THREE.BufferGeometry) : undefined);
  return meshVolumeMm3(geom);
}
