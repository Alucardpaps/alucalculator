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
  opts: { showResults?: boolean } = {},
): { entities: CadEntity[]; layers: Layer[] } {
  const out: CadEntity[] = [];
  let k = 0;
  const add = (layerId: string, geometry: GeometryType) => {
    const layer = LAYERS.find((l) => l.id === layerId)!;
    out.push({ id: `dg${++k}`, layerId, color: layer.color, geometry, isVisible: true, isSelected: false });
  };
  const P = (x: number, y: number) => ({ x, y: -y });
  const text = (layer: string, x: number, y: number, s: string, size: number, justification: 'left' | 'center' = 'center') =>
    add(layer, { type: 'TEXT', position: P(x, y), content: s, fontSize: size, fontFamily: 'Arial', rotation: 0, justification, bold: false, italic: false });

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
    for (const prim of s.shape) {
      const X = (x: number) => n.x + x;
      const Y = (y: number) => n.y + y;
      switch (prim.k) {
        case 'rect':
          add('dg-symbols', { type: 'POLYLINE', vertices: [P(X(prim.x), Y(prim.y)), P(X(prim.x + prim.w), Y(prim.y)), P(X(prim.x + prim.w), Y(prim.y + prim.h)), P(X(prim.x), Y(prim.y + prim.h))], closed: true });
          break;
        case 'circle':
          add('dg-symbols', { type: 'CIRCLE', center: P(X(prim.cx), Y(prim.cy)), radius: prim.r });
          break;
        case 'line':
          add(prim.dash ? 'dg-signal' : 'dg-symbols', { type: 'LINE', start: P(X(prim.x1), Y(prim.y1)), end: P(X(prim.x2), Y(prim.y2)) });
          break;
        case 'poly':
          add('dg-symbols', { type: 'POLYLINE', vertices: prim.pts.map(([x, y]) => P(X(x), Y(y))), closed: !!prim.closed });
          break;
        case 'text':
          text('dg-symbols', X(prim.x), Y(prim.y), prim.s, (prim.size ?? 8) * 0.7);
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
  return { entities: out, layers: LAYERS };
}
