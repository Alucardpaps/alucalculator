/**
 * Lighter templates: ISO 5807 flowchart (with structural checks), org chart, mind map.
 */

import type { DiagramDoc, DiagramTemplate } from '../schema';
import { row, tx } from '../schema';
import { arcPts, emptySolution, finish, inEdges, outEdges, sym } from './common';

const stadium: [number, number][] = [...arcPts(-40, 0, 18, 90, 270, 8), ...arcPts(40, 0, 18, -90, 90, 8)];

export const flowchartTemplate: DiagramTemplate = {
  id: 'flowchart',
  category: 'business',
  title: tx('Flowchart (ISO 5807)', 'Akış şeması (ISO 5807)'),
  description: tx('Process flow with terminators, processes, decisions, data. Structure checks.', 'Başlangıç/bitiş, işlem, karar, veri sembolleriyle süreç akışı. Yapı kontrolleri.'),
  drawingStandard: 'ISO 5807:1985',
  methodologyType: 'heuristic',
  standardReference: 'ISO 5807 flowchart symbols',
  methodologyCitation: 'Graph checks: single entry, reachability, decision fan-out, termination',
  symbols: [
    sym('terminator', 'Start / end', 'Başla / bitir', 116, 36, [{ k: 'poly', pts: stadium, closed: true }], [], 'T'),
    sym('process', 'Process', 'İşlem', 120, 44, [{ k: 'rect', x: -60, y: -22, w: 120, h: 44 }], [], 'P'),
    sym('decision', 'Decision', 'Karar', 120, 64, [{ k: 'poly', pts: [[-60, 0], [0, -32], [60, 0], [0, 32]], closed: true }], [], 'D'),
    sym('data', 'Data (input / output)', 'Veri (girdi / çıktı)', 120, 44, [{ k: 'poly', pts: [[-50, -22], [60, -22], [50, 22], [-60, 22]], closed: true }], [], 'IO'),
    sym('predefined', 'Predefined process', 'Önceden tanımlı işlem', 120, 44, [
      { k: 'rect', x: -60, y: -22, w: 120, h: 44 },
      { k: 'line', x1: -50, y1: -22, x2: -50, y2: 22 },
      { k: 'line', x1: 50, y1: -22, x2: 50, y2: 22 },
    ], [], 'PP'),
  ],
  edgeKinds: [{ id: 'flow', title: tx('Flow line', 'Akış çizgisi'), style: 'solid', arrow: true, params: [] }],
  globals: [],
  aiHint: 'One "terminator" start, at least one "terminator" end. Decisions have two or more outgoing "flow" edges labelled (Yes / No).',
  example(): DiagramDoc {
    const n = (id: string, symbol: string, label: string, x: number, y: number) => ({ id, symbol, label, x, y, params: {} });
    const e = (from: string, to: string, label?: string) => ({ id: `${from}-${to}`, from, to, kind: 'flow', label, params: {} });
    return {
      version: 1,
      templateId: 'flowchart',
      title: 'Incoming inspection',
      globals: {},
      nodes: [
        n('s', 'terminator', 'Start', 200, 30),
        n('r', 'data', 'Receive batch', 200, 100),
        n('m', 'process', 'Measure sample', 200, 170),
        n('d', 'decision', 'Within tolerance?', 200, 250),
        n('a', 'process', 'Accept to stock', 80, 340),
        n('q', 'predefined', 'NCR procedure', 320, 340),
        n('z', 'terminator', 'End', 200, 420),
      ],
      edges: [e('s', 'r'), e('r', 'm'), e('m', 'd'), e('d', 'a', 'Yes'), e('d', 'q', 'No'), e('a', 'z'), e('q', 'z')],
    };
  },
  solve(doc) {
    const tpl = flowchartTemplate;
    const sol = emptySolution();
    const starts = doc.nodes.filter((n) => n.symbol === 'terminator' && inEdges(doc, n.id).length === 0);
    const ends = doc.nodes.filter((n) => n.symbol === 'terminator' && outEdges(doc, n.id).length === 0);
    sol.checks.push({ id: 'start', ok: starts.length === 1, message: tx(`${starts.length} start terminator(s); exactly one expected`, `${starts.length} başlangıç; tam bir tane olmalı`) });
    sol.checks.push({ id: 'end', ok: ends.length >= 1, message: tx(`${ends.length} end terminator(s)`, `${ends.length} bitiş`) });
    const reach = new Set<string>();
    const stack = starts.map((s) => s.id);
    while (stack.length) {
      const id = stack.pop()!;
      if (reach.has(id)) continue;
      reach.add(id);
      outEdges(doc, id).forEach((e) => stack.push(e.to));
    }
    for (const n of doc.nodes) {
      if (!reach.has(n.id)) sol.checks.push({ id: `r-${n.id}`, target: n.id, ok: false, message: tx(`${n.label}: not reachable from start`, `${n.label}: başlangıçtan ulaşılamıyor`) });
      if (n.symbol === 'decision' && outEdges(doc, n.id).length < 2) sol.checks.push({ id: `d-${n.id}`, target: n.id, ok: false, message: tx(`${n.label}: a decision needs two or more exits`, `${n.label}: kararın en az iki çıkışı olmalı`) });
      if (n.symbol !== 'terminator' && outEdges(doc, n.id).length === 0) sol.checks.push({ id: `o-${n.id}`, target: n.id, ok: false, message: tx(`${n.label}: dead end (no outgoing flow)`, `${n.label}: çıkmaz (çıkış akışı yok)`) });
    }
    sol.summary.push(row('n', 'Symbols', 'Sembol', doc.nodes.length, '', 0), row('d', 'Decisions', 'Karar', doc.nodes.filter((n) => n.symbol === 'decision').length, '', 0));
    return finish(tpl, doc, sol, [], []);
  },
};

function treeStats(doc: DiagramDoc) {
  const roots = doc.nodes.filter((n) => inEdges(doc, n.id).length === 0);
  const depth = new Map<string, number>();
  const q = roots.map((r) => r.id);
  roots.forEach((r) => depth.set(r.id, 1));
  while (q.length) {
    const id = q.shift()!;
    for (const e of outEdges(doc, id)) {
      if (depth.has(e.to)) continue;
      depth.set(e.to, depth.get(id)! + 1);
      q.push(e.to);
    }
  }
  const span = Math.max(0, ...doc.nodes.map((n) => outEdges(doc, n.id).length));
  return { roots, levels: Math.max(0, ...depth.values()), span, multiParent: doc.nodes.filter((n) => inEdges(doc, n.id).length > 1) };
}

export const orgChartTemplate: DiagramTemplate = {
  id: 'org-chart',
  category: 'business',
  title: tx('Organisation chart', 'Organizasyon şeması'),
  description: tx('Reporting lines; levels and span of control.', 'Raporlama hatları; kademe ve kontrol alanı.'),
  drawingStandard: '—',
  methodologyType: 'heuristic',
  standardReference: 'Tree statistics',
  methodologyCitation: 'Levels and span of control from the reporting tree',
  symbols: [sym('role', 'Role', 'Rol', 120, 44, [{ k: 'rect', x: -60, y: -22, w: 120, h: 44 }], [], 'R')],
  edgeKinds: [{ id: 'reports', title: tx('Reports to', 'Bağlı'), style: 'solid', arrow: false, params: [] }],
  globals: [],
  aiHint: 'One root role; "reports" edges go from manager to report.',
  example(): DiagramDoc {
    const r = (id: string, label: string, x: number, y: number) => ({ id, symbol: 'role', label, x, y, params: {} });
    const e = (from: string, to: string) => ({ id: `${from}-${to}`, from, to, kind: 'reports', params: {} });
    return {
      version: 1,
      templateId: 'org-chart',
      title: 'Engineering department',
      globals: {},
      nodes: [r('a', 'Engineering Manager', 300, 40), r('b', 'Design Lead', 150, 130), r('c', 'Production Lead', 450, 130), r('d', 'CAD Engineer', 80, 220), r('e', 'Calc Engineer', 220, 220), r('f', 'CNC Supervisor', 450, 220)],
      edges: [e('a', 'b'), e('a', 'c'), e('b', 'd'), e('b', 'e'), e('c', 'f')],
    };
  },
  solve(doc) {
    const sol = emptySolution();
    const s = treeStats(doc);
    sol.checks.push({ id: 'root', ok: s.roots.length === 1, message: tx(`${s.roots.length} top role(s)`, `${s.roots.length} üst rol`) });
    for (const n of s.multiParent) sol.checks.push({ id: `mp-${n.id}`, target: n.id, ok: false, message: tx(`${n.label}: reports to more than one manager`, `${n.label}: birden fazla yöneticiye bağlı`) });
    sol.summary.push(row('n', 'Roles', 'Rol', doc.nodes.length, '', 0), row('l', 'Levels', 'Kademe', s.levels, '', 0), row('s', 'Max span of control', 'Maks. kontrol alanı', s.span, '', 0));
    return finish(orgChartTemplate, doc, sol, [], []);
  },
};

export const mindMapTemplate: DiagramTemplate = {
  id: 'mind-map',
  category: 'business',
  title: tx('Mind map', 'Zihin haritası'),
  description: tx('Central topic and branches.', 'Merkez konu ve dallar.'),
  drawingStandard: '—',
  methodologyType: 'heuristic',
  standardReference: 'Tree statistics',
  methodologyCitation: 'Branch count and depth',
  symbols: [
    sym('central', 'Central topic', 'Merkez konu', 140, 50, [{ k: 'poly', pts: [...arcPts(-45, 0, 25, 90, 270, 8), ...arcPts(45, 0, 25, -90, 90, 8)], closed: true }], [], 'C'),
    sym('topic', 'Topic', 'Konu', 110, 34, [{ k: 'rect', x: -55, y: -17, w: 110, h: 34 }], [], 'T'),
  ],
  edgeKinds: [{ id: 'branch', title: tx('Branch', 'Dal'), style: 'solid', arrow: false, params: [] }],
  globals: [],
  aiHint: 'One "central" node; "topic" nodes branch out with "branch" edges from parent to child.',
  example(): DiagramDoc {
    const t = (id: string, label: string, x: number, y: number) => ({ id, symbol: 'topic', label, x, y, params: {} });
    const e = (from: string, to: string) => ({ id: `${from}-${to}`, from, to, kind: 'branch', params: {} });
    return {
      version: 1,
      templateId: 'mind-map',
      title: 'New gearbox',
      globals: {},
      nodes: [{ id: 'c', symbol: 'central', label: 'New gearbox', x: 300, y: 180, params: {} }, t('a', 'Requirements', 110, 80), t('b', 'Gear design', 490, 80), t('d', 'Housing', 110, 280), t('f', 'Testing', 490, 280)],
      edges: [e('c', 'a'), e('c', 'b'), e('c', 'd'), e('c', 'f')],
    };
  },
  solve(doc) {
    const sol = emptySolution();
    const s = treeStats(doc);
    sol.summary.push(row('n', 'Topics', 'Konu', doc.nodes.length, '', 0), row('l', 'Depth', 'Derinlik', s.levels, '', 0));
    return finish(mindMapTemplate, doc, sol, [], []);
  },
};
