/**
 * Light helper (no registries): publish a schema calculator's live inputs/outputs to the
 * parameter bus. Used by UniversalCalcRenderer for every V2 calculator.
 */

import { portForUnitLabel, factorToUnitLabel } from './capabilities/quantities';
import { publish } from '@/system/parameterBus';
import type { EngineeringPortType } from '@/flow/types/core';

// ── bus publishing for schema calculators ─────────────────────────────────────
interface FieldLike { key: string; label?: string; unit?: string }

/**
 * Publish a calculator's inputs/outputs as `calc.<id>.<key>`. Values are converted
 * explicitly into the semantic port's unit (kN → N, bar → MPa); a unit without a
 * semantic port is published as a plain `number`.
 */
export function publishCalculatorValues(calcId: string, title: string, inputs: FieldLike[], inVals: Record<string, unknown>, outputs: FieldLike[], outVals: Record<string, unknown>, standard?: string) {
  const items: Parameters<typeof publish>[0] = [];
  const add = (f: FieldLike, v: unknown, isOut: boolean) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return;
    let port: EngineeringPortType = 'number';
    let value = v;
    const p = f.unit ? portForUnitLabel(f.unit) : undefined;
    if (p) {
      const k = factorToUnitLabel(p, f.unit!);
      if (k) {
        port = p;
        value = v / k;
      }
    }
    items.push({
      key: `calc.${calcId}.${f.key}`,
      value,
      unit: port,
      label: { en: `${title}: ${f.label ?? f.key}`, tr: `${title}: ${f.label ?? f.key}` },
      source: calcId,
      // pages that host a calculator vary (module windows, [module] routes): no fixed link
      standard,
      verified: isOut, // outputs come from calculationEngine; inputs are typed by the user
    });
  };
  for (const f of inputs) add(f, inVals[f.key], false);
  for (const f of outputs) add(f, outVals[f.key], true);
  if (items.length) publish(items);
}

