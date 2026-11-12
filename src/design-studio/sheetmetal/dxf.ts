/**
 * DXF (R12) of the direct sheet metal flat pattern and the bend table of the model.
 * Outer contour, cut-outs and reliefs on CUT; bend lines on BEND_UP / BEND_DOWN; text on ANNOTATION.
 */
import type { V2 } from './geom2d';
import type { SmModel, SmResult } from './model';

export function modelToDxf(model: SmModel, res: SmResult): string {
  const f = (n: number) => n.toFixed(4);
  const e: string[] = [];
  const line = (a: V2, b: V2, layer: string, color: number) => e.push('0', 'LINE', '8', layer, '62', String(color), '10', f(a.x), '20', f(a.y), '30', '0.0', '11', f(b.x), '21', f(b.y), '31', '0.0');
  const closed = (p: V2[]) => p.forEach((q, i) => line(q, p[(i + 1) % p.length], 'CUT', 7));
  res.outline.forEach(closed);
  for (const c of res.cutLoops) {
    if (c.circle) e.push('0', 'CIRCLE', '8', 'CUT', '62', '7', '10', f(c.circle.cx), '20', f(c.circle.cy), '30', '0.0', '40', f(c.circle.r));
    else closed(c.poly);
  }
  res.slits.forEach((s) => line(s.a, s.b, 'CUT', 7));
  const text = (p: V2, h: number, s: string) => e.push('0', 'TEXT', '8', 'ANNOTATION', '62', '8', '10', f(p.x), '20', f(p.y), '30', '0.0', '40', String(h), '1', s);
  res.bendLines.forEach((b, i) => {
    const up = b.direction === 'up';
    line(b.p0, b.p1, up ? 'BEND_UP' : 'BEND_DOWN', up ? 3 : 2);
    text({ x: (b.p0.x + b.p1.x) / 2 + 1.5, y: (b.p0.y + b.p1.y) / 2 }, 2.5, `B${i + 1} ${up ? 'UP' : 'DOWN'} ${b.angle.toFixed(1)}deg R${b.radius}`);
  });
  const w = res.bounds.x1 - res.bounds.x0, h = res.bounds.y1 - res.bounds.y0;
  text({ x: res.bounds.x0, y: res.bounds.y0 - 8 }, 3.5, `${model.name} | FLAT ${w.toFixed(2)} x ${h.toFixed(2)} x ${model.settings.thickness} mm | ${model.settings.materialName}`);
  const layers: Array<[string, number]> = [['CUT', 7], ['BEND_UP', 3], ['BEND_DOWN', 2], ['ANNOTATION', 8]];
  const table = ['0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', String(layers.length),
    ...layers.flatMap(([n, c]) => ['0', 'LAYER', '2', n, '70', '0', '62', String(c), '6', 'CONTINUOUS']), '0', 'ENDTAB', '0', 'ENDSEC'];
  return ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', ...table, '0', 'SECTION', '2', 'ENTITIES', ...e, '0', 'ENDSEC', '0', 'EOF'].join('\n');
}

export interface SmBendRow { sequence: number; angle: number; radius: number; direction: 'UP' | 'DOWN'; k: number; ba: number; bd: number }
export function modelBendTable(res: SmResult): SmBendRow[] {
  return res.bendLines.map((b, i) => ({ sequence: i + 1, angle: b.angle, radius: b.radius, direction: b.direction === 'up' ? 'UP' : 'DOWN', k: b.k, ba: +b.ba.toFixed(3), bd: +b.bd.toFixed(3) }));
}
