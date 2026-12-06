import { describe, expect, it } from 'vitest';
import { DIAGRAM_TEMPLATES, getTemplate, solveDiagram } from '@/engines/diagram/registry';
import { DiagramParseError, buildDiagramSystemPrompt, docForPrompt, parseDiagramJson, topologyProblems } from '@/engines/diagram/ai';
import { diagramToCad } from '@/engines/diagram/toCadEntities';
import { generateSVG } from '@/cad/export/SvgGenerator';
import { generateDXF } from '@/cad/dxf/DxfGenerator';
import { generatePDF } from '@/cad/export/PdfGenerator';

const val = (rows: { key: string; value: number | string }[] | undefined, key: string) => rows?.find((r) => r.key === key)?.value as number;

describe('every template', () => {
  for (const tpl of DIAGRAM_TEMPLATES) {
    it(`${tpl.id}: example solves deterministically with metadata`, () => {
      const doc = tpl.example();
      expect(doc.templateId).toBe(tpl.id);
      for (const n of doc.nodes) expect(tpl.symbols.some((s) => s.id === n.symbol)).toBe(true);
      for (const e of doc.edges) expect(tpl.edgeKinds.some((k) => k.id === e.kind)).toBe(true);
      const a = solveDiagram(doc)!;
      const b = solveDiagram(doc)!;
      expect(a.checks.some((c) => c.id === 'engine')).toBe(false);
      expect(a.metadata.calculationHash).toMatch(/^[0-9a-f]{64}$/);
      expect(a.metadata.calculationHash).toBe(b.metadata.calculationHash);
      expect(a.metadata.methodologyType).toBeTruthy();
      expect(a.metadata.standardReference).toBeTruthy();
      expect(a.metadata.validationStatus).not.toBe('error');
      expect(a.checks.filter((c) => c.id.startsWith('isolated-'))).toEqual([]);
    });
  }
});

describe('P&ID template', () => {
  it('pump head = static + losses and NPSH check', () => {
    const tpl = getTemplate('pid-pump-line')!;
    const doc = tpl.example();
    const s = solveDiagram(doc)!;
    expect(val(s.edgeResults.e6, 'v')).toBeCloseTo(1.7485, 3);
    const H = val(s.summary, 'H');
    expect(H).toBeCloseTo(val(s.summary, 'static') + val(s.summary, 'loss'), 9);
    expect(val(s.summary, 'static')).toBeCloseTo(16 + 50000 / (998.2 * 9.80665), 6);
    expect(s.checks.find((c) => c.id === 'npsh')!.ok).toBe(true);
    expect(s.highlight).toHaveLength(doc.edges.length);
  });
  it('reports a broken line', () => {
    const doc = getTemplate('pid-pump-line')!.example();
    doc.edges = doc.edges.filter((e) => e.id !== 'e5');
    expect(solveDiagram(doc)!.checks[0].ok).toBe(false);
  });
});

describe('hydraulic template', () => {
  it('pressure at the cylinder is relief setting minus losses', () => {
    const doc = getTemplate('hydraulic-circuit')!.example();
    const s = solveDiagram(doc)!;
    const pav = val(s.nodeResults.cy, 'pav');
    expect(pav).toBeLessThan(160 - 6.5 + 1e-9); // dcv 5 + check 0.5 + filter 1
    expect(pav).toBeGreaterThan(150);
    expect(s.checks.find((c) => c.id === 'force-cy')!.ok).toBe(true);
    expect(s.checks.find((c) => c.id === 'motor')!.ok).toBe(true);
    expect(s.checks.find((c) => c.id === 'suction')!.ok).toBe(true);
    expect(s.checks.some((c) => c.id.startsWith('relief-series'))).toBe(false);
  });
  it('flags a disconnected tank and a relief valve in series (real AI output)', () => {
    const doc = getTemplate('hydraulic-circuit')!.example();
    // topology AeGiS once produced: tank floating, relief valve inline
    doc.edges = [
      { id: 'sh', from: 'm', to: 'pu', kind: 'shaft', params: {} },
      { id: 'a', from: 'pu', to: 'f', kind: 'line', params: {} },
      { id: 'b', from: 'f', to: 'cv', kind: 'line', params: {} },
      { id: 'c', from: 'cv', to: 'rv', kind: 'line', params: {} },
      { id: 'd', from: 'rv', to: 'dv', kind: 'line', params: {} },
      { id: 'e', from: 'dv', to: 'cy', kind: 'line', params: {} },
    ];
    const s = solveDiagram(doc)!;
    expect(s.checks.find((c) => c.id === 'suction')!.ok).toBe(false);
    expect(s.checks.find((c) => c.id === 'relief-series-rv')!.ok).toBe(false);
    expect(s.checks.find((c) => c.id === 'isolated-tk')!.ok).toBe(false);
    expect(s.metadata.validationStatus).toBe('warning');
  });
});

describe('single-line template', () => {
  it('currents, drops, short-circuit and breaker checks', () => {
    const doc = getTemplate('electrical-single-line')!.example();
    const s = solveDiagram(doc)!;
    expect(val(s.edgeResults.c3, 'ib')).toBeCloseTo(9.116, 2);
    expect(val(s.nodeResults.l2, 'du')).toBeGreaterThan(val(s.edgeResults.c3, 'du'));
    expect(val(s.nodeResults.mb, 'ik')).toBeGreaterThan(15);
    expect(val(s.nodeResults.l2, 'ik')).toBeLessThan(val(s.nodeResults.q3, 'ik'));
    expect(s.checks.find((c) => c.id === 'in-q1')!.ok).toBe(true);
    expect(s.checks.find((c) => c.id === 'iz-c1')!.ok).toBeNull();
    expect(s.needsData.length).toBe(1);
  });
  it('In ≤ Iz runs when Iz is given', () => {
    const doc = getTemplate('electrical-single-line')!.example();
    doc.edges.find((e) => e.id === 'c1')!.params.iz_a = 50;
    const s = solveDiagram(doc)!;
    expect(s.checks.find((c) => c.id === 'iz-c1')!.ok).toBe(false);
  });
});

describe('HVAC template', () => {
  it('airflow sums and index run', () => {
    const s = solveDiagram(getTemplate('hvac-duct')!.example())!;
    expect(val(s.edgeResults.m1, 'q')).toBeCloseTo(2400, 6);
    expect(val(s.edgeResults.m2, 'q')).toBeCloseTo(1800, 6);
    expect(val(s.edgeResults.m1, 'd')).toBeGreaterThanOrEqual(val(s.edgeResults.m1, 'dcalc'));
    expect(val(s.summary, 'p')).toBeGreaterThan(0);
  });
});

describe('fault tree / FMEA / CPM / power train templates', () => {
  it('fault-tree example top probability', () => {
    const s = solveDiagram(getTemplate('fault-tree')!.example())!;
    const pa = 1 - Math.exp(-2e-5 * 720);
    const expected = 1 - (1 - pa * pa) * (1 - 5e-4) * (1 - 1e-4);
    expect(val(s.summary, 'ptop')).toBeCloseTo(expected, 12);
    expect(val(s.summary, 'ncut')).toBe(3);
  });
  it('FMEA ranks by RPN', () => {
    const s = solveDiagram(getTemplate('fmea')!.example())!;
    expect(s.summary[0].value).toBe(140);
    expect(s.highlight).toContain('m1');
  });
  it('CPM duration 35 d', () => {
    expect(val(solveDiagram(getTemplate('cpm-gantt')!.example())!.summary, 'T')).toBe(35);
  });
  it('power train torque check', () => {
    const s = solveDiagram(getTemplate('power-transmission')!.example())!;
    expect(val(s.summary, 'T')).toBeCloseTo(594.37, 1);
    expect(s.checks.find((c) => c.id === 'torque')!.ok).toBe(true);
  });
  it('flowchart example is structurally valid; dead end is reported', () => {
    const tpl = getTemplate('flowchart')!;
    expect(solveDiagram(tpl.example())!.checks.every((c) => c.ok)).toBe(true);
    const doc = tpl.example();
    doc.edges = doc.edges.filter((e) => e.id !== 'q-z');
    expect(solveDiagram(doc)!.checks.some((c) => c.id === 'o-q' && c.ok === false)).toBe(true);
  });
});

describe('AI bridge', () => {
  it('topologyProblems feeds only drawing errors back to the model', () => {
    for (const tpl of DIAGRAM_TEMPLATES) expect(topologyProblems(tpl.example())).toEqual([]);
    const doc = getTemplate('hydraulic-circuit')!.example();
    doc.nodes.find((n) => n.id === 'm')!.params.power_kw = 1; // undersized: design failure, not a drawing error
    doc.edges = doc.edges.filter((e) => e.id !== 'l0');
    const probs = topologyProblems(doc);
    expect(probs).toEqual(['Pump suction is not connected to a reservoir.', 'TK-1 is not connected to anything.']);
  });
  it('system prompt lists every template and forbids AI-computed results', () => {
    const sp = buildDiagramSystemPrompt();
    for (const t of DIAGRAM_TEMPLATES) expect(sp).toContain(`"${t.id}"`);
    expect(sp).toMatch(/Never compute or output results/);
  });
  it('round-trips a doc and lays out nodes without coordinates', () => {
    const doc = getTemplate('pid-pump-line')!.example();
    const { doc: back, warnings } = parseDiagramJson('```json\n' + docForPrompt(doc) + '\n```');
    expect(warnings).toEqual([]);
    expect(back.nodes.map((n) => n.id)).toEqual(doc.nodes.map((n) => n.id));
    expect(back.nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y))).toBe(true);
    expect(solveDiagram(back)!.summary.find((r) => r.key === 'H')!.value).toBeCloseTo(solveDiagram(doc)!.summary.find((r) => r.key === 'H')!.value as number, 9);
  });
  it('drops unknown symbols / params, clamps ranges, rejects garbage', () => {
    const { doc, warnings } = parseDiagramJson({
      templateId: 'hydraulic-circuit',
      nodes: [
        { id: 'p', symbol: 'pump', params: { flow_l_min: -5, colour: 'red' } },
        { id: 'x', symbol: 'warp_drive' },
        { id: 'c', symbol: 'cylinder', params: { bore_mm: '80', rod_mm: 45 } },
      ],
      edges: [{ from: 'p', to: 'c', kind: 'line' }, { from: 'p', to: 'x', kind: 'line' }],
    });
    expect(doc.nodes.map((n) => n.id)).toEqual(['p', 'c']);
    expect(doc.nodes[0].params.flow_l_min).toBe(0.1);
    expect(doc.nodes[1].params.bore_mm).toBe(80);
    expect(doc.edges).toHaveLength(1);
    expect(warnings.length).toBeGreaterThanOrEqual(3);
    expect(() => parseDiagramJson('no json here')).toThrow(DiagramParseError);
    expect(() => parseDiagramJson({ templateId: 'nope', nodes: [] })).toThrow(DiagramParseError);
  });
  it('edit keeps the user positions of existing nodes', () => {
    const prev = getTemplate('cpm-gantt')!.example();
    const json = JSON.parse(docForPrompt(prev));
    json.nodes.push({ id: 'g', symbol: 'task', label: 'Painting', params: { duration_d: 2 } });
    json.edges.push({ id: 'd-g', from: 'd', to: 'g', kind: 'fs', params: {} });
    const { doc } = parseDiagramJson(json, undefined, prev);
    expect(doc.nodes.find((n) => n.id === 'a')!.x).toBe(prev.nodes.find((n) => n.id === 'a')!.x);
    expect(Number.isFinite(doc.nodes.find((n) => n.id === 'g')!.x)).toBe(true);
  });
});

describe('export through the existing CAD exporters', () => {
  it('SVG and DXF from the diagram entities', () => {
    const tpl = getTemplate('electrical-single-line')!;
    const doc = tpl.example();
    const { entities, layers } = diagramToCad(doc, tpl, solveDiagram(doc), 'en', { showResults: true });
    expect(entities.length).toBeGreaterThan(doc.nodes.length + doc.edges.length);
    const svg = generateSVG(entities, layers, { theme: 'light' });
    expect(svg).toContain('<svg');
    expect(svg).toContain('QF1 63A');
    const dxf = generateDXF(entities, layers);
    expect(dxf).toContain('DIAGRAM-SYMBOLS');
  });
  it('PDF (A3 landscape, title block) from the diagram entities', async () => {
    const tpl = getTemplate('pid-pump-line')!;
    const doc = tpl.example();
    const { entities, layers } = diagramToCad(doc, tpl, solveDiagram(doc), 'tr', { showResults: true });
    const pdf = await generatePDF(entities, layers, null, { paperSize: 'A3', orientation: 'LANDSCAPE', scale: 'FIT', showTitleBlock: true, titleBlockData: { partName: doc.title } });
    expect(String.fromCharCode(...pdf.slice(0, 5))).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(2000);
  });
});
