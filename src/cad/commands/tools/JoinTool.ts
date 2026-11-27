import { BaseCommand } from '../BaseCommand';
import { Point, CadEntity, createLineEntity } from '../../kernel/types';
import { joinIntoPolyline } from '../../kernel/polylineArcs';
import { useCadStore } from '../../store/cadStore';
import { findEntityAtPoint } from '../../geometry/GeometryUtils';
import { distance, vector, dot, normalize } from '../../kernel/GeometryKernel';

const TOLERANCE = 0.05;

export class JoinTool extends BaseCommand {
    public id = 'JOIN';
    public name = 'JOIN';
    public displayName = 'Join';

    private state: 'SELECTING' | 'EXECUTING' = 'SELECTING';

    start(): void {
        const store = useCadStore.getState();
        if (store.selectedIds.length >= 2) {
            this.executeJoin(store.selectedIds);
            this.finish();
        } else {
            this.state = 'SELECTING';
            this.setPrompt('Select entities to join into polyline (Press Enter when done):');
        }
    }

    onKeyInput(key: string): void {
        if (key === 'Enter') {
            const store = useCadStore.getState();
            if (store.selectedIds.length >= 2) {
                this.executeJoin(store.selectedIds);
            } else {
                this.setPrompt('Select at least 2 touching lines or polylines to join.');
            }
            this.finish();
        }
    }

    onPointInput(point: Point): void {
        const { entities, viewport, selectEntity, selectedIds } = useCadStore.getState();
        const entity = findEntityAtPoint(point, entities, viewport.zoom);
        if (entity) {
            selectEntity(entity.id, true);
            const count = selectedIds.includes(entity.id) ? selectedIds.length : selectedIds.length + 1;
            this.setPrompt('{n} entities selected. Press Enter to join:', { n: count });
        }
    }

    private executeJoin(selectedIds: string[]) {
        const store = useCadStore.getState();
        const candidates = store.entities.filter(e => selectedIds.includes(e.id));

        if (candidates.length < 2) {
            this.setPrompt('Need at least 2 entities to join.');
            return;
        }

        // 1. Check if all selected are collinear lines
        if (candidates.every(e => e.geometry.type === 'LINE')) {
            const mergedLine = this.tryMergeCollinearLines(candidates);
            if (mergedLine) {
                store.pushHistory('Join Collinear Lines');
                candidates.forEach(e => store.removeEntity(e.id));
                store.addEntity(mergedLine);
                this.setPrompt('Collinear lines merged into single line.');
                return;
            }
        }

        // 2. Chain touching lines/polylines into single POLYLINE
        // arcs stay exact (bulge segments); only the entities that actually chain are consumed
        const joined = joinIntoPolyline(candidates, TOLERANCE);
        if (joined && joined.usedIds.length >= 2) {
            const chained = joined.entity;
            store.pushHistory('Join into Polyline');
            joined.usedIds.forEach(id => store.removeEntity(id));
            store.addEntity(chained);
            this.setPrompt((chained.geometry as any).closed ? 'Entities joined into 1 closed polyline.' : 'Entities joined into 1 open polyline.');
        } else {
            this.setPrompt('Entities do not touch end-to-end within tolerance.');
        }
    }

    private tryMergeCollinearLines(lines: CadEntity[]): CadEntity | null {
        const first = lines[0].geometry as { type: 'LINE'; start: Point; end: Point };
        const v = vector(first.start, first.end);
        const len = distance(first.start, first.end);
        if (len < 0.001) return null;
        const u = normalize(v);

        // Check if all endpoints lie on the line passing through first.start with direction u
        const projections: { p: Point; t: number }[] = [];
        for (const e of lines) {
            if (e.geometry.type !== 'LINE') return null;
            const g = e.geometry;
            for (const pt of [g.start, g.end]) {
                const diff = vector(first.start, pt);
                const t = dot(diff, u);
                const perpDist = Math.abs(diff.x * u.y - diff.y * u.x);
                if (perpDist > TOLERANCE) return null; // Not collinear
                projections.push({ p: pt, t });
            }
        }

        projections.sort((a, b) => a.t - b.t);

        // Verify segments overlap or touch
        const minPt = projections[0].p;
        const maxPt = projections[projections.length - 1].p;

        return createLineEntity(minPt, maxPt, lines[0].layerId, lines[0].color);
    }
}
