/**
 * AluCAD — lightweight SVG preview of 2D kernel entities (pure, no React).
 *
 * Used by the AeGiS 2D drafter to show the drawing before it is inserted. Rendering only:
 * every coordinate comes from the entity geometry; Y is flipped (CAD Y up → SVG Y down).
 * Colours are `currentColor` (themed by the host) unless `useEntityColors` is set (tests).
 */

import type { CadEntity } from '@/cad/kernel/types';

export interface SvgPreviewOptions {
  width?: number;
  height?: number;
  useEntityColors?: boolean;
  background?: string;
  /** skip SOLID hatches (wall poché) for a lighter preview */
  hatches?: boolean;
}

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);

export function entitiesBounds(entities: CadEntity[]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  };
  for (const e of entities) {
    const g: any = e.geometry;
    switch (g.type) {
      case 'LINE': case 'DIMENSION': add(g.start.x, g.start.y); add(g.end.x, g.end.y); break;
      case 'CIRCLE': case 'ARC': add(g.center.x - g.radius, g.center.y - g.radius); add(g.center.x + g.radius, g.center.y + g.radius); break;
      case 'ELLIPSE': add(g.center.x - g.radiusX, g.center.y - g.radiusY); add(g.center.x + g.radiusX, g.center.y + g.radiusY); break;
      case 'POLYLINE': for (const v of g.vertices ?? []) add(v.x, v.y); break;
      case 'HATCH': for (const v of g.boundaryVertices ?? []) add(v.x, v.y); break;
      case 'TEXT': add(g.position.x, g.position.y); break;
      case 'RECTANGLE': add(g.center.x - g.width / 2, g.center.y - g.height / 2); add(g.center.x + g.width / 2, g.center.y + g.height / 2); break;
    }
  }
  if (!Number.isFinite(x0)) return { x0: 0, y0: 0, x1: 1, y1: 1 };
  return { x0, y0, x1, y1 };
}

export function entitiesToSvg(entities: CadEntity[], opts: SvgPreviewOptions = {}): string {
  const W = opts.width ?? 800, H = opts.height ?? 500;
  const b = entitiesBounds(entities);
  const pad = Math.max(b.x1 - b.x0, b.y1 - b.y0) * 0.03 || 1;
  const vw = b.x1 - b.x0 + 2 * pad, vh = b.y1 - b.y0 + 2 * pad;
  const k = Math.min(W / vw, H / vh);
  const X = (x: number) => ((x - b.x0 + pad) * k).toFixed(1);
  const Y = (y: number) => ((b.y1 + pad - y) * k).toFixed(1);
  const col = (e: CadEntity) => (opts.useEntityColors ? e.color : 'currentColor');
  const parts: string[] = [];
  for (const e of entities) {
    const g: any = e.geometry;
    const c = col(e);
    switch (g.type) {
      case 'LINE':
        parts.push(`<line x1="${X(g.start.x)}" y1="${Y(g.start.y)}" x2="${X(g.end.x)}" y2="${Y(g.end.y)}" stroke="${c}"/>`);
        break;
      case 'POLYLINE': {
        const pts = (g.vertices ?? []).map((v: any) => `${X(v.x)},${Y(v.y)}`).join(' ');
        parts.push(`<${g.closed ? 'polygon' : 'polyline'} points="${pts}" fill="none" stroke="${c}"/>`);
        break;
      }
      case 'CIRCLE':
        parts.push(`<circle cx="${X(g.center.x)}" cy="${Y(g.center.y)}" r="${(g.radius * k).toFixed(1)}" fill="none" stroke="${c}"/>`);
        break;
      case 'ELLIPSE':
        parts.push(`<ellipse cx="${X(g.center.x)}" cy="${Y(g.center.y)}" rx="${(g.radiusX * k).toFixed(1)}" ry="${(g.radiusY * k).toFixed(1)}" fill="none" stroke="${c}"/>`);
        break;
      case 'ARC': {
        const sx = g.center.x + g.radius * Math.cos(g.startAngle), sy = g.center.y + g.radius * Math.sin(g.startAngle);
        const ex = g.center.x + g.radius * Math.cos(g.endAngle), ey = g.center.y + g.radius * Math.sin(g.endAngle);
        let sweep = g.endAngle - g.startAngle;
        while (sweep < 0) sweep += 2 * Math.PI;
        const r = (g.radius * k).toFixed(1);
        // CCW in CAD (Y up) is clockwise on screen → sweep-flag 0
        parts.push(`<path d="M${X(sx)} ${Y(sy)} A${r} ${r} 0 ${sweep > Math.PI ? 1 : 0} 0 ${X(ex)} ${Y(ey)}" fill="none" stroke="${c}"/>`);
        break;
      }
      case 'HATCH': {
        if (opts.hatches === false) break;
        const pts = (g.boundaryVertices ?? []).map((v: any) => `${X(v.x)},${Y(v.y)}`).join(' ');
        parts.push(`<polygon points="${pts}" fill="${c}" fill-opacity="${g.pattern === 'SOLID' ? 0.45 : 0.08}" stroke="none"/>`);
        break;
      }
      case 'TEXT': {
        const size = Math.max(3, (g.fontSize ?? 3.5) * k);
        if (size < 3.2) break;
        const anchor = g.justification === 'center' ? 'middle' : g.justification === 'right' ? 'end' : 'start';
        parts.push(`<text x="${X(g.position.x)}" y="${Y(g.position.y)}" font-size="${size.toFixed(1)}" text-anchor="${anchor}" fill="${c}" font-family="monospace"${g.bold ? ' font-weight="bold"' : ''}>${esc(String(g.content ?? ''))}</text>`);
        break;
      }
      case 'DIMENSION': {
        const len = Math.hypot(g.end.x - g.start.x, g.end.y - g.start.y) || 1;
        const nx = -(g.end.y - g.start.y) / len, ny = (g.end.x - g.start.x) / len;
        const off = g.textPoint ? (g.textPoint.x - g.start.x) * nx + (g.textPoint.y - g.start.y) * ny : 10;
        const a = { x: g.start.x + nx * off, y: g.start.y + ny * off }, d = { x: g.end.x + nx * off, y: g.end.y + ny * off };
        parts.push(`<line x1="${X(g.start.x)}" y1="${Y(g.start.y)}" x2="${X(a.x)}" y2="${Y(a.y)}" stroke="${c}" stroke-opacity="0.5"/>`);
        parts.push(`<line x1="${X(g.end.x)}" y1="${Y(g.end.y)}" x2="${X(d.x)}" y2="${Y(d.y)}" stroke="${c}" stroke-opacity="0.5"/>`);
        parts.push(`<line x1="${X(a.x)}" y1="${Y(a.y)}" x2="${X(d.x)}" y2="${Y(d.y)}" stroke="${c}"/>`);
        const size = 9;
        const ang = (-Math.atan2(d.y - a.y, d.x - a.x) * 180) / Math.PI;
        const rot = ang > 90 || ang < -90 ? ang + 180 : ang;
        const mx = (a.x + d.x) / 2, my = (a.y + d.y) / 2;
        parts.push(`<text x="${X(mx)}" y="${Y(my)}" dy="-2" font-size="${size}" text-anchor="middle" fill="${c}" font-family="monospace" transform="rotate(${rot.toFixed(1)} ${X(mx)} ${Y(my)})">${esc(String(g.text ?? (g.value ?? len).toFixed(0)))}</text>`);
        break;
      }
    }
  }
  const bg = opts.background ? `<rect width="100%" height="100%" fill="${opts.background}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${(vw * k).toFixed(0)} ${(vh * k).toFixed(0)}" width="${(vw * k).toFixed(0)}" height="${(vh * k).toFixed(0)}" stroke-width="0.8" vector-effect="non-scaling-stroke">${bg}${parts.join('')}</svg>`;
}
