'use client';

/**
 * Applies engine outputs from AeGiS to the editors. Always *appends* — the user's
 * current drawing / scene is never cleared. Stores are loaded on demand so this file
 * stays tiny for pages that never use it.
 */

import type { ToolAction } from './tools/facts';

export async function appendCadEntities(entities: unknown[]): Promise<number> {
  const { useCadStore } = await import('@/cad/store/cadStore');
  const st = useCadStore.getState() as unknown as { addEntities: (e: unknown[]) => void; zoomExtents?: () => void };
  st.addEntities(entities);
  setTimeout(() => {
    try {
      st.zoomExtents?.();
    } catch {
      /* canvas not mounted yet */
    }
  }, 300);
  return entities.length;
}

export async function appendDesignParts(parts: unknown[]): Promise<number> {
  const { useDesignStore } = await import('@/design-studio/designStore');
  useDesignStore.setState((prev) => ({
    parts: [...prev.parts, ...(parts as typeof prev.parts)],
    selectedId: (parts[0] as { id?: string } | undefined)?.id ?? prev.selectedId,
  }));
  return parts.length;
}

/** Route to open after applying an action. */
export function routeForAction(a: ToolAction): string | null {
  if (a.kind === 'cad2d-entities') return '/cad-editor/';
  if (a.kind === 'design-parts' || a.kind === 'arch-3d') return '/design-studio/';
  return null;
}
