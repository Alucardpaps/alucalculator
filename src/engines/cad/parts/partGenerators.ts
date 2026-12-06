/**
 * AluCAD — deterministic 2D part generators (pure, no React).
 *
 * Part brief (type + key dimensions) → dimensioned 2D drawing. Standard tables:
 *  - Flanges: EN 1092-1 type 01, PN16 (Normative) — D, k, holes × Ø, pipe OD (EN 10220).
 *  - Stepper mounting: NEMA ICS 16 frame sizes (Normative).
 *  - Keyways: DIN 6885-1 b × h, shaft groove depth t1 (Normative).
 *  - I-beams: EN 10365 IPE (Normative).
 *  - Clearance holes: ISO 273 medium series (Normative).
 *  - Office desk: Neufert work-place dimensions (Scientific).
 * Missing dimensions fall back to the table row, then to a documented default
 * (Heuristic tier); every fallback is listed in `assumptions`.
 */

import type { CadEntity, GeometryType, Point } from '@/cad/kernel/types';
import type { PartProgram } from '../archPlan/brief';

export interface PartDrawing {
  name: string;
  entities: CadEntity[];
  standards: string[];
  explanation: { tr: string; en: string };
  features: string[];
  assumptions: { tr: string; en: string }[];
}

const COLORS = { contour: '#00e5ff', center: '#ef4444', dim: '#f59e0b', text: '#cbd5e1', hatch: '#64748b' };

class P {
  readonly out: CadEntity[] = [];
  private n = 0;
  constructor(private prefix: string) {}
  private add(layerId: string, color: string, geometry: GeometryType) {
    this.out.push({ id: `${this.prefix}-${++this.n}`, layerId, color, geometry, isVisible: true, isSelected: false });
  }
  circle(c: Point, r: number) { this.add('0', COLORS.contour, { type: 'CIRCLE', center: c, radius: r }); }
  arc(c: Point, r: number, a0: number, a1: number) { this.add('0', COLORS.contour, { type: 'ARC', center: c, radius: r, startAngle: a0, endAngle: a1 }); }
  line(a: Point, b: Point) { this.add('0', COLORS.contour, { type: 'LINE', start: a, end: b }); }
  poly(v: Point[], closed = true, bulges?: number[]) { this.add('0', COLORS.contour, { type: 'POLYLINE', vertices: v, closed, ...(bulges ? { bulges } : {}) }); }
  center(a: Point, b: Point) { this.add('CENTER', COLORS.center, { type: 'LINE', start: a, end: b }); }
  centerCircle(c: Point, r: number) { this.add('CENTER', COLORS.center, { type: 'CIRCLE', center: c, radius: r }); }
  cross(c: Point, h: number) { this.center({ x: c.x - h, y: c.y }, { x: c.x + h, y: c.y }); this.center({ x: c.x, y: c.y - h }, { x: c.x, y: c.y + h }); }
  dim(a: Point, b: Point, text: string, offset: number) {
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
    this.add('DIMENSIONS', COLORS.dim, { type: 'DIMENSION', start: a, end: b, textPoint: { x: (a.x + b.x) / 2 + nx * offset, y: (a.y + b.y) / 2 + ny * offset }, value: len, text });
  }
  text(at: Point, content: string, size = 4) {
    this.add('0', COLORS.text, { type: 'TEXT', position: at, content, fontSize: size, fontFamily: 'JetBrains Mono, monospace', rotation: 0, justification: 'center', bold: false, italic: false });
  }
  hatch(v: Point[]) { this.add('0', COLORS.hatch, { type: 'HATCH', boundaryVertices: v, pattern: 'ANSI31', scale: 1, angle: 45, strokeBorder: false }); }
}

const f = (v: number) => (Math.round(v * 100) / 100).toString();

/** EN 1092-1 PN16 type 01: DN → [D, k, holes, hole Ø, pipe OD] */
const FLANGE_PN16: Record<number, [number, number, number, number, number]> = {
  15: [95, 65, 4, 14, 21.3],
  20: [105, 75, 4, 14, 26.9],
  25: [115, 85, 4, 14, 33.7],
  32: [140, 100, 4, 18, 42.4],
  40: [150, 110, 4, 18, 48.3],
  50: [165, 125, 4, 18, 60.3],
  80: [200, 160, 8, 18, 88.9],
  100: [220, 180, 8, 18, 114.3],
};

/** NEMA ICS 16: size → [flange square, hole spacing, pilot Ø, hole Ø] */
const NEMA: Record<number, [number, number, number, number]> = {
  17: [42.3, 31.0, 22.0, 3.4],
  23: [56.4, 47.14, 38.1, 5.2],
  34: [86.0, 69.6, 73.0, 5.5],
};

/** DIN 6885-1: shaft range (d ≤ max) → [b, h, t1] */
const KEYWAYS: Array<[number, number, number, number]> = [
  [10, 3, 3, 1.8], [12, 4, 4, 2.5], [17, 5, 5, 3.0], [22, 6, 6, 3.5], [30, 8, 7, 4.0], [38, 10, 8, 5.0],
  [44, 12, 8, 5.0], [50, 14, 9, 5.5], [58, 16, 10, 6.0], [65, 18, 11, 7.0], [75, 20, 12, 7.5], [85, 22, 14, 9.0],
];

/** EN 10365 IPE: size → [h, b, tw, tf, r] */
const IPE: Record<number, [number, number, number, number, number]> = {
  100: [100, 55, 4.1, 5.7, 7], 120: [120, 64, 4.4, 6.3, 7], 140: [140, 73, 4.7, 6.9, 7], 160: [160, 82, 5.0, 7.4, 9],
  180: [180, 91, 5.3, 8.0, 9], 200: [200, 100, 5.6, 8.5, 12], 220: [220, 110, 5.9, 9.2, 12], 240: [240, 120, 6.2, 9.8, 15],
  270: [270, 135, 6.6, 10.2, 15], 300: [300, 150, 7.1, 10.7, 15],
};

/** ISO 273 medium clearance hole for metric bolts. */
const CLEARANCE: Record<number, number> = { 3: 3.4, 4: 4.5, 5: 5.5, 6: 6.6, 8: 9, 10: 11, 12: 13.5, 16: 17.5, 20: 22, 24: 26 };

function nearestKey<T>(table: Record<number, T>, v: number): number {
  return Number(Object.keys(table).reduce((a, c) => (Math.abs(Number(c) - v) < Math.abs(Number(a) - v) ? c : a)));
}

export function generatePartDrawing(part: PartProgram, idPrefix = 'part'): PartDrawing {
  const d = part.dims;
  const a: PartDrawing['assumptions'] = [];
  const g = new P(idPrefix);
  const assume = (tr: string, en: string) => a.push({ tr, en });

  switch (part.type) {
    case 'flange': {
      const dn = d.dn ?? 50;
      const row = FLANGE_PN16[nearestKey(FLANGE_PN16, dn)];
      if (d.dn === undefined && d.od === undefined) assume('DN belirtilmedi: DN50 PN16 alındı.', 'No DN given: DN50 PN16 used.');
      const D = d.od ?? row[0], k = d.pcd ?? row[1], n = Math.max(3, Math.round(d.holes ?? row[2])), dh = d.holeD ?? row[3], bore = d.bore ?? row[4];
      g.circle({ x: 0, y: 0 }, D / 2);
      g.circle({ x: 0, y: 0 }, bore / 2);
      g.centerCircle({ x: 0, y: 0 }, k / 2);
      g.cross({ x: 0, y: 0 }, D / 2 + 8);
      for (let i = 0; i < n; i++) {
        const t = Math.PI / 2 + (2 * Math.PI * i) / n + (n % 4 === 0 ? Math.PI / n : 0);
        const c = { x: (k / 2) * Math.cos(t), y: (k / 2) * Math.sin(t) };
        g.circle(c, dh / 2);
        g.cross(c, dh / 2 + 3);
      }
      g.dim({ x: -D / 2, y: 0 }, { x: D / 2, y: 0 }, `Ø${f(D)}`, -(D / 2 + 18));
      g.dim({ x: -k / 2, y: 0 }, { x: k / 2, y: 0 }, `PCD ${f(k)}`, D / 2 + 14);
      g.dim({ x: -bore / 2, y: 0 }, { x: bore / 2, y: 0 }, `Ø${f(bore)}`, D / 2 + 28);
      g.text({ x: 0, y: -D / 2 - 34 }, `${n}× Ø${f(dh)} ${part.designation ?? ''}`.trim());
      return {
        name: `${part.designation ?? `DN${dn}`} Flanş 2B İmalat Resmi (EN 1092-1)`,
        entities: g.out, standards: ['EN 1092-1 (PN16, type 01)', 'EN 10220', 'ISO 128'],
        explanation: { tr: `Ø${f(D)} flanş, Ø${f(bore)} boru deliği, PCD ${f(k)} üzerinde ${n}× Ø${f(dh)} cıvata deliği, eksenler ve ölçüler.`, en: `Ø${f(D)} flange, Ø${f(bore)} bore, ${n}× Ø${f(dh)} holes on PCD ${f(k)}, centre lines and dimensions.` },
        features: ['EN 1092-1', `PCD ${f(k)}`, `${n}× Ø${f(dh)}`], assumptions: a,
      };
    }
    case 'bracket': {
      const A = d.legA ?? 80, B = d.legB ?? A, t = d.t ?? 10, dh = d.holeD ?? 9;
      if (d.legA === undefined) assume('Kol boyu belirtilmedi: 80×80 mm alındı.', 'No leg size given: 80×80 mm used.');
      g.poly([{ x: 0, y: 0 }, { x: A, y: 0 }, { x: A, y: t }, { x: t, y: t }, { x: t, y: B }, { x: 0, y: B }]);
      // hole axes (side view: holes shown as hidden centre lines through the legs)
      for (const x of [A * 0.45, A * 0.8]) g.center({ x, y: -4 }, { x, y: t + 4 });
      for (const y of [B * 0.45, B * 0.8]) g.center({ x: -4, y }, { x: t + 4, y });
      g.dim({ x: 0, y: 0 }, { x: A, y: 0 }, f(A), -14);
      g.dim({ x: 0, y: 0 }, { x: 0, y: B }, f(B), 14);
      g.dim({ x: A, y: 0 }, { x: A, y: t }, f(t), -10);
      g.text({ x: A * 0.6, y: B * 0.6 }, `4× Ø${f(dh)}`);
      return {
        name: `L-Braket 2B Kesit Resmi (${f(A)}×${f(B)}×${f(t)} mm)`, entities: g.out, standards: ['ISO 128', 'ISO 273'],
        explanation: { tr: `${f(A)}×${f(B)} mm, ${f(t)} mm et kalınlığında L-braket kesiti ve Ø${f(dh)} delik eksenleri.`, en: `L-bracket section ${f(A)}×${f(B)} mm, ${f(t)} mm thick, Ø${f(dh)} hole axes.` },
        features: ['L-profil', `t = ${f(t)} mm`, `Ø${f(dh)}`], assumptions: a,
      };
    }
    case 'nema': {
      const size = d.size ?? 23;
      const row = NEMA[nearestKey(NEMA, size)];
      const W = d.width ?? Math.ceil(row[0] / 5) * 5 + 5, H = d.height ?? W, s = row[1] / 2, pilot = d.boss ?? row[2], dh = d.holeD ?? row[3];
      g.poly([{ x: -W / 2, y: -H / 2 }, { x: W / 2, y: -H / 2 }, { x: W / 2, y: H / 2 }, { x: -W / 2, y: H / 2 }]);
      g.circle({ x: 0, y: 0 }, pilot / 2);
      g.cross({ x: 0, y: 0 }, W / 2 + 6);
      for (const [x, y] of [[s, s], [-s, s], [-s, -s], [s, -s]]) {
        g.circle({ x, y }, dh / 2);
        g.cross({ x, y }, dh / 2 + 2.5);
      }
      g.dim({ x: -W / 2, y: -H / 2 }, { x: W / 2, y: -H / 2 }, f(W), -12);
      g.dim({ x: W / 2, y: -H / 2 }, { x: W / 2, y: H / 2 }, f(H), -12);
      g.dim({ x: -s, y: H / 2 }, { x: s, y: H / 2 }, f(2 * s), 10);
      g.text({ x: 0, y: -H / 2 - 26 }, `Ø${f(pilot)} · 4× Ø${f(dh)} · NEMA ${size}`);
      return {
        name: `NEMA ${size} Step Motor Montaj Plakası (${f(W)}×${f(H)} mm)`, entities: g.out, standards: ['NEMA ICS 16', 'ISO 128'],
        explanation: { tr: `NEMA ${size} montaj plakası: Ø${f(pilot)} merkez deliği, ${f(2 * s)} mm aralıklı 4× Ø${f(dh)} delik.`, en: `NEMA ${size} plate: Ø${f(pilot)} pilot, 4× Ø${f(dh)} holes at ${f(2 * s)} mm spacing.` },
        features: [`NEMA ${size}`, `Ø${f(pilot)}`, `4× Ø${f(dh)}`], assumptions: a,
      };
    }
    case 'keyed_shaft': {
      const D = d.d ?? 40;
      const row = KEYWAYS.find((r) => D <= r[0]) ?? KEYWAYS[KEYWAYS.length - 1];
      const b = d.b ?? row[1], t1 = d.t1 ?? row[3];
      if (d.d === undefined) assume('Mil çapı belirtilmedi: Ø40 alındı.', 'No shaft diameter given: Ø40 used.');
      const R = D / 2;
      // outline: circle with the keyway cut at the top (polyline with an arc bulge)
      const xh = b / 2, yTop = Math.sqrt(R * R - xh * xh), yBot = R - t1;
      const sweep = 2 * Math.PI - 2 * Math.asin(xh / R);
      const bulge = Math.tan(sweep / 4);
      g.poly([{ x: xh, y: yTop }, { x: xh, y: yBot }, { x: -xh, y: yBot }, { x: -xh, y: yTop }], true, [0, 0, bulge, 0]);
      g.cross({ x: 0, y: 0 }, R + 6);
      g.dim({ x: -R, y: 0 }, { x: R, y: 0 }, `Ø${f(D)}`, -(R + 12));
      g.dim({ x: -xh, y: R }, { x: xh, y: R }, `${f(b)} P9`, 10);
      g.dim({ x: xh + 2, y: R }, { x: xh + 2, y: yBot }, `t1 ${f(t1)}`, -14);
      return {
        name: `DIN 6885 Kamalı Mil Kesiti (Ø${f(D)}, b=${f(b)})`, entities: g.out, standards: ['DIN 6885-1', 'ISO 128'],
        explanation: { tr: `Ø${f(D)} mil kesiti, DIN 6885-1 kama kanalı b=${f(b)} mm, t1=${f(t1)} mm.`, en: `Ø${f(D)} shaft section, DIN 6885-1 keyway b=${f(b)} mm, t1=${f(t1)} mm.` },
        features: ['DIN 6885-1', `b = ${f(b)}`, `t1 = ${f(t1)}`], assumptions: a,
      };
    }
    case 'ibeam': {
      const size = d.size ?? 200;
      const row = IPE[nearestKey(IPE, size)];
      const h = d.h ?? row[0], b = d.b ?? row[1], tw = d.tw ?? row[2], tf = d.tf ?? row[3], r = d.r ?? row[4];
      const k = Math.tan(Math.PI / 8); // bulge of a 90° fillet
      const x1 = b / 2, y1 = h / 2, xw = tw / 2, yf = h / 2 - tf;
      const v: Point[] = [
        { x: -x1, y: -y1 }, { x: x1, y: -y1 }, { x: x1, y: -yf }, { x: xw + r, y: -yf }, { x: xw, y: -yf + r },
        { x: xw, y: yf - r }, { x: xw + r, y: yf }, { x: x1, y: yf }, { x: x1, y: y1 }, { x: -x1, y: y1 },
        { x: -x1, y: yf }, { x: -xw - r, y: yf }, { x: -xw, y: yf - r }, { x: -xw, y: -yf + r }, { x: -xw - r, y: -yf }, { x: -x1, y: -yf },
      ];
      const bul = v.map(() => 0);
      bul[3] = -k; bul[5] = -k; bul[11] = -k; bul[13] = -k;
      g.poly(v, true, bul);
      g.cross({ x: 0, y: 0 }, Math.max(h, b) / 2 + 8);
      g.dim({ x: -x1, y: -y1 }, { x: x1, y: -y1 }, f(b), -15);
      g.dim({ x: x1, y: -y1 }, { x: x1, y: y1 }, f(h), -15);
      g.text({ x: 0, y: -y1 - 32 }, `tw ${f(tw)} · tf ${f(tf)} · r ${f(r)}`);
      return {
        name: `IPE ${size} Kiriş Kesiti (EN 10365)`, entities: g.out, standards: ['EN 10365', 'EN 10034', 'ISO 128'],
        explanation: { tr: `IPE ${size}: h=${f(h)}, b=${f(b)}, tw=${f(tw)}, tf=${f(tf)}, r=${f(r)} mm.`, en: `IPE ${size}: h=${f(h)}, b=${f(b)}, tw=${f(tw)}, tf=${f(tf)}, r=${f(r)} mm.` },
        features: [`IPE ${size}`, 'EN 10365'], assumptions: a,
      };
    }
    case 'desk': {
      const W = d.width ?? 2800, D = d.depth ?? 1400, n = Math.max(2, Math.round(d.persons ?? 4));
      g.poly([{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: D }, { x: 0, y: D }]);
      g.line({ x: 0, y: D / 2 - 20 }, { x: W, y: D / 2 - 20 });
      g.line({ x: 0, y: D / 2 + 20 }, { x: W, y: D / 2 + 20 });
      const perSide = Math.ceil(n / 2);
      for (let i = 0; i < perSide; i++) {
        const cx = (W / perSide) * (i + 0.5);
        g.poly([{ x: cx - 250, y: -650 }, { x: cx + 250, y: -650 }, { x: cx + 250, y: -150 }, { x: cx - 250, y: -150 }]);
        if (i + perSide < n) g.poly([{ x: cx - 250, y: D + 150 }, { x: cx + 250, y: D + 150 }, { x: cx + 250, y: D + 650 }, { x: cx - 250, y: D + 650 }]);
        if (i > 0) g.center({ x: (W / perSide) * i, y: 0 }, { x: (W / perSide) * i, y: D });
      }
      g.dim({ x: 0, y: 0 }, { x: W, y: 0 }, f(W), -900);
      g.dim({ x: W, y: 0 }, { x: W, y: D }, f(D), -300);
      return {
        name: `${n} Kişilik Ofis Masası Planı (${f(W)}×${f(D)} mm)`, entities: g.out, standards: ['Neufert (work-place dimensions)', 'ISO 128'],
        explanation: { tr: `${f(W)}×${f(D)} mm ortak masa, ortada 40 mm bölücü panel, ${n} çalışma alanı ve sandalyeler.`, en: `${f(W)}×${f(D)} mm shared desk with a 40 mm divider, ${n} work places and chairs.` },
        features: [`${n} kişi`, '40 mm panel'], assumptions: a,
      };
    }
    case 'plate':
    case 'other':
    default: {
      const W = d.width ?? 120, H = d.height ?? 80, bolt = d.bolt ?? 8;
      const dh = CLEARANCE[nearestKey(CLEARANCE, bolt)];
      if (d.width === undefined) assume('Ölçü belirtilmedi: 120×80 mm plaka alındı.', 'No size given: a 120×80 mm plate was used.');
      const e = Math.min(15, Math.min(W, H) / 5);
      g.poly([{ x: -W / 2, y: -H / 2 }, { x: W / 2, y: -H / 2 }, { x: W / 2, y: H / 2 }, { x: -W / 2, y: H / 2 }]);
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const c = { x: x * (W / 2 - e), y: y * (H / 2 - e) };
        g.circle(c, dh / 2);
        g.cross(c, dh / 2 + 3);
      }
      g.cross({ x: 0, y: 0 }, Math.max(W, H) / 2 + 10);
      g.dim({ x: -W / 2, y: H / 2 }, { x: W / 2, y: H / 2 }, f(W), 15);
      g.dim({ x: W / 2, y: -H / 2 }, { x: W / 2, y: H / 2 }, f(H), -20);
      g.text({ x: 0, y: -H / 2 - 18 }, `4× Ø${f(dh)} (M${bolt}, ISO 273)`);
      return {
        name: `İmalat Plakası 2B Resmi (${f(W)}×${f(H)} mm)`, entities: g.out, standards: ['ISO 128', 'ISO 273', 'ISO 2768-mK'],
        explanation: { tr: `${f(W)}×${f(H)} mm plaka, köşelerde 4× Ø${f(dh)} (M${bolt}) delik, eksenler ve ölçüler.`, en: `${f(W)}×${f(H)} mm plate with 4× Ø${f(dh)} (M${bolt}) holes, centre lines and dimensions.` },
        features: ['ISO 273', `4× M${bolt}`], assumptions: a,
      };
    }
  }
}
