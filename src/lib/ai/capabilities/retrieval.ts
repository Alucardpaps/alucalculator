/**
 * Deterministic retrieval for small local models: BM25 over the capability index
 * (TR+EN folded, synonym-canonicalised) plus a unit-aware boost — a request that
 * contains "120 Nm" and "1450 rpm" favours capabilities with torque/rpm inputs.
 * No embeddings, no server. Pure.
 */

import type { Capability } from './types';
import { tokenize } from './text';
import { extractQuantities, portFamily, type Quantity } from './quantities';

export interface RankedCapability {
  cap: Capability;
  score: number;
}

interface Doc {
  cap: Capability;
  tf: Map<string, number>;
  len: number;
  units: Set<string>;
}

export interface CapabilityRetriever {
  rank(query: string, opts?: { k?: number; domains?: Capability['domain'][]; quantities?: Quantity[] }): RankedCapability[];
  size: number;
  byId: Map<string, Capability>;
}

const K1 = 1.4;
const B = 0.72;

/** Domain priors: an engine that computes beats a page that only links. */
const DOMAIN_PRIOR: Record<Capability['domain'], number> = {
  engine: 1.15, 'flow-node': 1.1, calculator: 1.1, generator: 1.0, tool: 1.0, module: 0.85,
  cad2d: 0.9, part3d: 0.9, studio: 0.95, fea: 1.0, export: 0.9,
};

function docText(c: Capability): Array<[string, number]> {
  return [
    [`${c.title.en} ${c.title.tr}`, 3],
    [c.keywords.join(' '), 2],
    [c.standards.join(' '), 1.5],
    [c.description ?? '', 1],
    [c.inputs.map((i) => `${i.name} ${i.label ?? ''}`).join(' '), 0.5],
    [c.example ? `${c.example.en} ${c.example.tr ?? ''}` : '', 0.8],
  ];
}

export function createRetriever(caps: Capability[]): CapabilityRetriever {
  const docs: Doc[] = caps.map((cap) => {
    const tf = new Map<string, number>();
    let len = 0;
    for (const [text, w] of docText(cap)) {
      for (const t of tokenize(text)) {
        tf.set(t, (tf.get(t) ?? 0) + w);
        len += w;
      }
    }
    const units = new Set(cap.inputs.filter((i) => i.port).map((i) => portFamily(i.port!)));
    return { cap, tf, len, units };
  });
  const N = docs.length;
  const avg = docs.reduce((s, d) => s + d.len, 0) / Math.max(1, N);
  const df = new Map<string, number>();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const idf = (t: string) => {
    const n = df.get(t) ?? 0;
    return Math.log(1 + (N - n + 0.5) / (n + 0.5));
  };

  return {
    size: N,
    byId: new Map(caps.map((c) => [c.id, c])),
    rank(query, opts = {}) {
      const k = opts.k ?? 8;
      const qTokens = [...new Set(tokenize(query))];
      const qs = opts.quantities ?? extractQuantities(query);
      const qUnits = new Set(qs.map((q) => portFamily(q.port)));
      const out: RankedCapability[] = [];
      for (const d of docs) {
        if (opts.domains && !opts.domains.includes(d.cap.domain)) continue;
        let s = 0;
        for (const t of qTokens) {
          const f = d.tf.get(t);
          if (!f) continue;
          s += idf(t) * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.len) / avg)));
        }
        if (s <= 0) continue;
        if (qUnits.size && !d.cap.computes) s *= 0.7; // numbers in the request want an engine
        if (qUnits.size && d.units.size) {
          let hit = 0;
          for (const u of qUnits) if (d.units.has(u)) hit++;
          // an engine that takes *every* quantity in the request is the better answer
          s *= 1 + 0.25 * hit + 0.6 * (hit / qUnits.size);
          if (d.cap.computes) s *= 1.1;
        }
        s *= DOMAIN_PRIOR[d.cap.domain];
        // a schema without a runnable engine is a worse answer than one that computes
        if ((d.cap.domain === 'calculator' || d.cap.domain === 'flow-node') && !d.cap.computes) s *= 0.6;
        out.push({ cap: d.cap, score: s });
      }
      out.sort((a, b) => b.score - a.score || a.cap.id.localeCompare(b.cap.id));
      return out.slice(0, k);
    },
  };
}

// ── Compact cards for the prompt ──────────────────────────────────────────────
const fieldTxt = (f: Capability['inputs'][number]) => `${f.name}${f.unit && f.unit !== '-' ? `[${f.unit}]` : ''}${f.default !== undefined && typeof f.default !== 'object' ? `=${f.default}` : ''}`;

/** One line per capability; small models get fewer, shorter cards. */
export function capabilityCard(c: Capability, lang: 'en' | 'tr' = 'en', maxInputs = 8): string {
  const title = lang === 'tr' ? c.title.tr : c.title.en;
  const ins = c.inputs.slice(0, maxInputs).map(fieldTxt).join(', ');
  const outs = c.outputs.slice(0, 5).map((o) => o.name).join(', ');
  const std = c.standards.slice(0, 3).join(', ');
  return `- ${c.id} — ${title}${ins ? ` | in: ${ins}` : ''}${outs ? ` | out: ${outs}` : ''}${std ? ` | std: ${std}` : ''}${c.computes ? '' : ' | (opens page)'}`;
}

/** Fit as many cards as the character budget allows (≈ 4 chars per token). */
export function cardsWithinBudget(ranked: RankedCapability[], budgetChars: number, lang: 'en' | 'tr' = 'en'): string {
  const lines: string[] = [];
  let used = 0;
  for (const r of ranked) {
    const line = capabilityCard(r.cap, lang, budgetChars < 2500 ? 5 : 8);
    if (used + line.length > budgetChars && lines.length) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.join('\n');
}
