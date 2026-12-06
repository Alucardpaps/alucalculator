/**
 * HVAC supply-duct network — equal-friction sizing.
 * Airflow per duct = sum of the terminals downstream; diameter from the target friction rate
 * (Darcy–Weisbach + Colebrook), rounded up to ISO 3 R20; rectangular size from Huebscher;
 * path pressure to every terminal, index (critical) run and fan static pressure.
 */

import { FLUID_PRESETS } from '@/data/fluids/pipeFlowPresets';
import { equalFrictionDiameter, rectangleForDe, roundUpR20 } from '../calc/duct';
import { pipeSegment } from '../calc/pipeFlow';
import type { DiagramDoc, DiagramEdge, DiagramNode, DiagramTemplate } from '../schema';
import { row, tx } from '../schema';
import { edgeNum, emptySolution, finish, globalNum, nodeNum, outEdges, p, sym } from './common';

const air = FLUID_PRESETS.find((f) => f.id === 'air-stp')!;

export const hvacTemplate: DiagramTemplate = {
  id: 'hvac-duct',
  category: 'hvac',
  title: tx('HVAC duct network', 'HVAC kanal şebekesi'),
  description: tx(
    'Fan → ducts → terminals. Equal-friction sizing, round and rectangular sizes, index run and fan pressure.',
    'Fan → kanallar → menfezler. Eşit sürtünme boyutlandırma, yuvarlak ve dikdörtgen ölçüler, kritik hat ve fan basıncı.',
  ),
  drawingStandard: 'EN 12792 terminology; ISO 14617 style symbols',
  methodologyType: 'empirical',
  standardReference: 'Equal-friction method; Huebscher equivalent diameter; ISO 3 R20 sizes (EN 1506)',
  methodologyCitation: 'ASHRAE Handbook — Fundamentals, ch. 21 (Duct design); Colebrook (1939)',
  symbols: [
    sym('fan', 'Supply fan', 'Besleme fanı', 44, 44, [
      { k: 'circle', cx: 0, cy: 0, r: 20 },
      { k: 'poly', pts: [[0, 0], [8, -16], [-4, -10]], closed: true },
      { k: 'poly', pts: [[0, 0], [-16, 8], [-10, -4]], closed: true },
      { k: 'poly', pts: [[0, 0], [8, 16], [12, 4]], closed: true },
    ], [], 'SF'),
    sym('junction', 'Branch / tee', 'Branşman / te', 16, 16, [{ k: 'circle', cx: 0, cy: 0, r: 6, fill: true }], [], 'J'),
    sym('damper', 'Volume damper', 'Debi damperi', 30, 20, [
      { k: 'rect', x: -15, y: -10, w: 30, h: 20 },
      { k: 'line', x1: -10, y1: 8, x2: 10, y2: -8 },
    ], [p('k', 'Loss coefficient K (open)', 'Kayıp katsayısı K (açık)', 'loss_coefficient', 0.2, 0, 100)], 'VD'),
    sym('diffuser', 'Supply diffuser', 'Besleme anemostadı', 30, 30, [
      { k: 'rect', x: -15, y: -15, w: 30, h: 30 },
      { k: 'line', x1: -15, y1: -15, x2: 15, y2: 15 },
      { k: 'line', x1: -15, y1: 15, x2: 15, y2: -15 },
    ], [
      p('airflow_m3_h', 'Airflow', 'Hava debisi', 'airflow_m3_h', 500, 1, 1e6),
      p('dp_pa', 'Terminal Δp (datasheet)', 'Menfez Δp (katalog)', 'pressure_pa', 25, 0, 2000),
    ], 'D'),
  ],
  edgeKinds: [
    {
      id: 'duct',
      title: tx('Duct', 'Kanal'),
      style: 'thick',
      arrow: true,
      params: [
        p('length_m', 'Length', 'Uzunluk', 'length_m', 5, 0, 10000),
        p('sum_k', 'Fittings ΣK', 'Ek parça ΣK', 'loss_coefficient', 0, 0, 100),
        p('aspect', 'Rectangular aspect a/b (0 = round)', 'Dikdörtgen en/boy a/b (0 = yuvarlak)', 'ratio', 0, 0, 8),
      ],
    },
  ],
  globals: [
    p('friction_pa_m', 'Design friction rate', 'Tasarım sürtünme oranı', 'friction_pa_m', 1, 0.1, 10, {
      help: tx('Design choice of the engineer (commonly about 0.8–1.2 Pa/m for low-velocity supply).', 'Mühendisin tasarım seçimi (düşük hızlı beslemede tipik 0,8–1,2 Pa/m).'),
    }),
    p('rho', 'Air density ρ', 'Hava yoğunluğu ρ', 'density_kg_m3', air.rho, 0.5, 2),
    p('mu', 'Air dynamic viscosity μ', 'Hava dinamik viskozitesi μ', 'viscosity_pa_s', air.mu, 1e-6, 1e-4),
    p('roughness_mm', 'Duct roughness ε (galvanised ≈ 0.09)', 'Kanal pürüzlülüğü ε (galvaniz ≈ 0,09)', 'roughness_mm', 0.09, 0, 5),
  ],
  aiHint: 'Tree rooted at one "fan". Use "junction" nodes for branches, "diffuser" terminals with airflow_m3_h. All connections are "duct" edges directed away from the fan.',
  example(): DiagramDoc {
    const n = (id: string, symbol: string, label: string, x: number, y: number, params: Record<string, number> = {}): DiagramNode => ({ id, symbol, label, x, y, params });
    const e = (id: string, from: string, to: string, params: Record<string, number>): DiagramEdge => ({ id, from, to, kind: 'duct', params });
    return {
      version: 1,
      templateId: 'hvac-duct',
      title: 'Office supply air',
      globals: {},
      nodes: [
        n('f', 'fan', 'AHU-1', 40, 200),
        n('j1', 'junction', 'J1', 200, 200),
        n('j2', 'junction', 'J2', 360, 200),
        n('d1', 'diffuser', 'D1', 200, 80, { airflow_m3_h: 600 }),
        n('d2', 'diffuser', 'D2', 360, 80, { airflow_m3_h: 600 }),
        n('d3', 'diffuser', 'D3', 520, 200, { airflow_m3_h: 800 }),
        n('d4', 'diffuser', 'D4', 360, 320, { airflow_m3_h: 400 }),
      ],
      edges: [
        e('m1', 'f', 'j1', { length_m: 8, sum_k: 0.3, aspect: 2 }),
        e('b1', 'j1', 'd1', { length_m: 4, sum_k: 1.2 }),
        e('m2', 'j1', 'j2', { length_m: 10, sum_k: 0.2, aspect: 2 }),
        e('b2', 'j2', 'd2', { length_m: 4, sum_k: 1.2 }),
        e('m3', 'j2', 'd3', { length_m: 12, sum_k: 0.6 }),
        e('b4', 'j2', 'd4', { length_m: 6, sum_k: 1.2 }),
      ],
    };
  },
  solve(doc) {
    const tpl = hvacTemplate;
    const sol = emptySolution();
    const R = globalNum(tpl, doc, 'friction_pa_m');
    const rho = globalNum(tpl, doc, 'rho');
    const mu = globalNum(tpl, doc, 'mu');
    const eps = globalNum(tpl, doc, 'roughness_mm') / 1000;
    const fan = doc.nodes.find((n) => n.symbol === 'fan');
    if (!fan) {
      sol.checks.push({ id: 'fan', ok: false, message: tx('The network needs a fan.', 'Şebekede fan olmalı.') });
      return finish(tpl, doc, sol, [], ['ERROR: no fan']);
    }
    const byId = new Map(doc.nodes.map((n) => [n.id, n]));
    const flow = new Map<string, number>();
    const seen = new Set<string>();
    const down = (id: string): number => {
      if (flow.has(id)) return flow.get(id)!;
      if (seen.has(id)) throw new Error('cycle');
      seen.add(id);
      const n = byId.get(id)!;
      let q = n.symbol === 'diffuser' ? nodeNum(tpl, n, 'airflow_m3_h') : 0;
      for (const e of outEdges(doc, id)) if (byId.has(e.to)) q += down(e.to);
      flow.set(id, q);
      return q;
    };
    try {
      down(fan.id);
    } catch {
      sol.checks.push({ id: 'topology', ok: false, message: tx('Duct network must be a tree.', 'Kanal şebekesi ağaç yapısında olmalı.') });
      return finish(tpl, doc, sol, [], ['ERROR: loop']);
    }
    const paths: { terminal: DiagramNode; dp: number; edges: string[] }[] = [];
    const walk = (id: string, dpUp: number, trail: string[]) => {
      const n = byId.get(id)!;
      let dp = dpUp;
      if (n.symbol === 'damper') {
        const inE = doc.edges.find((e) => e.to === id);
        const v = inE ? Number(sol.edgeResults[inE.id]?.find((r) => r.key === 'v')?.value ?? 0) : 0;
        const dpd = nodeNum(tpl, n, 'k') * (rho * v * v) / 2;
        dp += dpd;
        sol.nodeResults[id] = [row('dp', 'Pressure drop', 'Basınç kaybı', dpd, 'Pa', 1)];
      }
      if (n.symbol === 'diffuser') {
        dp += nodeNum(tpl, n, 'dp_pa');
        paths.push({ terminal: n, dp, edges: trail });
        sol.nodeResults[id] = [row('q', 'Airflow', 'Hava debisi', flow.get(id)!, 'm³/h', 0), row('pt', 'Path pressure from fan', 'Fandan hat basıncı', dp, 'Pa', 1)];
      }
      for (const e of outEdges(doc, id)) {
        if (!byId.has(e.to)) continue;
        const q = flow.get(e.to)! / 3600;
        if (q <= 0) {
          walk(e.to, dp, [...trail, e.id]);
          continue;
        }
        const dCalc = equalFrictionDiameter(q, R, rho, mu, eps);
        const dMm = roundUpR20(dCalc * 1000);
        const aspect = edgeNum(tpl, e, 'aspect');
        const seg = pipeSegment({ q, d: dMm / 1000, length: edgeNum(tpl, e, 'length_m'), roughness: eps, sumK: edgeNum(tpl, e, 'sum_k'), rho, mu });
        const rows = [
          row('d', 'Selected Ø (R20)', 'Seçilen Ø (R20)', dMm, 'mm', 0),
          row('q', 'Airflow', 'Hava debisi', q * 3600, 'm³/h', 0),
          row('dcalc', 'Equal-friction Ø', 'Eşit sürtünme Ø', dCalc * 1000, 'mm', 0),
          row('v', 'Velocity', 'Hız', seg.velocity, 'm/s', 2),
          row('R', 'Friction rate', 'Sürtünme oranı', seg.gradient, 'Pa/m', 2),
          row('dp', 'Pressure drop', 'Basınç kaybı', seg.dp, 'Pa', 1),
        ];
        if (aspect > 0) {
          const r = rectangleForDe(dCalc * 1000, aspect);
          rows.splice(3, 0, row('rect', 'Rectangular a × b', 'Dikdörtgen a × b', `${Math.ceil(r.a / 10) * 10} × ${Math.ceil(r.b / 10) * 10}`, 'mm'));
        }
        sol.edgeResults[e.id] = rows;
        walk(e.to, dp + seg.dp, [...trail, e.id]);
      }
    };
    walk(fan.id, 0, []);
    if (!paths.length) {
      sol.checks.push({ id: 'terminals', ok: false, message: tx('No terminals connected to the fan.', 'Fana bağlı menfez yok.') });
      return finish(tpl, doc, sol, [], ['ERROR: no terminals']);
    }
    const index = paths.reduce((a, b) => (b.dp > a.dp ? b : a));
    sol.highlight = [...index.edges, index.terminal.id];
    const qFan = flow.get(fan.id)!;
    sol.nodeResults[fan.id] = [row('q', 'Fan airflow', 'Fan debisi', qFan, 'm³/h', 0), row('p', 'Fan pressure (index run)', 'Fan basıncı (kritik hat)', index.dp, 'Pa', 1)];
    sol.summary.push(
      row('q', 'Total airflow', 'Toplam hava debisi', qFan, 'm³/h', 0),
      row('p', 'Fan pressure for the index run', 'Kritik hat için fan basıncı', index.dp, 'Pa', 1),
      row('idx', 'Index terminal', 'Kritik menfez', index.terminal.label, ''),
    );
    for (const pth of paths) {
      const excess = index.dp - pth.dp;
      if (excess > 0.5) sol.summary.push(row(`bal-${pth.terminal.id}`, `${pth.terminal.label}: excess to balance`, `${pth.terminal.label}: dengelenecek fazla basınç`, excess, 'Pa', 1));
    }
    return finish(tpl, doc, sol, ['standard air, incompressible', 'fittings by ΣK per duct', 'duct sized round; rectangular from Huebscher De with same friction rate'], []);
  },
};
