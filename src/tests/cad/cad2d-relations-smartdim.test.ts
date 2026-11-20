/**
 * 2D CAD (/cad-editor/): Collinear, Smart Dimension cases, auto-conversion of rectangles /
 * polygons when a relation is applied, reference dimension on over-constraint, deleting a
 * relation picked on the canvas.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { useCadStore } from '../../cad/store/cadStore';
import { solverWrapper } from '../../cad/constraints/SolverWrapper';
import { buildSmartDimension } from '../../cad/constraints/constraintBuilder';
import { applyToSelection, validRelationTypes } from '../../cad/constraints/applyToSelection';
import { constraintError, solveSketch } from '../../cad/constraints/sketchSolver';
import { createCircleEntity, createLineEntity, createRectangleEntity, type CadEntity } from '../../cad/kernel/types';
import { loadGcs } from './planegcsNode';

const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const line = (id: string, x1: number, y1: number, x2: number, y2: number) => createLineEntity({ x: x1, y: y1 }, { x: x2, y: y2 }, 'layer-0', '#fff', id);
const circle = (id: string, x: number, y: number, r: number) => createCircleEntity({ x, y }, r, 'layer-0', '#fff', id);

beforeAll(async () => { solverWrapper.attach(await loadGcs()); });
beforeEach(() => {
    useCadStore.setState({ entities: [], constraints: [], selectedIds: [], selectedConstraintIds: [], undoStack: [], redoStack: [], sketchReport: null });
});
const select = (...ids: string[]) => useCadStore.setState({ selectedIds: ids });

describe('Collinear', () => {
    it('solves two lines onto one carrier', async () => {
        const ents = [line('a', 0, 0, 10, 0.5), line('b', 15, 2, 25, 3)];
        const r = solveSketch(await loadGcs(), ents, [{ id: 'c', type: 'COLLINEAR', entityIds: ['a', 'b'], active: true }]);
        expect(r.report.status).toBe('solved');
        const by = new Map(r.entities.map((e) => [e.id, e]));
        expect(constraintError({ id: 'c', type: 'COLLINEAR', entityIds: ['a', 'b'], active: true }, by)!).toBeLessThan(1e-6);
    });
});

describe('Smart Dimension (2D)', () => {
    it('line → length, circle → Ø, two parallel lines → distance, non-parallel → angle, point+line, two circles', () => {
        expect(buildSmartDimension([line('l', 0, 0, 30, 40)])).toMatchObject({ ok: true, constraint: { type: 'DISTANCE', value: 50 } });
        expect(buildSmartDimension([circle('c', 0, 0, 5)])).toMatchObject({ ok: true, constraint: { type: 'DIAMETER', value: 10 } });
        const par = buildSmartDimension([line('a', 0, 0, 100, 0), line('b', 0, 30, 100, 30)]);
        expect(par).toMatchObject({ ok: true, constraint: { type: 'DISTANCE', value: 30 } });
        expect(par.ok && par.extra?.[0]).toMatchObject({ type: 'PARALLEL' });
        const ang = buildSmartDimension([line('a', 0, 0, 10, 0), line('b', 0, 0, 10, 10)]);
        expect(ang.ok && ang.constraint.type).toBe('ANGLE');
        expect(ang.ok && ang.constraint.value).toBeCloseTo(45, 6);
        expect(buildSmartDimension([circle('c', 40, 25, 3), line('l', 0, 0, 100, 0)])).toMatchObject({ ok: true, constraint: { type: 'DISTANCE', value: 25 } });
        expect(buildSmartDimension([circle('c', 0, 0, 3), circle('d', 30, 40, 3)])).toMatchObject({ ok: true, constraint: { type: 'DISTANCE', value: 50 } });
    });

    it('line-to-line distance drives the geometry when edited', async () => {
        useCadStore.setState({ entities: [line('a', 0, 0, 100, 0), line('b', 0, 30, 100, 30)] });
        select('a', 'b');
        expect(applyToSelection('SMART_DIMENSION').ok).toBe(true);
        await flush();
        const d = useCadStore.getState().constraints.find((c) => c.type === 'DISTANCE')!;
        useCadStore.getState().editDimension(d.id, 45);
        await flush();
        const by = new Map(useCadStore.getState().entities.map((e) => [e.id, e]));
        expect(constraintError({ ...d, value: 45 }, by)!).toBeLessThan(1e-6);
        expect(useCadStore.getState().sketchReport?.status).toBe('solved');
    });

    it('a dimension that over-constrains is added as a reference dimension', async () => {
        useCadStore.setState({ entities: [line('a', 0, 0, 100, 0)] });
        select('a');
        applyToSelection('HORIZONTAL');
        applyToSelection('SMART_DIMENSION');
        await flush();
        const out = applyToSelection('SMART_DIMENSION');
        expect(out.reference).toBe(true);
        await flush();
        const dims = useCadStore.getState().constraints.filter((c) => c.type === 'DISTANCE');
        expect(dims.map((c) => c.driving !== false)).toEqual([true, false]);
        expect(useCadStore.getState().sketchReport?.status).toBe('solved');
    });
});

describe('relations from the selection', () => {
    it('the popup lists only valid relations', () => {
        const sel: CadEntity[] = [line('a', 0, 0, 10, 0), line('b', 0, 5, 10, 6)];
        const v = validRelationTypes(sel, []);
        expect(v).toEqual(expect.arrayContaining(['PARALLEL', 'PERPENDICULAR', 'COLLINEAR', 'EQUAL_LENGTH']));
        expect(v).not.toContain('CONCENTRIC');
        expect(validRelationTypes([circle('c', 0, 0, 1), circle('d', 3, 0, 2)], [])).toEqual(expect.arrayContaining(['CONCENTRIC', 'EQUAL_LENGTH', 'TANGENT']));
    });

    it('a rectangle in the selection is converted to constrained lines automatically', async () => {
        const rect = createRectangleEntity({ x: 50, y: 25 }, 100, 50, 'layer-0', '#fff');
        useCadStore.setState({ entities: [rect] });
        select(rect.id);
        const out = applyToSelection('EQUAL_LENGTH');
        expect(out.ok).toBe(false);
        expect(out.message).toMatch(/Converted/);
        await flush();
        const st = useCadStore.getState();
        expect(st.entities.map((e) => e.geometry.type)).toEqual(['LINE', 'LINE', 'LINE', 'LINE']);
        expect(st.sketchReport?.dof).toBe(4);
        // now relate two edges: bottom = right → square
        select(st.entities[0].id, st.entities[1].id);
        expect(applyToSelection('EQUAL_LENGTH').ok).toBe(true);
        await flush();
        expect(useCadStore.getState().sketchReport?.dof).toBe(3);
    });

    it('a polygon converts to equal-sided lines', async () => {
        const poly: CadEntity = { id: 'poly', layerId: 'layer-0', color: '#fff', isVisible: true, isSelected: true, geometry: { type: 'HEXAGON', center: { x: 0, y: 0 }, radius: 50, sides: 10 } as never };
        useCadStore.setState({ entities: [poly], selectedIds: ['poly'] });
        applyToSelection('PARALLEL');
        await flush();
        const st = useCadStore.getState();
        expect(st.entities).toHaveLength(10);
        expect(st.constraints.filter((c) => c.type === 'EQUAL_LENGTH')).toHaveLength(9);
        expect(st.sketchReport?.status).toBe('solved');
    });

    it('a relation picked on the canvas is deleted with Delete (deleteSelected)', async () => {
        useCadStore.setState({ entities: [line('a', 0, 0, 10, 1)] });
        select('a');
        applyToSelection('HORIZONTAL');
        await flush();
        const id = useCadStore.getState().constraints[0].id;
        useCadStore.setState({ selectedIds: [] });
        useCadStore.getState().selectConstraint(id);
        useCadStore.getState().deleteSelected();
        await flush();
        expect(useCadStore.getState().constraints).toHaveLength(0);
        expect(useCadStore.getState().entities).toHaveLength(1);
    });
});
