/**
 * Taper pipe thread dynamic block — NPT (ASME B1.20.1), NPTF (ASME B1.20.3) and R/Rc (ISO 7-1).
 *
 * States: male nipple, female port, make-up assembly (nipple screwed into the port by the TFFT
 * turns), plug, coupling. Every dimension comes from lib/fastener/taperThreadSpec.ts (which reads
 * the same tables as the thread calculator) — no second copy of any value. Cones are exact:
 * radial slope 1/32 per side, ½α = 1°47′24″.
 * Methodology tier: Normative (dimensions); hand-tight/make-up turns for R threads Heuristic.
 */
import { CadEntity, Point, createLineEntity, createTextEntity } from '../../../kernel/types';
import type { DynamicBlockDef, DynamicGrip, DynamicPart3DDef } from '../types';
import { allTaperThreads, taperThreadSpec, maleRadii, femaleRadii, makeUpOf, TAPER_RATIO, type TaperThreadSpec } from '../../../../lib/fastener/taperThreadSpec';
import { taperAngleLabels } from '../../../../lib/fastener/taperAngle';

const LAYER = 'layer-mech';
const C_OUT = '#e7edf4', C_THIN = '#94a3b8', C_DIM = '#38bdf8', C_AXIS = '#64748b', C_GAUGE = '#22c55e';

export const TAPER_THREAD_OPTIONS = allTaperThreads().map((s) => ({
  id: `${s.std}:${s.size}`,
  label: `${s.designation}`,
  standard: s.standardRef,
  values: { std: s.std, size: s.size },
}));

function specOf(params: Record<string, any>): TaperThreadSpec {
  const id = String(params.thread || 'npt:1/2');
  const [std, size] = id.split(':');
  return taperThreadSpec(std as 'npt' | 'nptf' | 'bspt', size) ?? taperThreadSpec('npt', '1/2')!;
}

const line = (a: Point, b: Point, color = C_OUT) => createLineEntity(a, b, LAYER, color);
const text = (p: Point, s: string, size: number, color = C_OUT, just: 'left' | 'center' | 'right' = 'left') => createTextEntity(p, s, size, LAYER, color, just);

/** Entities of the male cone, free end at x0, axis along +x at y = cy (all three cone lines both sides). */
export function maleConeEntities(s: TaperThreadSpec, x0: number, cy: number, dir: 1 | -1 = 1): CadEntity[] {
  const out: CadEntity[] = [];
  const L = s.Lt;
  for (const sg of [-1, 1]) {
    const a = maleRadii(s, 0), b = maleRadii(s, L);
    out.push(line({ x: x0, y: cy + sg * a.major }, { x: x0 + dir * L, y: cy + sg * b.major }));
    out.push(line({ x: x0, y: cy + sg * a.pitch }, { x: x0 + dir * L, y: cy + sg * b.pitch }, C_THIN));
    out.push(line({ x: x0, y: cy + sg * a.minor }, { x: x0 + dir * L, y: cy + sg * b.minor }));
  }
  // free-end face and thread-end line
  const a = maleRadii(s, 0), b = maleRadii(s, L);
  out.push(line({ x: x0, y: cy - a.minor }, { x: x0, y: cy + a.minor }));
  out.push(line({ x: x0 + dir * L, y: cy - b.major }, { x: x0 + dir * L, y: cy + b.major }));
  return out;
}

/** Female port: face at x0, depth along +x, blind at depth `depth`. */
export function femaleConeEntities(s: TaperThreadSpec, ePort: number, x0: number, cy: number, depth: number, boss: number): CadEntity[] {
  const out: CadEntity[] = [];
  for (const sg of [-1, 1]) {
    const a = femaleRadii(s, ePort, 0), b = femaleRadii(s, ePort, depth);
    out.push(line({ x: x0, y: cy + sg * a.major }, { x: x0 + depth, y: cy + sg * b.major }));
    out.push(line({ x: x0, y: cy + sg * a.pitch }, { x: x0 + depth, y: cy + sg * b.pitch }, C_THIN));
    out.push(line({ x: x0, y: cy + sg * a.minor }, { x: x0 + depth, y: cy + sg * b.minor }));
    // boss outline
    out.push(line({ x: x0, y: cy + sg * boss }, { x: x0 + depth + s.pitch * 2, y: cy + sg * boss }));
    out.push(line({ x: x0, y: cy + sg * boss }, { x: x0, y: cy + sg * femaleRadii(s, ePort, 0).major }));
  }
  const b = femaleRadii(s, ePort, depth);
  out.push(line({ x: x0 + depth, y: cy - b.minor }, { x: x0 + depth, y: cy + b.minor }));
  return out;
}

export const DYN_TAPER_THREAD: DynamicBlockDef = {
  id: 'dyn_taper_thread',
  name: 'Taper pipe thread (NPT / NPTF / R-Rc)',
  nameTr: 'Konik boru dişi (NPT / NPTF / R-Rc)',
  category: 'Piping',
  subcategory: 'Pipe threads',
  subcategoryTr: 'Boru dişleri',
  description: 'True 1:16 cone male nipple, female port, make-up assembly, plug and coupling from ASME B1.20.1 / B1.20.3 and ISO 7-1 tables with gauge planes, taper angle and adjustable tightening turns.',
  descriptionTr: 'ASME B1.20.1 / B1.20.3 ve ISO 7-1 tablolarından gerçek 1:16 konili erkek nipel, dişi port, sıkma montajı, tapa ve manşon; mastar düzlemleri, koniklik açısı ve ayarlanabilir sıkma turu.',
  icon: '🔩',
  calculatorRoute: '/bolt-torque/',
  calculatorModuleType: 'bolt-torque',
  calculatorLabelTr: 'Diş Geometrisi ve Sıkma Hesabına Git',
  linearParams: [
    { id: 'turns', name: 'turns', label: 'Turns past hand-tight (TFFT)', labelTr: 'El sıkılığından sonra tur (TFFT)', min: -1, max: 6, step: 0.25, default: 3, unit: 'turn', axis: 'x' },
    { id: 'handOffset', name: 'handOffset', label: 'Hand-tight offset vs L1 (±1 turn)', labelTr: 'El sıkı konumu L1 farkı (±1 tur)', min: -1, max: 1, step: 0.25, default: 0, unit: 'turn', axis: 'x' },
  ],
  visibilityParam: {
    id: 'part', name: 'part', label: 'Part', labelTr: 'Parça', default: 'assembly',
    states: [
      { id: 'nipple', label: 'Male nipple', labelTr: 'Erkek nipel' },
      { id: 'port', label: 'Female port', labelTr: 'Dişi port' },
      { id: 'assembly', label: 'Make-up assembly', labelTr: 'Sıkma montajı' },
      { id: 'plug', label: 'Plug', labelTr: 'Tapa' },
      { id: 'coupling', label: 'Coupling', labelTr: 'Manşon' },
    ],
  },
  lookupParams: [{ id: 'thread', name: 'thread', label: 'Thread', labelTr: 'Diş', default: 'npt:1/2', options: TAPER_THREAD_OPTIONS }],
  defaultValues: { thread: 'npt:1/2', part: 'assembly', turns: 3, handOffset: 0 },
  citation: {
    tier: 1,
    standard: 'ASME B1.20.1-2013 / ASME B1.20.3 / ISO 7-1:1994',
    clause: 'Table 2 (NPT), Table 3 (R/Rc) — basic dimensions of taper pipe threads',
    description: 'Taper 1:16 on diameter, 60° (NPT) / 55° (R) thread form, gauge planes E0 / E1 / E2.',
  },
  generate2D: (params, basePoint) => {
    const s = specOf(params);
    const part = String(params.part || 'assembly');
    const turns = Number(params.turns ?? 3), off = Number(params.handOffset ?? 0);
    const mk = makeUpOf(s, { turnsPastHandTight: part === 'assembly' ? turns : 0, handTightOffsetTurns: off });
    const { x, y } = basePoint;
    const out: CadEntity[] = [];
    const portDepth = s.L2 + s.pitch * 2;
    const boss = s.od / 2 + Math.max(4, s.od * 0.25);
    out.push(line({ x: x - 8, y }, { x: x + s.Lt + portDepth + 8, y }, C_AXIS));

    if (part === 'nipple' || part === 'plug') {
      out.push(...maleConeEntities(s, x, y));
      for (const p of s.planes) out.push(line({ x: x + p.u, y: y - s.od / 2 - 6 }, { x: x + p.u, y: y + s.od / 2 + 6 }, C_GAUGE), text({ x: x + p.u, y: y + s.od / 2 + 9 }, `${p.id} Ø${p.pitchDia.toFixed(2)}`, 2.2, C_GAUGE, 'center'));
      if (part === 'plug') out.push(line({ x: x + s.Lt, y: y - s.od / 2 - 3 }, { x: x + s.Lt + 6, y: y - s.od / 2 - 3 }), line({ x: x + s.Lt + 6, y: y - s.od / 2 - 3 }, { x: x + s.Lt + 6, y: y + s.od / 2 + 3 }), line({ x: x + s.Lt + 6, y: y + s.od / 2 + 3 }, { x: x + s.Lt, y: y + s.od / 2 + 3 }));
    } else if (part === 'port') {
      out.push(...femaleConeEntities(s, s.planes[1].pitchDia, x, y, s.L2, boss));
      out.push(text({ x: x + 2, y: y - boss - 4 }, `E₁ = Ø${s.planes[1].pitchDia.toFixed(2)} (face)`, 2.2, C_GAUGE));
    } else if (part === 'coupling') {
      const half = s.L2;
      out.push(...femaleConeEntities(s, s.planes[1].pitchDia, x, y, half, boss));
      // mirrored second port on the right, face at x + 2·half + gap
      const gap = s.pitch * 2;
      const x2 = x + 2 * half + gap;
      for (const e of femaleConeEntities(s, s.planes[1].pitchDia, 0, 0, half, boss)) {
        const g = e.geometry as any;
        if (g.type === 'LINE') out.push(line({ x: x2 - g.start.x, y: y + g.start.y }, { x: x2 - g.end.x, y: y + g.end.y }, e.color));
      }
    } else {
      // assembly: port face at x, nipple screwed in; the free end sits `engagement` deep
      out.push(...femaleConeEntities(s, s.planes[1].pitchDia, x, y, s.L2 + s.pitch * 2, boss));
      out.push(...maleConeEntities(s, x + mk.engagement, y, -1)); // small end deep in the port, cone grows toward the shoulder outside
      out.push(text({ x: x + 2, y: y - boss - 4 }, `TFFT ${turns >= 0 ? '+' : ''}${turns} · interference ${mk.interference.toFixed(3)} mm`, 2.2, C_DIM));
    }

    // taper angle dimension text + callout (ISO 128 notes)
    out.push(text({ x, y: y + boss + 8 }, `${s.designation} · ${s.standardRef}`, 2.8));
    out.push(text({ x, y: y + boss + 12 }, taperAngleLabels(TAPER_RATIO, 'en').full, 2.2, C_DIM));
    return out;
  },
  generate3D: (params, basePos = { x: 0, y: 0, z: 0 }): DynamicPart3DDef[] => {
    const s = specOf(params);
    const part = String(params.part || 'assembly');
    const parts: DynamicPart3DDef[] = [];
    const nSeg = 8;
    const segL = s.Lt / nSeg;
    // cosmetic taper thread: stacked cylinders following the major cone (ISO 6410 simplified), axis = Y
    const male = (name: string, yBase: number, bore: number, color: string) => {
      for (let i = 0; i < nSeg; i++) {
        const u = s.Lt - (i + 0.5) * segL; // largest radius at the shoulder end (i = 0 at the bottom)
        const dia = 2 * maleRadii(s, u).major;
        parts.push({ id: `${name}-${i}`, name: `${s.designation} ${name} ${i + 1}`, kind: bore > 0 ? 'tube' : 'cylinder', color,
          position: { x: basePos.x, y: basePos.y + yBase + segL * (i + 0.5), z: basePos.z },
          params: { diameter: dia, length: segL, ...(bore > 0 ? { innerDiameter: bore } : {}) } });
      }
    };
    if (part === 'nipple' || part === 'assembly') male('nipple', 0, Math.max(2, s.dTipMajor - 2 * s.h - 2 * Math.max(1.2, 0.09 * s.od)), '#94a3b8');
    if (part === 'plug') male('plug', 0, 0, '#94a3b8');
    if (part === 'port' || part === 'assembly' || part === 'coupling') {
      const boss = s.od + Math.max(8, s.od * 0.5);
      parts.push({ id: 'port', name: `${s.designation} port body`, kind: 'tube', color: '#64748b',
        position: { x: basePos.x, y: basePos.y + s.Lt + s.L2 / 2, z: basePos.z },
        params: { diameter: boss, innerDiameter: s.planes[1].pitchDia - s.h, length: s.L2 } });
    }
    return parts;
  },
  getGrips: (params, basePoint = { x: 0, y: 0 }): DynamicGrip[] => {
    const s = specOf(params);
    return [
      { id: 'grip-origin', type: 'point', paramId: 'basePoint', position: { x: basePoint.x, y: basePoint.y }, tooltip: 'Move taper thread', tooltipTr: 'Konik dişi taşı' },
      { id: 'grip-turns', type: 'linear', paramId: 'turns', position: { x: basePoint.x + s.L1, y: basePoint.y }, direction: { x: 1, y: 0 }, tooltip: 'Make-up turns', tooltipTr: 'Sıkma turu' },
    ];
  },
};

export const TAPER_SLOPE = TAPER_RATIO / 2;
