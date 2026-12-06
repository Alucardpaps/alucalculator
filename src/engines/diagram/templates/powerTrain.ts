/**
 * Mechanical power-transmission block diagram: motor → stages → driven machine.
 * Speed, power and torque along the chain; torque and speed checks at the load.
 * Each stage links to the detailed AluCAD calculator (ISO 6336 gears, belts, chains).
 */

import { NM_PER_KW_RPM, propagate } from '../calc/powerTrain';
import type { DiagramDoc, DiagramNode, DiagramTemplate } from '../schema';
import { row, tx } from '../schema';
import { emptySolution, finish, nodeNum, outEdges, p, sym } from './common';

const stageParams = (eff: number) => [
  p('ratio', 'Ratio i = n_in / n_out', 'Oran i = n_gir / n_çık', 'ratio', 3, 0.01, 10000),
  p('efficiency', 'Efficiency η (datasheet)', 'Verim η (katalog)', 'efficiency', eff, 0.1, 1),
];

export const powerTrainTemplate: DiagramTemplate = {
  id: 'power-transmission',
  category: 'mechanical',
  title: tx('Power-transmission chain', 'Güç aktarım zinciri'),
  description: tx(
    'Motor → gearbox / belt / chain stages → machine. Speed, torque and power along the chain, load check.',
    'Motor → redüktör / kayış / zincir kademeleri → makine. Zincir boyunca hız, tork ve güç, yük kontrolü.',
  ),
  drawingStandard: 'Block diagram (ISO 3952 kinematic symbols as glyphs)',
  methodologyType: 'empirical',
  standardReference: 'T = 9549·P/n; stage efficiency from manufacturer data',
  methodologyCitation: 'Machine-element fundamentals (Niemann/Winter, Maschinenelemente Vol. 1)',
  symbols: [
    sym('motor', 'Motor', 'Motor', 50, 40, [
      { k: 'rect', x: -25, y: -20, w: 50, h: 40 },
      { k: 'text', x: 0, y: 0, s: 'M', size: 14 },
    ], [
      p('power_kw', 'Rated power', 'Nominal güç', 'power_kw', 4, 0.01, 100000),
      p('speed_rpm', 'Rated speed', 'Nominal devir', 'speed_rpm', 1450, 1, 100000),
    ], 'M'),
    sym('gear_stage', 'Gear stage', 'Dişli kademesi', 50, 50, [
      { k: 'rect', x: -25, y: -25, w: 50, h: 50 },
      { k: 'circle', cx: -6, cy: -6, r: 9 },
      { k: 'circle', cx: 9, cy: 9, r: 6 },
    ], stageParams(0.97), 'G'),
    sym('belt_stage', 'Belt drive', 'Kayış kasnak', 60, 40, [
      { k: 'circle', cx: -16, cy: 0, r: 12 },
      { k: 'circle', cx: 18, cy: 0, r: 8 },
      { k: 'line', x1: -16, y1: -12, x2: 18, y2: -8 },
      { k: 'line', x1: -16, y1: 12, x2: 18, y2: 8 },
    ], stageParams(0.95), 'B'),
    sym('chain_stage', 'Chain drive', 'Zincir dişli', 60, 40, [
      { k: 'circle', cx: -16, cy: 0, r: 12 },
      { k: 'circle', cx: 18, cy: 0, r: 8 },
      { k: 'line', x1: -16, y1: -12, x2: 18, y2: -8, dash: true },
      { k: 'line', x1: -16, y1: 12, x2: 18, y2: 8, dash: true },
    ], stageParams(0.97), 'CH'),
    sym('coupling', 'Coupling', 'Kaplin', 30, 30, [
      { k: 'rect', x: -12, y: -12, w: 10, h: 24 },
      { k: 'rect', x: 2, y: -12, w: 10, h: 24 },
    ], [p('efficiency', 'Efficiency η', 'Verim η', 'efficiency', 1, 0.5, 1)], 'K'),
    sym('machine', 'Driven machine', 'Tahrik edilen makine', 60, 44, [
      { k: 'rect', x: -30, y: -22, w: 60, h: 44 },
      { k: 'line', x1: -30, y1: 22, x2: 30, y2: -22 },
    ], [
      p('torque_nm', 'Required torque', 'Gerekli tork', 'torque_nm', 300, 0, 1e7),
      p('speed_rpm', 'Required speed', 'Gerekli devir', 'speed_rpm', '', 0, 100000, { optional: true }),
      p('service_factor', 'Service factor', 'Servis faktörü', 'ratio', 1.25, 1, 5),
    ], 'WM'),
  ],
  edgeKinds: [{ id: 'shaft', title: tx('Shaft', 'Mil'), style: 'double', arrow: true, params: [] }],
  globals: [],
  aiHint: 'Single chain: one motor → stages (gear_stage, belt_stage, chain_stage, coupling) → one machine, joined by "shaft" edges. Ratio i > 1 reduces speed.',
  related: [
    { href: '/gears', label: tx('Gear design (ISO 6336)', 'Dişli tasarımı (ISO 6336)') },
    { href: '/shafts', label: tx('Shaft design', 'Mil tasarımı') },
  ],
  example(): DiagramDoc {
    const n = (id: string, symbol: string, label: string, x: number, params: Record<string, number> = {}): DiagramNode => ({ id, symbol, label, x, y: 150, params });
    return {
      version: 1,
      templateId: 'power-transmission',
      title: 'Conveyor drive',
      globals: {},
      nodes: [
        n('m', 'motor', 'M1 4 kW', 40, { power_kw: 4, speed_rpm: 1450 }),
        n('b', 'belt_stage', 'V-belt', 150, { ratio: 2, efficiency: 0.95 }),
        n('g', 'gear_stage', 'Gearbox', 260, { ratio: 12.5, efficiency: 0.95 }),
        n('k', 'coupling', 'Coupling', 360, { efficiency: 1 }),
        n('w', 'machine', 'Conveyor', 460, { torque_nm: 350, speed_rpm: 58, service_factor: 1.25 }),
      ],
      edges: [
        { id: 's1', from: 'm', to: 'b', kind: 'shaft', params: {} },
        { id: 's2', from: 'b', to: 'g', kind: 'shaft', params: {} },
        { id: 's3', from: 'g', to: 'k', kind: 'shaft', params: {} },
        { id: 's4', from: 'k', to: 'w', kind: 'shaft', params: {} },
      ],
    };
  },
  solve(doc) {
    const tpl = powerTrainTemplate;
    const sol = emptySolution();
    const motor = doc.nodes.find((n) => n.symbol === 'motor');
    if (!motor) {
      sol.checks.push({ id: 'motor', ok: false, message: tx('The chain needs a motor.', 'Zincirde motor olmalı.') });
      return finish(tpl, doc, sol, [], ['ERROR: no motor']);
    }
    const byId = new Map(doc.nodes.map((n) => [n.id, n]));
    const chain: DiagramNode[] = [motor];
    const seen = new Set([motor.id]);
    for (;;) {
      const next = outEdges(doc, chain[chain.length - 1].id).map((e) => byId.get(e.to)).find((n) => n && !seen.has(n.id));
      if (!next) break;
      chain.push(next);
      seen.add(next.id);
    }
    const stages = chain.slice(1).filter((n) => n.symbol !== 'machine');
    const st = propagate(
      nodeNum(tpl, motor, 'power_kw'),
      nodeNum(tpl, motor, 'speed_rpm'),
      stages.map((n) => ({ ratio: n.symbol === 'coupling' ? 1 : nodeNum(tpl, n, 'ratio'), efficiency: nodeNum(tpl, n, 'efficiency') })),
    );
    const put = (n: DiagramNode, s: (typeof st)[number]) => {
      sol.nodeResults[n.id] = [row('n', 'Output speed', 'Çıkış devri', s.speedRpm, 'rpm', 1), row('T', 'Output torque', 'Çıkış torku', s.torqueNm, 'N·m', 1), row('P', 'Output power', 'Çıkış gücü', s.powerKw, 'kW', 2)];
    };
    put(motor, st[0]);
    stages.forEach((n, i) => put(n, st[i + 1]));
    const out = st[st.length - 1];
    const totalRatio = st[0].speedRpm / out.speedRpm;
    sol.summary.push(
      row('i', 'Overall ratio', 'Toplam oran', totalRatio, '', 3),
      row('eta', 'Overall efficiency', 'Toplam verim', out.powerKw / st[0].powerKw, '', 3),
      row('n', 'Output speed', 'Çıkış devri', out.speedRpm, 'rpm', 1),
      row('T', 'Output torque (rated)', 'Çıkış torku (nominal)', out.torqueNm, 'N·m', 1),
    );
    sol.highlight = doc.edges.filter((e) => seen.has(e.from) && seen.has(e.to)).map((e) => e.id);
    const mach = chain.find((n) => n.symbol === 'machine');
    if (mach) {
      const tReq = nodeNum(tpl, mach, 'torque_nm');
      const sf = nodeNum(tpl, mach, 'service_factor');
      sol.nodeResults[mach.id] = [row('T', 'Available torque', 'Mevcut tork', out.torqueNm, 'N·m', 1), row('Treq', 'Required × SF', 'Gerekli × SF', tReq * sf, 'N·m', 1)];
      sol.checks.push({ id: 'torque', target: mach.id, ok: out.torqueNm >= tReq * sf, message: tx(`Torque ${out.torqueNm.toFixed(0)} N·m vs ${(tReq * sf).toFixed(0)} N·m (with service factor)`, `Tork ${out.torqueNm.toFixed(0)} N·m / ${(tReq * sf).toFixed(0)} N·m (servis faktörlü)`) });
      const nReq = nodeNum(tpl, mach, 'speed_rpm');
      if (Number.isFinite(nReq) && nReq > 0) {
        const dev = (100 * (out.speedRpm - nReq)) / nReq;
        sol.summary.push(row('dn', 'Speed deviation from required', 'Gerekli devirden sapma', dev, '%', 1));
        sol.summary.push(row('ireq', 'Ratio needed for required speed', 'Gerekli devir için oran', st[0].speedRpm / nReq, '', 3));
      }
      const pNeed = (tReq * sf * (Number.isFinite(nReq) && nReq > 0 ? nReq : out.speedRpm)) / NM_PER_KW_RPM;
      sol.summary.push(row('Pneed', 'Motor power needed at load', 'Yükte gereken motor gücü', pNeed / (out.powerKw / st[0].powerKw), 'kW', 2));
    }
    return finish(tpl, doc, sol, ['steady state at motor rated point', 'stage efficiencies constant'], []);
  },
};
