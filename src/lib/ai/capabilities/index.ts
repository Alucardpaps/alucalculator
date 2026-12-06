/**
 * AeGiS capability index — the single source of truth for "what can the OS do".
 * Built once (lazily, in the browser when AeGiS is first asked) from the real
 * registries. Never hand-type a capability count: use `buildCapabilityIndex()`.
 */

import type { Capability } from './types';
import {
  canonicalCapabilities,
  flowNodeCapabilities,
  calculatorCapability,
  manifestCapabilities,
  osModuleCapabilities,
  cad2dCapabilities,
  dynamicBlockCapabilities,
  partFeatureCapabilities,
  studioCapabilities,
  feaCapabilities,
  exportCapabilities,
  type CalcSchemaLike,
  type DynamicBlockLike,
} from './sources';
import { UDA_MANIFESTS } from './manifests';
import { ENGINE_TOOLS, GENERATOR_CAPS } from '../tools/engines';
import { installArchPlanAdapter, ARCH_INPUTS } from '../tools/archAdapter';

// the real floor-plan engine answers generator:arch-plan
installArchPlanAdapter();
import { listNodes } from '@/flow/nodes/Registry';
import { CALCULATOR_REGISTRY } from '@/calculators/registry';
import { CALCULATOR_REGISTRY_V2 } from '@/calculators/registry-v2';
import { MODULE_REGISTRY } from '@/config/modules';
import { DYNAMIC_BLOCKS } from '@/cad/blocks/dynamic/registry';

export type { Capability } from './types';

/** Full schemas for calculators, V1 statically, V2-only ones through their lazy loader. */
export const calculatorSchemas = new Map<string, CalcSchemaLike>();

let built: Promise<Capability[]> | null = null;

export function buildCapabilityIndex(): Promise<Capability[]> {
  if (built) return built;
  built = (async () => {
    const caps: Capability[] = [];
    caps.push(...Object.values(ENGINE_TOOLS).map((t) => t.capability));
    caps.push(...GENERATOR_CAPS.map((c) => (c.id === 'generator:arch-plan' ? { ...c, inputs: ARCH_INPUTS, standards: ['TS 9111', 'Planlı Alanlar İmar Yönetmeliği'] } : c)));
    caps.push(...flowNodeCapabilities(listNodes()));

    const v1 = CALCULATOR_REGISTRY as unknown as Record<string, CalcSchemaLike>;
    for (const [id, s] of Object.entries(v1)) calculatorSchemas.set(id, s);
    const v2Only = Object.entries(CALCULATOR_REGISTRY_V2).filter(([id]) => !calculatorSchemas.has(id));
    const loaded = await Promise.all(
      v2Only.map(async ([id, e]) => {
        try {
          const m = (await e.loader()) as Record<string, unknown>;
          const s = (m.default ?? Object.values(m).find((x) => x && typeof x === 'object' && 'calculationEngine' in (x as object))) as CalcSchemaLike | undefined;
          return [id, s ?? null] as const;
        } catch {
          return [id, null] as const;
        }
      }),
    );
    for (const [id, s] of loaded) if (s) calculatorSchemas.set(id, s);
    for (const [id, s] of Object.entries(v1)) caps.push(calculatorCapability(id, 'calc:CALCULATOR_REGISTRY', s));
    for (const [id, e] of v2Only) caps.push(calculatorCapability(id, 'calc:CALCULATOR_REGISTRY_V2', calculatorSchemas.get(id) ?? null, e.metadata));

    caps.push(...manifestCapabilities(UDA_MANIFESTS));
    caps.push(...osModuleCapabilities(MODULE_REGISTRY as unknown as Record<string, { type: string; title: string; category: string }>));
    caps.push(...canonicalCapabilities());
    caps.push(...cad2dCapabilities());
    caps.push(...dynamicBlockCapabilities(DYNAMIC_BLOCKS as unknown as DynamicBlockLike[]));
    caps.push(...partFeatureCapabilities());
    caps.push(...studioCapabilities());
    caps.push(...feaCapabilities());
    caps.push(...exportCapabilities());

    // ids are unique; a later duplicate (same registry key reachable twice) is dropped
    const seen = new Set<string>();
    return caps.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
  })();
  return built;
}

/** For tests: forget the memoised index. */
export function resetCapabilityIndex() {
  built = null;
}
