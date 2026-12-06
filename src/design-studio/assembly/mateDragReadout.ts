/**
 * Live readout while a mated part is dragged: remaining DOF and the current value of every range
 * (limit) mate on the part, so the user sees "Distance 4.2 mm [0 … 10]" as it slides.
 */
import { create } from 'zustand';
import type { DesignPart } from '../designStore';
import type { MateConstraint } from './mateTypes';
import { partDof, limitValue } from './mateDof';
import { hasLimit } from './limitMates';

export interface LimitReading {
  mateId: string;
  label: string;
  value: number;
  unit: 'mm' | '°';
  min?: number;
  max?: number;
  /** sitting on a bound (within 0.05) */
  atBound: boolean;
}

export interface MateReadout {
  partId: string;
  dof: number;
  limits: LimitReading[];
}

export const useMateDragReadout = create<{ readout: MateReadout | null; set: (r: MateReadout | null) => void }>((set) => ({
  readout: null,
  set: (readout) => set({ readout }),
}));

const unitOf = (m: MateConstraint): 'mm' | '°' => (m.kind === 'angle' || m.kind === 'hinge' || m.kind === 'screw' ? '°' : 'mm');

/** DOF and range-mate values of one part in the current pose. */
export function readoutForPart(parts: DesignPart[], mates: MateConstraint[], partId: string): MateReadout {
  const limits: LimitReading[] = [];
  for (const m of mates || []) {
    if (m.active === false || m.suppressed || !hasLimit(m) || (m.partAId !== partId && m.partBId !== partId)) continue;
    const A = parts.find((p) => p.id === m.partAId), B = parts.find((p) => p.id === m.partBId);
    if (!A || !B) continue;
    const v = limitValue(m, A, B);
    if (v === null) continue;
    const atBound = (m.limitMin !== undefined && v <= m.limitMin + 0.05) || (m.limitMax !== undefined && v >= m.limitMax - 0.05);
    limits.push({ mateId: m.id, label: m.name || m.kind, value: v, unit: unitOf(m), min: m.limitMin, max: m.limitMax, atBound });
  }
  return { partId, dof: partDof(parts, mates, partId).dof, limits };
}
