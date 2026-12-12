/**
 * MEP Studio — coordination checker (the "sixth agent"), deterministic.
 *
 * Verifies secondary criteria and cross-discipline clashes on a design pass and
 * attaches a deterministic resolution where one exists. Anything it cannot
 * resolve stays an OPEN issue for the engineer — it is never hidden.
 */
import { ROUND_DUCT_MM, STEEL_PIPE, CABLE_IZ, STACK_CAPACITY } from './catalogs';
import type { BuildingSpec, DesignKnobs, Issue, MepDesign, SizedElement } from './types';
import { MIN_FLOW_PRESSURE_BAR } from './catalogs';
import { sprinklerGrid } from './disciplines';

/** Max air velocity, m/s — CIBSE Guide B (2016) §3 recommended limits for offices (riser/main/branch). */
export const DUCT_VELOCITY_MAX = { riser: 7.0, main: 5.0, branch: 3.5 } as const;
/** Max water velocity, m/s — VDI 2073 / CIBSE Guide C noise guidance: ≤ DN50 1.0 m/s, larger 1.5 m/s. */
export const PIPE_VELOCITY_MAX = (sizeIndex: number) => (sizeIndex <= 5 ? 1.0 : 1.5);
/** EN 12845 §13.2: velocity ≤ 6 m/s at any valve or flow-monitoring device (alarm valve at riser foot). */
export const SPRINKLER_VALVE_VELOCITY_MAX = 6.0;
/** EN 12845 §12.4: max distance from a sprinkler to a wall, standard layout, m. */
export const SPRINKLER_WALL_DISTANCE_MAX = 2.0;
const ASPECT_STEPS = [1, 2, 3, 4];

const bump = (id: string, current: number) => (k: DesignKnobs): DesignKnobs => ({
  ...k,
  minSizeIndex: { ...k.minSizeIndex, [id]: Math.max(current + 1, k.minSizeIndex[id] ?? 0) },
});

const f1 = (x: number) => x.toFixed(1);
const f2 = (x: number) => x.toFixed(2);

export function checkDesign(spec: BuildingSpec, knobs: DesignKnobs, d: MepDesign): Issue[] {
  const issues: Issue[] = [];
  const push = (i: Issue) => issues.push(i);

  // ── Ventilation ──────────────────────────────────────────────────────────
  for (const e of d.ventilation.elements) {
    const role = e.id.startsWith('vent.riser') ? 'riser' : e.id === 'vent.main' ? 'main' : 'branch';
    const lim = DUCT_VELOCITY_MAX[role];
    if ((e.velocity_ms ?? 0) <= lim) continue;
    const atMax = e.sizeIndex >= ROUND_DUCT_MM.length - 1;
    push({
      id: `V1:${e.id}`, discipline: 'ventilation', severity: 'error',
      rule: `Air velocity ≤ ${lim} m/s (${role}) — CIBSE Guide B §3`,
      message: `${e.label} ${e.size}: ${f1(e.velocity_ms ?? 0)} m/s > ${lim} m/s (noise).`,
      elements: [e.id],
      fix: atMax
        ? role === 'riser'
          ? { description: `Split supply/extract into ${knobs.ductRisers + 1} parallel risers`, supersedes: 'vent.riser.', apply: (k) => ({ ...k, ductRisers: k.ductRisers + 1 }) }
          : role === 'main'
            ? { description: `Split floor main into ${knobs.mainDuctSplit + 1} runs`, supersedes: 'vent.main', apply: (k) => ({ ...k, mainDuctSplit: k.mainDuctSplit + 1 }) }
            : undefined
        : { description: `Upsize ${e.label} from ${e.size} to ${e.extra?.de_mm ? 'De ' : 'Ø'}${ROUND_DUCT_MM[e.sizeIndex + 1]}`, apply: bump(e.id, e.sizeIndex) },
    });
  }
  if (d.ventilation.sfp_wPerM3s > spec.sfpLimit_wPerM3s) {
    const target = Math.round(knobs.ductFrictionTarget_paPerM * 0.8 * 100) / 100;
    push({
      id: 'V2:sfp', discipline: 'ventilation', severity: 'error',
      rule: `SFP ≤ ${spec.sfpLimit_wPerM3s} W/(m³/s) — EN 16798-3:2017 SFP categories`,
      message: `Specific fan power ${d.ventilation.sfp_wPerM3s} W/(m³/s) exceeds the target category.`,
      elements: ['vent.riser.S1', 'vent.main'],
      fix: knobs.ductFrictionTarget_paPerM > 0.45
        ? { description: `Lower duct friction target to ${target} Pa/m`, apply: (k) => ({ ...k, ductFrictionTarget_paPerM: target }) }
        : undefined,
    });
  }

  // ── Thermal (hydronics) ──────────────────────────────────────────────────
  for (const e of d.thermal.elements) {
    const lim = PIPE_VELOCITY_MAX(e.sizeIndex);
    if ((e.velocity_ms ?? 0) <= lim) continue;
    const atMax = e.sizeIndex >= STEEL_PIPE.length - 1;
    push({
      id: `T1:${e.id}`, discipline: 'thermal', severity: 'error',
      rule: `Water velocity ≤ ${lim} m/s — VDI 2073 / CIBSE Guide C`,
      message: `${e.label} ${e.size}: ${f2(e.velocity_ms ?? 0)} m/s > ${lim} m/s.`,
      elements: [e.id],
      fix: atMax ? undefined : { description: `Upsize ${e.label} ${e.size} → ${STEEL_PIPE[e.sizeIndex + 1].dn}`, apply: bump(e.id, e.sizeIndex) },
    });
  }

  // ── Plumbing ─────────────────────────────────────────────────────────────
  if (d.plumbing.topFixturePressure_bar < MIN_FLOW_PRESSURE_BAR) {
    push({
      id: 'P1:pressure', discipline: 'plumbing', severity: 'error',
      rule: `Flow pressure at highest tap ≥ ${MIN_FLOW_PRESSURE_BAR} bar — DIN 1988-300 §5`,
      message: `Only ${f2(d.plumbing.topFixturePressure_bar)} bar at the top floor with ${spec.mainsPressure_bar} bar mains.`,
      elements: ['dcw.riser.S1', `dcw.riser.S${spec.floors}`],
      fix: knobs.boosterPump ? undefined : { description: 'Add pressure booster set (DIN 1988-500)', apply: (k) => ({ ...k, boosterPump: true }) },
    });
  }
  const stack = d.plumbing.elements.find((e) => e.id === 'drain.stack') as SizedElement;
  const cap = stack.extra?.capacity_ls ?? 0;
  if (stack.flow > cap) {
    const atMax = stack.sizeIndex >= STACK_CAPACITY.length - 1;
    push({
      id: 'P2:stack', discipline: 'plumbing', severity: 'error',
      rule: 'Qww ≤ stack capacity — EN 12056-2 Table 11',
      message: `Wastewater ${f2(stack.flow)} l/s exceeds ${stack.size} capacity ${cap} l/s.`,
      elements: ['drain.stack'],
      fix: atMax
        ? { description: `Add a soil stack (${knobs.drainStacks + 1} total)`, apply: (k) => ({ ...k, drainStacks: k.drainStacks + 1 }) }
        : { description: `Upsize stack ${stack.size} → DN${STACK_CAPACITY[stack.sizeIndex + 1].dn}`, apply: bump('drain.stack', stack.sizeIndex) },
    });
  }

  // ── Electrical ───────────────────────────────────────────────────────────
  for (const e of d.electrical.elements) {
    const du = e.extra?.du_pct ?? 0;
    if (du <= spec.voltageDropLimit_pct) continue;
    const atMax = e.sizeIndex >= CABLE_IZ.length - 1;
    push({
      id: `E1:${e.id}`, discipline: 'electrical', severity: 'error',
      rule: `Voltage drop ≤ ${spec.voltageDropLimit_pct} % — IEC 60364-5-52 Annex G`,
      message: `${e.label} ${e.size}: ΔU ${f2(du)} % over ${Math.round(e.length_m)} m.`,
      elements: [e.id],
      fix: atMax ? undefined : { description: `Upsize ${e.label} to ${CABLE_IZ[e.sizeIndex + 1].s_mm2} mm²`, apply: bump(e.id, e.sizeIndex) },
    });
  }

  // ── Fire ─────────────────────────────────────────────────────────────────
  const riser = d.fire.elements.find((e) => e.id === 'fire.riser') as SizedElement;
  if ((riser.velocity_ms ?? 0) > SPRINKLER_VALVE_VELOCITY_MAX) {
    push({
      id: 'F1:valve', discipline: 'fire', severity: 'error',
      rule: `Velocity ≤ ${SPRINKLER_VALVE_VELOCITY_MAX} m/s at alarm valve — EN 12845 §13.2`,
      message: `Sprinkler riser ${riser.size}: ${f2(riser.velocity_ms ?? 0)} m/s at the installation valve set.`,
      elements: ['fire.riser'],
      fix: riser.sizeIndex >= STEEL_PIPE.length - 1 ? undefined : { description: `Upsize sprinkler riser → ${STEEL_PIPE[riser.sizeIndex + 1].dn}`, apply: bump('fire.riser', riser.sizeIndex) },
    });
  }
  const grid = sprinklerGrid(spec, d.geometry, knobs);
  const wallDist = Math.max(grid.sx, grid.sy) / 2;
  if (wallDist > SPRINKLER_WALL_DISTANCE_MAX) {
    push({
      id: 'F2:wall', discipline: 'fire', severity: 'error',
      rule: `Sprinkler-to-wall distance ≤ ${SPRINKLER_WALL_DISTANCE_MAX} m — EN 12845 §12.4`,
      message: `Edge heads sit ${f2(wallDist)} m from the façade.`,
      elements: ['fire.range'],
      fix: { description: 'Add one row and one column of sprinklers', apply: bump('fire.grid', knobs.minSizeIndex['fire.grid'] ?? 0) },
    });
  }

  // ── Coordination (cross-discipline) ──────────────────────────────────────
  if (d.shaftRequired_m2 > spec.shaftArea_m2) {
    push({
      id: 'C1:shaft', discipline: 'coordination', severity: 'error',
      rule: 'All risers fit the MEP shaft (incl. 0.1 m clearance, 20 % access)',
      message: `Risers need ${f2(d.shaftRequired_m2)} m², shaft offers ${f2(spec.shaftArea_m2)} m². Architectural change required.`,
      elements: ['vent.riser.S' + spec.floors, 'heat.riser.S' + spec.floors, 'chw.riser.S' + spec.floors, 'drain.stack', 'fire.riser'],
    });
  }
  if (d.ceilingRequired_m > d.geometry.ceilingVoid_m + 1e-9) {
    const i = ASPECT_STEPS.indexOf(knobs.mainDuctAspect);
    const next = i >= 0 && i < ASPECT_STEPS.length - 1 ? ASPECT_STEPS[i + 1] : null;
    push({
      id: 'C2:ceiling', discipline: 'coordination', severity: 'error',
      rule: 'Duct + crossing sprinkler range + ceiling zone fit the ceiling void',
      message: `Ceiling services need ${f2(d.ceilingRequired_m)} m, void is ${f2(d.geometry.ceilingVoid_m)} m (clash: supply main × sprinkler range).`,
      elements: ['vent.main', 'fire.range', 'chw.floor'],
      fix: next
        ? { description: `Flatten floor main to ${next}:1 rectangular (equal-friction De)`, apply: (k) => ({ ...k, mainDuctAspect: next }) }
        : knobs.mainDuctSplit < 3
          ? { description: `Split floor main into ${knobs.mainDuctSplit + 1} runs`, supersedes: 'vent.main', apply: (k) => ({ ...k, mainDuctSplit: k.mainDuctSplit + 1 }) }
          : undefined,
    });
  }
  return issues;
}
