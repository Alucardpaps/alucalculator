/**
 * Diagram → CadEntity[] so the existing exporters (src/cad/export/SvgGenerator, PdfGenerator,
 * src/cad/dxf/DxfGenerator) are reused unchanged. 1 diagram unit = 1 mm; the CAD y axis points
 * up, so diagram y is mirrored.
 */

import type { CadEntity, GeometryType, Layer } from '@/cad/kernel/types';
import type { DiagramDoc, DiagramSolution, DiagramTemplate } from './schema';
import { edgeRoute, routeMidpoint } from './geometry';

const LAYERS: Layer[] = [
  { id: 'dg-symbols', name: 'DIAGRAM-SYMBOLS', color: '#e7edf4', visible: true, locked: false, frozen: false, lineType: 'CONTINUOUS', lineWeight: 0.35 },
  { id: 'dg-lines', name: 'DIAGRAM-LINES', color: '#3ad0e6', visible: true, locked: false, frozen: false, lineType: 'CONTINUOUS', lineWeight: 0.5 },
  { id: 'dg-signal', name: 'DIAGRAM-SIGNAL', color: '#8a96a6', visible: true, locked: false, frozen: false, lineType: 'DASHED', lineWeight: 0.25 },
  { id: 'dg-text', name: 'DIAGRAM-TEXT', color: '#e7edf4', visible: true, locked: false, frozen: false, lineType: 'CONTINUOUS', lineWeight: 0.18 },
  { id: 'dg-results', name: 'DIAGRAM-RESULTS', color: '#f5b942', visible: true, locked: false, frozen: false, lineType: 'CONTINUOUS', lineWeight: 0.18 },
];

export function diagramToCad(
  doc: DiagramDoc,
  tpl: DiagramTemplate,
  solution: DiagramSolution | null,
  lang: 'en' | 'tr' = 'en',
  opts: { showResults?: boolean; schedules?: boolean } = {},
): { entities: CadEntity[]; layers: Layer[] } {
  const out: CadEntity[] = [];
  let k = 0;
  const layers: Layer[] = LAYERS.map((l) => ({ ...l }));
  // one CAD layer per installation system (symbol.layer), plus the architectural underlay
  const SYSTEM_COLORS: Record<string, string> = {
    'A-ROOMS': '#8a96a6', 'A-WALLS': '#c9d1db', 'E-LIGHT': '#f5b942', 'E-POWER': '#e5484d', 'E-DATA': '#3ad0e6', 'E-PANEL': '#e7edf4',
    'SMART-CTRL': '#46c37b', 'SMART-SENSOR': '#a78bfa', 'SMART-SAFETY': '#ff8a4c', 'SMART-SECURITY': '#f472b6', 'SMART-CLIMATE': '#38bdf8', 'SMART-NET': '#22d3ee', 'LEGEND': '#e7edf4',
    'M-PLUMB': '#3ad0e6', 'M-DRAIN': '#a3794c', 'M-HVAC': '#ff8a4c', 'M-FIRE': '#e5484d', 'M-GAS': '#f5d142',
  };
  const ensureLayer = (name: string) => {
    const id = `ly-${name.toLowerCase()}`;
    if (!layers.some((l) => l.id === id)) layers.push({ id, name, color: SYSTEM_COLORS[name] ?? '#e7edf4', visible: true, locked: false, frozen: false, lineType: 'CONTINUOUS', lineWeight: name === 'A-WALLS' ? 0.5 : 0.25 });
    return id;
  };
  const add = (layerId: string, geometry: GeometryType) => {
    const layer = layers.find((l) => l.id === layerId)!;
    out.push({ id: `dg${++k}`, layerId, color: layer.color, geometry, isVisible: true, isSelected: false });
  };
  const P = (x: number, y: number) => ({ x, y: -y });
  const text = (layer: string, x: number, y: number, s: string, size: number, justification: 'left' | 'center' = 'center') =>
    add(layer, { type: 'TEXT', position: P(x, y), content: s, fontSize: size, fontFamily: 'Arial', rotation: 0, justification, bold: false, italic: false });

  // architectural underlay (read-only background of plan templates)
  if (doc.underlay) {
    const rooms = ensureLayer('A-ROOMS');
    const walls = ensureLayer('A-WALLS');
    for (const w of doc.underlay.walls) add(walls, { type: 'POLYLINE', vertices: [P(w.x0, w.y0), P(w.x1, w.y0), P(w.x1, w.y1), P(w.x0, w.y1)], closed: true });
    for (const r of doc.underlay.rooms) {
      add(rooms, { type: 'POLYLINE', vertices: r.poly.map(([x, y]) => P(x, y)), closed: true });
      const cx = r.poly.reduce((a, q) => a + q[0], 0) / r.poly.length;
      const cy = r.poly.reduce((a, q) => a + q[1], 0) / r.poly.length;
      text(rooms, cx, cy + 34, `${r.name[lang]} ${r.areaM2.toFixed(1)} m²`, 9);
    }
    for (const o of doc.underlay.openings) {
      const h = o.width / 2;
      add(rooms, o.axis === 'v' ? { type: 'LINE', start: P(o.x, o.y - h), end: P(o.x, o.y + h) } : { type: 'LINE', start: P(o.x - h, o.y), end: P(o.x + h, o.y) });
    }
  }

  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  for (const e of doc.edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) continue;
    const kind = tpl.edgeKinds.find((x) => x.id === e.kind);
    const layer = kind?.style === 'dashed' ? 'dg-signal' : 'dg-lines';
    const pts = edgeRoute(tpl, a, b);
    add(layer, { type: 'POLYLINE', vertices: pts.map(([x, y]) => P(x, y)), closed: false });
    if (kind?.arrow) {
      const [x2, y2] = pts[pts.length - 1];
      const [x1, y1] = pts[pts.length - 2];
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const s = 6;
      add(layer, {
        type: 'POLYLINE',
        vertices: [P(x2 - s * Math.cos(ang - 0.4), y2 - s * Math.sin(ang - 0.4)), P(x2, y2), P(x2 - s * Math.cos(ang + 0.4), y2 - s * Math.sin(ang + 0.4))],
        closed: false,
      });
    }
    const [mx, my] = routeMidpoint(pts);
    if (e.label) text('dg-text', mx, my - 4, e.label, 3.5);
    if (opts.showResults && solution?.edgeResults[e.id]?.length) {
      const r = solution.edgeResults[e.id].slice(0, 2).map((x) => `${typeof x.value === 'number' ? x.value.toFixed(x.digits ?? 2) : x.value} ${x.unit}`).join(' · ');
      text('dg-results', mx, my + 8, r, 3);
    }
  }

  for (const n of doc.nodes) {
    const s = tpl.symbols.find((x) => x.id === n.symbol);
    if (!s) continue;
    const symLayer = s.layer ? ensureLayer(s.layer) : 'dg-symbols';
    for (const prim of s.shape) {
      const X = (x: number) => n.x + x;
      const Y = (y: number) => n.y + y;
      switch (prim.k) {
        case 'rect':
          add(symLayer, { type: 'POLYLINE', vertices: [P(X(prim.x), Y(prim.y)), P(X(prim.x + prim.w), Y(prim.y)), P(X(prim.x + prim.w), Y(prim.y + prim.h)), P(X(prim.x), Y(prim.y + prim.h))], closed: true });
          break;
        case 'circle':
          add(symLayer, { type: 'CIRCLE', center: P(X(prim.cx), Y(prim.cy)), radius: prim.r });
          break;
        case 'line':
          add(prim.dash ? 'dg-signal' : symLayer, { type: 'LINE', start: P(X(prim.x1), Y(prim.y1)), end: P(X(prim.x2), Y(prim.y2)) });
          break;
        case 'poly':
          add(symLayer, { type: 'POLYLINE', vertices: prim.pts.map(([x, y]) => P(X(x), Y(y))), closed: !!prim.closed });
          break;
        case 'text':
          text(symLayer, X(prim.x), Y(prim.y), prim.s, (prim.size ?? 8) * 0.7);
          break;
      }
    }
    text('dg-text', n.x, n.y - s.h / 2 - 5, n.label, 4);
    if (opts.showResults && solution?.nodeResults[n.id]?.length) {
      solution.nodeResults[n.id].slice(0, 2).forEach((r, i) => {
        const v = typeof r.value === 'number' ? r.value.toFixed(r.digits ?? 2) : r.value;
        text('dg-results', n.x, n.y + s.h / 2 + 6 + i * 5, `${r.label[lang]}: ${v} ${r.unit}`, 3);
      });
    }
  }
  // legend (plan templates): every symbol used, drawn to the right of the plan
  if (tpl.layout === 'plan' && doc.nodes.length) {
    const lg = ensureLayer('LEGEND');
    const xs = [...doc.nodes.map((n) => n.x), ...(doc.underlay?.rooms.flatMap((r) => r.poly.map((q) => q[0])) ?? [])];
    const ys = [...doc.nodes.map((n) => n.y), ...(doc.underlay?.rooms.flatMap((r) => r.poly.map((q) => q[1])) ?? [])];
    const x0 = Math.max(...xs) + 80;
    let y = Math.min(...ys);
    text(lg, x0, y, lang === 'tr' ? 'LEJANT' : 'LEGEND', 12, 'left');
    y += 30;
    for (const s of tpl.symbols.filter((sy) => doc.nodes.some((n) => n.symbol === sy.id))) {
      const symLayer = s.layer ? ensureLayer(s.layer) : 'dg-symbols';
      for (const prim of s.shape) {
        const X = (x: number) => x0 + 15 + x;
        const Y = (yy: number) => y + yy;
        if (prim.k === 'circle') add(symLayer, { type: 'CIRCLE', center: P(X(prim.cx), Y(prim.cy)), radius: prim.r });
        else if (prim.k === 'line') add(symLayer, { type: 'LINE', start: P(X(prim.x1), Y(prim.y1)), end: P(X(prim.x2), Y(prim.y2)) });
        else if (prim.k === 'rect') add(symLayer, { type: 'POLYLINE', vertices: [P(X(prim.x), Y(prim.y)), P(X(prim.x + prim.w), Y(prim.y)), P(X(prim.x + prim.w), Y(prim.y + prim.h)), P(X(prim.x), Y(prim.y + prim.h))], closed: true });
        else if (prim.k === 'poly') add(symLayer, { type: 'POLYLINE', vertices: prim.pts.map(([px, py]) => P(X(px), Y(py))), closed: !!prim.closed });
        else if (prim.k === 'text') text(symLayer, X(prim.x), Y(prim.y), prim.s, (prim.size ?? 8) * 0.7);
      }
      text(lg, x0 + 45, y + 3, `${s.tag ?? ''}  ${s.title[lang]}`, 8, 'left');
      y += 34;
    }
  }
  // schedules under the plan (panel schedule, RCD groups, BOM) so the PDF / DXF sheet is complete
  if (tpl.layout === 'plan' && opts.schedules !== false && solution?.tables?.length) {
    const sch = ensureLayer('SCHEDULE');
    const ys = [...doc.nodes.map((n) => n.y), ...(doc.underlay?.rooms.flatMap((r) => r.poly.map((q) => q[1])) ?? [])];
    const xs = [...doc.nodes.map((n) => n.x), ...(doc.underlay?.rooms.flatMap((r) => r.poly.map((q) => q[0])) ?? [])];
    let y = Math.max(...ys) + 80;
    const x0 = Math.min(...xs);
    const cell = (v: string | number) => {
      if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(2);
      const parts = v.split(' | ');
      return parts.length === 2 ? (lang === 'tr' ? parts[0] : parts[1]) : v;
    };
    const size = 7;
    for (const t of solution.tables.filter((tb) => ['panel', 'rcd', 'bom'].includes(tb.id))) {
      text(sch, x0, y, t.title[lang].toUpperCase(), 10, 'left');
      y += 18;
      const rows = [t.columns.map((c) => c[lang]), ...t.rows.map((r) => r.map(cell))];
      const widths = t.columns.map((_, j) => Math.min(60, Math.max(...rows.map((r) => String(r[j] ?? '').length))) * size * 0.62 + 10);
      for (const r of rows) {
        let x = x0;
        r.forEach((v, j) => {
          text(sch, x, y, String(v).slice(0, 60), size, 'left');
          x += widths[j];
        });
        y += size * 1.7;
      }
      y += 20;
    }
  }
  return { entities: out, layers };
}
