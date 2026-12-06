/**
 * Reliability diagrams: fault tree (IEC 61025) and FMEA worksheet (IEC 60812).
 */

import { cutSetBounds, gateProbabilities, hasRepeatedEvents, minimalCutSets, probFromRate, type FtNode } from '../calc/faultTree';
import type { DiagramDoc, DiagramNode, DiagramTemplate } from '../schema';
import { row, tx } from '../schema';
import { arcPts, emptySolution, finish, nodeNum, nodeParam, outEdges, p, sym } from './common';

const gateShapeAnd = [
  { k: 'poly' as const, pts: [[-16, 14], [-16, 0], ...arcPts(0, 0, 16, 180, 360, 10), [16, 14]] as [number, number][], closed: true },
];
/** OR gate: pointed shield with a concave base (IEC 61025 Table 2 shape, drawn from first principles). */
const orBody: [number, number][] = [[-16, 14], [-14, 0], [-6, -10], [0, -16], [6, -10], [14, 0], [16, 14], [8, 10], [0, 9], [-8, 10]];

export const faultTreeTemplate: DiagramTemplate = {
  id: 'fault-tree',
  category: 'reliability',
  title: tx('Fault tree (FTA)', 'Hata ağacı (FTA)'),
  description: tx('Top event, AND / OR / voting gates, basic events. Top probability, minimal cut sets, importance.', 'Tepe olay, VE / VEYA / oylama kapıları, temel olaylar. Tepe olasılığı, minimal kesim kümeleri, önem.'),
  drawingStandard: 'IEC 61025',
  methodologyType: 'normative',
  standardReference: 'IEC 61025:2006 Fault tree analysis',
  methodologyCitation: 'Gate algebra for independent events; MOCUS minimal cut sets; rare-event and min-cut upper bound',
  symbols: [
    sym('event', 'Event (description)', 'Olay (açıklama)', 90, 36, [{ k: 'rect', x: -45, y: -18, w: 90, h: 36 }], [], 'E'),
    sym('and_gate', 'AND gate', 'VE kapısı', 32, 32, gateShapeAnd, [], 'AND'),
    sym('or_gate', 'OR gate', 'VEYA kapısı', 32, 32, [{ k: 'poly', pts: orBody, closed: true }], [], 'OR'),
    sym('vote_gate', 'Voting gate k/n', 'Oylama kapısı k/n', 32, 32, [{ k: 'poly', pts: orBody, closed: true }, { k: 'text', x: 0, y: 3, s: 'k/n', size: 7 }], [p('k', 'k (events needed)', 'k (gereken olay)', 'count', 2, 1, 100)], 'VOT'),
    sym('basic', 'Basic event', 'Temel olay', 36, 36, [{ k: 'circle', cx: 0, cy: 0, r: 17 }], [
      p('mode', 'Input', 'Girdi', 'choice', 'p', undefined, undefined, { options: [{ value: 'p', label: tx('Probability', 'Olasılık') }, { value: 'rate', label: tx('Failure rate λ × time', 'Arıza oranı λ × süre') }] }),
      p('p', 'Probability', 'Olasılık', 'probability', 1e-3, 0, 1),
      p('lambda', 'Failure rate λ', 'Arıza oranı λ', 'rate_per_h', 1e-6, 0, 1),
      p('t_h', 'Mission time', 'Görev süresi', 'time_h', 8760, 0, 1e7),
    ], 'BE'),
    sym('undeveloped', 'Undeveloped event', 'Geliştirilmemiş olay', 40, 30, [{ k: 'poly', pts: [[-20, 0], [0, -15], [20, 0], [0, 15]], closed: true }], [p('p', 'Probability', 'Olasılık', 'probability', 1e-3, 0, 1)], 'UE'),
  ],
  edgeKinds: [{ id: 'input', title: tx('Gate input', 'Kapı girdisi'), style: 'solid', arrow: false, params: [] }],
  globals: [],
  aiHint: 'Top-down tree: edges go from a parent (event or gate) to its inputs. Each "event" box has exactly one child (its gate or a basic event). Gates take two or more inputs. Basic events carry p or λ and mission time.',
  example(): DiagramDoc {
    const n = (id: string, symbol: string, label: string, x: number, y: number, params: Record<string, number | string> = {}): DiagramNode => ({ id, symbol, label, x, y, params });
    const e = (from: string, to: string) => ({ id: `${from}-${to}`, from, to, kind: 'input', params: {} });
    return {
      version: 1,
      templateId: 'fault-tree',
      title: 'Loss of cooling water',
      globals: {},
      nodes: [
        n('top', 'event', 'No cooling flow', 375, 45),
        n('g1', 'or_gate', 'G1', 375, 135),
        n('e2', 'event', 'Both pumps fail', 200, 240),
        n('g2', 'and_gate', 'G2', 200, 330),
        n('pa', 'basic', 'Pump A fails', 113, 450, { mode: 'rate', lambda: 2e-5, t_h: 720 }),
        n('pb', 'basic', 'Pump B fails', 288, 450, { mode: 'rate', lambda: 2e-5, t_h: 720 }),
        n('e3', 'event', 'Power loss', 413, 240),
        n('pw', 'basic', 'Grid outage', 413, 345, { p: 5e-4 }),
        n('v', 'basic', 'Valve stuck closed', 575, 240, { p: 1e-4 }),
      ],
      edges: [e('top', 'g1'), e('g1', 'e2'), e('g1', 'e3'), e('g1', 'v'), e('e2', 'g2'), e('g2', 'pa'), e('g2', 'pb'), e('e3', 'pw')],
    };
  },
  solve(doc) {
    const tpl = faultTreeTemplate;
    const sol = emptySolution();
    const roots = doc.nodes.filter((n) => !doc.edges.some((e) => e.to === n.id));
    if (roots.length !== 1) {
      sol.checks.push({ id: 'top', ok: false, message: tx('A fault tree needs exactly one top event.', 'Hata ağacında tam bir tepe olay olmalı.') });
      return finish(tpl, doc, sol, [], ['ERROR: top']);
    }
    const ft = new Map<string, FtNode>();
    for (const n of doc.nodes) {
      const kids = outEdges(doc, n.id).map((e) => e.to);
      if (n.symbol === 'basic') {
        const pr = String(nodeParam(tpl, n, 'mode')) === 'rate' ? probFromRate(nodeNum(tpl, n, 'lambda'), nodeNum(tpl, n, 't_h')) : nodeNum(tpl, n, 'p');
        ft.set(n.id, { id: n.id, type: 'basic', p: pr });
      } else if (n.symbol === 'undeveloped') ft.set(n.id, { id: n.id, type: 'basic', p: nodeNum(tpl, n, 'p') });
      else if (n.symbol === 'and_gate') ft.set(n.id, { id: n.id, type: 'and', inputs: kids });
      else if (n.symbol === 'vote_gate') ft.set(n.id, { id: n.id, type: 'vote', k: nodeNum(tpl, n, 'k'), inputs: kids });
      else ft.set(n.id, { id: n.id, type: 'or', inputs: kids }); // event box = pass-through (OR of its single child)
    }
    for (const n of doc.nodes) {
      const k = outEdges(doc, n.id).length;
      if (n.symbol === 'event' && k !== 1) sol.checks.push({ id: `ev-${n.id}`, target: n.id, ok: false, message: tx(`${n.label}: an event box needs exactly one input.`, `${n.label}: olay kutusunun tek girdisi olmalı.`) });
      if (n.symbol.endsWith('_gate') && k < 2) sol.checks.push({ id: `g-${n.id}`, target: n.id, ok: false, message: tx(`${n.label}: a gate needs two or more inputs.`, `${n.label}: kapının en az iki girdisi olmalı.`) });
    }
    const top = roots[0].id;
    let probs: Map<string, number>;
    try {
      probs = gateProbabilities(ft, top);
    } catch (err) {
      sol.checks.push({ id: 'cycle', ok: false, message: tx(String((err as Error).message), String((err as Error).message)) });
      return finish(tpl, doc, sol, [], ['ERROR: structure']);
    }
    for (const [id, pr] of probs) sol.nodeResults[id] = [row('p', 'Probability', 'Olasılık', pr, '', 4)];
    const pTop = probs.get(top)!;
    sol.summary.push(row('ptop', 'Top-event probability (gate algebra)', 'Tepe olay olasılığı (kapı cebiri)', pTop, '', 4));
    const repeated = hasRepeatedEvents(ft, top);
    try {
      const cuts = minimalCutSets(ft, top);
      const pOf = (id: string) => (ft.get(id) as { p: number }).p;
      const b = cutSetBounds(cuts, pOf);
      sol.summary.push(
        row('ncut', 'Minimal cut sets', 'Minimal kesim kümeleri', cuts.length, '', 0),
        row('rare', 'Rare-event approximation Σ P(C)', 'Nadir olay yaklaşımı Σ P(C)', b.rareEvent, '', 4),
        row('mcub', 'Min-cut upper bound', 'Min-kesim üst sınırı', b.mcub, '', 4),
      );
      const label = (id: string) => doc.nodes.find((n) => n.id === id)?.label ?? id;
      const ranked = cuts.map((c) => ({ c, pc: c.reduce((a, e) => a * pOf(e), 1) })).sort((a, b2) => b2.pc - a.pc);
      ranked.slice(0, 8).forEach(({ c, pc }, i) => sol.summary.push(row(`cut${i}`, `Cut set ${i + 1}: {${c.map(label).join(', ')}}`, `Kesim kümesi ${i + 1}: {${c.map(label).join(', ')}}`, pc, '', 4)));
      // Fussell–Vesely importance
      const basics = [...ft.values()].filter((n) => n.type === 'basic');
      for (const be of basics) {
        const fv = ranked.filter((r) => r.c.includes(be.id)).reduce((a, r) => a + r.pc, 0) / (b.rareEvent || 1);
        sol.nodeResults[be.id]?.push(row('fv', 'Fussell–Vesely importance', 'Fussell–Vesely önemi', fv, '', 3));
      }
      if (ranked[0]) sol.highlight = ranked[0].c;
    } catch {
      sol.summary.push(row('ncut', 'Minimal cut sets', 'Minimal kesim kümeleri', '> limit', ''));
    }
    sol.checks.push({
      id: 'independence',
      ok: repeated ? null : true,
      message: repeated
        ? tx('Repeated basic events: gate algebra is approximate, use the cut-set bounds.', 'Tekrarlanan temel olaylar: kapı cebiri yaklaşık, kesim kümesi sınırlarını kullanın.')
        : tx('No repeated events: gate algebra is exact for independent events.', 'Tekrarlanan olay yok: bağımsız olaylar için kapı cebiri kesin.'),
    });
    return finish(tpl, doc, sol, ['basic events statistically independent', 'non-repairable during the mission time for λ·t inputs'], []);
  },
};

export const fmeaTemplate: DiagramTemplate = {
  id: 'fmea',
  category: 'reliability',
  title: tx('FMEA (failure modes)', 'FMEA (hata türleri)'),
  description: tx('Items and their failure modes with severity, occurrence, detection. RPN ranking.', 'Parçalar ve hata türleri; şiddet, olasılık, tespit. RPN sıralaması.'),
  drawingStandard: 'IEC 60812 worksheet as a tree',
  methodologyType: 'normative',
  standardReference: 'IEC 60812:2018 FMEA',
  methodologyCitation: 'Risk priority number RPN = S × O × D on the organisation’s 1–10 scales',
  symbols: [
    sym('item', 'Item / function', 'Parça / fonksiyon', 110, 36, [{ k: 'rect', x: -55, y: -18, w: 110, h: 36 }], [], 'I'),
    sym('mode', 'Failure mode', 'Hata türü', 130, 44, [{ k: 'rect', x: -65, y: -22, w: 130, h: 44 }, { k: 'line', x1: -65, y1: 8, x2: 65, y2: 8 }], [
      p('s', 'Severity S', 'Şiddet S', 'rating_1_10', 5, 1, 10),
      p('o', 'Occurrence O', 'Olasılık O', 'rating_1_10', 5, 1, 10),
      p('d', 'Detection D', 'Tespit D', 'rating_1_10', 5, 1, 10),
      p('effect', 'Effect', 'Etki', 'text', ''),
      p('cause', 'Cause', 'Sebep', 'text', ''),
    ], 'FM'),
  ],
  edgeKinds: [{ id: 'link', title: tx('Link', 'Bağlantı'), style: 'solid', arrow: true, params: [] }],
  globals: [p('rpn_limit', 'Action threshold (company rule)', 'Aksiyon eşiği (firma kuralı)', 'count', 100, 1, 1000)],
  aiHint: 'Items (functions) connect to their failure modes with "link" edges. Each mode carries S, O, D (1–10), effect and cause text.',
  example(): DiagramDoc {
    return {
      version: 1,
      templateId: 'fmea',
      title: 'Pump unit FMEA',
      globals: {},
      nodes: [
        { id: 'i1', symbol: 'item', label: 'Mechanical seal', x: 100, y: 60, params: {} },
        { id: 'm1', symbol: 'mode', label: 'Seal leakage', x: 300, y: 30, params: { s: 7, o: 5, d: 4, effect: 'Fluid loss', cause: 'Dry running' } },
        { id: 'm2', symbol: 'mode', label: 'Face wear', x: 300, y: 100, params: { s: 5, o: 4, d: 6, effect: 'Reduced life', cause: 'Abrasives' } },
        { id: 'i2', symbol: 'item', label: 'Bearing', x: 100, y: 200, params: {} },
        { id: 'm3', symbol: 'mode', label: 'Overheating', x: 300, y: 200, params: { s: 8, o: 3, d: 3, effect: 'Seizure', cause: 'Lubricant loss' } },
      ],
      edges: [
        { id: 'a', from: 'i1', to: 'm1', kind: 'link', params: {} },
        { id: 'b', from: 'i1', to: 'm2', kind: 'link', params: {} },
        { id: 'c', from: 'i2', to: 'm3', kind: 'link', params: {} },
      ],
    };
  },
  solve(doc) {
    const tpl = fmeaTemplate;
    const sol = emptySolution();
    const lim = Number(doc.globals.rpn_limit ?? 100);
    const modes = doc.nodes.filter((n) => n.symbol === 'mode').map((n) => {
      const rpn = nodeNum(tpl, n, 's') * nodeNum(tpl, n, 'o') * nodeNum(tpl, n, 'd');
      sol.nodeResults[n.id] = [row('rpn', 'RPN', 'RPN', rpn, '', 0)];
      return { n, rpn };
    });
    modes.sort((a, b) => b.rpn - a.rpn);
    modes.forEach(({ n, rpn }, i) => sol.summary.push(row(`r${i}`, `${i + 1}. ${n.label}`, `${i + 1}. ${n.label}`, rpn, 'RPN', 0)));
    for (const { n, rpn } of modes) {
      const s = nodeNum(tpl, n, 's');
      if (rpn >= lim || s >= 9) {
        sol.highlight.push(n.id);
        sol.checks.push({ id: `a-${n.id}`, target: n.id, ok: false, message: tx(`${n.label}: action required (RPN ${rpn}${s >= 9 ? ', severity ≥ 9' : ''})`, `${n.label}: aksiyon gerekli (RPN ${rpn}${s >= 9 ? ', şiddet ≥ 9' : ''})`) });
      }
    }
    sol.needsData.push(tx('Action-priority (AP) tables, if AP is required instead of RPN (AIAG-VDA FMEA handbook).', 'RPN yerine AP gerekiyorsa aksiyon önceliği (AP) tabloları (AIAG-VDA FMEA el kitabı).'));
    return finish(tpl, doc, sol, ['S, O, D on the organisation’s 1–10 scales', 'IEC 60812 notes the limits of RPN ranking; severity ≥ 9 always flagged'], []);
  },
};
