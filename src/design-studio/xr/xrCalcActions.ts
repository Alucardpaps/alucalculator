/**
 * Side effects of the VR calculator actions: save the result to the project (the same
 * useProjectStore.addCalculation the desktop calculator uses) and send the part to the 3D studio
 * (designStore generators, one undo step per part). Plans come from xrCalcSend.ts (pure, tested).
 */

import { useDesignStore, type ManufacturingFormula } from '@/design-studio/designStore';
import { useProjectStore } from '@/store/projectStore';
import type { StudioPlan } from './xrCalcSend';
import type { FormResult } from './xrCalcForm';
import type { CalculatorSchemaV2 } from '@/types/calculator-schema-v2';

export interface ResultMeta {
  title: string;
  standards: string[];
  outputs: FormResult['outputs'];
}

function formulas(meta: ResultMeta): ManufacturingFormula[] {
  return meta.outputs.slice(0, 8).map((o) => ({ label: o.label, formula: '', result: o.text, unit: o.unit && o.unit !== '-' ? o.unit : undefined, standard: meta.standards[0] }));
}

/** Adds the planned parts to the 3D studio, tagged with the calculation (standard + key results). Returns the new part ids. */
export function sendPlanToStudio(plan: StudioPlan, meta: ResultMeta): string[] {
  const ds = useDesignStore.getState();
  const tag = { designStandard: meta.standards.join(', ') || undefined, manufacturingFormulas: formulas(meta), manufacturingNotes: [`VR: ${meta.title}`] };
  if (plan.kind === 'gear-pair') {
    const { pinionId, gearId } = ds.addGearPair(plan.config);
    for (const id of [pinionId, gearId]) useDesignStore.getState().updatePart(id, tag);
    return [pinionId, gearId];
  }
  const ids: string[] = [];
  let base: { x: number; y: number; z: number } | null = null;
  for (const p of plan.parts) {
    const id = useDesignStore.getState().addPart(p.kind as never);
    useDesignStore.getState().updatePartParams(id, p.params);
    const part = useDesignStore.getState().parts.find((q) => q.id === id);
    if (part) {
      base ??= part.position;
      const position = p.offset ? { x: base.x + p.offset.x, y: part.position.y, z: base.z + p.offset.z } : part.position;
      useDesignStore.getState().updatePart(id, { ...tag, name: p.name, position });
    }
    ids.push(id);
  }
  return ids;
}

/** Saves inputs + outputs to the project, like the desktop calculator's "Save to project". */
export function saveResultToProject(schema: CalculatorSchemaV2, name: string, values: Record<string, unknown>, result: FormResult, pass: boolean): string {
  const outputs: Record<string, unknown> = {};
  for (const o of result.outputs) outputs[o.key] = { value: o.text, unit: o.unit };
  const status = !pass ? 'critical' : result.warnings.length > 0 || result.outputs.some((o) => o.warn) ? 'warning' : 'success';
  return useProjectStore.getState().addCalculation(
    name,
    { schemaId: schema.id, schemaVersion: schema.metadata.version || '1.0', inputs: { ...values }, outputs, title: schema.metadata.title },
    status,
  );
}
