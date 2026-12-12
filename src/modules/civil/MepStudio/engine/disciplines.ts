/**
 * MEP Studio — the five discipline solvers ("design agents"), pure and deterministic.
 *
 * Each solver sizes its network by its PRIMARY criterion only (as a first design
 * pass does). The coordination checker (checker.ts) then verifies the secondary
 * criteria and cross-discipline clashes and feeds resolutions back via DesignKnobs.
 *
 * Methodology tiers (AGENTS.md §6.1) are declared per solver below.
 */
import {
  AIR,
  G,
  water,
  conduitFlow,
  circleArea,
  huebscherDe,
  hazenWilliams_barPerM,
} from './physics';
import {
  ROUND_DUCT_MM,
  RECT_SIDE_MM,
  STEEL_PIPE,
  COPPER_PIPE,
  ROUGHNESS_MM,
  CABLE_IZ,
  CABLE_OD_MM,
  BREAKER_A,
  TRANSFORMER_KVA,
  STACK_CAPACITY,
  DISCHARGE_UNIT,
  FREQUENCY_K,
  DESIGN_FLOW_COLD,
  DESIGN_FLOW_HOT,
  PEAK_FLOW_CONSTANTS,
  MIN_FLOW_PRESSURE_BAR,
  HAZARD,
  DEFAULT_HAZARD,
  DEFAULT_DENSITY,
  VENT_RATE,
  GAINS,
  FIXTURE_RATIO,
  type PipeSize,
} from './catalogs';
import type {
  BuildingSpec,
  DesignKnobs,
  Geometry,
  SizedElement,
  VentilationResult,
  ThermalResult,
  PlumbingResult,
  ElectricalResult,
  FireResult,
} from './types';

// ── design conventions (heuristic tier, documented and user-visible) ──────────
export const CONVENTIONS = {
  /** supply air per ceiling diffuser at NR35 (manufacturer selection charts, 600×600 4-way) */
  diffuserFlow_ls: 60,
  /** duct insulation thickness, m */
  ductInsulation_m: 0.05,
  /** heating / chilled water pipe insulation, m (EN 12828 / EnEV-style 1/2 DN rule simplified) */
  heatingInsulation_m: 0.03,
  chwInsulation_m: 0.04,
  /** fittings allowance on straight-duct / pipe friction (CIBSE Guide C 2007 §4: 30–50 %) */
  fittingsFactor: 1.5,
  pipeFittingsFactor: 1.3,
  /** AHU internal pressure drop: F7 filter 100 + heat recovery 150 + coils 100 + silencers 50 + casing 50 Pa */
  ahuInternal_pa: 450,
  terminal_pa: 50,
  fanEfficiency: 0.6,
  pumpEfficiency: 0.6,
  /** heating 55/45 °C, chilled water 7/12 °C */
  heatingDeltaT_k: 10,
  coolingDeltaT_k: 5,
  /** water-pipe friction target, Pa/m (CIBSE Guide C / Recknagel: 100–200 Pa/m) */
  pipeFrictionMax_paPerM: 200,
  /** drinking water: max velocity in distribution / riser pipes, m/s (DIN 1988-300 Table 8) */
  dcwVelocityMax_ms: 2.0,
  /** meter + filter + backflow preventer losses, bar (DIN 1988-300 Table 6 typical) */
  dcwApparatusLoss_bar: 0.6,
  /** sprinkler pipe first-pass velocity limit, m/s (EN 12845 §13.2: 10 m/s in pipework) */
  sprinklerVelocityDesign_ms: 10,
  /** sprinkler riser friction budget, bar/m (keeps riser loss < ~0.5 bar on mid-rise buildings) */
  sprinklerRiserLossMax_barPerM: 0.02,
  /** coincident summer solar gain through glazing, averaged over all façade orientations, W/m² */
  solarPeak_wm2: 250,
  /** summer outdoor-indoor humidity ratio difference, kg/kg */
  latentDeltaX: 0.005,
  /** infiltration air change rate, 1/h (EN 12831-1 default for tight envelope) */
  infiltrationAch: 0.1,
  /** thermal-bridge surcharge on envelope U, W/(m²K) (EN 12831-1 simplified ΔU_TB) */
  thermalBridgeU: 0.05,
  /** ground-floor temperature correction (EN 12831-1 Annex B, f_g2) */
  groundFactor: 0.45,
  /** chiller EER at design (EN 14511 rating, air-cooled typical) */
  chillerEer: 3.2,
  /** lifts: two traction lifts of 11 kW above 3 storeys */
  liftPower_kw: 22,
  /** misc. HVAC terminal power (fan coils), W/m² */
  terminalPower_wm2: 3,
  cosPhi: 0.9,
  voltage_v: 400,
  copperResistivity_ohmMm2PerM: 0.0225, // IEC 60364-5-52 Annex G, ρ1
  reactance_ohmPerM: 0.00008,
  /** transformer reserve */
  transformerReserve: 1.2,
  /** clearance around each riser in the shaft, m; access allowance on the total */
  shaftClearance_m: 0.1,
  shaftAccessFactor: 1.2,
  /** ceiling zone for lighting / grid, m */
  ceilingZone_m: 0.15,
  /** sprinkler distribution losses beyond the riser + alarm valve, bar */
  sprinklerDistributionLoss_bar: 0.5,
  alarmValveLoss_bar: 0.2,
} as const;

export function geometryOf(s: BuildingSpec): Geometry {
  const width = Math.sqrt(s.floorArea_m2 / s.planAspect);
  const length = s.planAspect * width;
  return {
    length_m: length,
    width_m: width,
    perimeter_m: 2 * (length + width),
    ceilingVoid_m: s.floorHeight_m - s.clearHeight_m - s.slabThickness_m,
    height_m: s.floors * s.floorHeight_m,
  };
}

/** First catalogue index ≥ min satisfying ok(); returns the last index if none does. */
function pick(n: number, min: number, ok: (i: number) => boolean): number {
  for (let i = Math.max(0, min); i < n; i++) if (ok(i)) return i;
  return n - 1;
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;

// ═════════════════════════════════════════════════════════════════════════════
// 1. VENTILATION — Normative: EN 16798-1:2019 Annex B (Cat. II), EN 16798-3 SFP;
//    Scientific: Darcy–Weisbach/Colebrook, Huebscher De; EN 1506/EN 1505 sizes.
// ═════════════════════════════════════════════════════════════════════════════
function sizeRoundDuct(id: string, q_ls: number, knobs: DesignKnobs): { idx: number; d: number } {
  const q = q_ls / 1000;
  const idx = pick(ROUND_DUCT_MM.length, knobs.minSizeIndex[id] ?? 0, (i) => {
    const d = ROUND_DUCT_MM[i] / 1000;
    return conduitFlow(q, d, circleArea(d), ROUGHNESS_MM.galvDuct, AIR.rho, AIR.nu).r_paPerM <= knobs.ductFrictionTarget_paPerM;
  });
  return { idx, d: ROUND_DUCT_MM[idx] / 1000 };
}

function ductElement(
  id: string,
  label: string,
  q_ls: number,
  length_m: number,
  knobs: DesignKnobs,
  aspect = 1,
): SizedElement {
  const { idx, d } = sizeRoundDuct(id, q_ls, knobs);
  const q = q_ls / 1000;
  const ins = CONVENTIONS.ductInsulation_m;
  if (aspect <= 1) {
    const fl = conduitFlow(q, d, circleArea(d), ROUGHNESS_MM.galvDuct, AIR.rho, AIR.nu);
    return {
      id, discipline: 'ventilation', kind: 'duct', label, size: `Ø${ROUND_DUCT_MM[idx]}`, sizeIndex: idx,
      outerWidth_m: d + 2 * ins, outerHeight_m: d + 2 * ins, length_m, flow: q_ls, flowUnit: 'l/s',
      velocity_ms: fl.velocity_ms, friction_paPerM: fl.r_paPerM,
    };
  }
  // Flat rectangular duct with the same friction (Huebscher): De = k·b for a = aspect·b.
  const k = huebscherDe(aspect, 1);
  const bMin = (d / k) * 1000;
  const last = RECT_SIDE_MM[RECT_SIDE_MM.length - 1];
  const b = RECT_SIDE_MM.find((x) => x >= bMin) ?? last;
  // narrowest standard width a ≥ b whose equivalent diameter still covers the round size
  const a = RECT_SIDE_MM.find((x) => x >= b && huebscherDe(x, b) >= d * 1000) ?? last;
  const de = huebscherDe(a, b) / 1000;
  const fl = conduitFlow(q, de, circleArea(de), ROUGHNESS_MM.galvDuct, AIR.rho, AIR.nu);
  return {
    id, discipline: 'ventilation', kind: 'duct', label, size: `${a}×${b}`, sizeIndex: idx,
    outerWidth_m: a / 1000 + 2 * ins, outerHeight_m: b / 1000 + 2 * ins, length_m, flow: q_ls, flowUnit: 'l/s',
    velocity_ms: q / ((a / 1000) * (b / 1000)), friction_paPerM: fl.r_paPerM, extra: { de_mm: Math.round(de * 1000) },
  };
}

export function occupancy(s: BuildingSpec) {
  const density = s.occupancyDensity_m2PerPerson ?? DEFAULT_DENSITY[s.use];
  const netArea = s.floorArea_m2 * s.netToGross;
  return { netArea, perFloor: Math.max(1, Math.round(netArea / density)) };
}

export function designVentilation(s: BuildingSpec, g: Geometry, k: DesignKnobs): VentilationResult {
  const { netArea, perFloor } = occupancy(s);
  const qFloor = perFloor * VENT_RATE.perPerson_ls + netArea * VENT_RATE.perArea_lsm2;
  const qTotal = qFloor * s.floors;
  const diffusers = Math.ceil(qFloor / CONVENTIONS.diffuserFlow_ls);
  const elements: SizedElement[] = [];

  // AHU on the roof; riser segment above floor i carries floors 1..i.
  let riserFriction = 0;
  for (let i = s.floors; i >= 1; i--) {
    const e = ductElement(`vent.riser.S${i}`, `Supply riser above L${i}`, (qFloor * i) / k.ductRisers, s.floorHeight_m, k);
    riserFriction += (e.friction_paPerM ?? 0) * e.length_m;
    elements.push(e);
  }
  const mainFlow = qFloor / (2 * k.mainDuctSplit);
  const main = ductElement('vent.main', 'Floor main (per run)', mainFlow, g.length_m / 2, k, k.mainDuctAspect);
  const branch = ductElement('vent.branch', 'Diffuser branch', qFloor / diffusers, g.width_m / 4, k);
  elements.push(main, branch);

  const indexRun =
    riserFriction + (main.friction_paPerM ?? 0) * main.length_m + (branch.friction_paPerM ?? 0) * branch.length_m;
  const fanDp = indexRun * CONVENTIONS.fittingsFactor + CONVENTIONS.ahuInternal_pa + CONVENTIONS.terminal_pa;
  const sfp = fanDp / CONVENTIONS.fanEfficiency;
  const fanPower = ((qTotal / 1000) * fanDp) / CONVENTIONS.fanEfficiency / 1000;

  return {
    occupantsPerFloor: perFloor,
    occupantsTotal: perFloor * s.floors,
    floorAirflow_ls: r1(qFloor),
    totalAirflow_ls: r1(qTotal),
    diffusersPerFloor: diffusers,
    indexRunFriction_pa: r1(indexRun),
    fanTotalPressure_pa: Math.round(fanDp),
    fanPowerEach_kw: r2(fanPower),
    sfp_wPerM3s: Math.round(sfp),
    elements,
  };
}

// ═════════════════════════════════════════════════════════════════════════════
// 2. THERMAL — heating: EN 12831-1:2017 simplified (Normative); cooling: steady-state
//    peak sensible + latent (Heuristic; detailed design per VDI 2078 / ASHRAE RTS).
//    Hydronics: Darcy–Weisbach/Colebrook (Scientific), EN 10255 tube.
// ═════════════════════════════════════════════════════════════════════════════
function sizePipe(
  id: string,
  discipline: SizedElement['discipline'],
  label: string,
  catalog: PipeSize[],
  rough: number,
  q_ls: number,
  t_c: number,
  length_m: number,
  k: DesignKnobs,
  criterion: (r: number, v: number) => boolean,
  insulation_m = 0,
): SizedElement {
  const w = water(t_c);
  const q = q_ls / 1000;
  const flow = (i: number) => {
    const d = catalog[i].id_mm / 1000;
    return conduitFlow(q, d, circleArea(d), rough, w.rho, w.nu);
  };
  const idx = pick(catalog.length, k.minSizeIndex[id] ?? 0, (i) => {
    const f = flow(i);
    return criterion(f.r_paPerM, f.velocity_ms);
  });
  const f = flow(idx);
  const od = catalog[idx].od_mm / 1000 + 2 * insulation_m;
  return {
    id, discipline, kind: 'pipe', label, size: catalog[idx].dn, sizeIndex: idx, outerWidth_m: od, outerHeight_m: od,
    length_m, flow: r2(q_ls), flowUnit: 'l/s', velocity_ms: f.velocity_ms, friction_paPerM: f.r_paPerM,
  };
}

export function designThermal(s: BuildingSpec, g: Geometry, k: DesignKnobs, v: VentilationResult): ThermalResult {
  const C = CONVENTIONS;
  const { netArea, perFloor } = occupancy(s);
  const wall = g.perimeter_m * s.floorHeight_m;
  const aWin = wall * s.glazingRatio;
  const aOpaque = wall - aWin;
  const dtW = s.winterIndoor_c - s.winterOutdoor_c;
  const dtS = s.summerOutdoor_c - s.summerIndoor_c;
  const qVent = v.floorAirflow_ls / 1000; // m³/s
  const volume = netArea * s.clearHeight_m;
  const rhoCp = AIR.rho * AIR.cp;

  const heat: number[] = [];
  const cool: number[] = [];
  let transW = 0, ventW = 0, infW = 0, roofGround = 0;
  let internalS = 0, solarS = 0, transS = 0, freshS = 0;
  for (let f = 1; f <= s.floors; f++) {
    const walls = (s.uWall_wm2k * aOpaque + s.uWindow_wm2k * aWin + C.thermalBridgeU * wall) * dtW;
    let rg = 0;
    if (f === s.floors) rg += (s.uRoof_wm2k + C.thermalBridgeU) * s.floorArea_m2 * dtW;
    if (f === 1) rg += s.uGround_wm2k * s.floorArea_m2 * dtW * C.groundFactor;
    const vent = rhoCp * qVent * dtW * (1 - s.heatRecovery);
    const inf = rhoCp * ((C.infiltrationAch * volume) / 3600) * dtW;
    heat.push((walls + rg + vent + inf) / 1000);
    transW += walls; roofGround += rg; ventW += vent; infW += inf;

    const internal = perFloor * GAINS.personSensible_w + netArea * (GAINS.lighting_wm2 + GAINS.equipment_wm2);
    const solar = aWin * s.windowGValue * C.solarPeak_wm2;
    let trans = (s.uWall_wm2k * aOpaque + s.uWindow_wm2k * aWin) * dtS;
    if (f === s.floors) trans += s.uRoof_wm2k * s.floorArea_m2 * (dtS + 10); // +10 K sol-air excess on roof (heuristic)
    const fresh = rhoCp * qVent * dtS;
    cool.push((internal + solar + trans + fresh) / 1000);
    internalS += internal; solarS += solar; transS += trans; freshS += fresh;
  }
  const latent = (perFloor * GAINS.personLatent_w * s.floors + AIR.rho * 2.501e6 * (v.totalAirflow_ls / 1000) * C.latentDeltaX) / 1000;
  const heatingTotal = heat.reduce((a, b) => a + b, 0);
  const coolingTotal = cool.reduce((a, b) => a + b, 0) + latent;

  const wH = water(50);
  const wC = water(9.5);
  const flowL = (phi_kw: number, dt: number, rho: number) => ((phi_kw * 1000) / (4186 * dt) / rho) * 1000;
  const pipeOk = (r: number) => r <= C.pipeFrictionMax_paPerM;

  const elements: SizedElement[] = [];
  let heatRiserLoss = 0, chwRiserLoss = 0;
  // Plant on the roof: riser segment above floor i serves floors 1..i.
  for (let i = s.floors; i >= 1; i--) {
    const qh = flowL(heat.slice(0, i).reduce((a, b) => a + b, 0), C.heatingDeltaT_k, wH.rho);
    const qc = flowL(cool.slice(0, i).reduce((a, b) => a + b, 0) + (latent * i) / s.floors, C.coolingDeltaT_k, wC.rho);
    const eh = sizePipe(`heat.riser.S${i}`, 'thermal', `LTHW riser above L${i}`, STEEL_PIPE, ROUGHNESS_MM.steelPipe, qh, 50, s.floorHeight_m, k, pipeOk, C.heatingInsulation_m);
    const ec = sizePipe(`chw.riser.S${i}`, 'thermal', `CHW riser above L${i}`, STEEL_PIPE, ROUGHNESS_MM.steelPipe, qc, 9.5, s.floorHeight_m, k, pipeOk, C.chwInsulation_m);
    heatRiserLoss += (eh.friction_paPerM ?? 0) * eh.length_m;
    chwRiserLoss += (ec.friction_paPerM ?? 0) * ec.length_m;
    elements.push(eh, ec);
  }
  const hFloor = sizePipe('heat.floor', 'thermal', 'LTHW floor main', STEEL_PIPE, ROUGHNESS_MM.steelPipe, flowL(Math.max(...heat), C.heatingDeltaT_k, wH.rho) / 2, 50, g.perimeter_m / 2, k, pipeOk, C.heatingInsulation_m);
  const cFloor = sizePipe('chw.floor', 'thermal', 'CHW floor main', STEEL_PIPE, ROUGHNESS_MM.steelPipe, flowL(Math.max(...cool) + latent / s.floors, C.coolingDeltaT_k, wC.rho) / 2, 9.5, g.length_m, k, pipeOk, C.chwInsulation_m);
  elements.push(hFloor, cFloor);

  const qH = flowL(heatingTotal, C.heatingDeltaT_k, wH.rho);
  const qC = flowL(coolingTotal, C.coolingDeltaT_k, wC.rho);
  // index run: flow + return through all riser segments and one floor main; 30 kPa valves/terminal; plant 20/50 kPa
  const dpH = (2 * heatRiserLoss + 2 * (hFloor.friction_paPerM ?? 0) * hFloor.length_m) * C.pipeFittingsFactor + 30000 + 20000;
  const dpC = (2 * chwRiserLoss + 2 * (cFloor.friction_paPerM ?? 0) * cFloor.length_m) * C.pipeFittingsFactor + 30000 + 50000;

  return {
    heatLossPerFloor_kw: heat.map(r1),
    heatingTotal_kw: r1(heatingTotal),
    coolingSensiblePerFloor_kw: cool.map(r1),
    coolingTotal_kw: r1(coolingTotal),
    coolingLatent_kw: r1(latent),
    heatingFlow_ls: r2(qH),
    coolingFlow_ls: r2(qC),
    pumpPowerHeating_kw: r2(((qH / 1000) * dpH) / C.pumpEfficiency / 1000),
    pumpPowerCooling_kw: r2(((qC / 1000) * dpC) / C.pumpEfficiency / 1000),
    breakdown: [
      { label: 'Heating · walls + windows + bridges', value_kw: r1(transW / 1000) },
      { label: 'Heating · roof + ground', value_kw: r1(roofGround / 1000) },
      { label: 'Heating · ventilation (after HR)', value_kw: r1(ventW / 1000) },
      { label: 'Heating · infiltration', value_kw: r1(infW / 1000) },
      { label: 'Cooling · internal gains', value_kw: r1(internalS / 1000) },
      { label: 'Cooling · solar', value_kw: r1(solarS / 1000) },
      { label: 'Cooling · transmission', value_kw: r1(transS / 1000) },
      { label: 'Cooling · fresh air sensible', value_kw: r1(freshS / 1000) },
      { label: 'Cooling · latent', value_kw: r1(latent) },
    ],
    elements,
  };
}

// ═════════════════════════════════════════════════════════════════════════════
// 3. PLUMBING — Normative: DIN 1988-300:2012 (peak flow, VR, velocities),
//    EN 12056-2:2000 (wastewater, stack capacity); EN 1057 copper tube.
// ═════════════════════════════════════════════════════════════════════════════
export function fixturesFor(s: BuildingSpec) {
  const { perFloor } = occupancy(s);
  const r = FIXTURE_RATIO[s.use];
  return {
    wc: Math.max(1, Math.ceil(perFloor * r.wc)),
    basin: Math.max(1, Math.ceil(perFloor * r.basin)),
    urinal: Math.ceil(perFloor * r.urinal),
    sink: Math.max(1, Math.ceil(perFloor * r.sink)),
    shower: Math.ceil(perFloor * r.shower),
  };
}

/** DIN 1988-300 Eq. (2): VS = a·(ΣVR)^b − c, never below the largest single VR. */
export function peakFlow(use: BuildingSpec['use'], sumVr: number, maxSingle: number): number {
  if (sumVr <= 0) return 0;
  const { a, b, c } = PEAK_FLOW_CONSTANTS[use];
  const vs = sumVr <= 0.2 ? sumVr : a * Math.pow(sumVr, b) - c;
  return Math.max(Math.min(vs, sumVr), maxSingle);
}

export function designPlumbing(s: BuildingSpec, k: DesignKnobs): PlumbingResult {
  const C = CONVENTIONS;
  const fx = fixturesFor(s);
  const keys = Object.keys(fx) as (keyof typeof fx)[];
  const sumCold = keys.reduce((a, key) => a + fx[key] * DESIGN_FLOW_COLD[key], 0);
  const sumHot = keys.reduce((a, key) => a + fx[key] * DESIGN_FLOW_HOT[key], 0);
  const maxCold = Math.max(...keys.filter((key) => fx[key] > 0).map((key) => DESIGN_FLOW_COLD[key]));
  const maxHot = Math.max(0, ...keys.filter((key) => fx[key] > 0).map((key) => DESIGN_FLOW_HOT[key]));
  const vOk = (_r: number, v: number) => v <= C.dcwVelocityMax_ms;

  const elements: SizedElement[] = [];
  let riserLoss = 0;
  // Booster/plant in the basement: segment below floor i serves floors i..n.
  for (let i = 1; i <= s.floors; i++) {
    const n = s.floors - i + 1;
    const qc = peakFlow(s.use, sumCold * n, maxCold);
    const qh = peakFlow(s.use, sumHot * n, maxHot);
    const ec = sizePipe(`dcw.riser.S${i}`, 'plumbing', `Cold water riser to L${i}`, COPPER_PIPE, ROUGHNESS_MM.copper, qc, 10, s.floorHeight_m, k, vOk, 0.013);
    const eh = sizePipe(`dhw.riser.S${i}`, 'plumbing', `Hot water riser to L${i}`, COPPER_PIPE, ROUGHNESS_MM.copper, qh, 55, s.floorHeight_m, k, vOk, 0.02);
    riserLoss += (ec.friction_paPerM ?? 0) * ec.length_m;
    elements.push(ec, eh);
  }
  const coldPeak = peakFlow(s.use, sumCold * s.floors, maxCold);
  const hotPeak = peakFlow(s.use, sumHot * s.floors, maxHot);

  // Pressure at the highest tap (1.0 m above top floor level).
  const w = water(10);
  const staticBar = (w.rho * G * ((s.floors - 1) * s.floorHeight_m + 1.0)) / 1e5;
  const frictionBar = (riserLoss * C.pipeFittingsFactor + 20 * 300) / 1e5; // + 20 m floor branch at ~300 Pa/m
  const required = staticBar + frictionBar + C.dcwApparatusLoss_bar + MIN_FLOW_PRESSURE_BAR;
  const boosterHead = k.boosterPump ? Math.max(0, Math.ceil((required - s.mainsPressure_bar + 0.5) * 10) / 10) : 0;
  const topPressure = s.mainsPressure_bar + boosterHead - staticBar - frictionBar - C.dcwApparatusLoss_bar;

  // Wastewater
  const sumDu = keys.reduce((a, key) => a + fx[key] * DISCHARGE_UNIT[key], 0) * s.floors;
  const qww = Math.max(FREQUENCY_K[s.use] * Math.sqrt(sumDu / k.drainStacks), DISCHARGE_UNIT.wc);
  const stackIdx = Math.max(3, k.minSizeIndex['drain.stack'] ?? 3); // DN100 convention with WCs
  const st = STACK_CAPACITY[Math.min(stackIdx, STACK_CAPACITY.length - 1)];
  elements.push({
    id: 'drain.stack', discipline: 'plumbing', kind: 'stack', label: `Soil stack ×${k.drainStacks}`, size: `DN${st.dn}`,
    sizeIndex: Math.min(stackIdx, STACK_CAPACITY.length - 1), outerWidth_m: st.dn / 1000 + 0.02, outerHeight_m: st.dn / 1000 + 0.02,
    length_m: g0(s) * k.drainStacks, flow: r2(qww), flowUnit: 'l/s', extra: { capacity_ls: st.q_ls },
  });

  return {
    fixturesPerFloor: fx,
    coldSumFlow_ls: r2(sumCold * s.floors),
    coldPeakFlow_ls: r2(coldPeak),
    hotPeakFlow_ls: r2(hotPeak),
    wastewaterFlow_ls: r2(qww),
    topFixturePressure_bar: r2(topPressure),
    boosterHead_bar: boosterHead,
    elements,
  };
}
const g0 = (s: BuildingSpec) => s.floors * s.floorHeight_m + 3; // stack incl. vent through roof

// ═════════════════════════════════════════════════════════════════════════════
// 4. ELECTRICAL — Normative: IEC 60364-5-52 (Iz, Annex G voltage drop),
//    IEC 60364-4-43 (Ib ≤ In ≤ Iz), IEC 61439-1 rated diversity factors.
// ═════════════════════════════════════════════════════════════════════════════
/** IEC 61439-1:2020 Table 101 — rated diversity factor by number of outgoing circuits. */
export function diversityFactor(circuits: number): number {
  if (circuits <= 3) return 0.9;
  if (circuits <= 5) return 0.8;
  if (circuits <= 9) return 0.7;
  return 0.6;
}

export function voltageDropPct(ib: number, length_m: number, s_mm2: number, parallel: number): number {
  const C = CONVENTIONS;
  const sin = Math.sqrt(1 - C.cosPhi * C.cosPhi);
  const z = (C.copperResistivity_ohmMm2PerM / s_mm2) * C.cosPhi + C.reactance_ohmPerM * sin;
  return ((Math.sqrt(3) * ib * length_m * z) / parallel / C.voltage_v) * 100;
}

function sizeCable(id: string, label: string, p_kw: number, length_m: number, s: BuildingSpec, k: DesignKnobs): SizedElement {
  const C = CONVENTIONS;
  const ib = (p_kw * 1000) / (Math.sqrt(3) * C.voltage_v * C.cosPhi);
  const inA = BREAKER_A.find((x) => x >= ib) ?? BREAKER_A[BREAKER_A.length - 1];
  const kg = s.cableGroupingFactor;
  // Parallel runs from 240 mm² up when a single cable cannot carry In.
  let parallel = 1;
  while (CABLE_IZ[CABLE_IZ.length - 2].iz_a * kg * parallel < inA && parallel < 8) parallel++;
  const idx = pick(CABLE_IZ.length, k.minSizeIndex[id] ?? 0, (i) => CABLE_IZ[i].iz_a * kg * parallel >= inA);
  const c = CABLE_IZ[idx];
  const od = (CABLE_OD_MM[c.s_mm2] ?? 80) / 1000;
  return {
    id, discipline: 'electrical', kind: 'cable', label,
    size: `${parallel > 1 ? parallel + '×' : ''}4×${c.s_mm2}+PE`, sizeIndex: idx,
    outerWidth_m: od * parallel, outerHeight_m: od, length_m, flow: Math.round(ib), flowUnit: 'A',
    extra: { in_a: inA, iz_a: Math.round(c.iz_a * kg * parallel), du_pct: r2(voltageDropPct(ib, length_m, c.s_mm2, parallel)), parallel },
  };
}

export function designElectrical(
  s: BuildingSpec,
  k: DesignKnobs,
  v: VentilationResult,
  t: ThermalResult,
  pl: PlumbingResult,
): ElectricalResult {
  const C = CONVENTIONS;
  const { netArea } = occupancy(s);
  const floorKw = (netArea * (GAINS.lighting_wm2 + GAINS.equipment_wm2 + C.terminalPower_wm2)) / 1000;
  const floorDemand = floorKw * diversityFactor(5);
  const boosterKw = pl.boosterHead_bar > 0 ? ((pl.coldPeakFlow_ls / 1000) * pl.boosterHead_bar * 1e5) / C.pumpEfficiency / 1000 : 0;
  const plantKw =
    t.coolingTotal_kw / C.chillerEer + 2 * v.fanPowerEach_kw + t.pumpPowerHeating_kw + t.pumpPowerCooling_kw +
    (s.floors > 3 ? C.liftPower_kw : 0) + boosterKw;

  const elements: SizedElement[] = [];
  for (let i = 1; i <= s.floors; i++) {
    elements.push(sizeCable(`elec.sub.L${i}`, `Sub-main to L${i} board`, floorDemand, 25 + (i - 1) * s.floorHeight_m, s, k));
  }
  elements.push(sizeCable('elec.plant', 'Roof plant feeder', plantKw, 30 + s.floors * s.floorHeight_m, s, k));

  const total = (floorDemand * s.floors + plantKw) * diversityFactor(s.floors + 1);
  const kva = (total / C.cosPhi) * C.transformerReserve;
  return {
    floorLoad_kw: r1(floorKw),
    plantLoad_kw: r1(plantKw),
    totalDemand_kw: r1(total),
    transformer_kva: TRANSFORMER_KVA.find((x) => x >= kva) ?? TRANSFORMER_KVA[TRANSFORMER_KVA.length - 1],
    elements,
  };
}

// ═════════════════════════════════════════════════════════════════════════════
// 5. FIRE — Normative: EN 12845:2015+A1:2019 (hazard data, spacing, Hazen–Williams,
//    velocity limits, supply duration).
// ═════════════════════════════════════════════════════════════════════════════
export function sprinklerGrid(s: BuildingSpec, g: Geometry, k: DesignKnobs) {
  const hc = s.hazardClass ?? DEFAULT_HAZARD[s.use];
  const h = HAZARD[hc];
  const sMax = Math.min(h.maxSpacing_m, Math.sqrt(h.maxAreaPerHead_m2));
  const extra = k.minSizeIndex['fire.grid'] ?? 0;
  const nx = Math.ceil(g.length_m / sMax) + extra;
  const ny = Math.ceil(g.width_m / sMax) + extra;
  return { hc, h, nx, ny, sx: g.length_m / nx, sy: g.width_m / ny };
}

export function designFire(s: BuildingSpec, g: Geometry, k: DesignKnobs): FireResult {
  const C = CONVENTIONS;
  const { hc, h, nx, ny, sx, sy } = sprinklerGrid(s, g, k);
  const areaPerHead = sx * sy;
  const qHeadDensity = h.density_mmMin * areaPerHead; // l/min
  const pFromDensity = Math.pow(qHeadDensity / h.kFactor, 2);
  const pRemote = Math.max(h.minPressure_bar, pFromDensity);
  const qHead = h.kFactor * Math.sqrt(pRemote);
  const headsInOp = Math.ceil(h.operationArea_m2 / areaPerHead);
  const qDesign = headsInOp * qHead;

  const id = 'fire.riser';
  const idx = pick(STEEL_PIPE.length, k.minSizeIndex[id] ?? 0, (i) => {
    const d = STEEL_PIPE[i].id_mm / 1000;
    return (
      qDesign / 60000 / circleArea(d) <= C.sprinklerVelocityDesign_ms &&
      hazenWilliams_barPerM(qDesign, STEEL_PIPE[i].id_mm) <= C.sprinklerRiserLossMax_barPerM
    );
  });
  const p = STEEL_PIPE[idx];
  const vel = qDesign / 60000 / circleArea(p.id_mm / 1000);
  const riserLen = g.height_m;
  const friction = hazenWilliams_barPerM(qDesign, p.id_mm) * riserLen * 1.2;
  const staticBar = (998 * G * g.height_m) / 1e5;
  const pump = pRemote + staticBar + friction + C.sprinklerDistributionLoss_bar + C.alarmValveLoss_bar;

  const rangeLength = ny * g.length_m + g.width_m;
  return {
    hazardClass: hc,
    designDensity_mmMin: h.density_mmMin,
    operationArea_m2: h.operationArea_m2,
    headsPerFloor: nx * ny,
    headsTotal: nx * ny * s.floors,
    spacingX_m: r2(sx),
    spacingY_m: r2(sy),
    areaPerHead_m2: r2(areaPerHead),
    designFlow_lmin: Math.round(qDesign),
    remoteHeadPressure_bar: r2(pRemote),
    pumpPressure_bar: r2(pump),
    tankVolume_m3: Math.ceil((qDesign * h.duration_min) / 1000),
    durationMin: h.duration_min,
    elements: [
      {
        id, discipline: 'fire', kind: 'sprinkler-pipe', label: 'Sprinkler riser', size: p.dn, sizeIndex: idx,
        outerWidth_m: p.od_mm / 1000, outerHeight_m: p.od_mm / 1000, length_m: riserLen, flow: Math.round(qDesign / 60 * 100) / 100,
        flowUnit: 'l/s', velocity_ms: vel, friction_paPerM: hazenWilliams_barPerM(qDesign, p.id_mm) * 1e5,
      },
      {
        id: 'fire.range', discipline: 'fire', kind: 'sprinkler-pipe', label: 'Range pipes (per floor)', size: 'DN25–DN50',
        sizeIndex: 0, outerWidth_m: 0.0603, outerHeight_m: 0.0603, length_m: rangeLength * s.floors, flow: 0, flowUnit: 'l/s',
      },
    ],
  };
}
