/**
 * Critical Path Method (Kelley & Walker, 1959), finish-to-start links.
 * Algorithmic tier: topological forward pass (ES, EF) and backward pass (LS, LF),
 * total float TF = LS − ES, free float FF = min(ES_succ) − EF, critical when TF = 0.
 */

export interface CpmTask {
  id: string;
  duration: number;
}
export interface CpmLink {
  from: string;
  to: string;
  /** lag in the same time unit (default 0) */
  lag?: number;
}

export interface CpmTaskResult {
  es: number;
  ef: number;
  ls: number;
  lf: number;
  totalFloat: number;
  freeFloat: number;
  critical: boolean;
}

export interface CpmResult {
  projectDuration: number;
  tasks: Map<string, CpmTaskResult>;
  order: string[];
  criticalPath: string[];
}

export class CpmCycleError extends Error {}

export function criticalPath(tasks: CpmTask[], links: CpmLink[]): CpmResult {
  const ids = tasks.map((t) => t.id);
  const dur = new Map(tasks.map((t) => [t.id, Math.max(0, t.duration)]));
  const succ = new Map<string, CpmLink[]>(ids.map((i) => [i, []]));
  const pred = new Map<string, CpmLink[]>(ids.map((i) => [i, []]));
  for (const l of links) {
    if (!dur.has(l.from) || !dur.has(l.to)) continue;
    succ.get(l.from)!.push(l);
    pred.get(l.to)!.push(l);
  }
  // Kahn topological order
  const indeg = new Map(ids.map((i) => [i, pred.get(i)!.length]));
  const queue = ids.filter((i) => indeg.get(i) === 0);
  const order: string[] = [];
  while (queue.length) {
    const n = queue.shift()!;
    order.push(n);
    for (const l of succ.get(n)!) {
      indeg.set(l.to, indeg.get(l.to)! - 1);
      if (indeg.get(l.to) === 0) queue.push(l.to);
    }
  }
  if (order.length !== ids.length) throw new CpmCycleError('dependency cycle');

  const es = new Map<string, number>();
  const ef = new Map<string, number>();
  for (const n of order) {
    const s = Math.max(0, ...pred.get(n)!.map((l) => ef.get(l.from)! + (l.lag ?? 0)));
    es.set(n, s);
    ef.set(n, s + dur.get(n)!);
  }
  const projectDuration = Math.max(0, ...ids.map((i) => ef.get(i)!));
  const lf = new Map<string, number>();
  const ls = new Map<string, number>();
  for (const n of [...order].reverse()) {
    const succs = succ.get(n)!;
    const f = succs.length ? Math.min(...succs.map((l) => ls.get(l.to)! - (l.lag ?? 0))) : projectDuration;
    lf.set(n, f);
    ls.set(n, f - dur.get(n)!);
  }
  const eps = 1e-9;
  const out = new Map<string, CpmTaskResult>();
  for (const n of ids) {
    const succs = succ.get(n)!;
    const ff = succs.length ? Math.min(...succs.map((l) => es.get(l.to)! - (l.lag ?? 0))) - ef.get(n)! : projectDuration - ef.get(n)!;
    const tf = ls.get(n)! - es.get(n)!;
    out.set(n, { es: es.get(n)!, ef: ef.get(n)!, ls: ls.get(n)!, lf: lf.get(n)!, totalFloat: tf, freeFloat: ff, critical: Math.abs(tf) < eps });
  }
  // one critical chain: start at a critical task with ES = 0, follow critical successors with zero gap
  const criticalPathIds: string[] = [];
  let cur = order.find((n) => out.get(n)!.critical && out.get(n)!.es === 0);
  while (cur) {
    criticalPathIds.push(cur);
    const c = cur;
    cur = succ
      .get(c)!
      .map((l) => l.to)
      .find((t) => out.get(t)!.critical && Math.abs(out.get(t)!.es - out.get(c)!.ef - (succ.get(c)!.find((l) => l.to === t)!.lag ?? 0)) < eps);
  }
  return { projectDuration, tasks: out, order, criticalPath: criticalPathIds };
}
