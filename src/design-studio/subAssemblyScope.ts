/**
 * Isolation scope of the 3D studio: when a sub-assembly is opened on its own (or a weldment
 * is edited in Weld Studio) only its parts — including nested sub-assemblies — are shown and
 * listed. Pure helpers over the design store state.
 */
import type { DesignPart, SubAssembly } from './designStore';

export interface ScopeState {
  openSubAssemblyId: string | null;
  isWeldStudioOpen: boolean;
  editingWeldmentId: string | null;
  subAssemblies: SubAssembly[];
}

/** The sub-assembly the studio is scoped to, or null for the whole assembly. */
export function scopeRootId(s: ScopeState): string | null {
  return s.openSubAssemblyId || (s.isWeldStudioOpen ? s.editingWeldmentId : null);
}

/** A sub-assembly and every sub-assembly nested under it. */
export function subtreeIds(subAssemblies: SubAssembly[], rootId: string): Set<string> {
  const ids = new Set([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const sa of subAssemblies) {
      if (sa.parentId && ids.has(sa.parentId) && !ids.has(sa.id)) { ids.add(sa.id); grew = true; }
    }
  }
  return ids;
}

/** True when the part is outside the current isolation scope (hidden while scoped). */
export function outOfScope(s: ScopeState, part: DesignPart): boolean {
  const root = scopeRootId(s);
  if (!root) return false;
  return !part.subAssemblyId || !subtreeIds(s.subAssemblies, root).has(part.subAssemblyId);
}

/** Parts inside the scope (all parts when not scoped). */
export function partsInScope(s: ScopeState & { parts: DesignPart[] }): DesignPart[] {
  const root = scopeRootId(s);
  if (!root) return s.parts;
  const ids = subtreeIds(s.subAssemblies, root);
  return s.parts.filter((p) => p.subAssemblyId && ids.has(p.subAssemblyId));
}
