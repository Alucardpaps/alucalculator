/**
 * VR Part Studio: which feature parameters can be edited with steppers, and the immutable edit
 * itself (pure; no React, no three). Geometry is NOT built here — the edited PartDoc goes through
 * the one Part Studio kernel (src/cad/part/features.ts `regenerate`), exactly like the desktop.
 *
 * Methodology (AGENTS.md §6.1): Heuristic Tier — UI parameter mapping (step sizes and bounds),
 * locked by src/tests/xrPartEdit.test.ts. Validity of the resulting solid is the kernel's job; it
 * reports per-feature errors, which the panel shows.
 */

import type { Feature, PartDoc } from '@/cad/part/features';

export interface EditableParam {
  featureId: string;
  featureName: string;
  featureType: Feature['type'];
  /** Property on the feature object. */
  key: string;
  /** English label (t12 key). */
  label: string;
  unit: 'mm' | '°' | '';
  value: number;
  step: number;
  min: number;
  max: number;
  /** Whole numbers only (counts). */
  integer?: boolean;
}

type Spec = { key: string; label: string; unit: EditableParam['unit']; step: number; min: number; max: number; integer?: boolean };

/** Editable numeric parameters per feature type (a mapping table, not a count). */
const SPECS: Partial<Record<Feature['type'], Spec[]>> = {
  extrude: [{ key: 'distance', label: 'Extrude depth', unit: 'mm', step: 1, min: 0.1, max: 5000 }],
  revolve: [{ key: 'angle', label: 'Angle', unit: '°', step: 15, min: 1, max: 360 }],
  hole: [
    { key: 'diameter', label: 'Hole Ø', unit: 'mm', step: 0.5, min: 0.5, max: 500 },
    { key: 'depth', label: 'Hole depth', unit: 'mm', step: 1, min: 0.5, max: 5000 },
  ],
  fillet: [{ key: 'radius', label: 'Radius', unit: 'mm', step: 0.5, min: 0.1, max: 500 }],
  shell: [{ key: 'thickness', label: 'Wall thickness', unit: 'mm', step: 0.5, min: 0.1, max: 500 }],
  linearPattern: [
    { key: 'dir1Count', label: 'Count', unit: '', step: 1, min: 1, max: 100, integer: true },
    { key: 'dir1Spacing', label: 'Spacing', unit: 'mm', step: 1, min: 0.1, max: 5000 },
  ],
  circularPattern: [
    { key: 'count', label: 'Count', unit: '', step: 1, min: 1, max: 360, integer: true },
    { key: 'totalAngle', label: 'Total angle', unit: '°', step: 15, min: 1, max: 360 },
  ],
  rib: [{ key: 'thickness', label: 'Thickness', unit: 'mm', step: 0.5, min: 0.1, max: 500 }],
  thicken: [{ key: 'thickness', label: 'Thickness', unit: 'mm', step: 0.5, min: 0.1, max: 500 }],
  draft: [{ key: 'angle', label: 'Draft angle', unit: '°', step: 0.5, min: 0.1, max: 45 }],
};

/** Every editable parameter of the (non-suppressed) features, in feature-tree order. */
export function editableParams(doc: PartDoc): EditableParam[] {
  const out: EditableParam[] = [];
  for (const f of doc.features) {
    if ((f as { suppressed?: boolean }).suppressed) continue;
    for (const s of SPECS[f.type] ?? []) {
      const v = (f as unknown as Record<string, unknown>)[s.key];
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      // a through-all hole has no meaningful depth
      if (f.type === 'hole' && s.key === 'depth' && f.isThroughAll) continue;
      out.push({ featureId: f.id, featureName: f.name, featureType: f.type, key: s.key, label: s.label, unit: s.unit, value: v, step: s.step, min: s.min, max: s.max, integer: s.integer });
    }
  }
  return out;
}

/** Clamp and round a new value to the parameter's rules (0.01 mm resolution, whole counts). */
export function clampParam(p: Pick<EditableParam, 'min' | 'max' | 'integer'>, v: number): number {
  const c = Math.min(p.max, Math.max(p.min, v));
  return p.integer ? Math.round(c) : Math.round(c * 100) / 100;
}

/** One stepper press: value ± step (× 10 for the coarse buttons), clamped. */
export function stepParam(p: EditableParam, dir: -1 | 1, coarse = false): number {
  return clampParam(p, p.value + dir * p.step * (coarse ? 10 : 1));
}

/**
 * New document with one parameter changed (the input is never mutated). Unknown feature / key or a
 * non-editable key returns the same document.
 */
export function applyParam(doc: PartDoc, featureId: string, key: string, value: number): PartDoc {
  const f = doc.features.find((x) => x.id === featureId);
  const spec = f && SPECS[f.type]?.find((s) => s.key === key);
  if (!f || !spec || !Number.isFinite(value)) return doc;
  const v = clampParam(spec, value);
  if ((f as unknown as Record<string, unknown>)[key] === v) return doc;
  return { ...doc, features: doc.features.map((x) => (x.id === featureId ? ({ ...x, [key]: v } as Feature) : x)) };
}

/** Short tree line for a feature: name plus its main value. */
export function featureSummary(f: Feature): string {
  const p = editableParams({ name: '', features: [f] })[0];
  return p ? `${f.name} · ${p.value}${p.unit ? ` ${p.unit}` : ''}` : f.name;
}
