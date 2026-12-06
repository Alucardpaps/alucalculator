/**
 * Four further head-bolt dynamic blocks, completing the bolt-head table set of the calculator:
 *   low-head socket cap (DIN 7984), heavy hex structural bolt (ASTM A325 / ASME B18.2.6 / EN 14399-4),
 *   carriage bolt (DIN 603), lifting eye bolt (DIN 580).
 * One source of truth: every head dimension is read from data/boltHeadStandards.ts (LOW_HEAD_DATA,
 * HEAVY_HEX_DATA, CARRIAGE_BOLT_DATA, EYE_BOLT_DATA); the metric pitch from METRIC_FASTENER_SPECS.
 * Thread convention ISO 6410-1 as in studSetScrew.ts. Tier: Normative (DIN / ISO / ASME dimension tables).
 * The eye-bolt eye and the carriage-bolt dome are drawn as simplified silhouettes of the tabulated sizes.
 */
import { CadEntity, Point, createLineEntity, createCircleEntity, createArcEntity, createHexagonEntity, createTextEntity } from '../../../kernel/types';
import type { DynamicBlockDef, DynamicGrip, DynamicPart3DDef } from '../types';
import { LOW_HEAD_DATA, HEAVY_HEX_DATA, CARRIAGE_BOLT_DATA, EYE_BOLT_DATA, type BoltHeadDimensions } from '../../../../data/boltHeadStandards';
import { METRIC_FASTENER_SPECS } from './fastener';
import { minorDia } from './studSetScrew';

const LAYER = 'layer-mech';
const C_OUT = '#e7edf4', C_THIN = '#94a3b8', C_AXIS = '#64748b', C_DIM = '#38bdf8';

export type HeadVariantKind = 'low_head' | 'heavy_hex' | 'carriage' | 'eye';

export interface HeadVariantGeometry {
  kind: HeadVariantKind;
  size: string;
  head: BoltHeadDimensions;
  d: number;
  P: number;
  d3: number;
  /** shank length under the head (eye bolt: thread length) */
  L: number;
  designation: string;
  standard: string;
}

const TABLES: Record<HeadVariantKind, Record<string, BoltHeadDimensions>> = {
  low_head: LOW_HEAD_DATA,
  heavy_hex: HEAVY_HEX_DATA,
  carriage: CARRIAGE_BOLT_DATA,
  eye: EYE_BOLT_DATA,
};
const STD: Record<HeadVariantKind, string> = {
  low_head: 'DIN 7984',
  heavy_hex: 'ASTM A325 / ASME B18.2.6',
  carriage: 'DIN 603',
  eye: 'DIN 580',
};

export const sizesOf = (kind: HeadVariantKind) => Object.keys(TABLES[kind]);
export const LOW_HEAD_SIZES = sizesOf('low_head');
export const HEAVY_HEX_SIZES = sizesOf('heavy_hex');
export const CARRIAGE_SIZES = sizesOf('carriage');
export const EYE_SIZES = sizesOf('eye');

/** coarse pitch: metric from the shared spec table, imperial "d-tpi" from the thread count */
function pitchOf(size: string, dNom: number): number {
  const spec = METRIC_FASTENER_SPECS[size];
  if (spec) return spec.pitch;
  const m = size.match(/-(\d+)$/);
  return m ? 25.4 / parseInt(m[1], 10) : dNom * 0.15;
}

export function headVariantGeometry(kind: HeadVariantKind, params: Record<string, any>): HeadVariantGeometry {
  const table = TABLES[kind];
  const sizes = Object.keys(table);
  const size = sizes.includes(String(params.size)) ? String(params.size) : (kind === 'heavy_hex' ? 'M20' : 'M10' in table ? 'M10' : sizes[0]);
  const head = table[size];
  const d = head.d_nom;
  const P = pitchOf(size, d);
  const defaultL = kind === 'eye' ? 1.5 * d : 4 * d;
  const L = Math.max(kind === 'eye' ? d : 2 * d, Number(params.length) || defaultL);
  return { kind, size, head, d, P, d3: minorDia(d, P), L, designation: `${STD[kind]} - ${size} × ${L}`, standard: `${STD[kind]} / ISO 6410-1` };
}

const ln = (a: Point, b: Point, c = C_OUT) => createLineEntity(a, b, LAYER, c);
const txt = (p: Point, s: string, size = 2.4, c = C_OUT) => createTextEntity(p, s, size, LAYER, c, 'left');

/** Threaded shank from x0 to x0+L along y; roots thin, crests thick, chamfered tip. */
function shank(x0: number, y: number, g: HeadVariantGeometry, threadLen: number): CadEntity[] {
  const r = g.d / 2, r3 = g.d3 / 2, ch = Math.min(g.P, r - r3);
  const x1 = x0 + g.L;
  const out = [
    ln({ x: x0, y: y + r }, { x: x1 - ch, y: y + r }), ln({ x: x0, y: y - r }, { x: x1 - ch, y: y - r }),
    ln({ x: x1 - ch, y: y + r }, { x: x1, y: y + r3 }), ln({ x: x1 - ch, y: y - r }, { x: x1, y: y - r3 }), ln({ x: x1, y: y + r3 }, { x: x1, y: y - r3 }),
  ];
  const t0 = x1 - Math.min(threadLen, g.L);
  out.push(ln({ x: t0, y: y + r3 }, { x: x1 - ch, y: y + r3 }, C_THIN), ln({ x: t0, y: y - r3 }, { x: x1 - ch, y: y - r3 }, C_THIN));
  if (threadLen < g.L) out.push(ln({ x: t0, y: y + r }, { x: t0, y: y - r }));
  return out;
}

const footer = (g: HeadVariantGeometry, bp: Point, yTop: number, yBot: number, x0: number): CadEntity[] => [
  txt({ x: x0, y: yTop + 4 }, g.designation, 2.8),
  txt({ x: x0, y: yBot - 6 }, `d3 = ${g.d3.toFixed(2)} · P = ${g.P.toFixed(2)} · ${g.standard}`, 2.2, C_DIM),
];

/* ───────── low-head socket cap screw (DIN 7984) ───────── */
export function lowHeadSideView(g: HeadVariantGeometry, bp: Point): CadEntity[] {
  const { dk = g.d * 1.5, k, s = g.d / 2, t = k / 2 } = g.head as { dk?: number; k: number; s?: number; t?: number };
  const { x, y } = bp;
  const out: CadEntity[] = [];
  const R = dk / 2;
  // head: rectangle dk × k, head on the left, shank to the right
  out.push(ln({ x, y: y + R }, { x: x + k, y: y + R }), ln({ x, y: y - R }, { x: x + k, y: y - R }), ln({ x, y: y + R }, { x, y: y - R }), ln({ x: x + k, y: y + R }, { x: x + k, y: y - R }));
  // hidden hex socket (across corners ≈ s·1.1547 seen in section ≈ s) depth t
  out.push(ln({ x, y: y + s / 2 }, { x: x + t, y: y + s / 2 }, C_THIN), ln({ x, y: y - s / 2 }, { x: x + t, y: y - s / 2 }, C_THIN), ln({ x: x + t, y: y + s / 2 }, { x: x + t, y: y - s / 2 }, C_THIN));
  out.push(...shank(x + k, y, g, Math.min(g.L, 2 * g.d + 6)));
  out.push(ln({ x: x - 4, y }, { x: x + k + g.L + 4, y }, C_AXIS));
  out.push(...footer(g, bp, y + R, y - R, x));
  return out;
}
export function lowHeadEndView(g: HeadVariantGeometry, c: Point): CadEntity[] {
  const { dk = g.d * 1.5, s = g.d / 2 } = g.head as { dk?: number; s?: number };
  return [createCircleEntity(c, dk / 2, LAYER, C_OUT), createHexagonEntity(c, s / Math.sqrt(3), LAYER, C_OUT), createArcEntity(c, g.d3 / 2, 0, Math.PI * 1.5, LAYER, C_THIN)];
}

/* ───────── heavy hex structural bolt ───────── */
export function heavyHexSideView(g: HeadVariantGeometry, bp: Point): CadEntity[] {
  const { k, e = g.head.s! * 1.1547, s = 0 } = g.head as { k: number; e?: number; s?: number };
  const { x, y } = bp;
  const out: CadEntity[] = [];
  const R = e / 2;
  out.push(ln({ x, y: y + R }, { x: x + k, y: y + R }), ln({ x, y: y - R }, { x: x + k, y: y - R }), ln({ x, y: y + R }, { x, y: y - R }), ln({ x: x + k, y: y + R }, { x: x + k, y: y - R }));
  // across-flats edges seen in the side view
  out.push(ln({ x, y: y + s / 2 }, { x: x + k, y: y + s / 2 }, C_THIN), ln({ x, y: y - s / 2 }, { x: x + k, y: y - s / 2 }, C_THIN));
  out.push(...shank(x + k, y, g, Math.min(g.L, 2 * g.d + 12)));
  out.push(ln({ x: x - 4, y }, { x: x + k + g.L + 4, y }, C_AXIS));
  out.push(...footer(g, bp, y + R, y - R, x));
  return out;
}
export function heavyHexEndView(g: HeadVariantGeometry, c: Point): CadEntity[] {
  const e = (g.head.e ?? g.head.s! * 1.1547);
  return [createHexagonEntity(c, e / 2, LAYER, C_OUT), createCircleEntity(c, g.d / 2, LAYER, C_THIN), createArcEntity(c, g.d3 / 2, 0, Math.PI * 1.5, LAYER, C_THIN)];
}

/* ───────── carriage bolt (DIN 603) ───────── */
export function carriageSideView(g: HeadVariantGeometry, bp: Point): CadEntity[] {
  const { dk = g.d * 2.4, k, v = g.d, f = g.d / 2 } = g.head as { dk?: number; k: number; v?: number; f?: number };
  const { x, y } = bp;
  const out: CadEntity[] = [];
  const R = dk / 2;
  // dome: chord dk, height k → arc radius Rd; the dome apex is at x, the flat face at x + k
  const Rd = (R * R + k * k) / (2 * k);
  const half = Math.asin(R / Rd);
  out.push(createArcEntity({ x: x + Rd, y }, Rd, Math.PI - half, Math.PI + half, LAYER, C_OUT));
  out.push(ln({ x: x + k, y: y + R }, { x: x + k, y: y - R }));
  // square neck (side view shows its width v) of length f, then threaded shank
  out.push(ln({ x: x + k, y: y + v / 2 }, { x: x + k + f, y: y + v / 2 }), ln({ x: x + k, y: y - v / 2 }, { x: x + k + f, y: y - v / 2 }), ln({ x: x + k + f, y: y + v / 2 }, { x: x + k + f, y: y - v / 2 }));
  out.push(...shank(x + k + f, y, g, Math.min(g.L - f, 2 * g.d + 6)));
  out.push(ln({ x: x - 4, y }, { x: x + k + f + g.L + 4, y }, C_AXIS));
  out.push(...footer(g, bp, y + R, y - R, x));
  return out;
}
export function carriageEndView(g: HeadVariantGeometry, c: Point): CadEntity[] {
  const { dk = g.d * 2.4, v = g.d } = g.head as { dk?: number; v?: number };
  const h = v / 2;
  const sq = [
    ln({ x: c.x - h, y: c.y - h }, { x: c.x + h, y: c.y - h }), ln({ x: c.x + h, y: c.y - h }, { x: c.x + h, y: c.y + h }),
    ln({ x: c.x + h, y: c.y + h }, { x: c.x - h, y: c.y + h }), ln({ x: c.x - h, y: c.y + h }, { x: c.x - h, y: c.y - h }),
  ];
  return [createCircleEntity(c, dk / 2, LAYER, C_OUT), ...sq, createArcEntity(c, g.d3 / 2, 0, Math.PI * 1.5, LAYER, C_THIN)];
}

/* ───────── lifting eye bolt (DIN 580) ───────── */
export function eyeSideView(g: HeadVariantGeometry, bp: Point): CadEntity[] {
  const { d2_eye = 2 * g.d, d3_eye = 3.6 * g.d, d4_eye = 2 * g.d, h_eye = 3.6 * g.d } = g.head as { d2_eye?: number; d3_eye?: number; d4_eye?: number; h_eye?: number };
  const { x, y } = bp;
  const out: CadEntity[] = [];
  const collar = Math.max(2, (d3_eye - d2_eye) / 4);
  // collar rectangle d4 wide (vertical) × collar thick, eye above: x runs along the bolt axis, towards the eye = −x
  out.push(ln({ x, y: y + d4_eye / 2 }, { x: x - collar, y: y + d4_eye / 2 }), ln({ x, y: y - d4_eye / 2 }, { x: x - collar, y: y - d4_eye / 2 }), ln({ x: x - collar, y: y + d4_eye / 2 }, { x: x - collar, y: y - d4_eye / 2 }), ln({ x, y: y + d4_eye / 2 }, { x, y: y - d4_eye / 2 }));
  const cx = x - h_eye + d3_eye / 2;
  out.push(createCircleEntity({ x: cx, y }, d3_eye / 2, LAYER, C_OUT), createCircleEntity({ x: cx, y }, d2_eye / 2, LAYER, C_OUT));
  out.push(ln({ x: cx + d3_eye / 2, y: y + d4_eye / 2 }, { x: x - collar, y: y + d4_eye / 2 }, C_THIN), ln({ x: cx + d3_eye / 2, y: y - d4_eye / 2 }, { x: x - collar, y: y - d4_eye / 2 }, C_THIN));
  out.push(...shank(x, y, g, g.L));
  out.push(ln({ x: x - h_eye - 4, y }, { x: x + g.L + 4, y }, C_AXIS));
  out.push(...footer(g, bp, y + d3_eye / 2, y - d3_eye / 2, x - h_eye));
  return out;
}
export function eyeEndView(g: HeadVariantGeometry, c: Point): CadEntity[] {
  const { d4_eye = 2 * g.d } = g.head as { d4_eye?: number };
  return [createCircleEntity(c, d4_eye / 2, LAYER, C_OUT), createCircleEntity(c, g.d / 2, LAYER, C_THIN), createArcEntity(c, g.d3 / 2, 0, Math.PI * 1.5, LAYER, C_THIN)];
}

/* ───────── block definitions ───────── */
const KIND_DRAW: Record<HeadVariantKind, { side: (g: HeadVariantGeometry, bp: Point) => CadEntity[]; end: (g: HeadVariantGeometry, c: Point) => CadEntity[]; headLen: (g: HeadVariantGeometry) => number; gap: (g: HeadVariantGeometry) => number }> = {
  low_head: { side: lowHeadSideView, end: lowHeadEndView, headLen: (g) => g.head.k, gap: (g) => (g.head.dk ?? g.d * 1.5) * 0.8 },
  heavy_hex: { side: heavyHexSideView, end: heavyHexEndView, headLen: (g) => g.head.k, gap: (g) => (g.head.e ?? g.d * 1.8) * 0.8 },
  carriage: { side: carriageSideView, end: carriageEndView, headLen: (g) => g.head.k + (g.head.f ?? 0), gap: (g) => (g.head.dk ?? g.d * 2.4) * 0.8 },
  eye: { side: eyeSideView, end: eyeEndView, headLen: () => 0, gap: (g) => (g.head.d3_eye ?? 3.6 * g.d) * 0.8 },
};

function makeBlock(kind: HeadVariantKind, meta: {
  id: string; name: string; nameTr: string; sub: string; subTr: string; description: string; descriptionTr: string;
  lengthLabel: string; lengthLabelTr: string; defaultLength: number; defaultSize: string; citation: string;
}): DynamicBlockDef {
  const sizes = sizesOf(kind);
  const draw = KIND_DRAW[kind];
  const extent = (g: HeadVariantGeometry) => (kind === 'eye' ? g.L : draw.headLen(g) + g.L);
  return {
    id: meta.id,
    name: meta.name,
    nameTr: meta.nameTr,
    category: 'Mechanical',
    subcategory: meta.sub,
    subcategoryTr: meta.subTr,
    description: meta.description,
    descriptionTr: meta.descriptionTr,
    icon: '🔩',
    calculatorRoute: '/bolt-torque/',
    calculatorModuleType: 'bolt-torque',
    calculatorLabelTr: 'Cıvata Hesabına Git',
    linearParams: [
      { id: 'length', name: 'length', label: meta.lengthLabel, labelTr: meta.lengthLabelTr, min: 5, max: 600, step: 1, default: meta.defaultLength, unit: 'mm', axis: 'x' },
    ],
    lookupParams: [{ id: 'size', name: 'size', label: 'Size', labelTr: 'Boyut', default: meta.defaultSize, options: sizes.map((k) => ({ id: k, label: k, standard: STD[kind], values: { size: k } })) }],
    defaultValues: { size: meta.defaultSize, length: meta.defaultLength },
    citation: { tier: 1, standard: meta.citation, description: 'Head dimensions from the calculator bolt-head tables, ISO 6410-1 thread convention.' },
    generate2D: (params, bp) => {
      const g = headVariantGeometry(kind, params);
      return [...draw.side(g, bp), ...draw.end(g, { x: bp.x + extent(g) + draw.gap(g) + g.d * 2, y: bp.y })];
    },
    generate3D: (params, base = { x: 0, y: 0, z: 0 }): DynamicPart3DDef[] => {
      const g = headVariantGeometry(kind, params);
      return [{ id: 'shank', name: g.designation, kind: 'cylinder', color: '#94a3b8', position: { x: base.x, y: base.y + g.L / 2, z: base.z }, params: { diameter: g.d, length: g.L } }];
    },
    getGrips: (params, bp = { x: 0, y: 0 }): DynamicGrip[] => {
      const g = headVariantGeometry(kind, params);
      return [
        { id: 'grip-origin', type: 'point', paramId: 'basePoint', position: { x: bp.x, y: bp.y }, tooltip: 'Move', tooltipTr: 'Taşı' },
        { id: 'grip-length', type: 'stretch', paramId: 'length', position: { x: bp.x + extent(g), y: bp.y }, direction: { x: 1, y: 0 }, tooltip: 'Length', tooltipTr: 'Boy' },
      ];
    },
  };
}

export const DYN_LOW_HEAD_SCREW = makeBlock('low_head', {
  id: 'dyn_low_head_screw', name: 'Low-head socket cap screw (DIN 7984)', nameTr: 'Alçak başlı alyan cıvata (DIN 7984)',
  sub: 'Low-head socket screws', subTr: 'Alçak başlı alyan cıvata',
  description: 'Low-head socket cap screw from the calculator tables, side and end views.', descriptionTr: 'Hesap makinesi tablolarından alçak başlı alyan cıvata; yan ve uç görünüş.',
  lengthLabel: 'Length L', lengthLabelTr: 'Boy L', defaultLength: 30, defaultSize: 'M10', citation: 'DIN 7984 / ISO 6410-1',
});
export const DYN_HEAVY_HEX_BOLT = makeBlock('heavy_hex', {
  id: 'dyn_heavy_hex_bolt', name: 'Heavy hex structural bolt (A325 / EN 14399-4)', nameTr: 'Ağır altıgen yapısal cıvata (A325 / EN 14399-4)',
  sub: 'Structural bolts', subTr: 'Yapısal cıvata',
  description: 'Heavy hex structural bolt from the calculator tables, side and end views.', descriptionTr: 'Hesap makinesi tablolarından ağır altıgen yapısal cıvata; yan ve uç görünüş.',
  lengthLabel: 'Length L', lengthLabelTr: 'Boy L', defaultLength: 80, defaultSize: 'M20', citation: 'ASTM A325 / ASME B18.2.6 / EN 14399-4',
});
export const DYN_CARRIAGE_BOLT = makeBlock('carriage', {
  id: 'dyn_carriage_bolt', name: 'Carriage bolt (DIN 603)', nameTr: 'Kare boyunlu cıvata (DIN 603)',
  sub: 'Carriage bolts', subTr: 'Kare boyunlu cıvata',
  description: 'Carriage bolt with dome head and square neck from the calculator tables.', descriptionTr: 'Hesap makinesi tablolarından kubbe başlı, kare boyunlu cıvata.',
  lengthLabel: 'Length L', lengthLabelTr: 'Boy L', defaultLength: 50, defaultSize: 'M10', citation: 'DIN 603 / ISO 8677',
});
export const DYN_EYE_BOLT = makeBlock('eye', {
  id: 'dyn_eye_bolt', name: 'Lifting eye bolt (DIN 580)', nameTr: 'Halkalı kaldırma cıvatası (DIN 580)',
  sub: 'Eye bolts', subTr: 'Halkalı cıvata',
  description: 'Lifting eye bolt from the calculator tables, side and end views.', descriptionTr: 'Hesap makinesi tablolarından halkalı kaldırma cıvatası; yan ve uç görünüş.',
  lengthLabel: 'Thread length', lengthLabelTr: 'Diş boyu', defaultLength: 20, defaultSize: 'M12', citation: 'DIN 580 / ISO 3266',
});
