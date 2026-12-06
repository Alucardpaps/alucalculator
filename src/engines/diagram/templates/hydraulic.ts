/**
 * Hydraulic circuit (ISO 1219-1 graphic symbols).
 * Calculation: line Δp (Darcy–Weisbach / Colebrook) + component Δp from datasheets →
 * pressure available at each cylinder; force, speed, cycle time; ISO 3320 bore check;
 * pump input power and motor check.
 */

import { FLUID_PRESETS } from '@/data/fluids/pipeFlowPresets';
import { pipeSegment } from '../calc/pipeFlow';
import { cylinderCircuit, pumpPowerKw, requiredPressureBar, smallestIsoBore } from '../calc/fluidPower';
import type { DiagramDoc, DiagramTemplate } from '../schema';
import { row, tx } from '../schema';
import { edgeNum, emptySolution, finish, globalNum, nodeNum, p, pathEdges, sym } from './common';

const vg46 = FLUID_PRESETS.find((f) => f.id === 'oil-vg46')!;

export const hydraulicTemplate: DiagramTemplate = {
  id: 'hydraulic-circuit',
  category: 'fluid-power',
  title: tx('Hydraulic circuit', 'Hidrolik devre'),
  description: tx(
    'Power unit, valves and cylinders. Pressure at each cylinder, force, speed, cycle time, ISO 3320 bore, pump power.',
    'Güç ünitesi, valfler ve silindirler. Silindirde kalan basınç, kuvvet, hız, çevrim süresi, ISO 3320 çap, pompa gücü.',
  ),
  drawingStandard: 'ISO 1219-1 / ISO 1219-2',
  methodologyType: 'empirical',
  standardReference: 'ISO 1219-1 symbols; ISO 3320 bores; Darcy–Weisbach line losses',
  methodologyCitation: 'Fluid-power fundamentals: F = p·A·η_hm, v = Q/A, P = p·Q/η (Bosch Rexroth, The Hydraulic Trainer Vol. 1)',
  symbols: [
    sym('reservoir', 'Reservoir', 'Tank', 40, 24, [{ k: 'poly', pts: [[-20, -12], [-20, 12], [20, 12], [20, -12]] }], [], 'TK'),
    sym('pump', 'Hydraulic pump (fixed)', 'Hidrolik pompa (sabit)', 40, 40, [
      { k: 'circle', cx: 0, cy: 0, r: 18 },
      { k: 'poly', pts: [[0, -18], [-6, -8], [6, -8]], closed: true, fill: true },
    ], [
      p('flow_l_min', 'Delivery Q', 'Debi Q', 'flow_l_min', 40, 0.1, 10000),
      p('eta_total', 'Overall efficiency η', 'Toplam verim η', 'efficiency', 0.85, 0.1, 1),
    ], 'P'),
    sym('motor', 'Electric motor', 'Elektrik motoru', 40, 40, [
      { k: 'circle', cx: 0, cy: 0, r: 18 },
      { k: 'text', x: 0, y: 0, s: 'M', size: 14 },
    ], [p('power_kw', 'Rated power', 'Nominal güç', 'power_kw', 11, 0.01, 10000)], 'M'),
    sym('relief', 'Pressure relief valve', 'Emniyet valfi', 36, 36, [
      { k: 'rect', x: -16, y: -16, w: 32, h: 32 },
      { k: 'line', x1: -6, y1: 12, x2: 6, y2: -12 },
      { k: 'poly', pts: [[6, -12], [1, -9], [7, -6]], closed: true, fill: true },
      { k: 'poly', pts: [[16, 0], [20, -4], [24, 4], [28, -4], [32, 0]] },
    ], [p('p_set_bar', 'Set pressure', 'Ayar basıncı', 'pressure_bar', 160, 1, 1000)], 'RV'),
    sym('dcv43', '4/3 directional valve', '4/3 yön valfi', 90, 30, [
      { k: 'rect', x: -45, y: -15, w: 30, h: 30 },
      { k: 'rect', x: -15, y: -15, w: 30, h: 30 },
      { k: 'rect', x: 15, y: -15, w: 30, h: 30 },
      { k: 'line', x1: -38, y1: 12, x2: -22, y2: -12 },
      { k: 'line', x1: -22, y1: 12, x2: -38, y2: -12 },
      { k: 'line', x1: 22, y1: 12, x2: 22, y2: -12 },
      { k: 'line', x1: 38, y1: 12, x2: 38, y2: -12 },
      { k: 'line', x1: -5, y1: -15, x2: -5, y2: -8 },
      { k: 'line', x1: 5, y1: -15, x2: 5, y2: -8 },
    ], [p('dp_bar', 'Δp at rated flow (datasheet)', 'Nominal debide Δp (katalog)', 'pressure_bar', 5, 0, 200)], 'YV'),
    sym('check', 'Check valve', 'Çekvalf', 30, 24, [
      { k: 'circle', cx: 0, cy: 0, r: 6 },
      { k: 'poly', pts: [[-12, -10], [0, 6], [12, -10]] },
    ], [p('dp_bar', 'Cracking + flow Δp', 'Açma + akış Δp', 'pressure_bar', 0.5, 0, 50)], 'CV'),
    sym('filter', 'Filter', 'Filtre', 30, 30, [
      { k: 'poly', pts: [[-15, 0], [0, -15], [15, 0], [0, 15]], closed: true },
      { k: 'line', x1: -10, y1: 0, x2: 10, y2: 0, dash: true },
    ], [p('dp_bar', 'Δp clean element (datasheet)', 'Temiz eleman Δp (katalog)', 'pressure_bar', 1, 0, 50)], 'F'),
    sym('cylinder', 'Double-acting cylinder', 'Çift etkili silindir', 110, 34, [
      { k: 'rect', x: -55, y: -17, w: 80, h: 34 },
      { k: 'rect', x: -20, y: -17, w: 6, h: 34, fill: true },
      { k: 'rect', x: -14, y: -4, w: 69, h: 8 },
    ], [
      p('bore_mm', 'Bore D', 'Piston çapı D', 'diameter_mm', 63, 8, 1000),
      p('rod_mm', 'Rod d', 'Mil çapı d', 'diameter_mm', 36, 4, 900),
      p('stroke_mm', 'Stroke', 'Strok', 'diameter_mm', 500, 1, 20000),
      p('load_kn', 'Load to push', 'İtilecek yük', 'force_kn', 30, 0, 100000),
      p('eta_hm', 'Hydro-mechanical η', 'Hidro-mekanik η', 'efficiency', 0.95, 0.5, 1),
    ], 'C'),
  ],
  edgeKinds: [
    {
      id: 'line',
      title: tx('Working line', 'Çalışma hattı'),
      style: 'solid',
      arrow: true,
      params: [
        p('length_m', 'Length', 'Uzunluk', 'length_m', 2, 0, 10000),
        p('d_mm', 'Internal diameter', 'İç çap', 'diameter_mm', 12, 1, 500),
      ],
    },
    { id: 'pilot', title: tx('Pilot / drain line', 'Pilot / drenaj hattı'), style: 'dashed', arrow: false, params: [] },
    { id: 'shaft', title: tx('Mechanical shaft', 'Mekanik mil'), style: 'double', arrow: false, params: [] },
  ],
  globals: [
    p('rho', 'Oil density ρ', 'Yağ yoğunluğu ρ', 'density_kg_m3', vg46.rho, 500, 2000),
    p('mu', 'Oil dynamic viscosity μ', 'Yağ dinamik viskozitesi μ', 'viscosity_pa_s', vg46.mu, 1e-4, 5),
  ],
  aiHint:
    'Every node must be connected. Required topology: reservoir → pump "line" edge (suction); motor → pump "shaft" edge. Pressure line with "line" edges: pump → filter → check → 4/3 valve → cylinder. The relief valve is NOT in series: connect it as a branch with a "pilot" edge from the filter (pressure line) to the relief valve. Each cylinder needs bore_mm, rod_mm, stroke_mm and load_kn.',
  related: [{ href: '/cylinders', label: tx('Cylinder design (ISO 6020)', 'Silindir tasarımı (ISO 6020)') }],
  example(): DiagramDoc {
    return {
      version: 1,
      templateId: 'hydraulic-circuit',
      title: 'Press cylinder circuit',
      globals: {},
      nodes: [
        { id: 'tk', symbol: 'reservoir', label: 'TK-1', x: 120, y: 420, params: {} },
        { id: 'm', symbol: 'motor', label: 'M1', x: 40, y: 330, params: { power_kw: 15 } },
        { id: 'pu', symbol: 'pump', label: 'P1', x: 120, y: 330, params: { flow_l_min: 40, eta_total: 0.85 } },
        { id: 'f', symbol: 'filter', label: 'F1', x: 120, y: 250, params: { dp_bar: 1 } },
        { id: 'rv', symbol: 'relief', label: 'RV1', x: 240, y: 250, params: { p_set_bar: 160 } },
        { id: 'cv', symbol: 'check', label: 'CV1', x: 120, y: 180, params: { dp_bar: 0.5 } },
        { id: 'dv', symbol: 'dcv43', label: 'YV1', x: 120, y: 110, params: { dp_bar: 5 } },
        { id: 'cy', symbol: 'cylinder', label: 'C1', x: 340, y: 40, params: { bore_mm: 63, rod_mm: 36, stroke_mm: 500, load_kn: 40, eta_hm: 0.95 } },
      ],
      edges: [
        { id: 'sh', from: 'm', to: 'pu', kind: 'shaft', params: {} },
        { id: 'l0', from: 'tk', to: 'pu', kind: 'line', params: { length_m: 0.6, d_mm: 25 } },
        { id: 'l1', from: 'pu', to: 'f', kind: 'line', params: { length_m: 0.5, d_mm: 12 } },
        { id: 'l2', from: 'f', to: 'cv', kind: 'line', params: { length_m: 0.5, d_mm: 12 } },
        { id: 'l3', from: 'f', to: 'rv', kind: 'pilot', params: {} },
        { id: 'l4', from: 'cv', to: 'dv', kind: 'line', params: { length_m: 1, d_mm: 12 } },
        { id: 'l5', from: 'dv', to: 'cy', kind: 'line', params: { length_m: 4, d_mm: 12 } },
      ],
    };
  },
  solve(doc) {
    const tpl = hydraulicTemplate;
    const sol = emptySolution();
    const warnings: string[] = [];
    const rho = globalNum(tpl, doc, 'rho');
    const mu = globalNum(tpl, doc, 'mu');
    const pump = doc.nodes.find((n) => n.symbol === 'pump');
    const relief = doc.nodes.find((n) => n.symbol === 'relief');
    if (!pump) {
      sol.checks.push({ id: 'pump', ok: false, message: tx('The circuit needs a pump.', 'Devrede pompa olmalı.') });
      return finish(tpl, doc, sol, [], ['ERROR: no pump']);
    }
    const qLmin = nodeNum(tpl, pump, 'flow_l_min');
    const pSet = relief ? nodeNum(tpl, relief, 'p_set_bar') : NaN;
    if (!relief) sol.checks.push({ id: 'relief', ok: false, message: tx('No pressure relief valve: system pressure is unbounded.', 'Emniyet valfi yok: sistem basıncı sınırsız.') });
    const lines = doc.edges.filter((e) => e.kind === 'line');
    const lineGraph = { ...doc, edges: lines };
    const nodeById = new Map(doc.nodes.map((n) => [n.id, n]));

    // Topology (ISO 1219-2 circuit conventions): suction from a reservoir,
    // relief valve as a branch off the pressure line — never in series.
    const suction = lines.some((e) => {
      const other = e.to === pump.id ? e.from : e.from === pump.id ? e.to : undefined;
      return other !== undefined && nodeById.get(other)?.symbol === 'reservoir';
    });
    sol.checks.push({
      id: 'suction',
      target: pump.id,
      ok: suction,
      message: suction
        ? tx('Pump suction line from reservoir', 'Pompa emişi tanktan')
        : tx('Pump suction is not connected to a reservoir.', 'Pompa emişi bir tanka bağlı değil.'),
    });

    // line results at pump flow
    for (const e of lines) {
      const r = pipeSegment({ q: qLmin / 60000, d: edgeNum(tpl, e, 'd_mm') / 1000, length: edgeNum(tpl, e, 'length_m'), roughness: 0, sumK: 0, rho, mu });
      sol.edgeResults[e.id] = [
        row('v', 'Velocity', 'Hız', r.velocity, 'm/s', 2),
        row('re', 'Reynolds', 'Reynolds', r.re, '', 0),
        row('dp', 'Pressure drop', 'Basınç kaybı', r.dp / 1e5, 'bar', 3),
      ];
    }
    const pumpKw = pumpPowerKw(Number.isFinite(pSet) ? pSet : 0, qLmin, nodeNum(tpl, pump, 'eta_total'));
    sol.nodeResults[pump.id] = [row('P', 'Input power at relief setting', 'Emniyet ayarında giriş gücü', pumpKw, 'kW', 2)];
    sol.summary.push(row('Q', 'Pump flow', 'Pompa debisi', qLmin, 'L/min', 1), row('P', 'Pump input power', 'Pompa giriş gücü', pumpKw, 'kW', 2));
    const motorEdge = doc.edges.find((e) => e.kind === 'shaft' && (e.to === pump.id || e.from === pump.id));
    const motor = motorEdge ? nodeById.get(motorEdge.from === pump.id ? motorEdge.to : motorEdge.from) : undefined;
    if (motor && motor.symbol === 'motor' && Number.isFinite(pSet)) {
      const pm = nodeNum(tpl, motor, 'power_kw');
      sol.checks.push({ id: 'motor', target: motor.id, ok: pm >= pumpKw, message: tx(`Motor ${pm} kW vs required ${pumpKw.toFixed(2)} kW`, `Motor ${pm} kW / gerekli ${pumpKw.toFixed(2)} kW`) });
    }

    for (const cyl of doc.nodes.filter((n) => n.symbol === 'cylinder')) {
      const path = pathEdges(lineGraph, pump.id, cyl.id);
      if (!path) {
        sol.checks.push({ id: `path-${cyl.id}`, target: cyl.id, ok: false, message: tx(`${cyl.label}: no working line from the pump.`, `${cyl.label}: pompadan çalışma hattı yok.`) });
        continue;
      }
      const seriesRelief = path.map((e) => nodeById.get(e.to)!).find((n) => n.symbol === 'relief');
      if (seriesRelief) {
        sol.checks.push({
          id: `relief-series-${seriesRelief.id}`,
          target: seriesRelief.id,
          ok: false,
          message: tx(
            `${seriesRelief.label}: relief valve is in series with the working line; it must branch off the pressure line to tank.`,
            `${seriesRelief.label}: emniyet valfi çalışma hattına seri bağlı; basınç hattından tanka branşman olmalı.`,
          ),
        });
      }
      let lossBar = 0;
      for (const e of path) {
        lossBar += Number((sol.edgeResults[e.id].find((r) => r.key === 'dp')!.value as number));
        const n = nodeById.get(e.to)!;
        if (['dcv43', 'check', 'filter'].includes(n.symbol)) lossBar += nodeNum(tpl, n, 'dp_bar');
      }
      const pAvail = (Number.isFinite(pSet) ? pSet : 0) - lossBar;
      const bore = nodeNum(tpl, cyl, 'bore_mm');
      const rod = nodeNum(tpl, cyl, 'rod_mm');
      const eta = nodeNum(tpl, cyl, 'eta_hm');
      const load = nodeNum(tpl, cyl, 'load_kn');
      if (rod >= bore) {
        sol.checks.push({ id: `rod-${cyl.id}`, target: cyl.id, ok: false, message: tx('Rod diameter must be smaller than the bore.', 'Mil çapı piston çapından küçük olmalı.') });
        continue;
      }
      const r = cylinderCircuit({ boreMm: bore, rodMm: rod, strokeMm: nodeNum(tpl, cyl, 'stroke_mm'), pressureBar: pAvail, flowLMin: qLmin, etaHm: eta });
      const pReq = requiredPressureBar(load, bore, eta);
      sol.nodeResults[cyl.id] = [
        row('pav', 'Pressure at port', 'Porttaki basınç', pAvail, 'bar', 1),
        row('preq', 'Pressure for load', 'Yük için basınç', pReq, 'bar', 1),
        row('fe', 'Extend force', 'İtme kuvveti', r.forceExtendKn, 'kN', 2),
        row('fr', 'Retract force', 'Çekme kuvveti', r.forceRetractKn, 'kN', 2),
        row('ve', 'Extend speed', 'İleri hız', r.speedExtendMs, 'm/s', 3),
        row('vr', 'Retract speed', 'Geri hız', r.speedRetractMs, 'm/s', 3),
        row('tc', 'Cycle time', 'Çevrim süresi', r.cycleTimeS, 's', 2),
      ];
      sol.highlight.push(...path.map((e) => e.id));
      sol.checks.push({
        id: `force-${cyl.id}`,
        target: cyl.id,
        ok: r.forceExtendKn >= load,
        message: tx(`${cyl.label}: ${r.forceExtendKn.toFixed(1)} kN available for ${load} kN load`, `${cyl.label}: ${load} kN yük için ${r.forceExtendKn.toFixed(1)} kN mevcut`),
      });
      const iso = smallestIsoBore(load, pAvail, eta);
      sol.summary.push(row(`iso-${cyl.id}`, `${cyl.label}: smallest ISO 3320 bore`, `${cyl.label}: en küçük ISO 3320 çap`, iso ?? '> 250', 'mm', 0));
    }
    return finish(tpl, doc, sol, ['single actuator moves at a time with full pump flow', 'return-line back pressure neglected', 'hydraulically smooth lines'], warnings);
  },
};
