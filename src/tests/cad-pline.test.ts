/**
 * 2D AluCAD — PLINE (line + arc segments), PEDIT, bulge geometry, DXF round trip,
 * zoom extents with annotations, and Enter / right-click ending the centre-line commands.
 * Regression tests for src/cad/kernel/polylineArcs.ts, commands/tools/PolylineTool.ts,
 * commands/tools/PeditTool.ts.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { CadEntity, PolylineGeometry, Point } from '../cad/kernel/types';
import { createArcEntity, createLineEntity, createPolylineEntity } from '../cad/kernel/types';
import {
    bulgeFromAngle, bulgeFromTangent, bulgeFromThreePoints, bulgeToArc, flattenPolyline,
    joinIntoPolyline, polylineSegmentList, segmentEndTangent, segmentMidpoint,
} from '../cad/kernel/polylineArcs';
import { PolylineDraft, parsePointInput } from '../cad/commands/tools/PolylineTool';
import { nearestSegmentIndex, peditOps } from '../cad/commands/tools/PeditTool';
import { commandProcessor } from '../cad/commands/CommandProcessor';
import { useCadStore } from '../cad/store/cadStore';
import { generateDXF } from '../cad/dxf/DxfGenerator';
import { parseDXF } from '../cad/dxf/DxfParser';
import { geometryPrimitives, primitiveBounds } from '../cad/kernel/primitives';
import { collectSnapCandidates, nearestPointOnEntity } from '../cad/geometry/SnapEngine';
import { Transformer } from '../cad/kernel/Transformer';
import { explodeEntity } from '../cad/kernel/explode';

const P = (x: number, y: number): Point => ({ x, y });
const near = (p: Point, x: number, y: number, d = 9) => { expect(p.x).toBeCloseTo(x, d); expect(p.y).toBeCloseTo(y, d); };
const flush = () => new Promise((r) => setTimeout(r, 0));
const plines = () => useCadStore.getState().entities.filter((e) => e.geometry.type === 'POLYLINE');

describe('bulge geometry (DXF code 42: bulge = tan(θ/4), + = CCW)', () => {
    it('a bulge of 1 is a CCW half circle on the right of the chord', () => {
        const arc = bulgeToArc(P(0, 0), P(10, 0), 1)!;
        near(arc.center, 5, 0);
        expect(arc.radius).toBeCloseTo(5, 12);
        expect(arc.sweep).toBeCloseTo(Math.PI, 12);
        // CCW from (0,0) to (10,0) about (5,0) passes below the chord
        near(segmentMidpoint({ a: P(0, 0), b: P(10, 0), bulge: 1, arc }), 5, -5);
    });

    it('tangent continuation: an arc leaving east and ending north-east is a CCW quarter circle', () => {
        const b = bulgeFromTangent(P(0, 0), P(1, 0), P(10, 10));
        expect(b).toBeCloseTo(Math.tan(Math.PI / 8), 12);
        const arc = bulgeToArc(P(0, 0), P(10, 10), b)!;
        near(arc.center, 0, 10);
        expect(arc.radius).toBeCloseTo(10, 12);
        // leaving (10,10) the arc runs north (tangent continuity for the next segment)
        near(segmentEndTangent({ a: P(0, 0), b: P(10, 10), bulge: b, arc }), 0, 1);
        // turning right gives a clockwise (negative) bulge
        expect(bulgeFromTangent(P(0, 0), P(1, 0), P(10, -10))).toBeCloseTo(-Math.tan(Math.PI / 8), 12);
    });

    it('three-point arcs: the arc passes through the middle point', () => {
        const m = P(5 + 5 * Math.cos(-Math.PI / 3), 5 * Math.sin(-Math.PI / 3)); // on the circle (5,0) r5, below
        const b = bulgeFromThreePoints(P(0, 0), m, P(10, 0));
        expect(b).toBeCloseTo(1, 12);
        expect(bulgeFromThreePoints(P(0, 0), P(5, 0), P(10, 0))).toBe(0);
        expect(bulgeFromAngle(Math.PI / 2)).toBeCloseTo(Math.tan(Math.PI / 8), 12);
    });

    it('flattened arc points lie on the circle', () => {
        const g: PolylineGeometry = { type: 'POLYLINE', vertices: [P(0, 0), P(10, 0)], closed: false, bulges: [1] };
        const pts = flattenPolyline(g, 0.01);
        expect(pts.length).toBeGreaterThan(10);
        for (const p of pts) expect(Math.hypot(p.x - 5, p.y)).toBeCloseTo(5, 9);
    });
});

describe('PLINE draft (line / arc segments, close, undo, width)', () => {
    it('line, line, then a tangent arc; close in arc mode adds an arc closing segment', () => {
        const d = new PolylineDraft();
        d.add(P(0, 0));
        d.add(P(100, 0));
        d.mode = 'ARC';
        d.add(P(100, 50)); // leaves east, ends north: CCW half circle
        expect(d.bulges).toHaveLength(2);
        expect(d.bulges[0]).toBe(0);
        expect(d.bulges[1]).toBeCloseTo(1, 12);
        expect(d.canClose()).toBe(true);
        const g = d.geometry(true);
        expect(g.closed).toBe(true);
        expect(g.bulges).toHaveLength(3);
        // closing arc leaves (100,50) heading west, tangent to the half circle
        const segs = polylineSegmentList(g);
        expect(segs[2].arc).toBeDefined();
        const t = segmentEndTangent(segs[1]);
        near(t, -1, 0);
    });

    it('line mode needs two segments to close; undo removes the last segment and its bulge', () => {
        const d = new PolylineDraft();
        d.add(P(0, 0));
        d.add(P(10, 0));
        expect(d.canClose()).toBe(false);
        d.mode = 'ARC';
        d.add(P(20, 10));
        expect(d.bulges).toHaveLength(2);
        expect(d.undo()).toBe(true);
        expect(d.vertices).toHaveLength(2);
        expect(d.bulges).toHaveLength(1);
        expect(d.add(P(10, 0))).toBe(false); // zero length is ignored
    });

    it('a fixed included angle and a three-point arc override the tangent', () => {
        const d = new PolylineDraft();
        d.add(P(0, 0));
        d.mode = 'ARC';
        d.arcAngle = -Math.PI / 2;
        d.add(P(10, 0));
        expect(d.bulges[0]).toBeCloseTo(-Math.tan(Math.PI / 8), 12);
        d.arcThrough = P(15, 5);
        d.add(P(20, 0));
        expect(d.bulges[1]).toBeCloseTo(-1, 12); // (10,0)→(15,5)→(20,0): clockwise half circle
        d.width = 2;
        expect(d.geometry(false).width).toBe(2);
    });

    it('parses x,y | @dx,dy | @dist<angle (Y up, CCW degrees)', () => {
        near(parsePointInput('5,6', P(1, 1))!, 5, 6);
        near(parsePointInput('@5,6', P(1, 1))!, 6, 7);
        near(parsePointInput('@10<90', P(1, 1))!, 1, 11);
        expect(parsePointInput('abc', P(0, 0))).toBeNull();
    });
});

describe('PLINE command (command line, Enter / C / U, ORTHO)', () => {
    beforeEach(() => {
        useCadStore.getState().clearEntities();
        useCadStore.setState({ orthoEnabled: false, polarTrackingEnabled: false });
        commandProcessor.setActiveCommand(null);
    });

    it('PLINE is a real polyline tool: typed points, A, C give one closed polyline with an arc', async () => {
        commandProcessor.handleValueInput('PLINE');
        expect(commandProcessor.getActiveCommand()?.id).toBe('PLINE');
        for (const v of ['0,0', '100,0', 'A', '100,50', 'L', '0,50']) commandProcessor.handleValueInput(v);
        expect(commandProcessor.commandToSwitchTo('C')).toBeNull();
        commandProcessor.handleValueInput('C');
        await flush();
        const [pl] = plines();
        expect(pl).toBeDefined();
        const g = pl.geometry as PolylineGeometry;
        expect(g.closed).toBe(true);
        expect(g.vertices).toHaveLength(4);
        expect(g.bulges?.[1]).toBeCloseTo(1, 12);
        expect(g.bulges?.filter((b) => b !== 0)).toHaveLength(1); // closing segment is a line
        expect(useCadStore.getState().activeCommand).toBeNull();
    });

    it('U removes the last segment, W sets the width, Enter / right-click finishes open', async () => {
        commandProcessor.startCommand('PL');
        for (const v of ['0,0', '10,0', '20,0', 'U', 'W', '1.5', '10,10']) commandProcessor.handleValueInput(v);
        commandProcessor.handleValueInput('ENTER'); // what the canvas sends on right-click
        await flush();
        const g = plines()[0].geometry as PolylineGeometry;
        expect(g.closed).toBe(false);
        expect(g.vertices.map((p) => [p.x, p.y])).toEqual([[0, 0], [10, 0], [10, 10]]);
        expect(g.width).toBe(1.5);
    });

    it('ORTHO constrains picked points like LINE', async () => {
        useCadStore.setState({ orthoEnabled: true });
        commandProcessor.startCommand('PLINE');
        commandProcessor.handlePointInput(P(0, 0));
        commandProcessor.handleMouseMove(P(50, 3));
        commandProcessor.handlePointInput(P(50, 3));
        commandProcessor.getActiveCommand()!.onKeyInput('Enter');
        await flush();
        const g = plines()[0].geometry as PolylineGeometry;
        near(g.vertices[1], 50, 0);
    });

    it('Esc keeps the segments drawn so far (AutoCAD)', async () => {
        commandProcessor.startCommand('PLINE');
        for (const v of ['0,0', '10,0', '10,10']) commandProcessor.handleValueInput(v);
        commandProcessor.handleCancel();
        await flush();
        expect(plines()).toHaveLength(1);
    });
});

describe('PEDIT', () => {
    const square = (): PolylineGeometry => ({ type: 'POLYLINE', vertices: [P(0, 0), P(10, 0), P(10, 10), P(0, 10)], closed: false });

    it('close / open / decurve / arc segment / width', () => {
        const closed = peditOps.close(square())!;
        expect(closed.closed).toBe(true);
        const arc = peditOps.arcSegment(closed, 3, P(-5, 5))!; // closing segment (0,10)→(0,0) bulges left
        expect(arc.bulges).toHaveLength(4);
        expect(arc.bulges![3]).toBeCloseTo(1, 12);
        const open = peditOps.open(arc)!;
        expect(open.closed).toBe(false);
        expect(open.bulges).toBeUndefined(); // only the closing segment was curved
        expect(peditOps.decurve(arc)!.bulges).toBeUndefined();
        expect(peditOps.width(square(), 2).width).toBe(2);
        expect(peditOps.close(closed)).toBeNull();
        expect(nearestSegmentIndex(arc, P(-4.9, 5))).toBe(3);
    });

    it('join keeps arcs exact as bulges and closes the loop', () => {
        const ents: CadEntity[] = [
            createLineEntity(P(0, 0), P(10, 0), 'layer-0', '#ffffff'),
            createArcEntity(P(10, 5), 5, -Math.PI / 2, Math.PI / 2, 'layer-0', '#ffffff'),
            createLineEntity(P(0, 10), P(10, 10), 'layer-0', '#ffffff'),
            createLineEntity(P(0, 10), P(0, 0), 'layer-0', '#ffffff'),
        ];
        const res = joinIntoPolyline(ents)!;
        expect(res.usedIds).toHaveLength(4);
        const g = res.entity.geometry as PolylineGeometry;
        expect(g.closed).toBe(true);
        expect(g.vertices).toHaveLength(4);
        expect(g.bulges?.filter((b) => Math.abs(b) > 0)).toHaveLength(1);
        expect(Math.abs(g.bulges!.find((b) => b)!)).toBeCloseTo(1, 12);
    });

    it('PEDIT command: pick a line, J joins its neighbours, C closes', async () => {
        const store = useCadStore.getState();
        store.clearEntities();
        commandProcessor.setActiveCommand(null);
        const a = createLineEntity(P(0, 0), P(10, 0), 'layer-0', '#ffffff');
        store.addEntity(a);
        store.addEntity(createLineEntity(P(10, 0), P(10, 10), 'layer-0', '#ffffff'));
        store.addEntity(createLineEntity(P(10, 10), P(0, 10), 'layer-0', '#ffffff'));
        commandProcessor.startCommand('PEDIT');
        commandProcessor.handlePointInput(P(5, 0));
        commandProcessor.handleValueInput('J');
        commandProcessor.handleValueInput('C');
        commandProcessor.handleValueInput('X');
        await flush();
        const ents = useCadStore.getState().entities;
        expect(ents).toHaveLength(1);
        const g = ents[0].geometry as PolylineGeometry;
        expect(g.type).toBe('POLYLINE');
        expect(g.vertices).toHaveLength(4);
        expect(g.closed).toBe(true);
    });
});

describe('arc segments everywhere else', () => {
    const slot = (): CadEntity => {
        const e = createPolylineEntity([P(0, 0), P(20, 0), P(20, 10), P(0, 10)], true, 'layer-0', '#ffffff');
        (e.geometry as PolylineGeometry).bulges = [0, 1, 0, 1];
        return e;
    };

    it('snaps: MID of an arc segment is on the arc, CEN is its centre, NEA follows the arc', () => {
        const e = slot();
        const snaps = collectSnapCandidates(P(25, 5), [e], ['MID', 'CEN', 'NEA'], 1);
        expect(snaps.some((s) => s.mode === 'MID' && Math.abs(s.point.x - 25) < 1e-9 && Math.abs(s.point.y - 5) < 1e-9)).toBe(true);
        expect(snaps.some((s) => s.mode === 'CEN' && Math.abs(s.point.x - 20) < 1e-9 && Math.abs(s.point.y - 5) < 1e-9)).toBe(true);
        near(nearestPointOnEntity(e, P(30, 5))!, 25, 5);
    });

    it('bounds include the arc bulge; mirror flips bulges; explode gives true arcs', () => {
        const e = slot();
        const b = primitiveBounds(geometryPrimitives(e.geometry))!;
        expect(b.maxX).toBeCloseTo(25, 6);
        expect(b.minX).toBeCloseTo(-5, 6);
        const m = Transformer.mirror(e, P(0, 0), P(0, 1));
        expect((m.geometry as PolylineGeometry).bulges).toEqual([-0, -1, -0, -1]);
        const parts = explodeEntity(e)!.entities;
        expect(parts.filter((p) => p.geometry.type === 'ARC')).toHaveLength(2);
        expect(parts.filter((p) => p.geometry.type === 'LINE')).toHaveLength(2);
    });

    it('DXF round trip (R2000 and R12) keeps vertices, bulges and width', () => {
        const e = slot();
        (e.geometry as PolylineGeometry).width = 0.7;
        for (const version of ['AC1015', 'AC1009'] as const) {
            const text = generateDXF([e], [], { version });
            const back = parseDXF(text).entities.filter((x) => x.geometry.type === 'POLYLINE');
            expect(back).toHaveLength(1);
            const g = back[0].geometry as PolylineGeometry;
            expect(g.closed).toBe(true);
            expect(g.vertices.map((p) => [p.x, p.y])).toEqual([[0, 0], [20, 0], [20, 10], [0, 10]]);
            expect(g.bulges?.map((x) => Math.round(x * 1e9) / 1e9)).toEqual([0, 1, 0, 1]);
            if (version === 'AC1015') expect(g.width).toBeCloseTo(0.7, 9);
        }
    });
});

describe('zoom extents and centre-line ending', () => {
    beforeEach(() => {
        useCadStore.getState().clearEntities();
        commandProcessor.setActiveCommand(null);
    });

    it('zoom extents frames dimension text that sits outside the part', () => {
        const store = useCadStore.getState();
        store.addEntity(createLineEntity(P(0, 0), P(100, 0), 'layer-0', '#ffffff'));
        const dim: CadEntity = {
            id: 'dim1', layerId: 'layer-0', color: '#ffffff', isVisible: true, isSelected: false,
            geometry: { type: 'DIMENSION', start: P(0, 0), end: P(100, 0), textPoint: P(50, 60), value: 100, offset: 60 },
        };
        store.addEntity(dim);
        useCadStore.setState({ viewport: { ...useCadStore.getState().viewport, width: 1000, height: 800 } });
        store.zoomExtents();
        const vp = useCadStore.getState().viewport;
        const b = primitiveBounds(geometryPrimitives(dim.geometry))!;
        const halfW = vp.width / 2 / vp.zoom, halfH = vp.height / 2 / vp.zoom;
        expect(b.maxY).toBeGreaterThan(55);
        expect(vp.center.y + halfH).toBeGreaterThanOrEqual(b.maxY);
        expect(vp.center.y - halfH).toBeLessThanOrEqual(0);
        expect(vp.center.x - halfW).toBeLessThanOrEqual(Math.min(0, b.minX));
    });

    it('a single horizontal line no longer resets the view to the origin', () => {
        useCadStore.getState().addEntity(createLineEntity(P(1000, 500), P(1100, 500), 'layer-0', '#ffffff'));
        useCadStore.getState().zoomExtents();
        near(useCadStore.getState().viewport.center, 1050, 500);
    });

    it('right-click (ENTER) and Enter end the centre-line commands', async () => {
        for (const id of ['CENTERMARK', 'CENTERLINE', 'CENTER_BETWEEN']) {
            commandProcessor.startCommand(id);
            expect(useCadStore.getState().activeCommand).toBe(id);
            commandProcessor.handleValueInput('ENTER');
            await flush();
            expect(useCadStore.getState().activeCommand).toBeNull();
            expect(commandProcessor.getActiveCommand()).toBeNull();
        }
        commandProcessor.startCommand('CENTERLINE');
        commandProcessor.getActiveCommand()!.onKeyInput('Enter');
        await flush();
        expect(commandProcessor.getActiveCommand()).toBeNull();
    });
});
