/**
 * What-if analysis on a flow graph: parameter sweep and goal seek.
 *
 * Both run the real FlowEngine on a copy of the graph with one input overridden,
 * so every value is produced by the same node engines as the canvas (no surrogate
 * model). Goal seek uses bisection and refuses non-monotonic responses.
 *
 * Methodology: Scientific tier — bisection root finding (Burden & Faires,
 * "Numerical Analysis", §2.1); monotonicity checked on a uniform sample.
 *
 * Layer: flow/core (no UI).
 */

import type { EngineeringNodeSchema, FlowGraphEdge, FlowGraphNode } from '../types/core';
import { FlowEngine } from '../engine/ExecutionEngine';

export interface PortRef {
    nodeId: string;
    portId: string;
}

export interface SweepPoint {
    x: number;
    y: number | null;
    error?: string;
}

export interface SweepResult {
    points: SweepPoint[];
    validCount: number;
    yMin: number | null;
    yMax: number | null;
}

export function linspace(from: number, to: number, steps: number): number[] {
    const n = Math.max(2, Math.min(500, Math.floor(steps)));
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push(from + ((to - from) * i) / (n - 1));
    return out;
}

/** Evaluates `output` with `param` set to `value`. Returns null + error when the graph fails. */
export function evaluateAt(
    nodes: FlowGraphNode[],
    edges: FlowGraphEdge[],
    registry: Map<string, EngineeringNodeSchema>,
    param: PortRef,
    output: PortRef,
    value: number,
): { y: number | null; error?: string } {
    // The swept input must not also be driven by a wire — the wire would win.
    const driven = edges.some((e) => e.target === param.nodeId && e.targetHandle === param.portId);
    if (driven) return { y: null, error: `Port '${param.portId}' is wired; sweep an unconnected input.` };

    const patched = nodes.map((n) => (n.id === param.nodeId ? { ...n, data: { ...(n.data ?? {}), [param.portId]: value } } : n));
    const engine = new FlowEngine(patched, edges, registry);
    const res = engine.execute({ full: true });
    const errs = res.errors.get(output.nodeId);
    if (errs && errs.length) return { y: null, error: errs[0] };
    const graphErr = res.errors.get('GRAPH');
    if (graphErr && graphErr.length) return { y: null, error: graphErr[0] };
    const raw = res.nodeResults.get(output.nodeId)?.[output.portId];
    const y = typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
    return y === null ? { y: null, error: `Output '${output.portId}' is not a finite number.` } : { y };
}

export function runSweep(
    nodes: FlowGraphNode[],
    edges: FlowGraphEdge[],
    registry: Map<string, EngineeringNodeSchema>,
    param: PortRef,
    output: PortRef,
    values: number[],
): SweepResult {
    const points: SweepPoint[] = values.map((x) => {
        const r = evaluateAt(nodes, edges, registry, param, output, x);
        return r.error ? { x, y: r.y, error: r.error } : { x, y: r.y };
    });
    const ys = points.map((p) => p.y).filter((y): y is number => y !== null);
    return {
        points,
        validCount: ys.length,
        yMin: ys.length ? Math.min(...ys) : null,
        yMax: ys.length ? Math.max(...ys) : null,
    };
}

export type Monotonicity = 'increasing' | 'decreasing' | 'non-monotonic' | 'insufficient';

export function monotonicity(points: SweepPoint[]): Monotonicity {
    const ys = points.map((p) => p.y);
    if (ys.some((y) => y === null) || ys.length < 2) return 'insufficient';
    let inc = true;
    let dec = true;
    for (let i = 1; i < ys.length; i++) {
        const d = (ys[i] as number) - (ys[i - 1] as number);
        if (d < 0) inc = false;
        if (d > 0) dec = false;
    }
    if (inc && !dec) return 'increasing';
    if (dec && !inc) return 'decreasing';
    return 'non-monotonic';
}

export interface GoalSeekResult {
    ok: boolean;
    x?: number;
    y?: number;
    iterations: number;
    reason?: string;
    monotonicity: Monotonicity;
}

/**
 * Finds x in [lo, hi] such that output(x) = target.
 * Requires a monotonic response on a 24-point sample and a bracketed target.
 */
export function goalSeek(
    nodes: FlowGraphNode[],
    edges: FlowGraphEdge[],
    registry: Map<string, EngineeringNodeSchema>,
    param: PortRef,
    output: PortRef,
    target: number,
    lo: number,
    hi: number,
    tolerance = 1e-6,
    maxIterations = 80,
): GoalSeekResult {
    if (!(hi > lo)) return { ok: false, iterations: 0, reason: 'Upper bound must exceed lower bound.', monotonicity: 'insufficient' };
    const sample = runSweep(nodes, edges, registry, param, output, linspace(lo, hi, 24));
    const mono = monotonicity(sample.points);
    if (mono === 'insufficient') {
        const bad = sample.points.find((p) => p.error);
        return { ok: false, iterations: 0, reason: bad?.error ?? 'Output not computable over the range.', monotonicity: mono };
    }
    if (mono === 'non-monotonic') {
        return { ok: false, iterations: 0, reason: 'Response is not monotonic over the range; narrow the bounds.', monotonicity: mono };
    }
    const f = (x: number) => (evaluateAt(nodes, edges, registry, param, output, x).y as number) - target;
    let a = lo;
    let b = hi;
    let fa = f(a);
    const fb = f(b);
    if (fa === 0) return { ok: true, x: a, y: target, iterations: 0, monotonicity: mono };
    if (fb === 0) return { ok: true, x: b, y: target, iterations: 0, monotonicity: mono };
    if (Math.sign(fa) === Math.sign(fb)) {
        return {
            ok: false,
            iterations: 0,
            reason: `Target ${target} is outside the output range [${sample.yMin?.toPrecision(4)}, ${sample.yMax?.toPrecision(4)}].`,
            monotonicity: mono,
        };
    }
    let i = 0;
    let mid = (a + b) / 2;
    for (; i < maxIterations; i++) {
        mid = (a + b) / 2;
        const fm = f(mid);
        if (Math.abs(fm) <= tolerance * Math.max(1, Math.abs(target)) || (b - a) / 2 < tolerance * Math.max(1, Math.abs(mid))) {
            return { ok: true, x: mid, y: fm + target, iterations: i + 1, monotonicity: mono };
        }
        if (Math.sign(fm) === Math.sign(fa)) {
            a = mid;
            fa = fm;
        } else {
            b = mid;
        }
    }
    return { ok: true, x: mid, y: f(mid) + target, iterations: i, monotonicity: mono };
}
