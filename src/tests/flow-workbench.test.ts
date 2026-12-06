import { describe, it, expect } from 'vitest';
import { NODE_REGISTRY, getSchema } from '@/flow/nodes/Registry';
import { FlowEngine } from '@/flow/engine/ExecutionEngine';
import { explainPortConnection, findCompatibleNodes, converterFor, portColor } from '@/flow/core/portCompat';
import { linspace, runSweep, goalSeek, monotonicity } from '@/flow/core/whatIf';
import { serializeGraph, parseGraph, encodeShareHash, decodeShareHash, readShareHash } from '@/flow/core/graphSerialization';
import { autoLayout, alignNodes } from '@/flow/core/layout';
import { createHistory, pushHistory, undoHistory, redoHistory } from '@/flow/core/history';
import { evaluateCheck, keyOutputPort, edgeTone, buildFlowReport, finalizeFlowReport, downstreamOf } from '@/flow/core/nodeInsight';
import { computeBoltAssembly } from '@/lib/fastener/sharedEngine';
import { din743Check } from '@/modules/mechanical/ShaftDesign/din743';
import { analyzeBearingLife } from '@/lib/mechanical/bearingLifeEngine';
import { findBearing } from '@/data/skfBearings';
import { calculateFitFromString } from '@/lib/engine/iso286';
import { calculateHelicalSpring } from '@/data/mechanical/springStandards';
import { FLOW_STARTER_TEMPLATES } from '@/flow/templates/starterChains';

const run = (id: string, inputs: Record<string, unknown> = {}) => {
    const s = getSchema(id)!;
    const full: Record<string, unknown> = {};
    s.inputs.forEach((p) => { if (p.defaultValue !== undefined) full[p.id] = p.defaultValue; });
    Object.assign(full, inputs);
    const v = s.validate(full);
    expect(v.errors).toEqual([]);
    return s.compute(full) as Record<string, any>;
};

describe('engine wrapper nodes match their engines', () => {
    it('VDI 2230 node = computeBoltAssembly (M12 8.8, μ 0.12, ν 0.9)', () => {
        const out = run('mech-vdi2230-preload');
        const ref = computeBoltAssembly({ threadStandard: 'Metric Coarse', size: 'M12', grade: '8.8', muThread: 0.12, muHead: 0.12, yieldUtilization: 90, useProofStress: false, alphaA: 1.6, clampedMaterialId: 'steel_s235' });
        expect(out.MA).toBeCloseTo(ref.MA, 3);
        expect(out.FM_max).toBeCloseTo(ref.Fm_max * 1000, 0);
        expect(out.sigma_red).toBeCloseTo(ref.sigmaEq, 2);
        expect(out.Rp02).toBe(ref.Sy);
        // plausibility: M12 8.8 at μ=0.12 tightens around 80–100 N·m (VDI 2230 Table A1 ≈ 93 N·m at ν=0.9)
        expect(out.MA).toBeGreaterThan(70);
        expect(out.MA).toBeLessThan(110);
    });

    it('DIN 743 node = din743Check with nominal stresses', () => {
        const out = run('mech-din743-shaft', { Mb: 120, T: 200, d: 35, notch: 'shoulder', D_d: 45 / 35, r_notch: 1.6 });
        const sb = (32 * 120e3) / (Math.PI * 35 ** 3);
        const tt = (16 * 200e3) / (Math.PI * 35 ** 3);
        const ref = din743Check({ sigmaB: sb, tau: tt, d: 35, notch: { kind: 'shoulder', D: 45, d: 35, r: 1.6 }, Rz: 6.3, torsionAlt: 0 }, { Rm: 700, Re: 490, steelClass: 'quenched-tempered' });
        expect(out.sigma_b).toBeCloseTo(sb, 3);
        expect(out.S_D).toBeCloseTo(ref.SD, 4);
        expect(out.S_F).toBeCloseTo(ref.SF, 4);
    });

    it('ISO 281 node = analyzeBearingLife (6206, kN conversion explicit)', () => {
        const out = run('mech-iso281-bearing', { code: '6206', Fr: 2000, Fa: 0, rpm: 1450 });
        const b = findBearing('6206')!;
        const ref = analyzeBearingLife({ bearing: b, fr: 2, fa: 0, rpm: 1450, reliability: 90, contamination: 0.55 });
        expect(out.L10h).toBeCloseTo(ref.L10h, 0);
        expect(out.P).toBeCloseTo(ref.P * 1000, 3);
        // L10h = (C/P)^3·10⁶/(60 n)
        expect(out.L10h).toBeCloseTo(((b.C / 2) ** 3 * 1e6) / (60 * 1450), 0);
    });

    it('ISO 286 node = calculateFitFromString (40 H7/g6 is clearance)', () => {
        const out = run('mech-iso286-fit', { nominal: 40, fit: 'H7/g6' });
        const ref = calculateFitFromString(40, 'H7/g6');
        expect(out.fit_type).toBe('Clearance');
        expect(out.max_clearance).toBe(ref.maxClearance);
        // ISO 286-2: Ø40 H7 = +25/0 µm, g6 = −9/−25 µm → Smax 50 µm, Smin 9 µm
        expect(out.max_clearance).toBeCloseTo(0.05, 6);
        expect(out.min_clearance).toBeCloseTo(0.009, 6);
    });

    it('EN 13906 node = calculateHelicalSpring', () => {
        const out = run('mech-en13906-spring');
        const ref = calculateHelicalSpring({ springKind: 'compression', wireDiameter: 2, meanDiameter: 16, freeLength: 50, activeCoils: 8, endType: 'squared_ground', appliedForce1: 20, appliedForce2: 60, materialId: 'en10270-1-dh' });
        expect(out.R).toBeCloseTo(ref.R, 4);
        expect(out.SF_static).toBeCloseTo(ref.SF_static, 4);
    });

    it('shaft reactions: symmetric gear splits loads equally', () => {
        const out = run('mech-shaft-reactions', { Ft: 2000, Fr: 0, Fa: 0, a: 60, L: 120 });
        expect(out.R_A).toBeCloseTo(1000, 6);
        expect(out.R_B).toBeCloseTo(1000, 6);
        expect(out.M_gear).toBeCloseTo(60, 6); // 1000 N · 60 mm = 60 N·m
    });

    it('validation names the port', () => {
        const s = getSchema('mech-iso281-bearing')!;
        const v = s.validate({ code: 'XYZ', Fr: 1, rpm: 1 });
        expect(v.errors[0]).toMatch(/Port 'code'/);
    });

    it('every new node is deterministic with tier + source', () => {
        for (const id of ['mech-vdi2230-preload', 'mech-din743-shaft', 'mech-iso281-bearing', 'mech-iso286-fit', 'mech-en13906-spring', 'mech-shaft-reactions', 'val-sf-check', 'val-utilisation', 'conv-rpm-to-rad-s']) {
            const s = getSchema(id)!;
            expect(s.deterministic).toBe(true);
            expect(s.tier).toBeTruthy();
            expect(s.source).toBeTruthy();
            for (const p of [...s.inputs, ...s.outputs]) {
                if (p.id === 'report_payload') continue;
                expect(p.type).not.toBe('number');
            }
        }
    });
});

describe('port compatibility', () => {
    const p = (id: string, type: any) => ({ id, label: id, type });
    it('exact match passes, mismatches explain units', () => {
        expect(explainPortConnection(p('T', 'torque_nm'), p('T2', 'torque_nm')).ok).toBe(true);
        const v = explainPortConnection(p('T', 'torque_nm'), p('s', 'stress_mpa'));
        expect(v.ok).toBe(false);
        expect(v.code).toBe('unit-mismatch');
        expect(v.reason).toMatch(/N·m/);
        expect(v.reason).toMatch(/MPa/);
    });
    it('same unit, different meaning suggests converter', () => {
        const v = explainPortConnection(p('L', 'length_mm'), p('d', 'diameter_mm'));
        expect(v.code).toBe('semantic-mismatch');
        expect(v.converter).toBe('conv-length-to-diameter');
        expect(getSchema(v.converter!)).toBeTruthy();
        expect(converterFor('torque_nm', 'stress_mpa')).toBeUndefined();
    });
    it('compatible node search', () => {
        const fromTorque = findCompatibleNodes('torque_nm', 'from-output', NODE_REGISTRY.values());
        expect(fromTorque.some((m) => m.schema.id === 'mech-din743-shaft')).toBe(true);
        expect(fromTorque.every((m) => m.port.type === 'torque_nm')).toBe(true);
        const intoSf = findCompatibleNodes('safety_factor', 'from-input', NODE_REGISTRY.values());
        expect(intoSf.some((m) => m.schema.id === 'val-safety-factor')).toBe(true);
    });
    it('port colours are token based', () => {
        expect(portColor('torque_nm')).toMatch(/var\(--/);
        expect(portColor('torque_nm')).not.toMatch(/#/);
    });
});

const chain = () => {
    const nodes = [
        { id: 'T', type: 'engineering', data: { schemaId: 'input-constant-torque', value: 200 } },
        { id: 'S', type: 'engineering', data: { schemaId: 'mech-din743-shaft' } },
    ];
    const edges = [{ id: 'e1', source: 'T', target: 'S', sourceHandle: 'value', targetHandle: 'T' }];
    return { nodes, edges };
};

describe('what-if', () => {
    it('linspace', () => {
        expect(linspace(0, 10, 3)).toEqual([0, 5, 10]);
    });
    it('sweep of shaft diameter raises S_D monotonically', () => {
        const { nodes, edges } = chain();
        const res = runSweep(nodes, edges, NODE_REGISTRY, { nodeId: 'S', portId: 'd' }, { nodeId: 'S', portId: 'S_D' }, linspace(25, 50, 6));
        expect(res.validCount).toBe(6);
        expect(monotonicity(res.points)).toBe('increasing');
    });
    it('refuses to sweep a wired input', () => {
        const { nodes, edges } = chain();
        const res = runSweep(nodes, edges, NODE_REGISTRY, { nodeId: 'S', portId: 'T' }, { nodeId: 'S', portId: 'S_D' }, [1, 2]);
        expect(res.validCount).toBe(0);
        expect(res.points[0].error).toMatch(/wired/);
    });
    it('goal seek finds d for S_D = 2 and verifies with a forward run', () => {
        const { nodes, edges } = chain();
        const g = goalSeek(nodes, edges, NODE_REGISTRY, { nodeId: 'S', portId: 'd' }, { nodeId: 'S', portId: 'S_D' }, 2, 20, 60, 1e-5);
        expect(g.ok).toBe(true);
        const patched = nodes.map((n) => (n.id === 'S' ? { ...n, data: { ...n.data, d: g.x } } : n));
        const r = new FlowEngine(patched, edges, NODE_REGISTRY).execute({ full: true });
        expect(r.nodeResults.get('S').S_D).toBeCloseTo(2, 2);
    });
    it('goal seek reports out-of-range targets', () => {
        const { nodes, edges } = chain();
        const g = goalSeek(nodes, edges, NODE_REGISTRY, { nodeId: 'S', portId: 'd' }, { nodeId: 'S', portId: 'S_D' }, 1000, 20, 60);
        expect(g.ok).toBe(false);
        expect(g.reason).toMatch(/outside/);
    });
});

describe('serialisation', () => {
    const nodes = [
        { id: 'a', type: 'engineering', position: { x: 1.234, y: 2 }, data: { schemaId: 'input-constant-torque', value: 50, outputs: { value: 50 }, executionStatus: 'computed' }, selected: true },
        { id: 'b', type: 'engineering', position: { x: 300, y: 0 }, data: { schemaId: 'mech-din743-shaft', d: 40 } },
    ];
    const edges = [{ id: 'e', source: 'a', target: 'b', sourceHandle: 'value', targetHandle: 'T' }, { id: 'x', source: 'a', target: 'ghost' }];

    it('round trip strips runtime and drops dangling edges', () => {
        const file = serializeGraph(nodes, edges, 'Test');
        expect(file.nodes[0].data.outputs).toBeUndefined();
        expect(file.nodes[0].data.executionStatus).toBeUndefined();
        const parsed = parseGraph(JSON.stringify(file));
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.file.nodes.map((n) => n.data)).toEqual(file.nodes.map((n) => n.data));
        expect(parsed.file.edges).toHaveLength(1);
        expect(parsed.file.name).toBe('Test');
    });
    it('accepts legacy v1 export', () => {
        const parsed = parseGraph({ version: '1.0.0', exportedAt: 5, nodes, edges: [] });
        expect(parsed.ok).toBe(true);
    });
    it('rejects garbage', () => {
        expect(parseGraph('nope').ok).toBe(false);
        expect(parseGraph({ nodes: [{ id: 'a' }, { id: 'a' }] }).ok).toBe(false);
    });
    it('share hash round trip', () => {
        const file = serializeGraph(nodes, edges, 'Share');
        const payload = encodeShareHash(file)!;
        expect(payload).toMatch(/^[A-Za-z0-9_-]+$/);
        expect(readShareHash(`#flow=${payload}`)).toBe(payload);
        const back = decodeShareHash(payload);
        expect(back.ok).toBe(true);
        if (back.ok) expect(back.file.nodes[1].data.d).toBe(40);
        expect(decodeShareHash('!!!').ok).toBe(false);
    });
});

describe('layout & history', () => {
    it('auto layout puts sources left of targets', () => {
        const pos = autoLayout(
            [{ id: 'c', position: { x: 0, y: 0 } }, { id: 'a', position: { x: 500, y: 0 } }, { id: 'b', position: { x: 0, y: 500 } }],
            [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }],
        );
        expect(pos.a.x).toBeLessThan(pos.b.x);
        expect(pos.b.x).toBeLessThan(pos.c.x);
    });
    it('align left / distribute', () => {
        const ns = [{ id: 'a', position: { x: 10, y: 0 }, width: 100, height: 50 }, { id: 'b', position: { x: 50, y: 300 }, width: 100, height: 50 }, { id: 'c', position: { x: 90, y: 100 }, width: 100, height: 50 }];
        expect(alignNodes(ns, 'left').b.x).toBe(10);
        const d = alignNodes(ns, 'vdistribute');
        expect(d.a.y).toBe(0);
        expect(d.c.y).toBe(150);
        expect(d.b.y).toBe(300);
    });
    it('undo / redo', () => {
        let h = createHistory<number>(2);
        h = pushHistory(h, 1);
        h = pushHistory(h, 2);
        h = pushHistory(h, 3);
        expect(h.past).toEqual([2, 3]);
        const u = undoHistory(h, 4)!;
        expect(u.state).toBe(3);
        const r = redoHistory(u.history, u.state)!;
        expect(r.state).toBe(4);
        expect(undoHistory(createHistory<number>(), 0)).toBeNull();
    });
});

describe('insight & report', () => {
    it('check states and key output', () => {
        const s = getSchema('val-sf-check')!;
        expect(evaluateCheck(s, { required: 1.5 }, { sf: 2 })!.state).toBe('pass');
        expect(evaluateCheck(s, { required: 1.5 }, { sf: 1.2 })!.state).toBe('warn');
        expect(evaluateCheck(s, { required: 1.5 }, { sf: 0.8 })!.state).toBe('fail');
        expect(evaluateCheck(s, { required: 3 }, { sf: 2 })!.state).toBe('warn');
        const u = getSchema('val-utilisation')!;
        expect(evaluateCheck(u, {}, { eta: 0.5 })!.state).toBe('pass');
        expect(evaluateCheck(u, {}, { eta: 1.2 })!.state).toBe('fail');
        expect(keyOutputPort(getSchema('mech-din743-shaft')!)!.id).toBe('S_D');
        expect(edgeTone({ status: 'computed', check: 'fail' })).toBe('bad');
        expect(edgeTone({ status: 'computed', warnings: ['x'] })).toBe('warn');
        expect([...downstreamOf(['a'], [{ id: '1', source: 'a', target: 'b' }, { id: '2', source: 'b', target: 'c' }])]).toEqual(['b', 'c']);
    });
    it('report carries standards, tiers and a SHA-256 hash', async () => {
        const { nodes, edges } = chain();
        const res = new FlowEngine(nodes, edges, NODE_REGISTRY).execute({ full: true });
        const computed = nodes.map((n, i) => ({ ...n, position: { x: i * 300, y: 0 }, data: { ...n.data, outputs: res.nodeResults.get(n.id), executionStatus: res.nodeStatus.get(n.id) } }));
        const report = await finalizeFlowReport(buildFlowReport(computed, edges, NODE_REGISTRY, 'T', 1000));
        expect(report.entries).toHaveLength(2);
        expect(report.entries[1].standard).toBe('DIN 743:2012');
        expect(report.entries[1].inputs.find((i) => i.id === 'T')!.wired).toBe(true);
        expect(report.metadata.calculationHash).toMatch(/^[0-9a-f]{64}$/);
        const again = await finalizeFlowReport(buildFlowReport(computed, edges, NODE_REGISTRY, 'T', 2000));
        expect(again.metadata.calculationHash).toBe(report.metadata.calculationHash);
    });
});

describe('starter templates', () => {
    it('every starter chain validates and computes without errors', () => {
        expect(FLOW_STARTER_TEMPLATES.length).toBeGreaterThanOrEqual(5);
        for (const t of FLOW_STARTER_TEMPLATES) {
            const res = new FlowEngine(t.nodes, t.edges, NODE_REGISTRY).execute({ full: true });
            const errs = [...res.errors.entries()].map(([k, v]) => `${t.id}/${k}: ${v.join(';')}`);
            expect(errs).toEqual([]);
            for (const n of t.nodes) expect(getSchema(n.data.schemaId)).toBeTruthy();
        }
    });
});

describe('scale', () => {
    it('120-node chain executes and lays out quickly', () => {
        const nodes: { id: string; type: string; position: { x: number; y: number }; data: Record<string, unknown> }[] = [];
        const edges: { id: string; source: string; target: string; sourceHandle: string; targetHandle: string }[] = [];
        for (let i = 0; i < 40; i++) {
            nodes.push({ id: `T${i}`, type: 'engineering', position: { x: 0, y: i * 10 }, data: { schemaId: 'input-constant-torque', value: 100 + i } });
            nodes.push({ id: `S${i}`, type: 'engineering', position: { x: 0, y: i * 10 }, data: { schemaId: 'mech-din743-shaft', notch: 'keyway' } });
            nodes.push({ id: `C${i}`, type: 'engineering', position: { x: 0, y: i * 10 }, data: { schemaId: 'val-sf-check' } });
            edges.push({ id: `a${i}`, source: `T${i}`, target: `S${i}`, sourceHandle: 'value', targetHandle: 'T' });
            edges.push({ id: `b${i}`, source: `S${i}`, target: `C${i}`, sourceHandle: 'S_D', targetHandle: 'sf' });
        }
        const t0 = performance.now();
        const engine = new FlowEngine(nodes, edges, NODE_REGISTRY);
        const res = engine.execute({ full: true });
        const t1 = performance.now();
        expect(res.success).toBe(true);
        expect(res.nodeResults.size).toBe(120);
        const pos = autoLayout(nodes, edges);
        const t2 = performance.now();
        expect(Object.keys(pos)).toHaveLength(120);
        expect(t1 - t0).toBeLessThan(500);
        expect(t2 - t1).toBeLessThan(200);
        // Re-run with nothing dirty uses the hash cache.
        const again = engine.execute();
        expect([...again.nodeStatus.values()].every((s) => s === 'cached')).toBe(true);
    });
});
