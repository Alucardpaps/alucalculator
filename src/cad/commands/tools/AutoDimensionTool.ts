/**
 * 📐 AluCAD — Auto dimension (DIMAUTO).
 *
 * Dimensions the selection (or the whole drawing when nothing is selected) with the
 * ISO 129-1 dimension set planned by geometry/autoDimension.ts. The results are ordinary
 * DIMENSION and LEADER entities: editable, deletable, and *reference* (non-driving) — they
 * are annotations, never PlaneGCS constraints, so they cannot over-constrain the sketch.
 * Centre-line layers (linetype CENTER) are reference geometry and never dimensioned.
 */

import { BaseCommand } from '../BaseCommand';
import type { Point, CadEntity, DimensionGeometry } from '../../kernel/types';
import { createLeaderEntity } from '../../kernel/types';
import { useCadStore } from '../../store/cadStore';
import { dimensionSystem } from '../../kernel/DimensionSystem';
import { planAutoDimensions } from '../../geometry/autoDimension';
import { isEntityShown } from '../../kernel/layers';
import { cadPrompt } from '../cadPrompt';

/** End an instant command and keep its result on the command line (the reset is async). */
export function finishWithMessage(finish: () => void, key: string, vars: Record<string, string | number> = {}): void {
    finish();
    const msg = cadPrompt(key, vars);
    setTimeout(() => useCadStore.getState().setCommandPrompt(msg), 0);
}

/** Ids of layers drawn with the CENTER linetype (centre lines / axes). */
export function centreLayerIds(): string[] {
    return useCadStore.getState().layers.filter((l) => String(l.lineType).toUpperCase() === 'CENTER').map((l) => l.id);
}

const ANNOTATION_TYPES = new Set(['DIMENSION', 'LEADER', 'TEXT', 'SURFACE_FINISH', 'HATCH']);

export class AutoDimensionTool extends BaseCommand {
    public id = 'DIMENSION_AUTO';
    public name = 'DIMENSION_AUTO';
    public displayName = 'Auto Dimension';

    start(): void {
        const store = useCadStore.getState();
        const pool = (store.selectedIds.length > 0
            ? store.entities.filter((e) => store.selectedIds.includes(e.id))
            : store.entities
        ).filter((e) => isEntityShown(e) && !ANNOTATION_TYPES.has(e.geometry.type));

        const specs = planAutoDimensions(pool, { referenceLayerIds: centreLayerIds() });
        if (specs.length === 0) {
            finishWithMessage(() => this.finish(), 'Auto dimension: nothing to dimension (draw lines, arcs or circles first).');
            return;
        }

        const layer = store.activeLayerId;
        const created: CadEntity[] = specs.map((s) => {
            if (s.kind === 'leader') return createLeaderEntity(s.start, s.end, s.text, layer, '#ffffff');
            const e = dimensionSystem.createLinearDimension(s.start as Point, s.end as Point, s.textPoint, layer);
            const g = e.geometry as DimensionGeometry;
            g.text = s.text;
            g.value = s.value;
            return e;
        });

        store.addEntities(created); // pushes one undo step
        finishWithMessage(() => this.finish(), 'Auto dimension: {n} reference dimensions added.', { n: created.length });
    }

    onPointInput(_point: Point): void {
        // instant command
    }
}
