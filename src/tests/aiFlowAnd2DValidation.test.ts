import { describe, it, expect } from 'vitest';
import { FLOW_AI_NODE_IDS, buildFlowNodeCatalog, validateFlowGraph } from '@/flow/engine/aiFlowValidation';
import {
  MASTER_FLOW_AI_TRAINING_PROMPT,
  generateFlowPipelineFromPrompt,
  evaluateFlowAnswer,
  pipelineFromParsed,
} from '@/flow/engine/AegisFlowEngine';
import { NODE_REGISTRY } from '@/flow/nodes/Registry';
import { FlowEngine } from '@/flow/engine/ExecutionEngine';
import { MASTER_2D_CAD_TRAINING_PROMPT, validate2DEntities } from '@/engines/cad/Aegis2DCadEngine';

const node = (id: string, schemaId: string, extra: Record<string, unknown> = {}) => ({ id, type: 'engineering', position: { x: 0, y: 0 }, data: { type: 'engineering', schemaId, ...extra } });
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) => ({ id: `${source}-${target}-${targetHandle}`, source, sourceHandle, target, targetHandle });

describe('Flow prompt catalog comes from the registry', () => {
  it('every node id offered to the AI is registered', () => {
    expect(FLOW_AI_NODE_IDS.filter((id) => !NODE_REGISTRY.has(id))).toEqual([]);
  });

  it('every schemaId and port named in the prompt catalog exists', () => {
    const catalog = buildFlowNodeCatalog();
    for (const line of catalog.split('\n')) {
      const id = line.match(/^- "([\w-]+)"/)![1];
      const schema = NODE_REGISTRY.get(id)!;
      const [ins, outs] = line.split(': ').slice(1).join(': ').split(' -> ');
      const portIds = (s: string) => [...s.matchAll(/([\w]+) \[/g)].map((m) => m[1]);
      expect(portIds(ins)).toEqual(schema.inputs.map((p) => p.id));
      expect(portIds(outs)).toEqual(schema.outputs.map((p) => p.id));
    }
    expect(MASTER_FLOW_AI_TRAINING_PROMPT).toContain(catalog);
  });

  it('no longer names the wrong ids or ports from the old prompt', () => {
    for (const bad of [/"beam-deflection"/, /"geom-rhs"/, /"geom-chs"/, /d_pitch_pinion/, /preload_n/, /\bangle_deg\b/, /\brad_s\b/]) {
      expect(MASTER_FLOW_AI_TRAINING_PROMPT).not.toMatch(bad);
    }
  });

  it('the JSON example in the prompt is a valid graph', () => {
    const issues = validateFlowGraph(
      [node('node-id', 'input-constant-power', { value: 11 }), node('torque-node-id', 'mech-power-torque', { rpm: 1450 })],
      [edge('node-id', 'value', 'torque-node-id', 'power_kw')],
    );
    expect(issues).toEqual([]);
    expect(MASTER_FLOW_AI_TRAINING_PROMPT).toContain('"targetHandle": "power_kw"');
  });
});

describe('validateFlowGraph catches what stops the engine', () => {
  it('unknown schemaId, unknown port, type mismatch, cycle, missing node', () => {
    const issues = validateFlowGraph(
      [node('a', 'input-constant-power'), node('b', 'mech-power-torque'), node('c', 'beam-deflection'), node('s', 'val-safety-factor'), node('m', 'mech-material')],
      [
        edge('a', 'value', 'b', 'power'),
        edge('m', 'Sy', 's', 'stress_mpa'),
        edge('x', 'value', 'b', 'rpm'),
      ],
    );
    const text = issues.map((i) => `${i.path}: ${i.message}`).join('\n');
    expect(text).toContain('nodes[2].data.schemaId: "beam-deflection" is not a registered node');
    expect(text).toContain('edges[0].targetHandle: "power" is not an input of mech-power-torque');
    expect(text).toContain('type mismatch');
    expect(text).toContain('edges[2].source: node "x" does not exist');

    const cyc = validateFlowGraph([node('a', 'mech-power-torque'), node('b', 'mech-power-torque')], [edge('a', 'torque_nm', 'b', 'rpm'), edge('b', 'torque_nm', 'a', 'rpm')]);
    expect(cyc.some((i) => i.message.includes('cycle'))).toBe(true);
  });

  it('both built-in templates pass validation and execute', () => {
    for (const p of ['11 kW motor redüktör', 'IPE 200 kiriş sehim']) {
      const t = generateFlowPipelineFromPrompt(p);
      expect(t.isTemplate).toBe(true);
      expect(t.aiSynthesized).toBe(false);
      expect(validateFlowGraph(t.nodes, t.edges)).toEqual([]);
      const res = new FlowEngine(t.nodes as any, t.edges as any, NODE_REGISTRY).execute({ full: true });
      expect(res.errors.get('GRAPH')).toBeUndefined();
    }
  });
});

describe('evaluateFlowAnswer (recorded answers)', () => {
  const good = JSON.stringify({ title: 'P→T', nodes: [node('p', 'input-constant-power', { value: 11 }), node('t', 'mech-power-torque', { rpm: 1450 })], edges: [edge('p', 'value', 't', 'power_kw')] });

  it('fenced good answer is accepted and converted without invented content', () => {
    const ev = evaluateFlowAnswer('Here you go:\n```json\n' + good + '\n```');
    expect(ev.issues).toEqual([]);
    const pipe = pipelineFromParsed(ev.parsed, 'test');
    expect(pipe.standards).toEqual([]);
    expect(pipe.cadBridge.suggestedParts).toEqual([]);
    expect(pipe.aiSynthesized).toBe(true);
  });

  it('wrong port is reported with the list of valid ports', () => {
    const ev = evaluateFlowAnswer(good.replace('"power_kw"', '"P"'));
    expect(ev.parsed).toBeNull();
    expect(ev.issues[0].message).toMatch(/inputs: power_kw, rpm/);
  });

  it('truncated answer is flagged as truncated', () => {
    expect(evaluateFlowAnswer(good.slice(0, 60)).truncated).toBe(true);
    expect(evaluateFlowAnswer('{"nodes": [', 'length').truncated).toBe(true);
  });
});

describe('2D prompt and validation: arc angles are radians', () => {
  it('prompt states radians only', () => {
    expect(MASTER_2D_CAD_TRAINING_PROMPT).toContain('RADIANS');
    expect(MASTER_2D_CAD_TRAINING_PROMPT).not.toContain('DEGREES or RADIANS');
  });

  it('arcs written in degrees are rejected with a precise message', () => {
    const issues = validate2DEntities({ entities: [{ id: 'a', geometry: { type: 'ARC', center: { x: 0, y: 0 }, radius: 10, startAngle: 0, endAngle: 90 } }] });
    expect(issues[0]).toMatch(/look like degrees/);
    expect(validate2DEntities({ entities: [{ geometry: { type: 'ARC', center: { x: 0, y: 0 }, radius: 10, startAngle: 0, endAngle: Math.PI / 2 } }] })).toEqual([]);
  });

  it('unknown entity types and missing fields are reported', () => {
    const issues = validate2DEntities({ entities: [{ geometry: { type: 'SPLINE' } }, { geometry: { type: 'CIRCLE', center: { x: 0, y: 0 } } }] });
    expect(issues.length).toBe(2);
    expect(validate2DEntities({})).toEqual(['entities: must be a non-empty array']);
  });
});
