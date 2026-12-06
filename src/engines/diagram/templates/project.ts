/**
 * Project network / Gantt with the Critical Path Method.
 */

import { CpmCycleError, criticalPath } from '../calc/cpm';
import type { DiagramDoc, DiagramTemplate } from '../schema';
import { row, tx } from '../schema';
import { edgeNum, emptySolution, finish, nodeNum, p, sym } from './common';

export const cpmTemplate: DiagramTemplate = {
  id: 'cpm-gantt',
  category: 'project',
  title: tx('Gantt / critical path (CPM)', 'Gantt / kritik yol (CPM)'),
  description: tx('Tasks and finish-to-start links. Early/late dates, floats, critical path, project duration.', 'Görevler ve bitiş-başlangıç bağları. Erken/geç tarihler, bolluklar, kritik yol, proje süresi.'),
  drawingStandard: 'Activity-on-node network (precedence diagram)',
  methodologyType: 'heuristic',
  standardReference: 'Critical Path Method',
  methodologyCitation: 'Kelley, J. E. & Walker, M. R. (1959) Critical-path planning and scheduling; ISO 21502 project scheduling terms',
  symbols: [
    sym('task', 'Task', 'Görev', 110, 44, [{ k: 'rect', x: -55, y: -22, w: 110, h: 44 }, { k: 'line', x1: -55, y1: 6, x2: 55, y2: 6 }], [p('duration_d', 'Duration', 'Süre', 'duration_d', 5, 0, 100000)], 'A'),
    sym('milestone', 'Milestone', 'Kilometre taşı', 30, 30, [{ k: 'poly', pts: [[-15, 0], [0, -15], [15, 0], [0, 15]], closed: true, fill: true }], [], 'MS'),
  ],
  edgeKinds: [{ id: 'fs', title: tx('Finish-to-start', 'Bitiş-başlangıç'), style: 'solid', arrow: true, params: [p('lag_d', 'Lag', 'Gecikme', 'duration_d', 0, -10000, 10000)] }],
  globals: [],
  aiHint: 'Activity-on-node: "task" nodes with duration_d, "milestone" nodes have zero duration. "fs" edges go from predecessor to successor.',
  example(): DiagramDoc {
    const t = (id: string, label: string, x: number, y: number, d: number) => ({ id, symbol: 'task', label, x, y, params: { duration_d: d } });
    const l = (from: string, to: string, lag = 0) => ({ id: `${from}-${to}`, from, to, kind: 'fs', params: { lag_d: lag } });
    return {
      version: 1,
      templateId: 'cpm-gantt',
      title: 'Machine build',
      globals: {},
      nodes: [
        { id: 's', symbol: 'milestone', label: 'Start', x: 30, y: 150, params: {} },
        t('a', 'Design', 140, 150, 10),
        t('b', 'Order parts', 290, 70, 15),
        t('c', 'Machine frame', 290, 230, 8),
        t('d', 'Assembly', 440, 150, 6),
        t('e', 'Wiring', 590, 70, 4),
        t('f', 'Commissioning', 590, 230, 3),
        { id: 'z', symbol: 'milestone', label: 'Handover', x: 720, y: 150, params: {} },
      ],
      edges: [l('s', 'a'), l('a', 'b'), l('a', 'c'), l('b', 'd'), l('c', 'd'), l('d', 'e'), l('d', 'f', 1), l('e', 'z'), l('f', 'z')],
    };
  },
  solve(doc) {
    const tpl = cpmTemplate;
    const sol = emptySolution();
    try {
      const r = criticalPath(
        doc.nodes.map((n) => ({ id: n.id, duration: n.symbol === 'milestone' ? 0 : nodeNum(tpl, n, 'duration_d') })),
        doc.edges.map((e) => ({ from: e.from, to: e.to, lag: edgeNum(tpl, e, 'lag_d') || 0 })),
      );
      for (const [id, t] of r.tasks) {
        sol.nodeResults[id] = [
          row('es', 'Early start', 'Erken başlangıç', t.es, 'd', 1),
          row('ef', 'Early finish', 'Erken bitiş', t.ef, 'd', 1),
          row('ls', 'Late start', 'Geç başlangıç', t.ls, 'd', 1),
          row('lf', 'Late finish', 'Geç bitiş', t.lf, 'd', 1),
          row('tf', 'Total float', 'Toplam bolluk', t.totalFloat, 'd', 1),
          row('ff', 'Free float', 'Serbest bolluk', t.freeFloat, 'd', 1),
        ];
      }
      const crit = new Set([...r.tasks].filter(([, t]) => t.critical).map(([id]) => id));
      sol.highlight = [...crit, ...doc.edges.filter((e) => crit.has(e.from) && crit.has(e.to) && Math.abs(r.tasks.get(e.to)!.es - r.tasks.get(e.from)!.ef - (edgeNum(tpl, e, 'lag_d') || 0)) < 1e-9).map((e) => e.id)];
      const label = (id: string) => doc.nodes.find((n) => n.id === id)?.label ?? id;
      sol.summary.push(
        row('T', 'Project duration', 'Proje süresi', r.projectDuration, 'd', 1),
        row('cp', 'Critical path', 'Kritik yol', r.criticalPath.map(label).join(' → '), ''),
        row('nc', 'Critical tasks', 'Kritik görev sayısı', crit.size, '', 0),
      );
    } catch (err) {
      if (err instanceof CpmCycleError) {
        sol.checks.push({ id: 'cycle', ok: false, message: tx('Dependency loop: CPM needs an acyclic network.', 'Bağımlılık döngüsü: CPM döngüsüz ağ ister.') });
        return finish(tpl, doc, sol, [], ['ERROR: cycle']);
      }
      throw err;
    }
    return finish(tpl, doc, sol, ['deterministic durations', 'finish-to-start links with lag', 'unlimited resources'], []);
  },
};
