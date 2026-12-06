/**
 * P&ID — pumped pipe line (ISO 10628-2 symbols, ISA-5.1 instrument tags).
 * Calculation: Darcy–Weisbach + Colebrook–White per pipe, ΣK minor losses, equipment Δp,
 * pump total head, hydraulic / shaft power, NPSHa vs NPSHr.
 */

import { FLUID_PRESETS, STANDARD_FITTINGS } from '@/data/fluids/pipeFlowPresets';
import { G, P_ATM_KPA, hydraulicPower, npshAvailable, pipeSegment, pumpHead } from '../calc/pipeFlow';
import type { DiagramDoc, DiagramEdge, DiagramNode, DiagramTemplate } from '../schema';
import { row, tx } from '../schema';
import { arcPts, box, edgeNum, emptySolution, finish, globalNum, nodeNum, p, pathEdges, sym } from './common';

const water = FLUID_PRESETS.find((f) => f.id === 'water-20')!;
const kOf = (id: string) => STANDARD_FITTINGS.find((f) => f.id === id)!.k;

const elev = p('elevation_m', 'Elevation', 'Kot', 'elevation_m', 0, -500, 5000);

export const pidTemplate: DiagramTemplate = {
  id: 'pid-pump-line',
  category: 'process',
  title: tx('P&ID — pumped line', 'P&ID — pompalı hat'),
  description: tx(
    'Tank → pump → valves → equipment → tank. Velocity, Re, friction factor, pressure drop, pump head, power and NPSHa.',
    'Tank → pompa → vanalar → ekipman → tank. Hız, Re, sürtünme faktörü, basınç kaybı, pompa basma yüksekliği, güç ve NPSHa.',
  ),
  drawingStandard: 'ISO 10628-2 / ISA-5.1',
  methodologyType: 'empirical',
  standardReference: 'Darcy–Weisbach; Colebrook–White (1939); Crane TP-410 K values',
  methodologyCitation: 'Colebrook, C. F. (1939) J. ICE 11:133; F. M. White, Fluid Mechanics, ch. 6 & 11',
  symbols: [
    sym('tank', 'Tank / vessel', 'Tank / kap', 60, 80, [
      { k: 'poly', pts: [[-30, -28], ...arcPts(0, -28, 30, 180, 360, 10), [30, 40], [-30, 40]], closed: true },
      { k: 'line', x1: -30, y1: 0, x2: 30, y2: 0, dash: true },
    ], [
      p('level_m', 'Liquid surface elevation', 'Sıvı yüzeyi kotu', 'elevation_m', 0, -500, 5000),
      p('pressure_kpa_g', 'Gas-space pressure (gauge)', 'Gaz boşluğu basıncı (gösterge)', 'pressure_kpa', 0, -100, 100000),
    ], 'T'),
    sym('pump', 'Centrifugal pump', 'Santrifüj pompa', 40, 40, [
      { k: 'circle', cx: 0, cy: 0, r: 18 },
      { k: 'line', x1: -9, y1: -15.6, x2: 18, y2: 0 },
      { k: 'line', x1: -9, y1: 15.6, x2: 18, y2: 0 },
    ], [
      elev,
      p('efficiency', 'Pump efficiency η', 'Pompa verimi η', 'efficiency', 0.7, 0.05, 1),
      p('npshr_m', 'NPSHr (manufacturer curve)', 'NPSHr (üretici eğrisi)', 'head_m', '', 0, 100, { optional: true }),
    ], 'P'),
    sym('gate_valve', 'Gate valve', 'Sürgülü vana', 30, 20, [
      { k: 'poly', pts: [[-15, -9], [15, 9], [15, -9], [-15, 9]], closed: true },
    ], [p('k', 'Loss coefficient K', 'Kayıp katsayısı K', 'loss_coefficient', kOf('valve_gate'), 0, 1000)], 'V'),
    sym('globe_valve', 'Globe valve', 'Glob vana', 30, 20, [
      { k: 'poly', pts: [[-15, -9], [15, 9], [15, -9], [-15, 9]], closed: true },
      { k: 'circle', cx: 0, cy: 0, r: 3, fill: true },
    ], [p('k', 'Loss coefficient K', 'Kayıp katsayısı K', 'loss_coefficient', kOf('valve_globe'), 0, 1000)], 'V'),
    sym('check_valve', 'Check valve', 'Çekvalf', 30, 20, [
      { k: 'poly', pts: [[-15, -9], [15, 9], [15, -9], [-15, 9]], closed: true },
      { k: 'line', x1: 15, y1: -9, x2: 15, y2: 9 },
    ], [p('k', 'Loss coefficient K', 'Kayıp katsayısı K', 'loss_coefficient', kOf('valve_check'), 0, 1000)], 'V'),
    sym('heat_exchanger', 'Heat exchanger', 'Isı eşanjörü', 44, 44, [
      { k: 'circle', cx: 0, cy: 0, r: 20 },
      { k: 'poly', pts: [[-20, 0], [-10, -10], [0, 10], [10, -10], [20, 0]] },
    ], [p('dp_kpa', 'Pressure drop (datasheet)', 'Basınç kaybı (katalog)', 'pressure_kpa', 30, 0, 10000)], 'E'),
    sym('strainer', 'Strainer / filter', 'Süzgeç / filtre', 30, 24, [
      { k: 'poly', pts: [[-15, 0], [0, -12], [15, 0], [0, 12]], closed: true },
      { k: 'line', x1: -8, y1: 0, x2: 8, y2: 0, dash: true },
    ], [p('dp_kpa', 'Pressure drop (datasheet)', 'Basınç kaybı (katalog)', 'pressure_kpa', 10, 0, 10000)], 'F'),
    sym('flow_meter', 'Flow transmitter (FT)', 'Debi transmitteri (FT)', 30, 30, [
      { k: 'circle', cx: 0, cy: 0, r: 14 },
      { k: 'line', x1: -14, y1: 0, x2: 14, y2: 0 },
      { k: 'text', x: 0, y: -4, s: 'FT', size: 7 },
    ], [p('k', 'Loss coefficient K', 'Kayıp katsayısı K', 'loss_coefficient', 0, 0, 1000)], 'FT'),
    sym('pressure_gauge', 'Pressure indicator (PI)', 'Basınç göstergesi (PI)', 30, 30, [
      { k: 'circle', cx: 0, cy: 0, r: 14 },
      { k: 'text', x: 0, y: 0, s: 'PI', size: 7 },
    ], [], 'PI'),
  ],
  edgeKinds: [
    {
      id: 'pipe',
      title: tx('Process pipe', 'Proses borusu'),
      style: 'thick',
      arrow: true,
      params: [
        p('length_m', 'Length', 'Uzunluk', 'length_m', 10, 0, 100000),
        p('d_mm', 'Internal diameter', 'İç çap', 'diameter_mm', 80, 1, 5000),
        p('roughness_mm', 'Roughness ε', 'Pürüzlülük ε', 'roughness_mm', 0.045, 0, 10),
        p('sum_k', 'Fittings ΣK', 'Ek parça ΣK', 'loss_coefficient', 0, 0, 1000),
      ],
    },
    { id: 'signal', title: tx('Instrument signal', 'Enstrüman sinyali'), style: 'dashed', arrow: false, params: [] },
  ],
  globals: [
    p('flow_m3_h', 'Design flow', 'Tasarım debisi', 'flow_m3_h', 30, 0.001, 1e6),
    p('rho', 'Density ρ', 'Yoğunluk ρ', 'density_kg_m3', water.rho, 0.1, 30000),
    p('mu', 'Dynamic viscosity μ', 'Dinamik viskozite μ', 'viscosity_pa_s', water.mu, 1e-7, 100),
    p('pv_kpa', 'Vapour pressure (abs)', 'Buhar basıncı (mutlak)', 'pressure_kpa', water.pv, 0, 100000),
    p('patm_kpa', 'Atmospheric pressure', 'Atmosfer basıncı', 'pressure_kpa', P_ATM_KPA, 1, 200),
  ],
  aiHint:
    'Linear process line: exactly one source tank (no incoming pipe) and one destination tank (no outgoing pipe), one pump between them. Put valves, strainers, heat exchangers and flow meters in series on "pipe" edges. Elevations in metres; pipe d_mm is the internal diameter.',
  related: [{ href: '/fluid-dynamics', label: tx('Fluid dynamics suite', 'Akışkanlar dinamiği') }],
  example(): DiagramDoc {
    const n = (id: string, symbol: string, label: string, x: number, y: number, params: Record<string, number | string> = {}): DiagramNode => ({ id, symbol, label, x, y, params });
    const e = (id: string, from: string, to: string, params: Record<string, number> = {}): DiagramEdge => ({ id, from, to, kind: 'pipe', params });
    return {
      version: 1,
      templateId: 'pid-pump-line',
      title: 'Cooling water transfer',
      globals: { flow_m3_h: 30 },
      nodes: [
        n('t1', 'tank', 'T-101', 84, 264, { level_m: 2, pressure_kpa_g: 0 }),
        n('s1', 'strainer', 'F-101', 238, 312),
        n('v1', 'gate_valve', 'V-101', 350, 312),
        n('p1', 'pump', 'P-101', 476, 312, { elevation_m: 0.5, efficiency: 0.72, npshr_m: 3 }),
        n('c1', 'check_valve', 'V-102', 602, 312),
        n('ft', 'flow_meter', 'FT-101', 714, 312),
        n('hx', 'heat_exchanger', 'E-101', 840, 312, { dp_kpa: 35 }),
        n('v2', 'globe_valve', 'V-103', 966, 216),
        n('t2', 'tank', 'T-102', 1106, 120, { level_m: 18, pressure_kpa_g: 50 }),
      ],
      edges: [
        e('e1', 't1', 's1', { length_m: 2, d_mm: 102.3, sum_k: kOf('pipe_entrance') }),
        e('e2', 's1', 'v1', { length_m: 1, d_mm: 102.3 }),
        e('e3', 'v1', 'p1', { length_m: 1.5, d_mm: 102.3 }),
        e('e4', 'p1', 'c1', { length_m: 1, d_mm: 77.9 }),
        e('e5', 'c1', 'ft', { length_m: 2, d_mm: 77.9 }),
        e('e6', 'ft', 'hx', { length_m: 15, d_mm: 77.9, sum_k: 2 * kOf('elbow_90_std') }),
        e('e7', 'hx', 'v2', { length_m: 40, d_mm: 77.9, sum_k: 3 * kOf('elbow_90_std') }),
        e('e8', 'v2', 't2', { length_m: 25, d_mm: 77.9, sum_k: 2 * kOf('elbow_90_std') + kOf('pipe_exit') }),
      ],
    };
  },
  solve(doc) {
    const tpl = pidTemplate;
    const sol = emptySolution();
    const warnings: string[] = [];
    const q = globalNum(tpl, doc, 'flow_m3_h') / 3600;
    const rho = globalNum(tpl, doc, 'rho');
    const mu = globalNum(tpl, doc, 'mu');
    const pv = globalNum(tpl, doc, 'pv_kpa') * 1000;
    const patm = globalNum(tpl, doc, 'patm_kpa') * 1000;
    const pipes = doc.edges.filter((e) => e.kind === 'pipe');
    const tanks = doc.nodes.filter((n) => n.symbol === 'tank');
    const src = tanks.find((t) => !pipes.some((e) => e.to === t.id));
    const dst = tanks.find((t) => !pipes.some((e) => e.from === t.id));
    const pump = doc.nodes.find((n) => n.symbol === 'pump');
    if (!src || !dst || src === dst) {
      sol.checks.push({ id: 'topology', ok: false, message: tx('Needs one source tank and one destination tank connected by pipes.', 'Borularla bağlı bir kaynak ve bir hedef tank gerekli.') });
      return finish(tpl, doc, sol, [], ['ERROR: topology']);
    }
    const path = pathEdges({ ...doc, edges: pipes }, src.id, dst.id);
    if (!path) {
      sol.checks.push({ id: 'topology', ok: false, message: tx('No pipe path from source to destination tank.', 'Kaynaktan hedef tanka boru yolu yok.') });
      return finish(tpl, doc, sol, [], ['ERROR: topology']);
    }
    const nodeById = new Map(doc.nodes.map((n) => [n.id, n]));
    let hTotal = 0;
    let hSuction = 0;
    let pumpSeen = false;
    let dpEquipment = 0;
    const byEdge = new Map<string, ReturnType<typeof pipeSegment>>();
    for (const e of path) {
      const r = pipeSegment({
        q,
        d: edgeNum(tpl, e, 'd_mm') / 1000,
        length: edgeNum(tpl, e, 'length_m'),
        roughness: edgeNum(tpl, e, 'roughness_mm') / 1000,
        sumK: edgeNum(tpl, e, 'sum_k'),
        rho,
        mu,
      });
      byEdge.set(e.id, r);
      if (r.regime === 'transitional') warnings.push(`${e.id}: transitional flow (2300 ≤ Re < 4000)`);
      sol.edgeResults[e.id] = [
        row('v', 'Velocity', 'Hız', r.velocity, 'm/s', 2),
        row('re', 'Reynolds', 'Reynolds', r.re, '', 0),
        row('f', 'Friction factor f', 'Sürtünme faktörü f', r.f, '', 4),
        row('dp', 'Pressure drop', 'Basınç kaybı', r.dp / 1000, 'kPa', 2),
        row('hl', 'Head loss', 'Yük kaybı', r.headLoss, 'm', 3),
      ];
      if (!pumpSeen) hSuction += r.headLoss;
      hTotal += r.headLoss;
      // node at the end of this edge: in-line losses
      const n = nodeById.get(e.to)!;
      if (n.id === pump?.id) pumpSeen = true;
      const k = ['gate_valve', 'globe_valve', 'check_valve', 'flow_meter'].includes(n.symbol) ? nodeNum(tpl, n, 'k') : 0;
      const dpk = ['heat_exchanger', 'strainer'].includes(n.symbol) ? nodeNum(tpl, n, 'dp_kpa') * 1000 : 0;
      if (k || dpk) {
        const dpNode = k * (rho * r.velocity * r.velocity) / 2 + dpk;
        const h = dpNode / (rho * G);
        dpEquipment += dpk;
        if (!pumpSeen) hSuction += h;
        hTotal += h;
        sol.nodeResults[n.id] = [row('dp', 'Pressure drop', 'Basınç kaybı', dpNode / 1000, 'kPa', 2)];
      }
      if (n.symbol === 'flow_meter') {
        (sol.nodeResults[n.id] ??= []).push(row('q', 'Flow', 'Debi', q * 3600, 'm³/h', 2), row('v', 'Velocity', 'Hız', r.velocity, 'm/s', 2));
      }
    }
    sol.highlight = path.map((e) => e.id);
    const zSrc = nodeNum(tpl, src, 'level_m');
    const zDst = nodeNum(tpl, dst, 'level_m');
    const pSrc = nodeNum(tpl, src, 'pressure_kpa_g') * 1000;
    const pDst = nodeNum(tpl, dst, 'pressure_kpa_g') * 1000;
    const H = pumpHead(zDst - zSrc, pDst - pSrc, hTotal, rho);
    sol.summary.push(
      row('q', 'Flow', 'Debi', q * 3600, 'm³/h', 2),
      row('static', 'Static head', 'Statik yük', zDst - zSrc + (pDst - pSrc) / (rho * G), 'm', 2),
      row('loss', 'Friction + minor head loss', 'Sürtünme + lokal kayıp', hTotal, 'm', 2),
      row('H', 'Required pump head', 'Gerekli pompa basma yüksekliği', H, 'm', 2),
    );
    if (dpEquipment > 0) sol.summary.push(row('dpeq', 'Equipment Δp (datasheet)', 'Ekipman Δp (katalog)', dpEquipment / 1000, 'kPa', 1));
    if (!pump || !pumpSeen) {
      sol.checks.push({
        id: 'pump',
        ok: H <= 0,
        message: H <= 0 ? tx('Gravity flow is possible: no pump needed.', 'Cazibeli akış mümkün: pompa gerekmez.') : tx('Head is required but no pump is on the path.', 'Basma yüksekliği gerekli ama yolda pompa yok.'),
      });
      return finish(tpl, doc, sol, ['steady, incompressible, isothermal flow'], warnings);
    }
    const eta = nodeNum(tpl, pump, 'efficiency');
    const pHyd = hydraulicPower(rho, q, H);
    const zPump = nodeNum(tpl, pump, 'elevation_m');
    const npsha = npshAvailable(patm + pSrc, pv, zSrc - zPump, hSuction, rho);
    const npshr = nodeNum(tpl, pump, 'npshr_m');
    sol.nodeResults[pump.id] = [
      row('H', 'Total head', 'Toplam basma yüksekliği', H, 'm', 2),
      row('Q', 'Flow', 'Debi', q * 3600, 'm³/h', 2),
      row('Ph', 'Hydraulic power', 'Hidrolik güç', pHyd / 1000, 'kW', 2),
      row('Ps', 'Shaft power', 'Mil gücü', pHyd / eta / 1000, 'kW', 2),
      row('npsha', 'NPSHa', 'NPSHa', npsha, 'm', 2),
    ];
    sol.summary.push(row('Ps', 'Pump shaft power', 'Pompa mil gücü', pHyd / eta / 1000, 'kW', 2), row('npsha', 'NPSH available', 'Mevcut NPSH', npsha, 'm', 2));
    if (Number.isFinite(npshr)) {
      sol.checks.push({
        id: 'npsh',
        target: pump.id,
        ok: npsha >= npshr,
        message: tx(`NPSHa ${npsha.toFixed(2)} m vs NPSHr ${npshr.toFixed(2)} m`, `NPSHa ${npsha.toFixed(2)} m / NPSHr ${npshr.toFixed(2)} m`),
      });
    } else {
      sol.checks.push({ id: 'npsh', target: pump.id, ok: null, message: tx('Enter NPSHr from the pump curve to check cavitation.', 'Kavitasyon kontrolü için pompa eğrisinden NPSHr girin.') });
    }
    return finish(tpl, doc, sol, ['steady, incompressible, isothermal flow', 'equipment Δp taken from datasheet at design flow', 'kinetic head at the tank surfaces neglected'], warnings);
  },
};
