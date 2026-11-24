import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { FlowEngine } from '@/flow/engine/ExecutionEngine';
import { NODE_REGISTRY } from '@/flow/nodes/Registry';
import {
  UpdateGeometryNode,
  ExposeParameterNode,
  isGeometryPatch,
  migrateDriveGeometryData,
} from '@/flow/nodes/StandardLibrary/CADIntegration';
import { migrateFlowGraph } from '@/flow/core/graphMigrations';
import { setFlowHostAdapter, getFlowHostAdapter } from '@/flow/core/hostAdapter';
import { MODULE_LINK_REGISTRY } from '@/flow/core/moduleLinks';
import { probeEdge, probeInputPort, formatComputeTime } from '@/flow/core/probe';
import { FLOW_STARTER_TEMPLATES } from '@/flow/templates/starterChains';
import { useFlowStore } from '@/store/flowStore';
import { useDesignStore } from '@/design-studio/designStore';
import { useCadStore } from '@/cad/store/cadStore';
import { createCircleEntity, createLineEntity } from '@/cad/kernel/types';
import { CrossModuleBridge } from '@/system/crossModuleBridge';
import type { FlowGraphEdge, FlowGraphNode } from '@/flow/types/core';

const ROOT = join(__dirname, '..');

function listTs(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listTs(p));
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

/** Runtime (non `import type`) import specifiers of a file. */
function runtimeImports(src: string): string[] {
  const specs: string[] = [];
  const re = /^\s*import\s+(type\s+)?([^'";]*?)\s*from\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m[1]) continue; // import type … — erased at build time
    specs.push(m[3] ?? m[4]);
  }
  return specs;
}

const node = (id: string, schemaId: string, data: Record<string, unknown> = {}): FlowGraphNode => ({
  id,
  type: 'engineering',
  data: { schemaId, ...data },
});
const edge = (id: string, source: string, sourceHandle: string, target: string, targetHandle: string): FlowGraphEdge => ({
  id, source, sourceHandle, target, targetHandle,
});

describe('flow layer boundaries (flow/core + flow/nodes stay headless)', () => {
  const files = [...listTs(join(ROOT, 'flow', 'core')), ...listTs(join(ROOT, 'flow', 'nodes'))];
  const FORBIDDEN = [/^@\/store\//, /^@\/components\//, /^@\/system\//, /^react(-dom)?$/, /^reactflow$/, /^zustand/, /^@\/design-studio\//, /^@\/cad\/store/];

  it('has no runtime imports of UI stores, React or the UI-side bridge', () => {
    const leaks: string[] = [];
    for (const f of files) {
      for (const spec of runtimeImports(readFileSync(f, 'utf8'))) {
        if (FORBIDDEN.some((re) => re.test(spec))) leaks.push(`${relative(ROOT, f)} → ${spec}`);
      }
    }
    expect(leaks).toEqual([]);
  });

  it('does not touch window/document directly', () => {
    const hits = files.filter((f) => /\b(window|document)\.(location|addEventListener|querySelector|body)/.test(readFileSync(f, 'utf8')));
    expect(hits.map((f) => relative(ROOT, f))).toEqual([]);
  });

  it('has no console.log in engine / node / dispatch paths', () => {
    const paths = [
      ...files,
      join(ROOT, 'flow', 'engine', 'ExecutionEngine.ts'),
      join(ROOT, 'flow', 'engine', 'Graph.ts'),
      join(ROOT, 'components', 'flow', 'FlowVariableManager.tsx'),
      join(ROOT, 'store', 'flowStore.ts'),
    ];
    const hits = paths.filter((f) => /console\.log\(/.test(readFileSync(f, 'utf8')));
    expect(hits.map((f) => relative(ROOT, f))).toEqual([]);
  });
});

describe('Drive Geometry node — pure compute, explicit apply', () => {
  const inputs = { target: 'design-part', entityId: 'p1', property: 'width', value: 120 };

  it('is registered, deterministic and uses a semantic mm port', () => {
    expect(NODE_REGISTRY.get('cad-update-geometry')).toBe(UpdateGeometryNode);
    expect(UpdateGeometryNode.deterministic).toBe(true);
    expect(UpdateGeometryNode.inputs.find((p) => p.id === 'value')?.type).toBe('length_mm');
  });

  it('compute returns the same patch for the same inputs and mutates nothing', () => {
    useDesignStore.setState({ parts: [{ id: 'p1', name: 'Plate', params: { width: 80 }, locked: false } as never] });
    const a = UpdateGeometryNode.compute(inputs);
    const b = UpdateGeometryNode.compute({ ...inputs });
    expect(a).toEqual(b);
    expect(isGeometryPatch(a.patch)).toBe(true);
    expect(a.patch).toEqual({ kind: 'geometry-patch', target: 'design-part', entityId: 'p1', property: 'width', value: 120 });
    expect(useDesignStore.getState().parts[0].params.width).toBe(80);
  });

  it('validation rejects bad targets, properties and non-positive lengths', () => {
    expect(UpdateGeometryNode.validate({ ...inputs, value: 0 }).valid).toBe(false);
    expect(UpdateGeometryNode.validate({ ...inputs, target: 'nowhere' }).valid).toBe(false);
    expect(UpdateGeometryNode.validate({ ...inputs, property: 'bad name' }).valid).toBe(false);
    expect(UpdateGeometryNode.validate({ ...inputs, target: 'cad-entity', property: 'width' }).valid).toBe(false);
    expect(UpdateGeometryNode.validate({ ...inputs, target: 'cad-entity', property: 'diameter' }).valid).toBe(true);
  });

  it('runs inside the engine and records per-node compute time', () => {
    const nodes = [node('len', 'input-constant-length', { value: 55 }), node('drive', 'cad-update-geometry', { entityId: 'p1', property: 'width' })];
    const edges = [edge('e1', 'len', 'value', 'drive', 'value')];
    const engine = new FlowEngine(nodes, edges, NODE_REGISTRY);
    const r1 = engine.execute({ full: true });
    expect(r1.success).toBe(true);
    expect(r1.nodeResults.get('drive').patch.value).toBe(55);
    expect(r1.nodeTimeMs.get('drive')).toBeGreaterThanOrEqual(0);
    const r2 = engine.execute();
    expect(r2.nodeStatus.get('drive')).toBe('cached');
    expect(r2.nodeTimeMs.has('drive')).toBe(false);
  });
});

describe('CrossModuleBridge.applyFlowGeometryPatch (explicit user action)', () => {
  beforeEach(() => {
    useDesignStore.setState({
      parts: [
        { id: 'p1', name: 'Plate', params: { width: 80, label: 'x' }, locked: false } as never,
        { id: 'p2', name: 'Locked', params: { width: 10 }, locked: true } as never,
      ],
    });
    useCadStore.getState().clearEntities();
  });

  it('drives an existing numeric 3D part parameter', () => {
    const res = CrossModuleBridge.applyFlowGeometryPatch({ target: 'design-part', entityId: 'p1', property: 'width', value: 120 });
    expect(res.success).toBe(true);
    expect(res.previous).toBe(80);
    expect(useDesignStore.getState().parts.find((p) => p.id === 'p1')?.params.width).toBe(120);
  });

  it('refuses locked parts, unknown parts and parameters it would have to invent', () => {
    expect(CrossModuleBridge.applyFlowGeometryPatch({ target: 'design-part', entityId: 'p2', property: 'width', value: 5 }).success).toBe(false);
    expect(CrossModuleBridge.applyFlowGeometryPatch({ target: 'design-part', entityId: 'nope', property: 'width', value: 5 }).success).toBe(false);
    const missing = CrossModuleBridge.applyFlowGeometryPatch({ target: 'design-part', entityId: 'p1', property: 'depth', value: 5 });
    expect(missing.success).toBe(false);
    expect(missing.message).toMatch(/width/);
    expect(useDesignStore.getState().parts.find((p) => p.id === 'p1')?.params).toEqual({ width: 80, label: 'x' });
  });

  it('drives a 2D CAD circle by radius or diameter and refuses lines', () => {
    const circle = createCircleEntity({ x: 0, y: 0 }, 10, 'layer-0', '#ffffff', 'c1');
    const line = createLineEntity({ x: 0, y: 0 }, { x: 10, y: 0 });
    useCadStore.getState().addEntities([circle, line]);

    expect(CrossModuleBridge.applyFlowGeometryPatch({ target: 'cad-entity', entityId: 'c1', property: 'radius', value: 25 }).success).toBe(true);
    expect((useCadStore.getState().entities.find((e) => e.id === 'c1')?.geometry as { radius: number }).radius).toBe(25);

    const d = CrossModuleBridge.applyFlowGeometryPatch({ target: 'cad-entity', entityId: 'c1', property: 'diameter', value: 30 });
    expect(d.success).toBe(true);
    expect(d.previous).toBe(50);
    expect((useCadStore.getState().entities.find((e) => e.id === 'c1')?.geometry as { radius: number }).radius).toBe(15);

    expect(CrossModuleBridge.applyFlowGeometryPatch({ target: 'cad-entity', entityId: line.id, property: 'radius', value: 5 }).success).toBe(false);
  });
});

describe('saved-graph migration for Drive Geometry v1', () => {
  const oldNodes = [
    node('n', 'math-add', { a: 1, b: 2 }),
    node('d', 'cad-update-geometry', { nodeVersion: '1.0.0', entityId: 'circle-1', property: 'radius' }),
    node('g', 'mech-gear-spur'),
  ];
  const oldEdges = [
    edge('e-num', 'n', 'result', 'd', 'value'), // number → length_mm: no longer allowed
    edge('e-out', 'd', 'success', 'g', 'module_mm'), // old output port is gone
  ];

  it('upgrades the node, drops incompatible links with a note, and never casts units', () => {
    const res = migrateFlowGraph(oldNodes, oldEdges, NODE_REGISTRY);
    const d = res.nodes.find((x) => x.id === 'd')!;
    expect(d.data.target).toBe('cad-entity');
    expect(d.data.nodeVersion).toBe(UpdateGeometryNode.version);
    expect(res.edges).toEqual([]);
    expect(res.notes.length).toBe(3);
    const run = new FlowEngine(res.nodes, res.edges, NODE_REGISTRY).execute({ full: true });
    expect(run.errors.has('GRAPH')).toBe(false);
  });

  it('is idempotent and leaves current graphs untouched', () => {
    const once = migrateFlowGraph(oldNodes, oldEdges, NODE_REGISTRY);
    const twice = migrateFlowGraph(once.nodes, once.edges, NODE_REGISTRY);
    expect(twice.notes).toEqual([]);
    expect(twice.nodes).toBe(once.nodes);
    const current = { schemaId: 'cad-update-geometry', nodeVersion: '2.0.0', target: 'design-part' };
    expect(migrateDriveGeometryData(current)).toBe(current);
  });

  it('runs when the store loads a saved graph', () => {
    useFlowStore.getState().loadFlow(oldNodes as never, oldEdges as never);
    const s = useFlowStore.getState();
    expect(s.edges).toEqual([]);
    expect((s.nodes.find((x) => x.id === 'd')!.data as unknown as Record<string, unknown>).target).toBe('cad-entity');
  });
});

describe('host adapter', () => {
  let restore: () => void = () => {};
  afterEach(() => restore());

  it('module links fail loudly without a host instead of importing stores', () => {
    restore = setFlowHostAdapter({});
    const spur = MODULE_LINK_REGISTRY['mech-gear-spur'];
    expect(() => spur.executeExportCadDynamicBlock!({ module_mm: 2 }, {})).toThrow(/no Flow host/);
  });

  it('routes navigation and CAD reads through the installed host', () => {
    const visited: string[] = [];
    const calls: string[] = [];
    restore = setFlowHostAdapter({
      moduleBridge: { extractAssemblyStructuralAnalysis: () => calls.push('fea') } as never,
      navigate: (href) => visited.push(href),
      readCadParameter: (name) => (name === 'Length_A' ? 150 : undefined),
    });
    const res = MODULE_LINK_REGISTRY['mech-beam-deflection'].executeExportFea!({}, {});
    expect(res.success).toBe(true);
    expect(calls).toEqual(['fea']);
    expect(visited).toEqual(['/fea/']);
    expect(ExposeParameterNode.compute({ paramName: 'Length_A' })).toEqual({ value: 150 });
    expect(ExposeParameterNode.compute({ paramName: 'missing' })).toEqual({ value: 0 });
    expect(getFlowHostAdapter().navigate).toBeTypeOf('function');
  });
});

describe('probe — value + unit on a wire, per-node compute time', () => {
  it('reads the value travelling on every wire of a template after a store run', () => {
    const tpl = FLOW_STARTER_TEMPLATES.find((t) => t.id === 'starter-gear-bearing-life') ?? FLOW_STARTER_TEMPLATES[0];
    useFlowStore.setState({ nodes: tpl.nodes.map((n) => ({ ...n })), edges: tpl.edges.map((e) => ({ ...e })) });
    const summary = useFlowStore.getState().executeGraph();
    expect(summary.success).toBe(true);

    const { nodes, edges } = useFlowStore.getState();
    expect(edges.length).toBeGreaterThan(0);
    for (const e of edges) {
      const r = probeEdge(e, nodes, NODE_REGISTRY)!;
      expect(r, e.id).not.toBeNull();
      expect(r.type).not.toBe('unknown');
      expect(r.formatted).not.toBe('—');
      expect(probeInputPort(e.target, e.targetHandle!, nodes, edges, NODE_REGISTRY)?.edgeId).toBe(e.id);
    }
    const timed = nodes.filter((n) => typeof (n.data as { executionTimeMs?: number }).executionTimeMs === 'number');
    expect(timed.length).toBeGreaterThan(0);
  });

  it('formats compute time compactly', () => {
    expect(formatComputeTime(0.001)).toBe('<0.01 ms');
    expect(formatComputeTime(1.234)).toBe('1.23 ms');
    expect(formatComputeTime(42.4)).toBe('42 ms');
    expect(formatComputeTime(undefined, 'cached')).toBe('cached');
    expect(formatComputeTime(undefined)).toBe('');
  });
});
