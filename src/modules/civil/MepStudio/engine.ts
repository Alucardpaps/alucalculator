/**
 * modules/civil/MepStudio/engine.ts
 *
 * MEP Studio orchestrator — five deterministic discipline solvers plus a
 * coordination checker in a design → check → resolve loop, like a building-
 * services design office, but every number comes from a cited formula and every
 * correction is logged. DOM-free and worker-safe.
 *
 * Methodology: Normative (EN 16798-1/-3, EN 12831-1, DIN 1988-300, EN 12056-2,
 * IEC 60364-5-52, IEC 61439-1, EN 12845) + Scientific (Darcy–Weisbach/Colebrook,
 * Huebscher, Hazen–Williams) + documented Heuristic design conventions
 * (`CONVENTIONS` in engine/disciplines.ts), all listed in EngineMetadata.
 */
import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { sha256Hex } from './engine/physics';
import {
  CONVENTIONS,
  geometryOf,
  designVentilation,
  designThermal,
  designPlumbing,
  designElectrical,
  designFire,
  sprinklerGrid,
} from './engine/disciplines';
import { checkDesign } from './engine/checker';
import type {
  BuildingSpec,
  DesignKnobs,
  Issue,
  IterationRecord,
  MepDesign,
  MepLayout,
  SizedElement,
} from './engine/types';

export * from './engine/types';
export { CONVENTIONS } from './engine/disciplines';

export const MEP_ENGINE_VERSION = '1.0.0';
export const MAX_ITERATIONS = 12;

export const DEFAULT_SPEC: BuildingSpec = {
  name: 'Office building',
  use: 'office',
  floors: 8,
  floorArea_m2: 1200,
  planAspect: 2,
  floorHeight_m: 3.75,
  clearHeight_m: 2.7,
  slabThickness_m: 0.3,
  netToGross: 0.8,
  occupancyDensity_m2PerPerson: null,
  glazingRatio: 0.4,
  uWall_wm2k: 0.35,
  uWindow_wm2k: 1.4,
  uRoof_wm2k: 0.25,
  uGround_wm2k: 0.35,
  windowGValue: 0.35,
  winterOutdoor_c: -5,
  summerOutdoor_c: 35,
  winterIndoor_c: 20,
  summerIndoor_c: 24,
  heatRecovery: 0.75,
  shaftArea_m2: 12,
  mainsPressure_bar: 4,
  hazardClass: null,
  sfpLimit_wPerM3s: 1250,
  voltageDropLimit_pct: 3,
  cableGroupingFactor: 0.8,
};

export const DEFAULT_KNOBS: DesignKnobs = {
  minSizeIndex: {},
  ductFrictionTarget_paPerM: 1.0,
  mainDuctAspect: 1,
  mainDuctSplit: 1,
  ductRisers: 1,
  drainStacks: 1,
  boosterPump: false,
};

/** Input limits — the engine refuses specs outside them instead of extrapolating. */
export const SPEC_LIMITS: Partial<Record<keyof BuildingSpec, [number, number]>> = {
  floors: [1, 40],
  floorArea_m2: [100, 10000],
  planAspect: [1, 5],
  floorHeight_m: [2.8, 6],
  clearHeight_m: [2.2, 5],
  slabThickness_m: [0.15, 0.6],
  netToGross: [0.5, 0.95],
  glazingRatio: [0, 0.9],
  heatRecovery: [0, 0.9],
  shaftArea_m2: [1, 100],
  mainsPressure_bar: [1, 10],
  cableGroupingFactor: [0.4, 1],
  voltageDropLimit_pct: [1, 8],
};

export function validateSpec(s: BuildingSpec): string[] {
  const errs: string[] = [];
  for (const [key, [lo, hi]] of Object.entries(SPEC_LIMITS) as [keyof BuildingSpec, [number, number]][]) {
    const v = s[key] as number;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) errs.push(`${key} must be between ${lo} and ${hi}`);
  }
  if (s.clearHeight_m + s.slabThickness_m >= s.floorHeight_m) errs.push('clearHeight_m + slabThickness_m must be below floorHeight_m');
  if (s.winterIndoor_c <= s.winterOutdoor_c) errs.push('winter indoor temperature must exceed outdoor');
  return errs;
}

/** One full design pass of all five disciplines plus coordination quantities. */
export function designBuilding(spec: BuildingSpec, knobs: DesignKnobs): MepDesign {
  const C = CONVENTIONS;
  const geometry = geometryOf(spec);
  const ventilation = designVentilation(spec, geometry, knobs);
  const thermal = designThermal(spec, geometry, knobs, ventilation);
  const plumbing = designPlumbing(spec, knobs);
  const electrical = designElectrical(spec, knobs, ventilation, thermal, plumbing);
  const fire = designFire(spec, geometry, knobs);

  const byId = (list: SizedElement[], id: string) => list.find((e) => e.id === id) as SizedElement;
  const top = spec.floors;
  // Largest (topmost / bottom-most) segment of every riser sits in the shaft.
  const vr = byId(ventilation.elements, `vent.riser.S${top}`);
  const hr = byId(thermal.elements, `heat.riser.S${top}`);
  const cr = byId(thermal.elements, `chw.riser.S${top}`);
  const dc = byId(plumbing.elements, 'dcw.riser.S1');
  const dh = byId(plumbing.elements, 'dhw.riser.S1');
  const st = byId(plumbing.elements, 'drain.stack');
  const fr = byId(fire.elements, 'fire.riser');
  const cl = C.shaftClearance_m;
  const sq = (e: SizedElement) => (e.outerWidth_m + cl) * (e.outerHeight_m + cl);
  const trayWidth = electrical.elements.reduce((a, e) => a + e.outerWidth_m, 0) * 1.3 + 0.1;
  const shaftRaw =
    2 * knobs.ductRisers * sq(vr) + 2 * sq(hr) + 2 * sq(cr) + sq(dc) + 2 * sq(dh) + knobs.drainStacks * sq(st) + sq(fr) + (trayWidth + cl) * 0.3;
  const shaftRequired = shaftRaw * C.shaftAccessFactor;

  const main = byId(ventilation.elements, 'vent.main');
  const pipeMax = Math.max(byId(thermal.elements, 'heat.floor').outerHeight_m, byId(thermal.elements, 'chw.floor').outerHeight_m);
  const range = byId(fire.elements, 'fire.range');
  const ceilingRequired = Math.max(main.outerHeight_m, pipeMax) + range.outerHeight_m + C.ceilingZone_m;

  const layout = buildLayout(spec, geometry, knobs, {
    vent: vr, heat: hr, chw: cr, dcw: dc, dhw: dh, stack: st, fire: fr, main, shaftSide: Math.sqrt(spec.shaftArea_m2),
  });

  const g = geometry;
  const ductLength =
    2 * (spec.floors * spec.floorHeight_m * knobs.ductRisers + spec.floors * g.length_m * knobs.mainDuctSplit +
      spec.floors * ventilation.diffusersPerFloor * (g.width_m / 4));
  const pipeLength =
    2 * g.height_m * 2 + // LTHW + CHW risers, flow + return
    spec.floors * (2 * g.perimeter_m + 2 * 2 * g.length_m) + // LTHW perimeter, CHW floor mains (F+R)
    3 * g.height_m + spec.floors * 3 * 20 + // DCW, DHW, DHWC risers + 20 m floor branches
    st.length_m + spec.floors * 25 + // soil stacks + floor drainage
    fr.length_m + range.length_m; // sprinkler riser + range pipes
  const cableLength = electrical.elements.reduce((a, e) => a + e.length_m * (e.extra?.parallel ?? 1), 0);

  return {
    geometry,
    ventilation,
    thermal,
    plumbing,
    electrical,
    fire,
    shaftRequired_m2: Math.round(shaftRequired * 100) / 100,
    ceilingRequired_m: Math.round(ceilingRequired * 1000) / 1000,
    layout,
    quantities: {
      ductLength_m: Math.round(ductLength),
      pipeLength_m: Math.round(pipeLength),
      cableLength_m: Math.round(cableLength),
      sprinklerHeads: fire.headsTotal,
      diffusers: ventilation.diffusersPerFloor * spec.floors,
    },
  };
}

function buildLayout(
  spec: BuildingSpec,
  g: ReturnType<typeof geometryOf>,
  knobs: DesignKnobs,
  e: Record<'vent' | 'heat' | 'chw' | 'dcw' | 'dhw' | 'stack' | 'fire' | 'main', SizedElement> & { shaftSide: number },
): MepLayout {
  const cx = g.length_m / 2;
  const cy = g.width_m / 2;
  const sw = e.shaftSide * 1.5 > g.width_m * 0.6 ? g.width_m * 0.6 : e.shaftSide * 1.25;
  const sd = spec.shaftArea_m2 / sw;
  const x0 = cx - sw / 2;
  const y0 = cy - sd / 2;
  const H = g.height_m;
  const risers: MepLayout['risers'] = [];
  const slots: [string, MepLayout['risers'][number]['discipline'], SizedElement, number][] = [
    ['vent.supply', 'ventilation', e.vent, knobs.ductRisers],
    ['vent.extract', 'ventilation', e.vent, knobs.ductRisers],
    ['heat', 'thermal', e.heat, 2],
    ['chw', 'thermal', e.chw, 2],
    ['dcw', 'plumbing', e.dcw, 1],
    ['dhw', 'plumbing', e.dhw, 1],
    ['stack', 'plumbing', e.stack, knobs.drainStacks],
    ['fire', 'fire', e.fire, 1],
  ];
  const total = slots.reduce((a, s) => a + s[3], 0);
  let n = 0;
  for (const [id, discipline, el, count] of slots) {
    for (let c = 0; c < count; c++, n++) {
      const col = n % Math.ceil(Math.sqrt(total));
      const row = Math.floor(n / Math.ceil(Math.sqrt(total)));
      const cols = Math.ceil(Math.sqrt(total));
      const rows = Math.ceil(total / cols);
      risers.push({
        id: `${id}.${c}`, discipline,
        x_m: x0 + ((col + 0.5) * sw) / cols, y_m: y0 + ((row + 0.5) * sd) / rows,
        z0_m: 0, z1_m: H + (id.startsWith('vent') || id === 'heat' || id === 'chw' ? 1.5 : 0),
        d_m: Math.min(el.outerWidth_m, sw / cols * 0.9),
      });
    }
  }

  const floors: MepLayout['floors'] = [];
  const mains: MepLayout['mains'] = [];
  for (let i = 0; i < spec.floors; i++) {
    const z = i * spec.floorHeight_m;
    floors.push({ level: i + 1, z_m: z });
    const ceil = z + spec.floorHeight_m - spec.slabThickness_m;
    const ductZ = ceil - e.main.outerHeight_m / 2 - 0.02;
    for (let s = 0; s < knobs.mainDuctSplit; s++) {
      const y = cy + sd / 2 + 0.6 + s * (e.main.outerWidth_m + 0.3);
      mains.push({ id: `vent.main.L${i + 1}.${s}`, discipline: 'ventilation', z_m: ductZ, x0_m: 0.5, x1_m: g.length_m - 0.5, y_m: y, w_m: e.main.outerWidth_m, h_m: e.main.outerHeight_m });
    }
    mains.push({ id: `chw.floor.L${i + 1}`, discipline: 'thermal', z_m: ceil - 0.15, x0_m: 0.5, x1_m: g.length_m - 0.5, y_m: cy - sd / 2 - 0.8, w_m: 0.12, h_m: 0.12 });
    mains.push({ id: `heat.floor.L${i + 1}`, discipline: 'thermal', z_m: z + 0.15, x0_m: 0.3, x1_m: g.length_m - 0.3, y_m: 0.4, w_m: 0.08, h_m: 0.08 });
  }
  const grid = sprinklerGrid(spec, g, knobs);
  const heads: MepLayout['heads'] = [];
  for (let ix = 0; ix < grid.nx; ix++) for (let iy = 0; iy < grid.ny; iy++) heads.push({ x_m: (ix + 0.5) * grid.sx, y_m: (iy + 0.5) * grid.sy });

  return { floors, risers, mains, heads, shaft: { x_m: x0, y_m: y0, w_m: sw, d_m: sd } };
}

export interface MepRunResult {
  spec: BuildingSpec;
  knobs: DesignKnobs;
  design: MepDesign;
  iterations: IterationRecord[];
  /** every resolution applied, in order */
  resolutions: { iteration: number; issueId: string; discipline: Issue['discipline']; description: string }[];
  openIssues: Omit<Issue, 'fix'>[];
  totalIssuesFound: number;
  metadata: EngineMetadata;
}

/**
 * Design → check → resolve until no resolvable issue is left (or MAX_ITERATIONS).
 * Knob changes are monotonic (sizes only grow), so the loop always terminates.
 */
export function runMepProject(spec: BuildingSpec, startKnobs: DesignKnobs = DEFAULT_KNOBS): MepRunResult {
  const errs = validateSpec(spec);
  if (errs.length) throw new RangeError(`Invalid building spec: ${errs.join('; ')}`);

  let knobs: DesignKnobs = { ...startKnobs, minSizeIndex: { ...startKnobs.minSizeIndex } };
  const iterations: IterationRecord[] = [];
  const resolutions: MepRunResult['resolutions'] = [];
  const seen = new Set<string>();
  let design = designBuilding(spec, knobs);
  let issues = checkDesign(spec, knobs, design);

  for (let it = 1; ; it++) {
    issues.forEach((i) => seen.add(i.id));
    // past the cap the last check is recorded as-is (nothing more is applied)
    const candidates = it <= MAX_ITERATIONS ? issues.filter((i) => i.fix) : [];
    // Structural fixes first; they re-plan a whole element group, so size bumps in
    // that group wait for the next pass (and forced sizes there are reset).
    const prefixes = [...new Set(candidates.map((i) => i.fix!.supersedes).filter((p): p is string => !!p))];
    const fixable = candidates
      .filter((i) => i.fix!.supersedes || !i.elements.some((el) => prefixes.some((p) => el.startsWith(p))))
      .sort((a, b) => Number(!!b.fix!.supersedes) - Number(!!a.fix!.supersedes));
    if (prefixes.length) {
      const kept = Object.entries(knobs.minSizeIndex).filter(([id]) => !prefixes.some((p) => id.startsWith(p)));
      knobs = { ...knobs, minSizeIndex: Object.fromEntries(kept) };
    }
    const fixedDescriptions: string[] = [];
    for (const i of fixable) {
      // one global resolution (e.g. "split riser") may answer several issues: apply it once
      if (!fixedDescriptions.includes(i.fix!.description)) {
        knobs = i.fix!.apply(knobs);
        fixedDescriptions.push(i.fix!.description);
      }
      resolutions.push({ iteration: it, issueId: i.id, discipline: i.discipline, description: i.fix!.description });
    }
    iterations.push({ iteration: it, issuesFound: issues.length, fixed: fixedDescriptions, open: issues.length - fixable.length });
    if (!fixable.length) break;
    design = designBuilding(spec, knobs);
    issues = checkDesign(spec, knobs, design);
  }

  const openIssues = issues.map(({ fix: _fix, ...rest }) => rest);
  const summary = {
    heating_kw: design.thermal.heatingTotal_kw,
    cooling_kw: design.thermal.coolingTotal_kw,
    airflow_ls: design.ventilation.totalAirflow_ls,
    transformer_kva: design.electrical.transformer_kva,
    heads: design.fire.headsTotal,
    open: openIssues.map((i) => i.id),
  };
  const metadata: EngineMetadata = {
    calculationId: `MEP-${sha256Hex(JSON.stringify(spec)).slice(0, 12)}`,
    engineVersion: MEP_ENGINE_VERSION,
    moduleName: 'MepStudio',
    timestamp: Date.now(),
    inputSnapshot: { spec, knobs },
    methodologyType: 'normative',
    standardReference:
      'EN 16798-1:2019; EN 16798-3:2017; EN 12831-1:2017; DIN 1988-300:2012; EN 12056-2:2000; IEC 60364-5-52:2009; IEC 61439-1:2020; EN 12845:2015+A1:2019',
    methodologyCitation:
      'Normative tier per discipline; Scientific tier for Darcy–Weisbach/Colebrook (1939), Huebscher (1948) De, Hazen–Williams (EN 12845 §13.2.2). Cooling load is a Heuristic steady-state peak (use VDI 2078 / ASHRAE RTS for final design).',
    assumptions: Object.entries(CONVENTIONS).map(([k, v]) => `${k} = ${v}`),
    validationStatus: openIssues.some((i) => i.severity === 'error') ? 'error' : openIssues.length ? 'warning' : 'success',
    warnings: openIssues.map((i) => `${i.rule}: ${i.message}`),
    calculationHash: sha256Hex(JSON.stringify({ spec, knobs, summary, v: MEP_ENGINE_VERSION })),
  };

  return { spec, knobs, design, iterations, resolutions, openIssues, totalIssuesFound: seen.size, metadata };
}

/** Compact text for AeGiS (registerPageContext) and reports. */
export function summarizeForAi(r: MepRunResult): string {
  const d = r.design;
  const s = r.spec;
  return [
    `MEP Studio — ${s.name}: ${s.floors} floors × ${s.floorArea_m2} m² (${s.use}).`,
    `Ventilation: ${d.ventilation.totalAirflow_ls} l/s (EN 16798-1 Cat II), ${d.ventilation.occupantsTotal} occupants, SFP ${d.ventilation.sfp_wPerM3s} W/(m³/s), ${r.knobs.ductRisers} supply riser(s).`,
    `Heating ${d.thermal.heatingTotal_kw} kW (EN 12831-1), cooling ${d.thermal.coolingTotal_kw} kW (steady-state heuristic).`,
    `Water: cold peak ${d.plumbing.coldPeakFlow_ls} l/s (DIN 1988-300), booster ${d.plumbing.boosterHead_bar} bar; wastewater ${d.plumbing.wastewaterFlow_ls} l/s (EN 12056-2).`,
    `Electrical: demand ${d.electrical.totalDemand_kw} kW, transformer ${d.electrical.transformer_kva} kVA.`,
    `Fire: ${d.fire.hazardClass}, ${d.fire.headsTotal} sprinklers, ${d.fire.designFlow_lmin} l/min @ pump ${d.fire.pumpPressure_bar} bar, tank ${d.fire.tankVolume_m3} m³ (EN 12845).`,
    `Coordination: shaft ${d.shaftRequired_m2}/${s.shaftArea_m2} m², ceiling ${d.ceilingRequired_m}/${d.geometry.ceilingVoid_m.toFixed(2)} m.`,
    `Checker: ${r.totalIssuesFound} issues found, ${r.resolutions.length} resolutions in ${r.iterations.length} iterations, ${r.openIssues.length} open.`,
    ...r.openIssues.map((i) => `OPEN ${i.id}: ${i.message}`),
    `Hash ${r.metadata.calculationHash.slice(0, 16)}…`,
  ].join('\n');
}
