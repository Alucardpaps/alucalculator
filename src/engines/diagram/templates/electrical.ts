/**
 * LV single-line diagram (IEC 60617 graphic symbols).
 * Calculation: load flow by summing P and Q downstream, voltage drop per IEC 60364-5-52 Annex G,
 * maximum three-phase short-circuit current per IEC 60909-0 at every bus, breaker checks
 * Ib ≤ In (IEC 60364-4-43 §433.1), Icu ≥ I"k3 (IEC 60947-2). In ≤ Iz needs the user's Iz
 * (IEC 60364-5-52 Annex B tables or the cable datasheet).
 */

import {
  cAdd,
  cableImpedance,
  feederImpedance,
  ik3kA,
  transformerImpedance,
  voltageDropAnnexG,
  type Complex,
  type Conductor,
} from '../calc/electrical';
import type { DiagramDoc, DiagramNode, DiagramTemplate } from '../schema';
import { num, row, tx } from '../schema';
import { edgeNum, edgeParam, emptySolution, finish, globalNum, globalParam, nodeNum, nodeParam, outEdges, p, sym } from './common';

const loadKind = p('kind', 'Load type (drop limit)', 'Yük tipi (düşüm sınırı)', 'choice', 'other', undefined, undefined, {
  options: [
    { value: 'lighting', label: tx('Lighting', 'Aydınlatma') },
    { value: 'other', label: tx('Other uses', 'Diğer kullanımlar') },
  ],
});

export const singleLineTemplate: DiagramTemplate = {
  id: 'electrical-single-line',
  category: 'electrical',
  title: tx('Electrical single-line (LV)', 'Elektrik tek hat şeması (AG)'),
  description: tx(
    'Grid → transformer → busbars → breakers → cables → loads. Currents, voltage drop, short-circuit level, breaker checks.',
    'Şebeke → trafo → baralar → kesiciler → kablolar → yükler. Akımlar, gerilim düşümü, kısa devre seviyesi, kesici kontrolleri.',
  ),
  drawingStandard: 'IEC 60617',
  methodologyType: 'normative',
  standardReference: 'IEC 60364-5-52:2009 Annex G; IEC 60909-0:2016; IEC 60364-4-43 §433.1; IEC 60947-2',
  methodologyCitation: 'Voltage drop u = b(ρ1·L/S·cosφ + λ·L·sinφ)·Ib; I"k3 = c·Un/(√3·|Zk|)',
  symbols: [
    sym('grid', 'Network feeder', 'Şebeke beslemesi', 44, 44, [
      { k: 'rect', x: -20, y: -20, w: 40, h: 40 },
      { k: 'line', x1: -20, y1: -20, x2: 20, y2: 20 },
      { k: 'line', x1: -20, y1: 20, x2: 20, y2: -20 },
    ], [p('sk_mva', 'Short-circuit power S"kQ', 'Kısa devre gücü S"kQ', 'apparent_power_mva', 500, 1, 100000)], 'Q'),
    sym('transformer', 'Transformer', 'Transformatör', 40, 60, [
      { k: 'circle', cx: 0, cy: -10, r: 16 },
      { k: 'circle', cx: 0, cy: 10, r: 16 },
    ], [
      p('sr_kva', 'Rated power SrT', 'Anma gücü SrT', 'apparent_power_kva', 630, 1, 100000),
      p('ukr_pct', 'Short-circuit voltage ukr', 'Kısa devre gerilimi ukr', 'percent', 6, 0.5, 30),
      p('pkr_kw', 'Load losses PkrT', 'Yük kayıpları PkrT', 'power_kw', 6.5, 0, 1000),
    ], 'TR'),
    sym('busbar', 'Busbar', 'Bara', 160, 8, [{ k: 'rect', x: -80, y: -3, w: 160, h: 6, fill: true }], [], 'B'),
    sym('breaker', 'Circuit-breaker', 'Devre kesici', 24, 36, [
      { k: 'line', x1: 0, y1: -18, x2: 0, y2: -8 },
      { k: 'line', x1: 0, y1: -8, x2: 9, y2: 12 },
      { k: 'line', x1: -4, y1: -12, x2: 4, y2: -4 },
      { k: 'line', x1: -4, y1: -4, x2: 4, y2: -12 },
      { k: 'line', x1: 0, y1: 12, x2: 0, y2: 18 },
    ], [
      p('in_a', 'Rated current In', 'Anma akımı In', 'current_a', 63, 0.5, 10000),
      p('icu_ka', 'Breaking capacity Icu', 'Kesme kapasitesi Icu', 'current_ka', 25, 1, 300),
    ], 'QF'),
    sym('load', 'Load', 'Yük', 36, 30, [
      { k: 'rect', x: -18, y: -15, w: 36, h: 30 },
      { k: 'line', x1: -18, y1: 15, x2: 18, y2: -15 },
    ], [
      p('p_kw', 'Active power P', 'Aktif güç P', 'power_kw', 10, 0, 100000),
      p('cos_phi', 'Power factor cosφ', 'Güç faktörü cosφ', 'power_factor', 0.9, 0.1, 1),
      loadKind,
    ], 'L'),
    sym('motor', 'Motor', 'Motor', 36, 36, [
      { k: 'circle', cx: 0, cy: 0, r: 17 },
      { k: 'text', x: 0, y: 0, s: 'M', size: 13 },
    ], [
      p('p_kw', 'Shaft power', 'Mil gücü', 'power_kw', 15, 0, 100000),
      p('eta', 'Efficiency η', 'Verim η', 'efficiency', 0.92, 0.3, 1),
      p('cos_phi', 'Power factor cosφ', 'Güç faktörü cosφ', 'power_factor', 0.85, 0.1, 1),
    ], 'M'),
  ],
  edgeKinds: [
    {
      id: 'cable',
      title: tx('Cable', 'Kablo'),
      style: 'solid',
      arrow: false,
      params: [
        p('length_m', 'Length', 'Uzunluk', 'length_m', 30, 0, 100000),
        p('csa_mm2', 'Cross-section S', 'Kesit S', 'area_mm2', 16, 0.5, 2000),
        p('conductor', 'Conductor', 'İletken', 'choice', 'Cu', undefined, undefined, {
          options: [
            { value: 'Cu', label: tx('Copper', 'Bakır') },
            { value: 'Al', label: tx('Aluminium', 'Alüminyum') },
          ],
        }),
        p('iz_a', 'Current capacity Iz (Annex B / datasheet)', 'Akım taşıma kapasitesi Iz (Ek B / katalog)', 'current_a', '', 0, 10000, { optional: true }),
      ],
    },
    { id: 'link', title: tx('Direct connection', 'Doğrudan bağlantı'), style: 'solid', arrow: false, params: [] },
  ],
  globals: [
    p('un_v', 'Nominal voltage Un (line-to-line)', 'Anma gerilimi Un (faz-faz)', 'voltage_v', 400, 100, 1000),
    p('phases', 'System', 'Sistem', 'choice', '3', undefined, undefined, {
      options: [
        { value: '3', label: tx('Three-phase', 'Üç faz') },
        { value: '1', label: tx('Single-phase', 'Tek faz') },
      ],
    }),
    p('c_max', 'Voltage factor cmax (IEC 60909-0 Table 1)', 'Gerilim faktörü cmax (IEC 60909-0 Tablo 1)', 'ratio', 1.1, 1, 1.2, {
      help: tx('1.10 for LV systems with +10 % tolerance, 1.05 for +6 %. Confirm with the standard.', '+%10 toleranslı AG için 1,10; +%6 için 1,05. Standarttan teyit edin.'),
    }),
    p('du_lighting_pct', 'Voltage-drop limit, lighting', 'Gerilim düşümü sınırı, aydınlatma', 'percent', 3, 0.1, 20),
    p('du_other_pct', 'Voltage-drop limit, other uses', 'Gerilim düşümü sınırı, diğer', 'percent', 5, 0.1, 20),
  ],
  aiHint:
    'Radial tree from one "grid" node: grid → transformer → busbar → breaker → cable → load/motor. Use "cable" edges for cables (length_m, csa_mm2, conductor Cu/Al) and "link" edges for direct connections (grid→transformer, transformer→busbar, busbar→breaker). Every load or motor should sit behind a breaker.',
  example(): DiagramDoc {
    const n = (id: string, symbol: string, label: string, x: number, y: number, params: Record<string, number | string> = {}): DiagramNode => ({ id, symbol, label, x, y, params });
    return {
      version: 1,
      templateId: 'electrical-single-line',
      title: 'Workshop LV distribution',
      globals: {},
      nodes: [
        n('g', 'grid', 'Grid 34.5 kV', 300, 30, { sk_mva: 500 }),
        n('tr', 'transformer', 'TR1 630 kVA', 300, 160, { sr_kva: 630, ukr_pct: 6, pkr_kw: 6.5 }),
        n('mb', 'busbar', 'MDB', 300, 290),
        n('q1', 'breaker', 'QF1 63A', 110, 400, { in_a: 63, icu_ka: 25 }),
        n('q2', 'breaker', 'QF2 40A', 300, 400, { in_a: 40, icu_ka: 25 }),
        n('q3', 'breaker', 'QF3 16A', 490, 400, { in_a: 16, icu_ka: 25 }),
        n('m1', 'motor', 'Compressor', 110, 560, { p_kw: 22, eta: 0.93, cos_phi: 0.86 }),
        n('l1', 'load', 'Machining', 300, 560, { p_kw: 18, cos_phi: 0.9, kind: 'other' }),
        n('l2', 'load', 'Lighting', 490, 560, { p_kw: 6, cos_phi: 0.95, kind: 'lighting' }),
      ],
      edges: [
        { id: 'k0', from: 'g', to: 'tr', kind: 'link', params: {} },
        { id: 'k1', from: 'tr', to: 'mb', kind: 'cable', params: { length_m: 10, csa_mm2: 240, conductor: 'Cu' } },
        { id: 'k2', from: 'mb', to: 'q1', kind: 'link', params: {} },
        { id: 'k3', from: 'mb', to: 'q2', kind: 'link', params: {} },
        { id: 'k4', from: 'mb', to: 'q3', kind: 'link', params: {} },
        { id: 'c1', from: 'q1', to: 'm1', kind: 'cable', params: { length_m: 60, csa_mm2: 16, conductor: 'Cu' } },
        { id: 'c2', from: 'q2', to: 'l1', kind: 'cable', params: { length_m: 45, csa_mm2: 10, conductor: 'Cu' } },
        { id: 'c3', from: 'q3', to: 'l2', kind: 'cable', params: { length_m: 80, csa_mm2: 2.5, conductor: 'Cu' } },
      ],
    };
  },
  solve(doc) {
    const tpl = singleLineTemplate;
    const sol = emptySolution();
    const warnings: string[] = [];
    const un = globalNum(tpl, doc, 'un_v');
    const phases = (String(globalParam(tpl, doc, 'phases')) === '1' ? 1 : 3) as 1 | 3;
    const u0 = un / Math.sqrt(3);
    const c = globalNum(tpl, doc, 'c_max');
    const roots = doc.nodes.filter((n) => !doc.edges.some((e) => e.to === n.id));
    const root = roots.find((n) => n.symbol === 'grid') ?? roots[0];
    if (!root) {
      sol.checks.push({ id: 'topology', ok: false, message: tx('No supply node.', 'Besleme düğümü yok.') });
      return finish(tpl, doc, sol, [], ['ERROR: topology']);
    }
    // post-order: downstream P, Q
    const PQ = new Map<string, { p: number; q: number }>();
    const visiting = new Set<string>();
    const down = (n: DiagramNode): { p: number; q: number } => {
      if (PQ.has(n.id)) return PQ.get(n.id)!;
      if (visiting.has(n.id)) throw new Error('cycle');
      visiting.add(n.id);
      let pw = 0;
      let qw = 0;
      if (n.symbol === 'load' || n.symbol === 'motor') {
        const pe = n.symbol === 'motor' ? nodeNum(tpl, n, 'p_kw') / nodeNum(tpl, n, 'eta') : nodeNum(tpl, n, 'p_kw');
        const cos = nodeNum(tpl, n, 'cos_phi');
        pw += pe;
        qw += pe * Math.tan(Math.acos(cos));
      }
      for (const e of outEdges(doc, n.id)) {
        const child = doc.nodes.find((x) => x.id === e.to);
        if (!child) continue;
        const r = down(child);
        pw += r.p;
        qw += r.q;
      }
      visiting.delete(n.id);
      const v = { p: pw, q: qw };
      PQ.set(n.id, v);
      return v;
    };
    try {
      down(root);
    } catch {
      sol.checks.push({ id: 'topology', ok: false, message: tx('The single-line must be a radial tree (no loops).', 'Tek hat şeması radyal ağaç olmalı (döngü yok).') });
      return finish(tpl, doc, sol, [], ['ERROR: loop']);
    }
    const current = (pq: { p: number; q: number }) => {
      const s = Math.hypot(pq.p, pq.q) * 1000;
      return phases === 3 ? s / (Math.sqrt(3) * un) : s / u0;
    };
    let izMissing = false;
    // pre-order: impedance and cumulative drop
    const walk = (n: DiagramNode, zUp: Complex, duUp: number) => {
      let z = zUp;
      if (n.symbol === 'grid') z = cAdd(z, feederImpedance(c, un, nodeNum(tpl, n, 'sk_mva')));
      if (n.symbol === 'transformer') z = cAdd(z, transformerImpedance({ srKva: nodeNum(tpl, n, 'sr_kva'), ukrPct: nodeNum(tpl, n, 'ukr_pct'), pkrKw: nodeNum(tpl, n, 'pkr_kw'), urV: un, cMax: c }));
      const ik = z.re === 0 && z.im === 0 ? Infinity : ik3kA(c, un, z);
      const ib = current(PQ.get(n.id)!);
      const res = [row('ib', 'Current Ib', 'Akım Ib', ib, 'A', 1), row('ik', 'I"k3 (max)', 'I"k3 (maks)', ik, 'kA', 2), row('du', 'Voltage drop from source', 'Kaynaktan gerilim düşümü', duUp, '%', 2)];
      // the feeder node shows its own fault level; I"k referred to LV is meaningful only behind the transformer
      sol.nodeResults[n.id] = n.symbol === 'grid' ? [row('sk', 'S"kQ', 'S"kQ', nodeNum(tpl, n, 'sk_mva'), 'MVA', 0)] : res;
      if (n.symbol === 'breaker') {
        const inA = nodeNum(tpl, n, 'in_a');
        const icu = nodeNum(tpl, n, 'icu_ka');
        sol.checks.push({ id: `in-${n.id}`, target: n.id, ok: inA >= ib, message: tx(`${n.label}: In ${inA} A ≥ Ib ${ib.toFixed(1)} A`, `${n.label}: In ${inA} A ≥ Ib ${ib.toFixed(1)} A`) });
        sol.checks.push({ id: `icu-${n.id}`, target: n.id, ok: icu >= ik, message: tx(`${n.label}: Icu ${icu} kA ≥ I"k3 ${ik.toFixed(2)} kA`, `${n.label}: Icu ${icu} kA ≥ I"k3 ${ik.toFixed(2)} kA`) });
        for (const e of outEdges(doc, n.id).filter((e) => e.kind === 'cable')) {
          const iz = num(edgeParam(tpl, e, 'iz_a'));
          if (Number.isFinite(iz)) {
            sol.checks.push({ id: `iz-${e.id}`, target: e.id, ok: inA <= iz, message: tx(`${n.label}: In ${inA} A ≤ Iz ${iz} A`, `${n.label}: In ${inA} A ≤ Iz ${iz} A`) });
          } else {
            izMissing = true;
            sol.checks.push({ id: `iz-${e.id}`, target: e.id, ok: null, message: tx(`${n.label}: enter Iz of the outgoing cable to check In ≤ Iz.`, `${n.label}: In ≤ Iz kontrolü için çıkış kablosunun Iz değerini girin.`) });
          }
        }
      }
      if (n.symbol === 'load' || n.symbol === 'motor') {
        const lim = String(nodeParam(tpl, n, 'kind')) === 'lighting' ? globalNum(tpl, doc, 'du_lighting_pct') : globalNum(tpl, doc, 'du_other_pct');
        sol.checks.push({ id: `du-${n.id}`, target: n.id, ok: duUp <= lim, message: tx(`${n.label}: ΔU ${duUp.toFixed(2)} % ≤ ${lim} %`, `${n.label}: ΔU ${duUp.toFixed(2)} % ≤ ${lim} %`) });
      }
      for (const e of outEdges(doc, n.id)) {
        const child = doc.nodes.find((x) => x.id === e.to);
        if (!child) continue;
        let zc = z;
        let du = duUp;
        if (e.kind === 'cable') {
          const cond = (String(edgeParam(tpl, e, 'conductor')) === 'Al' ? 'Al' : 'Cu') as Conductor;
          const L = edgeNum(tpl, e, 'length_m');
          const S = edgeNum(tpl, e, 'csa_mm2');
          const pq = PQ.get(child.id)!;
          const ibC = current(pq);
          const cos = pq.p > 0 ? pq.p / Math.hypot(pq.p, pq.q) : 1;
          const d = voltageDropAnnexG({ phases, conductor: cond, lengthM: L, csaMm2: S, currentA: ibC, cosPhi: cos, u0V: u0 });
          // transformer secondary is the reference: drops are counted from the first LV cable
          du += d.percent;
          zc = cAdd(z, cableImpedance(cond, L, S));
          sol.edgeResults[e.id] = [
            row('ib', 'Current Ib', 'Akım Ib', ibC, 'A', 1),
            row('cos', 'cosφ', 'cosφ', cos, '', 3),
            row('du', 'Voltage drop', 'Gerilim düşümü', d.percent, '%', 2),
            row('duv', 'Voltage drop', 'Gerilim düşümü', d.uV, 'V', 2),
          ];
        }
        walk(child, zc, du);
      }
    };
    walk(root, { re: 0, im: 0 }, 0);
    const total = PQ.get(root.id)!;
    sol.summary.push(
      row('P', 'Total active power', 'Toplam aktif güç', total.p, 'kW', 1),
      row('S', 'Total apparent power', 'Toplam görünür güç', Math.hypot(total.p, total.q), 'kVA', 1),
      row('I', 'Supply current', 'Besleme akımı', current(total), 'A', 1),
    );
    const tr = doc.nodes.find((n) => n.symbol === 'transformer');
    if (tr) {
      const s = Math.hypot(total.p, total.q);
      const sr = nodeNum(tpl, tr, 'sr_kva');
      sol.checks.push({ id: 'tr-load', target: tr.id, ok: s <= sr, message: tx(`Transformer loading ${((100 * s) / sr).toFixed(0)} %`, `Trafo yüklenmesi %${((100 * s) / sr).toFixed(0)}`) });
    }
    if (izMissing) sol.needsData.push(tx('IEC 60364-5-52 Annex B current-carrying capacity tables (B.52.2–B.52.5) and correction factors (B.52.14–B.52.17), or the cable datasheet Iz.', 'IEC 60364-5-52 Ek B akım taşıma tabloları (B.52.2–B.52.5) ve düzeltme faktörleri (B.52.14–B.52.17) ya da kablo kataloğundaki Iz.'));
    return finish(tpl, doc, sol, ['balanced three-phase loads, diversity factor 1', 'voltage drop counted from the transformer secondary / supply point', 'cable reactance λ = 0.08 mΩ/m (Annex G) also used for short-circuit'], warnings);
  },
};
