/**
 * AeGiS planner / router / executor: JSON-in-text protocol, schema validation,
 * repair retry, deterministic fallback, engine execution with facts, parameter bus,
 * unverified-number flagging, retrieval budget.
 */
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { extractJson, validatePlan } from '@/lib/ai/planner/protocol';
import { runAgent, getRetriever, findUnverifiedNumbers, markUnverified, quickRoute, type LlmFn } from '@/lib/ai/planner/agent';
import { extractQuantities } from '@/lib/ai/capabilities/quantities';
import { tokenize } from '@/lib/ai/capabilities/text';
import { cardsWithinBudget } from '@/lib/ai/capabilities/retrieval';
import { registerArchPlanAdapter } from '@/lib/ai/tools/engines';
import { executeStep } from '@/lib/ai/tools/executor';
import { clearBus, read, listParams, consume, listLinks } from '@/system/parameterBus';

const fakeLlm = (replies: string[]): LlmFn & { calls: number } => {
  const fn = (async () => replies[Math.min(fn.calls++, replies.length - 1)]) as LlmFn & { calls: number };
  fn.calls = 0;
  return fn;
};

// warm the capability index once (it loads every registry; slow when the whole suite runs)
beforeAll(async () => {
  const { getRetriever } = await import('@/lib/ai/planner/agent');
  await getRetriever();
}, 120000);

beforeEach(() => clearBus());

describe('text and quantities', () => {
  it('folds Turkish and maps synonyms to one token', () => {
    expect(tokenize('Mil çapı ve rulman ömrü')).toEqual(expect.arrayContaining(['shaft', 'diameter', 'bearing', 'life']));
    expect(tokenize('shaft bearing life')).toEqual(['shaft', 'bearing', 'life']);
  });
  it('extracts quantities with explicit conversion into the port unit', () => {
    const q = extractQuantities('Ø40 mil, 2 kN yük, 160 bar, 5,5 kW, 1450 d/dk, 1,2 kN·m');
    const by = (p: string) => q.filter((x) => x.port === p).map((x) => x.value);
    expect(by('diameter_mm')).toEqual([40]);
    expect(by('force_n')).toEqual([2000]);
    expect(by('pressure_mpa')[0]).toBeCloseTo(16);
    expect(by('power_kw')).toEqual([5.5]);
    expect(by('rpm')).toEqual([1450]);
    expect(by('torque_nm')).toEqual([1200]);
  });
});

describe('protocol', () => {
  it('extracts JSON from a noisy small-model reply', () => {
    expect(extractJson('Sure! ```json\n{"plan":[{"tool":"engine:shaft","args":{"T":120,}}]}\n``` hope it helps')).toEqual({ plan: [{ tool: 'engine:shaft', args: { T: 120 } }] });
    expect(extractJson("{'plan': []}")).toEqual({ plan: [] });
    expect(extractJson('no json here')).toBeUndefined();
  });
  it('validates tools, arg names and ranges', async () => {
    const r = await getRetriever();
    const ok = validatePlan({ plan: [{ tool: 'engine:shaft', args: { T: '120', d: 40 } }] }, r.byId);
    expect(ok.errors).toEqual([]);
    expect(ok.steps[0].args).toEqual({ T: 120, d: 40 });
    const bad = validatePlan({ plan: [{ tool: 'engine:nope', args: {} }, { tool: 'engine:shaft', args: { torque: 5 } }] }, r.byId);
    expect(bad.errors.join(' ')).toMatch(/unknown tool "engine:nope"/);
    expect(bad.errors.join(' ')).toMatch(/unknown arg "torque"/);
  });
});

describe('agent pipeline', () => {
  it('uses a valid LLM plan and returns engine facts', async () => {
    const llm = fakeLlm(['{"plan":[{"tool":"engine:shaft","args":{"T":120,"rpm":1450,"d":40,"F":2000}}]}', 'Min safety is fine [DIN 743].']);
    const out = await runAgent({ query: 'mil tasarla 120 Nm 1450 d/dk', language: 'tr', llm });
    expect(out.planSource).toBe('llm');
    const sf = out.facts.find((f) => f.key === 'shaft.min_sf');
    expect(typeof sf?.value).toBe('number');
    expect(sf?.standard).toMatch(/DIN 743/);
    expect(['pass', 'warn', 'fail']).toContain(sf?.status);
    expect(out.answer).toMatch(/DIN 743/);
  });

  it('repairs an invalid plan once', async () => {
    const llm = fakeLlm(['{"plan":[{"tool":"engine:shaft","args":{"torque":120}}]}', '{"plan":[{"tool":"engine:shaft","args":{"T":120}}]}']);
    const out = await runAgent({ query: 'shaft 120 Nm', language: 'en', llm, commentary: false });
    expect(out.planSource).toBe('llm-repaired');
    expect(out.plan[0].args.T).toBe(120);
    expect(llm.calls).toBe(2);
  });

  it('falls back to the deterministic router when the LLM fails twice', async () => {
    const llm = fakeLlm(['garbage', 'still garbage']);
    const out = await runAgent({ query: 'Hydraulic cylinder bore 80 mm rod 45 mm stroke 600 mm at 160 bar', language: 'en', llm, commentary: false });
    expect(out.planSource).toBe('router');
    expect(out.plan[0]).toMatchObject({ tool: 'engine:cylinder', args: { D: 80, d: 45, stroke: 600, p: 16, medium: 'hydraulic' } });
    const push = out.facts.find((f) => f.key === 'cylinder.push_force')!;
    expect(push.unit).toBe('N');
    expect(push.value as number).toBeGreaterThan(70000);
  });

  it('a failing provider is asked once, then the router answers (no second sign-in prompt)', async () => {
    let calls = 0;
    const llm: LlmFn = async () => {
      calls++;
      throw new Error('sign-in cancelled');
    };
    const out = await runAgent({ query: 'Ø40 mil 120 Nm tork 1450 d/dk', language: 'tr', llm });
    expect(out.planSource).toBe('router');
    expect(out.facts.length).toBeGreaterThan(0);
    expect(calls).toBe(1);
  });

  it('a hanging provider times out', async () => {
    const llm: LlmFn = () => new Promise(() => {});
    const out = await runAgent({ query: '7.5 kW 1450 rpm torque', language: 'en', llm, llmTimeoutMs: 50 });
    expect(out.planSource).toBe('router');
  });

  it('works with no AI connection at all', async () => {
    const out = await runAgent({ query: '7,5 kW motor 1450 d/dk torku', language: 'tr' });
    expect(out.planSource).toBe('router');
    expect(out.facts.length).toBeGreaterThan(0);
    expect(out.unverified).toEqual([]);
  });

  it('flags numbers in the commentary that no engine produced', async () => {
    const llm = fakeLlm(['{"plan":[{"tool":"flow:mech-power-torque","args":{"power_kw":7.5,"rpm":1450}}]}', 'Torque is 49.4 N·m, so a 37 mm shaft is fine [IEC 60034].']);
    const out = await runAgent({ query: '7.5 kW 1450 rpm torque', language: 'en', llm });
    expect(out.unverified).toContain('37');
    expect(out.unverified).not.toContain('49.4');
    expect(out.answer).toMatch(/37⁽\?⁾/);
  });

  it('quickRoute says "compute" for engineering requests only', async () => {
    expect((await quickRoute('Ø40 mil 120 Nm tork 1450 d/dk')).computeLike).toBe(true);
    expect((await quickRoute('merhaba nasılsın')).computeLike).toBe(false);
  });
});

describe('unverified-number detector', () => {
  it('ignores standards, small counts and request numbers', () => {
    const facts = [{ key: 'a', label: { en: 'a', tr: 'a' }, value: 12.34, unit: 'mm', source: 'x' }];
    expect(findUnverifiedNumbers('Per DIN 743 and ISO 281, use 2 bolts; result 12.3 mm, wall 7.8 mm', facts, 'Ø40 shaft')).toEqual(['7.8']);
    expect(markUnverified('wall 7.8 mm per DIN 743', ['7.8'])).toBe('wall 7.8⁽?⁾ mm per DIN 743');
  });
});

describe('executor + parameter bus', () => {
  it('shaft engine publishes unit-typed values; read refuses a wrong unit', async () => {
    const r = await getRetriever();
    const res = await executeStep(r.byId.get('engine:shaft')!, { tool: 'engine:shaft', args: { d: 40, T: 120 } }, '');
    expect(res.ok).toBe(true);
    expect(res.facts.some((f) => f.key === 'keyway.callout')).toBe(true);
    expect(read('shaft.torque', 'torque_nm')?.value).toBe(120);
    expect(read('shaft.torque', 'force_n')).toBeUndefined();
    expect(listParams('shaft.').length).toBeGreaterThanOrEqual(8);
    consume('shaft.torque', 'torque_nm', 'fea', { en: 'FEA loads', tr: 'FEA yükleri' });
    expect(listLinks()).toEqual([expect.objectContaining({ key: 'shaft.torque', consumer: 'fea' })]);
  });

  it('runs a schema calculator through its calculationEngine', async () => {
    const r = await getRetriever();
    const res = await executeStep(r.byId.get('calc:bolt-stress')!, { tool: 'calc:bolt-stress', args: { diameter: 12, pitch: 1.75, load: 25 } }, '');
    expect(res.error ?? '').toBe('');
    expect(res.facts.find((f) => f.key === 'bolt-stress.stressArea' && !f.input)?.value as number).toBeCloseTo(84.3, 0);
  });

  it('architectural plans run the real building engine: 2D sheet set + one-click 3D offer', async () => {
    const r = await getRetriever();
    const cap = r.byId.get('generator:arch-plan')!;
    const res = await executeStep(cap, { tool: cap.id, args: {} }, '3 katlı her katta 4 daireli 110 m² apartman kat planı çiz');
    expect(res.facts.find((f) => f.key === 'arch.floors')?.value).toBe(3);
    expect(res.facts.find((f) => f.key === 'arch.units_per_floor')?.value).toBe(4);
    expect(res.facts.find((f) => f.key === 'arch.rooms')!.value as number).toBeGreaterThan(10);
    const draw = res.actions.find((a) => a.kind === 'cad2d-entities');
    expect(draw && draw.kind === 'cad2d-entities' && draw.entities.length).toBeGreaterThan(50);
    expect(res.facts.find((f) => f.key === 'arch.sheets')!.value as number).toBeGreaterThan(5);
    const to3d = res.actions.find((a) => a.kind === 'arch-3d');
    expect(to3d && to3d.kind === 'arch-3d' && to3d.levels).toBe(3);
    expect(to3d && to3d.kind === 'arch-3d' && (to3d.program as { floors: number }).floors).toBe(3);
    // a part drawing is handed to the 2D drafter
    const part = await executeStep(cap, { tool: cap.id, args: {} }, 'DN50 PN16 flanş çiz');
    expect(part.actions[0]).toMatchObject({ kind: 'cad', target: '2d' });
    // the LLM may fill programme fields; text still wins for what it states
    const ai = await executeStep(cap, { tool: cap.id, args: { floors: 5, unitAreaM2: 90 } }, '2 katlı apartman planı');
    expect(ai.facts.find((f) => f.key === 'arch.floors')?.value).toBe(2);
    expect(ai.facts.find((f) => f.key === 'arch.unit_area')?.value).toBe(90);
    registerArchPlanAdapter((p) => ({ ok: true, capabilityId: cap.id, facts: [{ key: 'x', label: { en: 'x', tr: 'x' }, value: 1, unit: '-', source: cap.id }], assumptions: [], warnings: [], actions: [] }));
    expect((await executeStep(cap, { tool: cap.id, args: {} }, 'plan')).facts[0].key).toBe('x');
    const { installArchPlanAdapter } = await import('@/lib/ai/tools/archAdapter');
    installArchPlanAdapter();
  });
});

describe('retrieval budget', () => {
  it('fits fewer cards for a small context', async () => {
    const r = await getRetriever();
    const ranked = r.rank('mil tork rulman dişli', { k: 12 });
    const small = cardsWithinBudget(ranked, 600).split('\n').length;
    const big = cardsWithinBudget(ranked, 6000).split('\n').length;
    expect(small).toBeLessThan(big);
    expect(cardsWithinBudget(ranked, 600).length).toBeLessThanOrEqual(900);
  });
});

describe('metric threads (ISO 261/262)', () => {
  it('"M12" binds the coarse pitch 1.75; "M12x1.25" the stated fine pitch; "M12x50" a length', async () => {
    const coarse = await runAgent({ query: 'M12 cıvata 25 kN çekme yükü gerilme', language: 'tr' });
    expect(coarse.plan[0]).toMatchObject({ tool: 'calc:bolt-stress', args: { diameter: 12, pitch: 1.75, load: 25 } });
    expect(coarse.facts.find((f) => f.key === 'bolt-stress.stressArea' && !f.input)!.value as number).toBeCloseTo(84.3, 0);
    const fine = await runAgent({ query: 'M12x1.25 cıvata 25 kN çekme yükü gerilme', language: 'tr' });
    expect(fine.plan[0].args.pitch).toBe(1.25);
    const q = extractQuantities('M12x50 cıvata');
    expect(q.map((x) => [x.port, x.value])).toEqual([['diameter_mm', 12], ['length_mm', 50]]);
  });
});

describe('architectural 3D export from the AeGiS tool', () => {
  it('offers the same building model as per-level solids (not a single-plan massing)', async () => {
    const { runArchPlan } = await import('@/lib/ai/tools/archAdapter');
    const { buildingSolids, generateBuilding } = await import('@/engines/cad/archPlan');
    const res = runArchPlan('2 katlı her katta 2 daireli 90 m² apartman planı', {});
    const to3d = res.actions.find((a) => a.kind === 'arch-3d');
    expect(to3d && to3d.kind === 'arch-3d').toBe(true);
    if (!to3d || to3d.kind !== 'arch-3d') return;
    const draw = res.actions.find((a) => a.kind === 'cad2d-entities');
    expect(draw && draw.kind === 'cad2d-entities' && (draw.entities as Array<{ id: string }>).every((e) => e.id.startsWith(to3d.idPrefix + '-'))).toBe(true);
    const groups = buildingSolids(generateBuilding(to3d.program as never));
    expect(new Set(groups.map((g) => g.floor))).toEqual(new Set([0, 1, 2]));
    expect(res.actions.some((a) => a.kind === 'design-parts')).toBe(false);
  });
});
