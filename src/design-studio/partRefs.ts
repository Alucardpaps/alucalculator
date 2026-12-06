/**
 * Reference clean-up when parts leave the scene: mates, weld beads and UI selections must not
 * keep pointing at part ids that no longer exist.
 */
import type { MateConstraint } from './assembly/mateTypes';
import type { WeldBead } from './weldments/weldmentTypes';

export interface PartRefState {
  mates: MateConstraint[];
  weldBeads: WeldBead[];
  selectedMateId: string | null;
  selectedWeldId: string | null;
  isolatedPartId: string | null;
  editingPartId: string | null;
}

export function pruneRefsToRemovedParts(
  s: PartRefState,
  removed: ReadonlySet<string>,
): Pick<PartRefState, 'mates' | 'weldBeads' | 'selectedMateId' | 'selectedWeldId' | 'isolatedPartId' | 'editingPartId'> {
  const mates = s.mates.filter((m) => !removed.has(m.partAId) && !removed.has(m.partBId));
  const weldBeads = s.weldBeads.filter((w) => !removed.has(w.partAId) && !removed.has(w.partBId));
  return {
    mates,
    weldBeads,
    selectedMateId: s.selectedMateId && mates.some((m) => m.id === s.selectedMateId) ? s.selectedMateId : null,
    selectedWeldId: s.selectedWeldId && weldBeads.some((w) => w.id === s.selectedWeldId) ? s.selectedWeldId : null,
    isolatedPartId: s.isolatedPartId && removed.has(s.isolatedPartId) ? null : s.isolatedPartId,
    editingPartId: s.editingPartId && removed.has(s.editingPartId) ? null : s.editingPartId,
  };
}
