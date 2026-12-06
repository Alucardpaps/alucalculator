/**
 * "Convert to sheet metal": a prismatic solid (box, or any extrusion of a planar polygon) becomes
 * a sheet-metal tray / box. The chosen base face becomes the base flange, the walls around it
 * become flanges (bends) and the remaining corner edges become rips with a gap plus corner reliefs.
 * The result is an ordinary editable SmModel; its flat pattern is checked for overlap and
 * single-piece unfolding. Pure functions.
 *
 * Material side: `inside` keeps the outer faces of the solid (material inside the original
 * volume, the sketch edge is the outer mould line); `outside` keeps the inner faces (the base
 * polygon is offset outward by t and the walls grow by t). Flat dimensions follow the DIN 6935
 * neutral-fibre method (see model.ts).
 */
import { lineIntersection, type V2 } from './geom2d';
import { addFlange, newModel, rectContour, regenerate, type SmFlange, type SmModel, type SmRelief } from './model';

export interface BoxSource { kind: 'box'; w: number; d: number; h: number }
export interface PrismSource { kind: 'prism'; contour: V2[]; height: number }
export type SolidSource = BoxSource | PrismSource;

export type BoxFace = 'bottom' | 'top' | 'front' | 'back' | 'left' | 'right';

export interface ConvertOptions {
  thickness: number;
  radius: number;
  materialName: string;
  kOverride?: number | null;
  /** keep the outer faces (material inside the original volume) or the inner faces */
  side: 'inside' | 'outside';
  /** base face of a box: the opposite face is left open (or closed by a lid flange) */
  baseFace?: BoxFace;
  /** open top (5-sided tray) or closed with a lid flange of this width, mm (0 = open) */
  lidFlange?: number;
  /** which base edges carry a wall (bend); false = that wall is left out */
  bendEdges?: boolean[];
  /** corners that are closed instead of ripped (vertex index = start of edge i) */
  closedCorners?: number[];
  cornerGap?: number;
  cornerRelief?: 'gap' | 'round' | 'square';
  cornerReliefSize?: number;
  /** relief of every wall: only matters for partial walls */
  relief?: SmRelief;
}

export interface ConvertResult {
  model: SmModel;
  /** edge index → role, for the tree / UI */
  edgeRoles: Array<'bend' | 'open'>;
  cornerRoles: Array<'rip' | 'closed' | 'none'>;
  warnings: string[];
  /** size of the solid that was converted, mm */
  solid: { contour: V2[]; height: number };
}

/** Polygon moved outward by d (negative = inward) with mitred corners. */
export function offsetPolygon(poly: V2[], d: number): V2[] {
  const n = poly.length;
  const lines = poly.map((a, i) => {
    const b = poly[(i + 1) % n], dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
    const t = { x: dx / l, y: dy / l };
    return { p: { x: a.x + t.y * d, y: a.y - t.x * d }, t };
  });
  return poly.map((v, j) => { const li = lines[(j - 1 + n) % n], lj = lines[j]; return lineIntersection(li.p, li.t, lj.p, lj.t) ?? v; });
}

/** Plan contour and wall height of a box seen from the chosen base face. */
export function boxAsPrism(b: BoxSource, face: BoxFace = 'bottom'): PrismSource {
  const dims: Record<BoxFace, [number, number, number]> = {
    bottom: [b.w, b.d, b.h], top: [b.w, b.d, b.h],
    front: [b.w, b.h, b.d], back: [b.w, b.h, b.d],
    left: [b.d, b.h, b.w], right: [b.d, b.h, b.w],
  };
  const [w, d, h] = dims[face];
  return { kind: 'prism', contour: rectContour(w, d), height: h };
}

export function solidToSheetModel(src: SolidSource, o: ConvertOptions): ConvertResult {
  const prism = src.kind === 'box' ? boxAsPrism(src, o.baseFace ?? 'bottom') : src;
  const warnings: string[] = [];
  const t = Math.max(0.1, o.thickness);
  const base = o.side === 'outside' ? offsetPolygon(prism.contour, t) : prism.contour;
  const wall = o.side === 'outside' ? prism.height + t : prism.height;
  if (wall <= o.radius + t) warnings.push('Wall height is smaller than the bend setback; increase the height or reduce the radius.');
  const n = base.length;
  const bendEdges = o.bendEdges && o.bendEdges.length === n ? o.bendEdges : Array.from({ length: n }, () => true);
  let model = newModel(base, {
    thickness: t, radius: o.radius, materialName: o.materialName, kOverride: o.kOverride ?? null,
    cornerGap: o.cornerGap ?? Math.max(t, 1), closedCorners: o.closedCorners ?? [],
    cornerRelief: o.cornerRelief ?? 'gap', cornerReliefSize: o.cornerReliefSize,
  }, 'Sheet-metal box');
  const ids: string[] = [];
  bendEdges.forEach((on, i) => {
    if (!on) return;
    const r = addFlange(model, { kind: 'base', edge: i }, { name: `Wall ${i + 1}`, length: wall, angle: 90, relief: o.relief ?? 'rectangular' });
    model = r.model; ids.push(r.id);
    const lip = o.lidFlange ?? 0;
    if (lip > 0) {
      const l = addFlange(model, { kind: 'flange', id: r.id }, { name: `Lid flange ${i + 1}`, length: lip, angle: 90, relief: 'none' });
      model = l.model;
    }
  });
  const closed = new Set(o.closedCorners ?? []);
  const cornerRoles = Array.from({ length: n }, (_, j) => (bendEdges[(j - 1 + n) % n] && bendEdges[j] ? (closed.has(j) ? 'closed' : 'rip') : 'none') as 'rip' | 'closed' | 'none');
  const res = regenerate(model);
  if (res.outline.length !== 1) warnings.push('The flat pattern does not unfold as one piece; check the rips and the open walls.');
  for (const w of res.warnings) if (w.code === 'overlap' || w.code === 'bad-edge') warnings.push(w.messageEn);
  return { model, edgeRoles: bendEdges.map((b) => (b ? 'bend' : 'open')), cornerRoles, warnings, solid: { contour: prism.contour, height: prism.height } };
}

/** Wall features of a converted model, in order. */
export const wallsOf = (m: SmModel): SmFlange[] => m.features.filter((f): f is SmFlange => f.kind === 'flange' && f.parent.kind === 'base');
