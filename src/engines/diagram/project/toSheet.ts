/**
 * Draws a linked installation plan back onto the floor-plan sheets of the 2D drawing.
 *
 * The building set in 2D was drawn by archPlan `drawBuildingSet` (deterministic). Each plan sheet
 * is a `Builder('<prefix>-<levelKey>-<floor>')` run of `drawLevelSheet` that was then moved by the
 * sheet layout. Re-running `drawLevelSheet` for the same level and comparing its first entity
 * with the entity of the same id in the drawing gives that move (it also follows a sheet the
 * user moved by hand). archPlan is used read-only.
 */

import type { CadEntity, GeometryType, Layer } from '@/cad/kernel/types';
import { Builder, drawLevelSheet } from '@/engines/cad/archPlan';
import type { DiagramDoc, DiagramTemplate } from '../schema';
import { edgeRoute } from '../geometry';
import { buildingOf, type ArchProjectRef } from './link';

type Pt2 = { x: number; y: number };

const firstPoint = (g: GeometryType): Pt2 | null => {
  const r = g as unknown as Record<string, unknown>;
  for (const k of ['start', 'center', 'position']) if (r[k]) return r[k] as Pt2;
  for (const k of ['vertices', 'boundaryVertices', 'points']) if (Array.isArray(r[k]) && (r[k] as Pt2[]).length) return (r[k] as Pt2[])[0];
  return null;
};

export interface SheetPlacement {
  /** sheet key `<levelKey>-<floor>` */
  key: string;
  /** model mm → drawing mm */
  dx: number;
  dy: number;
}

/** Where the plan sheets of `levelKey` sit in the drawing (empty when the set is not there). */
export function sheetPlacements(drawing: ReadonlyArray<{ id: string; geometry: GeometryType }>, ref: ArchProjectRef, levelKey: string): SheetPlacement[] {
  const bm = buildingOf(ref.program);
  const level = bm.levels.find((l) => l.key === levelKey);
  if (!level) return [];
  const keys = ref.program.sheets === 'perFloor' ? level.floors.map((f) => `${level.key}-${f}`) : [`${level.key}-${level.floors[0]}`];
  const b = new Builder('probe');
  drawLevelSheet(b, level.model, { lang: 'tr', title: '', floors: [level.floors[0]], floorNames: [], flatFloorNo: 1, storeyMm: bm.storeyMm });
  const p0 = b.out[0] ? firstPoint(b.out[0].geometry) : null;
  if (!p0) return [];
  const out: SheetPlacement[] = [];
  for (const key of keys) {
    for (const e of drawing) {
      if (!e.id.startsWith(`${ref.prefix}-`) || !e.id.endsWith(`-${key}-1`)) continue;
      if (e.geometry.type !== b.out[0].geometry.type) continue;
      const p1 = firstPoint(e.geometry);
      if (p1) out.push({ key, dx: p1.x - p0.x, dy: p1.y - p0.y });
    }
  }
  return out;
}

/** CAD layer name of a diagram symbol layer on the architectural sheets. */
export function sheetLayerName(layer: string | undefined): string {
  if (!layer) return 'M-ANNO';
  if (layer.startsWith('SMART-')) return `E-SMART-${layer.slice(6)}`;
  return layer;
}
const EDGE_LAYER: Record<string, string> = { cw: 'M-PLUMB', drain: 'M-DRAIN', vent: 'M-HVAC', wire: 'E-POWER' };
const COLORS: Record<string, string> = {
  'M-PLUMB': '#3ad0e6', 'M-DRAIN': '#a3794c', 'M-HVAC': '#ff8a4c', 'M-FIRE': '#e5484d', 'M-GAS': '#f5d142', 'M-ANNO': '#e7edf4',
  'E-LIGHT': '#f5b942', 'E-POWER': '#e5484d', 'E-DATA': '#3ad0e6', 'E-PANEL': '#e7edf4',
};

/** id prefix of everything one push writes (used to replace the previous push). */
export function pushIdPrefix(doc: DiagramDoc): string {
  const l = doc.link!;
  return `${l.projectId}-svc-${doc.templateId}${l.unitIndex === null ? '' : `-u${l.unitIndex}`}-${l.levelKey}-`;
}

/** symbols are drawn this many times their diagram size so they read at 1:100 (plan convention ≈ 2–4 mm on paper) */
export const SHEET_SYMBOL_SCALE = 2;

/**
 * Installation entities on every plan sheet of the linked level. Diagram units are cm (y as in
 * the model), so model mm = (x + origin.x)·10, (y + origin.y)·10.
 */
export function installationToSheets(doc: DiagramDoc, tpl: DiagramTemplate, placements: SheetPlacement[]): { entities: CadEntity[]; layers: Layer[] } {
  if (!doc.link || !doc.underlay) return { entities: [], layers: [] };
  const [ox, oy] = doc.underlay.origin ?? [0, 0];
  const layers = new Map<string, Layer>();
  const layerId = (name: string) => {
    const id = `layer-svc-${name.toLowerCase()}`;
    if (!layers.has(id)) layers.set(id, { id, name, color: COLORS[name] ?? (name.startsWith('E-SMART') ? '#46c37b' : '#e7edf4'), visible: true, locked: false, frozen: false, lineType: name === 'M-DRAIN' || name === 'M-HVAC' ? 'DASHED' : 'CONTINUOUS', lineWeight: 0.25 });
    return id;
  };
  const entities: CadEntity[] = [];
  const base = pushIdPrefix(doc);
  const K = SHEET_SYMBOL_SCALE;
  for (const s of placements) {
    let n = 0;
    const P = (x: number, y: number): Pt2 => ({ x: (x + ox) * 10 + s.dx, y: (y + oy) * 10 + s.dy });
    const add = (lid: string, geometry: GeometryType) => {
      const color = [...layers.values()].find((l) => l.id === lid)!.color;
      entities.push({ id: `${base}${s.key}-${++n}`, layerId: lid, color, geometry, isVisible: true, isSelected: false });
    };
    const text = (lid: string, x: number, y: number, content: string, size: number) =>
      add(lid, { type: 'TEXT', position: P(x, y), content, fontSize: size, fontFamily: 'JetBrains Mono, monospace', rotation: 0, justification: 'center', bold: false, italic: false });
    const byId = new Map(doc.nodes.map((x) => [x.id, x]));
    for (const e of doc.edges) {
      const a = byId.get(e.from);
      const b = byId.get(e.to);
      if (!a || !b) continue;
      const lid = layerId(EDGE_LAYER[e.kind] ?? 'M-ANNO');
      add(lid, { type: 'POLYLINE', vertices: edgeRoute(tpl, a, b).map(([x, y]) => P(x, y)), closed: false });
    }
    for (const node of doc.nodes) {
      const sym = tpl.symbols.find((x) => x.id === node.symbol);
      if (!sym) continue;
      const lid = layerId(sheetLayerName(sym.layer));
      const X = (x: number) => node.x + x * K;
      const Y = (y: number) => node.y + y * K;
      for (const prim of sym.shape) {
        if (prim.k === 'rect') add(lid, { type: 'POLYLINE', vertices: [P(X(prim.x), Y(prim.y)), P(X(prim.x + prim.w), Y(prim.y)), P(X(prim.x + prim.w), Y(prim.y + prim.h)), P(X(prim.x), Y(prim.y + prim.h))], closed: true });
        else if (prim.k === 'circle') add(lid, { type: 'CIRCLE', center: P(X(prim.cx), Y(prim.cy)), radius: prim.r * K * 10 });
        else if (prim.k === 'line') add(lid, { type: 'LINE', start: P(X(prim.x1), Y(prim.y1)), end: P(X(prim.x2), Y(prim.y2)) });
        else if (prim.k === 'poly') add(lid, { type: 'POLYLINE', vertices: prim.pts.map(([x, y]) => P(X(x), Y(y))), closed: !!prim.closed });
        else if (prim.k === 'text') text(lid, X(prim.x), Y(prim.y), prim.s, (prim.size ?? 8) * 0.7 * K * 10);
      }
      // label beside the symbol (model y grows up on the sheet, so "below" in the studio is +y here)
      text(lid, node.x, node.y + (sym.h / 2) * K + 8, node.label, 90);
    }
  }
  return { entities, layers: [...layers.values()] };
}
