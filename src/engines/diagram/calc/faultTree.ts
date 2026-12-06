/**
 * Fault tree analysis — IEC 61025:2006.
 *
 * Normative tier (gate logic and cut sets per IEC 61025 §7–8):
 * - basic event probability: given p, or p = 1 − exp(−λ·t) for a constant failure rate
 * - AND: Π p_i, OR: 1 − Π(1 − p_i), k-out-of-n (voting): Σ over all k..n subsets (independent events)
 * - minimal cut sets by top-down expansion (MOCUS), then superset removal
 * - top-event bounds from cut sets: rare-event approximation Σ P(C) and
 *   min-cut upper bound 1 − Π(1 − P(C)).
 * Gate arithmetic is exact only when no basic event appears under more than one branch;
 * the solver reports that and the cut-set bounds.
 */

export type FtNode =
  | { id: string; type: 'basic'; p: number }
  | { id: string; type: 'and' | 'or'; inputs: string[] }
  | { id: string; type: 'vote'; k: number; inputs: string[] };

export function probFromRate(lambdaPerH: number, tH: number): number {
  return 1 - Math.exp(-lambdaPerH * tH);
}

/** P(at least k of the independent events occur). */
export function kOfN(ps: number[], k: number): number {
  // dp[j] = P(exactly j occurred so far)
  let dp = [1];
  for (const p of ps) {
    const next = new Array(dp.length + 1).fill(0);
    for (let j = 0; j < dp.length; j++) {
      next[j] += dp[j] * (1 - p);
      next[j + 1] += dp[j] * p;
    }
    dp = next;
  }
  let s = 0;
  for (let j = k; j < dp.length; j++) s += dp[j];
  return s;
}

export class FaultTreeError extends Error {}

export function gateProbabilities(nodes: Map<string, FtNode>, top: string): Map<string, number> {
  const memo = new Map<string, number>();
  const visiting = new Set<string>();
  const visit = (id: string): number => {
    if (memo.has(id)) return memo.get(id)!;
    const n = nodes.get(id);
    if (!n) throw new FaultTreeError(`unknown event ${id}`);
    if (visiting.has(id)) throw new FaultTreeError(`cycle at ${id}`);
    visiting.add(id);
    let p: number;
    if (n.type === 'basic') p = n.p;
    else {
      const ps = n.inputs.map(visit);
      if (ps.length === 0) p = 0;
      else if (n.type === 'and') p = ps.reduce((a, b) => a * b, 1);
      else if (n.type === 'vote') p = kOfN(ps, Math.max(1, Math.min(n.k, ps.length)));
      else p = 1 - ps.reduce((a, b) => a * (1 - b), 1);
    }
    visiting.delete(id);
    memo.set(id, p);
    return p;
  };
  visit(top);
  return memo;
}

function combinations<T>(arr: T[], k: number): T[][] {
  const out: T[][] = [];
  const rec = (start: number, acc: T[]) => {
    if (acc.length === k) {
      out.push(acc.slice());
      return;
    }
    for (let i = start; i < arr.length; i++) {
      acc.push(arr[i]);
      rec(i + 1, acc);
      acc.pop();
    }
  };
  rec(0, []);
  return out;
}

/** Minimal cut sets (sorted basic-event ids). Throws if the expansion exceeds `limit` sets. */
export function minimalCutSets(nodes: Map<string, FtNode>, top: string, limit = 5000): string[][] {
  const memo = new Map<string, string[][]>();
  const visit = (id: string): string[][] => {
    if (memo.has(id)) return memo.get(id)!;
    const n = nodes.get(id);
    if (!n) throw new FaultTreeError(`unknown event ${id}`);
    let sets: string[][];
    if (n.type === 'basic') sets = [[id]];
    else {
      const kids = n.inputs.map(visit);
      const andOf = (groups: string[][][]): string[][] => {
        let acc: string[][] = [[]];
        for (const g of groups) {
          const next: string[][] = [];
          for (const a of acc) for (const b of g) next.push(Array.from(new Set([...a, ...b])));
          acc = next;
          if (acc.length > limit) throw new FaultTreeError('cut-set expansion limit exceeded');
        }
        return acc;
      };
      if (n.type === 'vote') sets = combinations(kids, Math.max(1, Math.min(n.k, kids.length))).flatMap(andOf);
      else if (n.type === 'and') sets = andOf(kids);
      else sets = kids.flat();
    }
    sets = minimise(sets);
    if (sets.length > limit) throw new FaultTreeError('cut-set expansion limit exceeded');
    memo.set(id, sets);
    return sets;
  };
  return visit(top);
}

function minimise(sets: string[][]): string[][] {
  const uniq = new Map<string, string[]>();
  for (const s of sets) {
    const sorted = [...s].sort();
    uniq.set(sorted.join('|'), sorted);
  }
  const arr = [...uniq.values()].sort((a, b) => a.length - b.length);
  const out: string[][] = [];
  for (const s of arr) {
    if (!out.some((m) => m.every((e) => s.includes(e)))) out.push(s);
  }
  return out;
}

export function cutSetBounds(cuts: string[][], p: (id: string) => number): { rareEvent: number; mcub: number } {
  const pc = cuts.map((c) => c.reduce((a, e) => a * p(e), 1));
  return {
    rareEvent: pc.reduce((a, b) => a + b, 0),
    mcub: 1 - pc.reduce((a, b) => a * (1 - b), 1),
  };
}

/** True if any basic event is reachable from the top through more than one path. */
export function hasRepeatedEvents(nodes: Map<string, FtNode>, top: string): boolean {
  const count = new Map<string, number>();
  const walk = (id: string) => {
    const n = nodes.get(id);
    if (!n) return;
    if (n.type === 'basic') count.set(id, (count.get(id) ?? 0) + 1);
    else n.inputs.forEach(walk);
  };
  walk(top);
  return [...count.values()].some((c) => c > 1);
}
