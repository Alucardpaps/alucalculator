/**
 * Stud (DIN 939 / 938 / 975) and socket set screw (DIN 916 / ISO 4029) dynamic block.
 * Completes the fastener set of the calculator next to the head-bolt block (fastener.ts).
 * One source of truth: head / stud / set-screw dimensions come from data/boltHeadStandards.ts
 * (the tables the thread calculator uses) and the pitch from METRIC_FASTENER_SPECS.
 *
 * Thread convention ISO 6410-1: crests (major Ø) thick, roots (minor Ø d3 = d − 1.22687 P) thin,
 * thread end line thick; in the end view the major circle is thick and the minor circle is an
 * open ¾ arc (thin). Tier: Normative (ISO 6410-1, DIN 939/916); d3 per ISO 724 basic profile.
 */
import { CadEntity, Point, createLineEntity, createCircleEntity, createArcEntity, createHexagonEntity, createTextEntity } from '../../../kernel/types';
import type { DynamicBlockDef, DynamicGrip, DynamicPart3DDef } from '../types';
import { getBoltHeadDimensions } from '../../../../data/boltHeadStandards';
import { METRIC_FASTENER_SPECS } from './fastener';

const LAYER = 'layer-mech';
const C_OUT = '#e7edf4', C_THIN = '#94a3b8', C_AXIS = '#64748b', C_DIM = '#38bdf8';

/** minor diameter of the external thread, ISO 724 basic profile */
export const minorDia = (d: number, P: number) => d - 1.22687 * P;

export const STUD_SIZES = Object.keys(METRIC_FASTENER_SPECS);

export type StudVariant = 'stud_din939' | 'stud_din938' | 'stud_din975' | 'set_din916';

export interface StudGeometry {
  size: string;
  variant: StudVariant;
  d: number;
  P: number;
  L: number;
  /** metal (tap) end engagement bm, or 0 */
  bm: number;
  /** thread length at the free (nut) end, or the full length */
  b: number;
  /** cup point Ø for set screws */
  dp: number;
  /** hex socket across flats for set screws */
  s: number;
  d3: number;
  designation: string;
  standard: string;
}

export function studGeometry(params: Record<string, any>): StudGeometry {
  const size = STUD_SIZES.includes(String(params.size)) ? String(params.size) : 'M10';
  const variant = (['stud_din939', 'stud_din938', 'stud_din975', 'set_din916'].includes(String(params.variant)) ? String(params.variant) : 'stud_din939') as StudVariant;
  const spec = METRIC_FASTENER_SPECS[size];
  const d = parseFloat(size.slice(1));
  const P = spec.pitch;
  const head = getBoltHeadDimensions(variant === 'set_din916' ? 'set_screw' : 'stud_bolt', size);
  const L = Math.max(variant === 'set_din916' ? 3 : 2 * d, Number(params.length) || (variant === 'set_din916' ? 2 * d : 6 * d));
  const bm = variant === 'stud_din939' ? (head.bm ?? 1.25 * d) : variant === 'stud_din938' ? d : 0;
  const bFree = Math.min(L - bm, Math.max(P * 3, Number(params.threadLength) || 2 * d + 6));
  const b = variant === 'stud_din975' || variant === 'set_din916' ? L : bFree;
  const std = { stud_din939: 'DIN 939', stud_din938: 'DIN 938', stud_din975: 'DIN 975', set_din916: 'DIN 916' }[variant];
  return {
    size, variant, d, P, L, bm, b, dp: head.dp ?? 0.6 * d, s: head.s ?? Math.max(1.5, d / 2), d3: minorDia(d, P),
    designation: `${std} - ${size}${variant === 'stud_din975' ? '' : `×${P}`} × ${L}`, standard: `${std} / ISO 6410-1`,
  };
}

const ln = (a: Point, b: Point, c = C_OUT) => createLineEntity(a, b, LAYER, c);
const txt = (p: Point, s: string, size = 2.4, c = C_OUT) => createTextEntity(p, s, size, LAYER, c, 'left');

export function studSideView(g: StudGeometry, bp: Point): CadEntity[] {
  const { x, y } = bp;
  const r = g.d / 2, r3 = g.d3 / 2, ch = Math.min(g.P, r - r3);
  const out: CadEntity[] = [];
  const x1 = x + g.L;
  // outline (crests), chamfered ends
  out.push(ln({ x: x + ch, y: y + r }, { x: x1 - ch, y: y + r }), ln({ x: x + ch, y: y - r }, { x: x1 - ch, y: y - r }));
  out.push(ln({ x, y: y + r3 }, { x: x + ch, y: y + r }), ln({ x, y: y - r3 }, { x: x + ch, y: y - r }), ln({ x, y: y + r3 }, { x, y: y - r3 }));
  out.push(ln({ x: x1 - ch, y: y + r }, { x: x1, y: y + r3 }), ln({ x: x1 - ch, y: y - r }, { x: x1, y: y - r3 }), ln({ x: x1, y: y + r3 }, { x: x1, y: y - r3 }));
  // thread roots (thin) and thread-end lines (thick): free end always; metal end for studs
  const fromFree = x1 - g.b;
  out.push(ln({ x: fromFree, y: y + r3 }, { x: x1 - ch, y: y + r3 }, C_THIN), ln({ x: fromFree, y: y - r3 }, { x: x1 - ch, y: y - r3 }, C_THIN));
  if (g.b < g.L) out.push(ln({ x: fromFree, y: y + r }, { x: fromFree, y: y - r }));
  if (g.bm > 0) {
    out.push(ln({ x: x + ch, y: y + r3 }, { x: x + g.bm, y: y + r3 }, C_THIN), ln({ x: x + ch, y: y - r3 }, { x: x + g.bm, y: y - r3 }, C_THIN), ln({ x: x + g.bm, y: y + r }, { x: x + g.bm, y: y - r }));
  } else if (g.variant === 'stud_din975') {
    out.push(ln({ x: x + ch, y: y + r3 }, { x: fromFree, y: y + r3 }, C_THIN), ln({ x: x + ch, y: y - r3 }, { x: fromFree, y: y - r3 }, C_THIN));
  }
  if (g.variant === 'set_din916') {
    // hex socket (hidden) and cup point
    out.push(ln({ x: x1 - 0.8 * g.s, y: y + g.s / 2 }, { x: x1, y: y + g.s / 2 }, C_THIN), ln({ x: x1 - 0.8 * g.s, y: y - g.s / 2 }, { x: x1, y: y - g.s / 2 }, C_THIN));
    out.push(ln({ x: x + ch, y: y + g.dp / 2 }, { x, y: y + g.dp / 2 }), ln({ x: x + ch, y: y - g.dp / 2 }, { x, y: y - g.dp / 2 }));
  }
  out.push(ln({ x: x - 4, y }, { x: x1 + 4, y }, C_AXIS));
  out.push(txt({ x, y: y + r + 4 }, g.designation, 2.8));
  out.push(txt({ x, y: y - r - 6 }, `L = ${g.L} · d3 = ${g.d3.toFixed(2)} · ${g.standard}`, 2.2, C_DIM));
  return out;
}

/** End view: major circle thick, minor ¾ arc thin (ISO 6410-1), hex socket for set screws. */
export function studEndView(g: StudGeometry, c: Point): CadEntity[] {
  const out: CadEntity[] = [createCircleEntity(c, g.d / 2, LAYER, C_OUT)];
  out.push(createArcEntity(c, g.d3 / 2, 0, Math.PI * 1.5, LAYER, C_THIN));
  if (g.variant === 'set_din916') out.push(createHexagonEntity(c, g.s / Math.sqrt(3), LAYER, C_OUT));
  return out;
}

export const DYN_STUD_SETSCREW: DynamicBlockDef = {
  id: 'dyn_stud_setscrew',
  name: 'Stud & set screw (DIN 939 / 938 / 975 / 916)',
  nameTr: 'Saplama ve setskur (DIN 939 / 938 / 975 / 916)',
  category: 'Mechanical',
  subcategory: 'Studs & set screws',
  subcategoryTr: 'Saplama ve setskur',
  description: 'Stud and socket set screw from the calculator tables, ISO 6410-1 thread convention, side and end views.',
  descriptionTr: 'Hesap makinesi tablolarından saplama ve alyan setskur; ISO 6410-1 diş gösterimi, yan ve uç görünüş.',
  icon: '🔩',
  calculatorRoute: '/bolt-torque/',
  calculatorModuleType: 'bolt-torque',
  calculatorLabelTr: 'Cıvata Hesabına Git',
  linearParams: [
    { id: 'length', name: 'length', label: 'Length L', labelTr: 'Boy L', min: 3, max: 400, step: 1, default: 60, unit: 'mm', axis: 'x' },
    { id: 'threadLength', name: 'threadLength', label: 'Free-end thread length b', labelTr: 'Serbest uç diş boyu b', min: 3, max: 400, step: 1, default: 26, unit: 'mm', axis: 'x' },
  ],
  visibilityParam: {
    id: 'variant', name: 'variant', label: 'Type', labelTr: 'Tip', default: 'stud_din939',
    states: [
      { id: 'stud_din939', label: 'Stud DIN 939 (1.25 d)', labelTr: 'Saplama DIN 939 (1,25 d)' },
      { id: 'stud_din938', label: 'Stud DIN 938 (1 d)', labelTr: 'Saplama DIN 938 (1 d)' },
      { id: 'stud_din975', label: 'Threaded rod DIN 975', labelTr: 'Dişli çubuk DIN 975' },
      { id: 'set_din916', label: 'Set screw DIN 916', labelTr: 'Setskur DIN 916' },
    ],
  },
  lookupParams: [{ id: 'size', name: 'size', label: 'Size', labelTr: 'Boyut', default: 'M10', options: STUD_SIZES.map((k) => ({ id: k, label: k, standard: 'ISO 261', values: { size: k } })) }],
  defaultValues: { size: 'M10', variant: 'stud_din939', length: 60, threadLength: 26 },
  citation: { tier: 1, standard: 'ISO 6410-1 / DIN 939 / DIN 916', description: 'Thread representation and stud / set-screw dimensions.' },
  generate2D: (params, bp) => {
    const g = studGeometry(params);
    return [...studSideView(g, bp), ...studEndView(g, { x: bp.x + g.L + g.d * 3, y: bp.y })];
  },
  generate3D: (params, base = { x: 0, y: 0, z: 0 }): DynamicPart3DDef[] => {
    const g = studGeometry(params);
    const parts: DynamicPart3DDef[] = [{ id: 'shank', name: g.designation, kind: 'cylinder', color: '#94a3b8', position: { x: base.x, y: base.y + g.L / 2, z: base.z }, params: { diameter: g.d, length: g.L } }];
    return parts;
  },
  getGrips: (params, bp = { x: 0, y: 0 }): DynamicGrip[] => {
    const g = studGeometry(params);
    return [
      { id: 'grip-origin', type: 'point', paramId: 'basePoint', position: { x: bp.x, y: bp.y }, tooltip: 'Move', tooltipTr: 'Taşı' },
      { id: 'grip-length', type: 'stretch', paramId: 'length', position: { x: bp.x + g.L, y: bp.y }, direction: { x: 1, y: 0 }, tooltip: 'Length', tooltipTr: 'Boy' },
    ];
  },
};
