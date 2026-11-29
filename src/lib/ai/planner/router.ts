/**
 * Deterministic fallback router — picks tools and binds arguments from keywords
 * and quantities alone. Used when no AI is connected, and as the safety net when
 * a small model's plan fails validation twice. Pure.
 */

import type { Capability, CapField } from '../capabilities/types';
import type { CapabilityRetriever, RankedCapability } from '../capabilities/retrieval';
import { extractQuantities, portFamily, factorToUnitLabel, type Quantity } from '../capabilities/quantities';
import { tokenize, fold } from '../capabilities/text';
import type { PlanStep } from '../tools/executor';
import { detectAegisCadIntent } from '../aegisIntent';
import { THREAD_STANDARDS } from '@/data/boltNutStandards';
import type { EngineeringPortType } from '@/flow/types/core';

export interface RouteResult {
  plan: PlanStep[];
  ranked: RankedCapability[];
  quantities: Quantity[];
  /** 0…1 — how clearly the top capability won */
  confidence: number;
}

/** Hints that tie a request word to an argument name (canonical tokens). */
const ARG_HINTS: Record<string, string[]> = {
  D: ['bore', 'piston', 'cylinder', 'ic'],
  d: ['rod', 'shaft', 'diameter', 'seat', 'bearing', 'journal'],
  L: ['length', 'total', 'span', 'aciklik', 'long'],
  stroke: ['stroke', 'strok', 'kurs'],
  F: ['force', 'radial'],
  Fr: ['radial', 'radyal'],
  Fa: ['axial', 'eksenel'],
  C: ['centre', 'center', 'distance', 'mesafe', 'eksen'],
  T: ['torque'],
  P: ['power', 'axial', 'load'],
  z: ['leg', 'bacak', 'throat', 'thickness', 'kalinlik'],
  a: ['throat', 'thickness', 'kalinlik', 'leg'],
  face_width_mm: ['face', 'width'],
  mass: ['mass'],
  thickness_mm: ['wall', 'thickness'],
  p: ['pressure'],
  rpm: ['speed'],
};

function hintScore(f: CapField, ctx: string[]): number {
  const own = new Set([...tokenize(`${f.name} ${f.label ?? ''}`), ...(ARG_HINTS[f.name] ?? []).flatMap((h) => tokenize(h))]);
  return ctx.reduce((s, t) => s + (own.has(t) ? 1 : 0), 0);
}

/** ISO 262 coarse pitch from the thread table (src/data/boltNutStandards.ts), null if not listed. */
export function coarsePitchIso262(d: number): number | null {
  const row = THREAD_STANDARDS.find((t) => t.type === 'Metric Coarse' && t.diameter === d);
  return row?.pitch ?? null;
}

/** a field that holds a diameter (for "Ø40", "M12") */
const DIA_FIELD = /^(d|d\d|dm|di|da|D)\b|\b(dia\w*|diameter|bore|rod|nominal)\b/i;

/** Bind quantities and option words in `text` to the capability's inputs. */
export function bindArgs(cap: Capability, text: string, qs: Quantity[] = extractQuantities(text)): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  const free = new Set(cap.inputs.map((f) => f.name));
  const subject = new Set(tokenize(`${cap.title.en} ${cap.title.tr}`));
  // diameters first ("Ø50", "M12" are unambiguous), then everything else in reading order
  const ordered = [...qs.filter((q) => q.port === 'diameter_mm'), ...qs.filter((q) => q.port !== 'diameter_mm')];
  for (const q of ordered) {
    const fam = portFamily(q.port);
    const near = [...tokenize(q.context).slice(-2), ...tokenize(q.after)];
    // a plain length never lands in a diameter field unless a word says so
    const cands = cap.inputs.filter((f) => free.has(f.name) && f.port && portFamily(f.port) === fam && !(f.port === 'diameter_mm' && q.port !== 'diameter_mm' && hintScore(f, near) === 0 && !/(cap|diameter|dia)/.test(q.context + ' ' + q.after)));
    if (!cands.length) continue;
    // the subject noun ("kaynak" in a weld tool) names the tool, not the argument
    const before = tokenize(q.context).filter((t) => !subject.has(t)).slice(-2);
    const after = tokenize(q.after); // "35 mm shaft": a noun after the number describes it
    // words right next to the number name it best ("Ø80 piston", "length 250 mm"),
    // then the exact port (diameter vs length), inputs with a documented default, order
    const best = cands
      .map((f, i) => ({
        f,
        s:
          3.5 * hintScore(f, before.slice(-1)) +
          2 * hintScore(f, before.slice(-2, -1)) +
          2 * hintScore(f, after.slice(0, 1)) +
          hintScore(f, [...before, ...after]) +
          (q.port === 'diameter_mm' && DIA_FIELD.test(`${f.name} ${f.label ?? ''}`) ? 4 : 0) +
          (f.port === q.port ? 1 : 0) +
          (f.default !== undefined ? 0.5 : 0) -
          i * 0.01,
      }))
      .sort((a, b) => b.s - a.s)[0].f;
    // calculators may want kN / m / bar: convert explicitly from the port unit
    const k = best.unit ? factorToUnitLabel(q.port, best.unit) ?? 1 : 1;
    args[best.name] = +(q.value * k).toPrecision(8);
    free.delete(best.name);
  }
  // "M12" means ISO 261/262 coarse pitch (1.75); a fine pitch only when written ("M12x1.25")
  const thread = qs.find((q) => q.metricThread);
  const pitchField = cap.inputs.find((f) => free.has(f.name) && /^(pitch|p|P)$/.test(f.name) && f.port && portFamily(f.port) === 'length_mm' && /pitch|hatve|thread/i.test(`${f.name} ${f.label ?? ''}`));
  if (thread?.metricThread && pitchField) {
    const pitch = thread.metricThread.pitch ?? coarsePitchIso262(thread.value);
    if (pitch !== null) {
      args[pitchField.name] = pitch;
      free.delete(pitchField.name);
    }
  }
  // option inputs (material, medium, …): match a mentioned option
  const words = new Set(tokenize(text));
  const folded = fold(text);
  for (const f of cap.inputs) {
    if (!free.has(f.name) || !f.options?.length) continue;
    const hit = f.options.find((o) => typeof o === 'string' && (folded.includes(fold(o)) || tokenize(o).some((t) => words.has(t))));
    if (hit !== undefined) {
      args[f.name] = hit;
      free.delete(f.name);
    }
  }
  if (cap.inputs.some((f) => f.name === 'prompt')) args.prompt = text;
  return args;
}

const WANTS_FEA = /\b(fea|fem|sonlu\s*eleman|simulasyon|simulation|gerilme\s*analizi)\b/;
const WANTS_3D = /\b(3d|3b|kati\s*model|solid|stl|step)\b/;

/** physical-load quantities mean "compute", not "draw" */
const LOAD_PORTS = new Set<EngineeringPortType>(['force_n', 'torque_nm', 'power_kw', 'stress_mpa', 'rpm', 'life_hours']);
const ARCH = /\b(kat\s*plani|floor\s*plan|daire\w*|apartman\w*|apartment|villa|oda\w*|rooms?|salon|mutfak|kitchen|bedrooms?|yatak\s*odasi|banyo|bathroom|mimari|architectur\w*)\b/;
const FLOW_BUILD = /\b(akis\w*|flow|graph|graf)\b[\s\S]*\b(kur|kurar|build|create|olustur\w*|yap\w*)\b/;
const ANALYSIS = /\b(analiz\w*|analys\w*|analyz\w*|hesap\w*|hesapla\w*|kontrol\w*|check\w*|simulasyon\w*|simulat\w*|fea|fem|dogrula\w*|verify)\b/;
const OPEN = /\b(ac|acar|acin|open|git|goster|show|launch)\b/;

function step(retriever: CapabilityRetriever, id: string, args: Record<string, unknown>): PlanStep[] {
  return retriever.byId.has(id) ? [{ tool: id, args }] : [];
}

export function routeRequest(text: string, retriever: CapabilityRetriever): RouteResult {
  const quantities = extractQuantities(text);
  const f = fold(text);
  const hasLoads = quantities.some((q) => LOAD_PORTS.has(portFamily(q.port)));

  // 1. generation requests: the generators draw; nothing is computed here
  // "analizini yap", "hesapla", "kontrol et" ask for a check, not for a new part
  if (!hasLoads && !ANALYSIS.test(f)) {
    const cad = detectAegisCadIntent(text);
    let gen: string | null = null;
    if (cad && cad.target !== '3d' && ARCH.test(f)) gen = 'generator:arch-plan';
    else if (cad) gen = cad.target === '3d' ? 'generator:text-to-cad-3d' : cad.target === '2d' ? 'generator:text-to-cad-2d' : 'generator:text-to-flow';
    else if (FLOW_BUILD.test(f)) gen = 'generator:text-to-flow';
    if (gen) {
      const ranked = retriever.rank(text, { k: 8, quantities });
      return { plan: step(retriever, gen, { prompt: text }), ranked, quantities, confidence: 0.9 };
    }
  }

  // 2. "open the … page": navigation targets only
  const navOnly = OPEN.test(f) && !quantities.length;
  // the verb itself ("aç") is not a search term — it collides with AC (alternating current)
  const ranked = retriever.rank(navOnly ? f.replace(new RegExp(OPEN.source, 'g'), ' ') : text, { k: 8, quantities, domains: navOnly ? ['tool', 'module', 'fea', 'studio'] : undefined });
  if (!ranked.length) return { plan: [], ranked, quantities, confidence: 0 };
  const top = ranked[0];
  const second = ranked[1]?.score ?? 0;
  const confidence = Math.min(1, (top.score - second) / Math.max(top.score, 1e-9) + (quantities.length ? 0.25 : 0) + (top.cap.computes ? 0.15 : 0));
  const plan: PlanStep[] = [{ tool: top.cap.id, args: bindArgs(top.cap, text, quantities) }];
  if (top.cap.computes && WANTS_FEA.test(f)) plan.push(...step(retriever, 'fea:structural', {}));
  else if (top.cap.computes && WANTS_3D.test(f) && top.cap.domain !== 'engine') plan.push(...step(retriever, 'generator:text-to-cad-3d', { prompt: text }));
  return { plan, ranked, quantities, confidence };
}
