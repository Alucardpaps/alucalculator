/**
 * Which parts the user may drag with the mouse in an assembly / weldment.
 *
 * A part is fixed when it is grounded or locked, or when an active mate ties it to a part outside
 * the body it moves with. Outside Weld Studio a weldment moves as one rigid body, so mates between
 * its own members do not hold it — only mates to parts outside the weldment do.
 */
import type { DesignPart } from '../designStore';
import type { MateConstraint } from './mateTypes';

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
  return tied ? 'mated' : null;
}

export const canDragPart = (ctx: DragContext, partId: string) => dragBlock(ctx, partId) === null;
