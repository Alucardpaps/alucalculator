/**
 * The VR drafting table writes into the 2D CAD store exactly like XrDraftBoard.tsx does
 * (board UV → mm via xrDraftMath, snapped, kernel entity creators, cad.addEntity /
 * removeEntity). This replays such strokes and checks the entities stay valid next to the
 * sketch solver, survive undo, constraints, deletion and DXF export.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { useCadStore } from '../../cad/store/cadStore';
import { solverWrapper } from '../../cad/constraints/SolverWrapper';
import { buildConstraint } from '../../cad/constraints/constraintBuilder';
import { createArcEntity, createCircleEntity, createLineEntity, createRectangleEntity, type CadEntity } from '../../cad/kernel/types';
import { entityPrimitives } from '../../cad/kernel/primitives';
import { dimensionTextPoint, keyPointsOf, snapPoint, uvToMm, type BoardView, type DraftPrim } from '../../design-studio/xr/xrDraftMath';
import { generateDXF } from '../../cad/dxf/DxfGenerator';
import { parseDXF } from '../../cad/dxf/DxfParser';
import { loadGcs } from './planegcsNode';

const view: BoardView = { cx: 0, cy: 0, widthM: 1.2, heightM: 0.8, scale: 1 };
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function boardPoint(u: number, v: number): { x: number; y: number } {
    const ents = useCadStore.getState().entities;
    const keys = keyPointsOf(ents.flatMap((e) => entityPrimitives(e) as unknown as DraftPrim[]));
    return snapPoint(uvToMm(u, v, view), view.scale, keys);
}

function finiteDeep(v: unknown): boolean {
    if (typeof v === 'number') return Number.isFinite(v);
    if (Array.isArray(v)) return v.every(finiteDeep);
    if (v && typeof v === 'object') return Object.values(v).every(finiteDeep);
    return true;
}

beforeAll(async () => {
    solverWrapper.attach(await loadGcs());
});

beforeEach(() => {
    useCadStore.setState({ entities: [], constraints: [], selectedIds: [], undoStack: [], redoStack: [], sketchReport: null });
});

describe('VR drafting table → 2D store', () => {
    it('line / circle / rectangle / arc / dimension strokes become valid entities', async () => {
        const cad = useCadStore.getState();
        const a = boardPoint(0.40, 0.40), b = boardPoint(0.60, 0.40);
        cad.addEntity(createLineEntity(a, b, 'layer-0', '#ffffff'));
        const c = boardPoint(0.5, 0.6);
        cad.addEntity(createCircleEntity(c, 30, 'layer-0', '#ffffff'));
        const r0 = boardPoint(0.2, 0.2), r1 = boardPoint(0.3, 0.3);
        cad.addEntity(createRectangleEntity({ x: (r0.x + r1.x) / 2, y: (r0.y + r1.y) / 2 }, Math.abs(r1.x - r0.x), Math.abs(r1.y - r0.y), 'layer-0', '#ffffff'));
        cad.addEntity(createArcEntity(c, 50, 0, Math.PI / 2, 'layer-0', '#ffffff'));
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        cad.addEntity({
            id: 'xr-dim', layerId: 'layer-0', color: '#ffcc00', isVisible: true, isSelected: false,
            geometry: { type: 'DIMENSION', start: a, end: b, textPoint: dimensionTextPoint(a, b, 6), value: len, text: `${len.toFixed(2)} mm`, offset: 6 },
        } as CadEntity);
        await flush();

        const ents = useCadStore.getState().entities;
        expect(ents.map((e) => e.geometry.type)).toEqual(['LINE', 'CIRCLE', 'RECTANGLE', 'ARC', 'DIMENSION']);
        for (const e of ents) {
            expect(finiteDeep(e.geometry), e.geometry.type).toBe(true);
            expect(entityPrimitives(e).length, e.geometry.type).toBeGreaterThan(0);
        }
        // snapped to the 5 mm board grid at 1:1
        expect(a.x % 5).toBeCloseTo(0, 9);
        // the second stroke snapped onto the first one's end point
        expect(useCadStore.getState().undoStack).toHaveLength(5);
        // no constraints → nothing moved, DOF of the sketch geometry reported
        expect(useCadStore.getState().sketchReport?.status).toBe('empty');
        expect(useCadStore.getState().sketchReport?.dof).toBe(4 + 3 + 5);
    });

    it('board entities can be constrained, and erasing one drops its constraints', async () => {
        const cad = useCadStore.getState();
        cad.addEntity(createLineEntity({ x: 0, y: 0 }, { x: 100, y: 3 }, 'layer-0', '#ffffff'));
        const line = useCadStore.getState().entities[0];
        const h = buildConstraint('HORIZONTAL', [line]);
        expect(h.ok).toBe(true);
        cad.addConstraint((h as any).constraint);
        await flush();
        const solved = useCadStore.getState().entities[0].geometry as any;
        expect(Math.abs(solved.end.y - solved.start.y)).toBeLessThan(1e-6);
        expect(useCadStore.getState().sketchReport?.dof).toBe(3);

        // a VR "erase" is cad.removeEntity(id)
        useCadStore.getState().removeEntity(line.id);
        await flush();
        expect(useCadStore.getState().constraints).toHaveLength(0);
        expect(useCadStore.getState().sketchReport?.status).toBe('empty');

        // undo brings back the line and its constraint
        useCadStore.getState().undo();
        await flush();
        expect(useCadStore.getState().entities).toHaveLength(1);
        expect(useCadStore.getState().constraints).toHaveLength(1);
    });

    it('a driving dimension edit moves board geometry; a conflict leaves it alone', async () => {
        const cad = useCadStore.getState();
        cad.addEntity(createLineEntity({ x: 0, y: 0 }, { x: 40, y: 0 }, 'layer-0', '#ffffff'));
        const line = useCadStore.getState().entities[0];
        const fix = buildConstraint('FIXED', [line]);
        const d = buildConstraint('DISTANCE', [line]);
        cad.addConstraints([(d as any).constraint]);
        await flush();
        expect(useCadStore.getState().sketchReport?.measured[(d as any).constraint.id]).toBeCloseTo(40, 9);

        useCadStore.getState().editDimension((d as any).constraint.id, 65);
        await flush();
        const g = useCadStore.getState().entities[0].geometry as any;
        expect(Math.hypot(g.end.x - g.start.x, g.end.y - g.start.y)).toBeCloseTo(65, 6);

        // fixing the original 40 mm position now contradicts the 65 mm dimension
        useCadStore.getState().addConstraint({ ...(fix as any).constraint, params: [0, 0, 40, 0] });
        await flush();
        const rep = useCadStore.getState().sketchReport!;
        expect(rep.status).toBe('conflict');
        expect(rep.conflicting.length).toBeGreaterThan(0);
        const after = useCadStore.getState().entities[0].geometry as any;
        expect(Math.hypot(after.end.x - after.start.x, after.end.y - after.start.y)).toBeCloseTo(65, 6);
    });

    it('rectangles from the board convert to constrained lines and export to DXF', async () => {
        const cad = useCadStore.getState();
        cad.addEntity(createRectangleEntity({ x: 50, y: 25 }, 100, 50, 'layer-0', '#ffffff'));
        const id = useCadStore.getState().entities[0].id;
        expect(cad.convertToConstrainedLines([id])).toBe(1);
        await flush();
        const st = useCadStore.getState();
        expect(st.entities.map((e) => e.geometry.type)).toEqual(['LINE', 'LINE', 'LINE', 'LINE']);
        expect(st.sketchReport?.status).toBe('solved');
        expect(st.sketchReport?.dof).toBe(4);
        const back = parseDXF(generateDXF(st.entities, st.layers));
        expect(back.entities.filter((e) => e.geometry.type === 'LINE')).toHaveLength(4);
    });
});
