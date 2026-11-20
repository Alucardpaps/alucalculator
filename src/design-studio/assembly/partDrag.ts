/**
 * Which parts the user may drag with the mouse in an assembly / weldment.
 *
 * A part is fixed when it is grounded or locked. A mated part can still be dragged along the
 * directions its mates leave free (a face-to-face coincident mate leaves the in-plane slide); it
 * is blocked only when no translation is left, or when it moves as part of a rigid weldment that
 * is tied to the outside. Outside Weld Studio a weldment moves as one rigid body, so mates between
 * its own members do not hold it — only mates to parts outside the weldment do.
 */
import type { DesignPart } from '../designStore';
import type { MateConstraint } from './mateTypes';
import { partDof } from './mateDof';

export interface DragContext {
  parts: DesignPart[];
  mates: MateConstraint[];
  subAssemblies: { id: string; weldment?: boolean }[];
  /** Weldment open in Weld Studio (its members then move one by one). */
  editingWeldmentId?: string | null;
}

export type DragBlock = 'fixed' | 'mated' | null;

/** Why a part cannot be dragged (null = it can). */
export function dragBlock(ctx: DragContext, partId: string): DragBlock {
  const part = ctx.parts.find((p) => p.id === partId);
  if (!part) return 'fixed';
  const wid = part.subAssemblyId;
  const rigid = !!wid && wid !== ctx.editingWeldmentId
    && !!ctx.subAssemblies.find((sa) => sa.id === wid)?.weldment;
  const body = new Set(rigid ? ctx.parts.filter((p) => p.subAssemblyId === wid).map((p) => p.id) : [partId]);
  if (ctx.parts.some((p) => body.has(p.id) && (p.grounded || p.locked))) return 'fixed';
  const tied = (ctx.mates || []).some(
    (m) => m.active !== false && !m.suppressed && body.has(m.partAId) !== body.has(m.partBId),
  );
  if (!tied) return null;
  // a single part slides in whatever its mates leave free; a rigid weldment body stays put
  if (body.size === 1 && partDof(ctx.parts, ctx.mates || [], partId, true).tFree.length > 0) return null;
  return 'mated';
}

export const canDragPart = (ctx: DragContext, partId: string) => dragBlock(ctx, partId) === null;
