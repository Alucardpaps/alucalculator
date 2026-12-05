/**
 * Remembers which building drawing sets were inserted into the 2D editor (entity id prefix →
 * building programme), so the editor can offer "Send to 3D" and rebuild the same BuildingModel
 * (generateBuilding is deterministic) instead of re-reading the 2D lines.
 */
import type { BuildingProgram } from '@/engines/cad/archPlan';

const KEY = 'alucalc-arch-sets-v1';
const MAX = 6;

interface ArchSetEntry { prefix: string; program: BuildingProgram; title: string; t: number }

function read(): ArchSetEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function rememberArchSet(prefix: string, program: BuildingProgram, title: string) {
  if (typeof window === 'undefined') return;
  try {
    const list = [{ prefix, program, title, t: Date.now() }, ...read().filter((e) => e.prefix !== prefix)].slice(0, MAX);
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* quota / private mode */
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('alucalc-arch-sets'));
}

/** Newest remembered building set that still has entities in the drawing. */
export function findArchSet(entityIds: Iterable<string>): ArchSetEntry | null {
  const list = read();
  if (!list.length) return null;
  const prefixes = list.map((e) => `${e.prefix}-`);
  const present = new Set<number>();
  for (const id of entityIds) {
    for (let i = 0; i < prefixes.length; i++) if (!present.has(i) && id.startsWith(prefixes[i])) present.add(i);
    if (present.has(0)) break;
  }
  const i = Math.min(...present);
  return Number.isFinite(i) ? list[i] : null;
}
