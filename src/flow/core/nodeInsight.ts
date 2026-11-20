/**
 * Read-only insight helpers over a computed node: key result, pass/fail state,
 * warning propagation along edges, and the calculation report model with an
 * EngineMetadata block (SHA-256 over inputs + outputs).
 *
 * Layer: flow/core (no UI).
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import type { EngineeringNodeSchema, FlowGraphEdge, FlowGraphNode, MethodologyTier, NodeRunStatus, PortDefinition } from '../types/core';
import { NODE_DATA_META_KEYS } from '../types/core';
import { PORT_UNITS } from './ports';
import { stableHash } from './hash';

export type CheckState = 'pass' | 'warn' | 'fail';

const NON_NUMERIC = new Set(['dxf_file', 'pdf_file', 'step_file', 'svg_geometry', 'three_geometry', 'gear_geometry', 'json', 'validation_report', 'string', 'section_profile', 'stress_result']);

/** The output shown large on the node face. */
export function keyOutputPort(schema: EngineeringNodeSchema): PortDefinition | undefined {
    if (schema.keyOutput) {
        const p = schema.outputs.find((o) => o.id === schema.keyOutput);
        if (p) return p;
    }
    if (schema.check) {
        const p = schema.outputs.find((o) => o.id === schema.check!.outputId);
        if (p) return p;
    }
    return schema.outputs.find((o) => o.type === 'safety_factor') ?? schema.outputs.find((o) => !NON_NUMERIC.has(o.type));
}

/** Pass/fail for the node's check rule, or for a safety_factor key output (≥1.5 pass, ≥1 warn). */
export function evaluateCheck(
    schema: EngineeringNodeSchema,
    data: Record<string, unknown>,
    outputs: Record<string, unknown> | undefined,
): { state: CheckState; value: number; limit: number; outputId: string } | null {
    if (!outputs) return null;
    let rule = schema.check;
    if (!rule) {
        const sf = schema.outputs.find((o) => o.type === 'safety_factor');
        if (!sf) return null;
        rule = { outputId: sf.id, mode: 'min', pass: 1.5, warn: 1.0 };
    }
    const value = outputs[rule.outputId];
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    let pass = rule.pass;
    if (rule.passFromInput) {
        const v = Number(data[rule.passFromInput]);
        if (Number.isFinite(v) && v > 0) pass = v;
    }
    const warn = rule.warn ?? pass;
    let state: CheckState;
    if (rule.mode === 'min') state = value >= pass ? 'pass' : value >= warn ? 'warn' : 'fail';
    else state = value <= pass ? 'pass' : value <= warn ? 'warn' : 'fail';
    return { state, value, limit: pass, outputId: rule.outputId };
}

export interface NodeHealth {
    status?: NodeRunStatus;
    errors?: string[];
    warnings?: string[];
    check?: CheckState | null;
}

/** Edge tone: 'bad' when the source failed, 'warn' when it carries warnings or a failed/warn check. */
export function edgeTone(source: NodeHealth | undefined): 'ok' | 'warn' | 'bad' | 'idle' {
    if (!source) return 'idle';
    if ((source.errors?.length ?? 0) > 0 || source.status === 'error' || source.status === 'blocked') return 'bad';
    if (source.check === 'fail') return 'bad';
    if ((source.warnings?.length ?? 0) > 0 || source.check === 'warn') return 'warn';
    if (source.status === 'computed' || source.status === 'cached') return 'ok';
    return 'idle';
}

/** Nodes downstream of any node in `seeds` (warning propagation). */
export function downstreamOf(seeds: Iterable<string>, edges: FlowGraphEdge[]): Set<string> {
    const out = new Set<string>();
    const stack = [...seeds];
    while (stack.length) {
        const id = stack.pop()!;
        for (const e of edges) {
            if (e.source === id && !out.has(e.target)) {
                out.add(e.target);
                stack.push(e.target);
            }
        }
    }
    return out;
}

export interface ReportValue {
    id: string;
    label: string;
    value: string;
    unit: string;
    wired?: boolean;
}

export interface ReportEntry {
    nodeId: string;
    schemaId: string;
    title: string;
    standard?: string;
    tier?: MethodologyTier;
    source?: string;
    formula?: string;
    inputs: ReportValue[];
    outputs: ReportValue[];
    status: string;
    check?: { state: CheckState; value: number; limit: number; outputId: string } | null;
    warnings: string[];
    errors: string[];
}

export interface FlowReport {
    title: string;
    generatedAt: number;
    entries: ReportEntry[];
    passCount: number;
    warnCount: number;
    failCount: number;
    metadata: EngineMetadata;
}

export function formatValue(v: unknown): string {
    if (v === undefined || v === null || v === '') return '—';
    if (typeof v === 'number') {
        if (!Number.isFinite(v)) return String(v);
        const a = Math.abs(v);
        if (a !== 0 && (a >= 1e7 || a < 1e-4)) return v.toExponential(3);
        if (Number.isInteger(v)) return String(v);
        return a >= 1000 ? v.toFixed(1) : String(Number(v.toPrecision(4)));
    }
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'string') return v.length > 40 ? `${v.slice(0, 40)}…` : v;
    if (typeof v === 'object' && v && 'valid' in (v as object)) return (v as { valid: boolean }).valid ? 'PASS' : 'FAIL';
    return '[data]';
}

/**
 * Builds the report model from the graph and the last execution results.
 * Only engineering nodes are reported, in topological-ish order (by x, then y).
 */
export function buildFlowReport(
    nodes: (FlowGraphNode & { position?: { x: number; y: number } })[],
    edges: FlowGraphEdge[],
    registry: Map<string, EngineeringNodeSchema>,
    title = 'AluCalc Flow calculation',
    now = Date.now(),
): Omit<FlowReport, 'metadata'> & { metadataDraft: Omit<EngineMetadata, 'calculationHash'> } {
    const ordered = [...nodes].sort((a, b) => (a.position?.x ?? 0) - (b.position?.x ?? 0) || (a.position?.y ?? 0) - (b.position?.y ?? 0));
    const entries: ReportEntry[] = [];
    const tiers = new Set<MethodologyTier>();
    const standards = new Set<string>();
    const allWarnings: string[] = [];
    const snapshot: Record<string, unknown> = {};
    const safetyFactors: Record<string, number> = {};
    let pass = 0, warn = 0, fail = 0, errorCount = 0;

    for (const node of ordered) {
        const data = (node.data ?? {}) as Record<string, unknown>;
        const schemaId = typeof data.schemaId === 'string' ? data.schemaId : '';
        const schema = registry.get(schemaId);
        if (!schema) continue;
        const outputs = (data.outputs ?? {}) as Record<string, unknown>;
        const wired = new Set(edges.filter((e) => e.target === node.id).map((e) => e.targetHandle));
        const inputs: ReportValue[] = schema.inputs.map((p) => ({
            id: p.id,
            label: p.label,
            value: wired.has(p.id) ? 'wired' : formatValue(data[p.id] ?? p.defaultValue),
            unit: PORT_UNITS[p.type] ?? '',
            wired: wired.has(p.id),
        }));
        const outs: ReportValue[] = schema.outputs
            .filter((p) => !NON_NUMERIC.has(p.type) || p.type === 'string')
            .map((p) => ({ id: p.id, label: p.label, value: formatValue(outputs[p.id]), unit: PORT_UNITS[p.type] ?? '' }));
        const check = evaluateCheck(schema, data, outputs);
        if (check?.state === 'pass') pass++;
        if (check?.state === 'warn') warn++;
        if (check?.state === 'fail') fail++;
        if (check) safetyFactors[`${schema.title} · ${check.outputId}`] = check.value;
        const errors = (data.executionErrors as string[] | undefined) ?? [];
        const warnings = (data.executionWarnings as string[] | undefined) ?? [];
        errorCount += errors.length;
        warnings.forEach((w) => allWarnings.push(`${schema.title}: ${w}`));
        if (schema.tier) tiers.add(schema.tier);
        if (schema.isoStandard) standards.add(schema.isoStandard);

        const inSnap: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(data)) if (!NODE_DATA_META_KEYS.has(k) && k !== 'showPreview') inSnap[k] = v;
        snapshot[node.id] = { schemaId, inputs: inSnap, outputs: Object.fromEntries(outs.map((o) => [o.id, outputs[o.id]])) };

        entries.push({
            nodeId: node.id,
            schemaId,
            title: schema.title,
            standard: schema.isoStandard,
            tier: schema.tier,
            source: schema.source,
            formula: schema.formula,
            inputs,
            outputs: outs,
            status: String(data.executionStatus ?? 'idle'),
            check,
            warnings,
            errors,
        });
    }

    const methodologyType: EngineMetadata['methodologyType'] = tiers.has('heuristic')
        ? 'heuristic'
        : tiers.has('scientific')
            ? 'empirical'
            : tiers.size
                ? 'normative'
                : undefined;

    return {
        title,
        generatedAt: now,
        entries,
        passCount: pass,
        warnCount: warn,
        failCount: fail,
        metadataDraft: {
            calculationId: `flow-${now.toString(36)}`,
            engineVersion: 'flow-engine/1.2.0',
            moduleName: 'flow',
            timestamp: now,
            inputSnapshot: { nodes: snapshot, edges: edges.map((e) => [e.source, e.sourceHandle, e.target, e.targetHandle]) },
            methodologyType,
            standardReference: [...standards].join('; ') || undefined,
            methodologyCitation: 'Per-node tier and source listed in the report body.',
            safetyFactors,
            validationStatus: errorCount > 0 || fail > 0 ? 'error' : allWarnings.length > 0 || warn > 0 ? 'warning' : 'success',
            warnings: allWarnings,
        },
    };
}

export async function sha256Hex(text: string): Promise<string> {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) throw new Error('Web Crypto unavailable');
    const buf = await subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Report with EngineMetadata.calculationHash = SHA-256(stableHash(inputSnapshot)). */
export async function finalizeFlowReport(draft: ReturnType<typeof buildFlowReport>): Promise<FlowReport> {
    const { metadataDraft, ...rest } = draft;
    const calculationHash = await sha256Hex(stableHash(metadataDraft.inputSnapshot));
    return { ...rest, metadata: { ...metadataDraft, calculationHash } };
}
