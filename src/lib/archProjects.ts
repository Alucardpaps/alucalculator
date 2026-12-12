/**
 * Building projects generated in 2D CAD (archPlan programmes kept with the drawing in
 * localStorage, plus the ones in the last 2D auto-save). Shared by Diagram Studio and
 * MEP Studio so both link to the same list.
 */
import type { ArchProjectRef } from '@/engines/diagram/project/link';

export async function loadArchProjects(): Promise<ArchProjectRef[]> {
  const { listArchSets } = await import('@/cad/archSets');
  const out: ArchProjectRef[] = listArchSets().map((e) => ({ prefix: e.prefix, title: e.title, program: e.program, t: e.t }));
  try {
    const { loadAutoSaveFromIndexedDb } = await import('@/cad/persistence/cadIndexedDb');
    const rec = await loadAutoSaveFromIndexedDb();
    for (const e of rec?.project?.cad2d?.archSets ?? []) if (!out.some((x) => x.prefix === e.prefix)) out.push({ prefix: e.prefix, title: e.title, program: e.program, t: e.t });
  } catch {
    /* no auto-save */
  }
  return out;
}

/** Event the 2D drawing fires when its building sets change. */
export const ARCH_SETS_EVENT = 'alucalc-arch-sets';
