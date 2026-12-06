/**
 * CylinderDesign ↔ parameter bus (mirror of ShaftDesign/busAdapter). Publishes the solved
 * cylinder (ISO 6020-2 forces, DIN 2413 tube, ISO/TR 10461 buckling) so the 3D assembly,
 * assembly FEA, Flow and AeGiS can consume it. No React; the page calls startCylinderBusSync().
 * Unit conversions are explicit: bar → MPa (÷10), kN → N (×1000).
 */

import { publish, consume } from '@/system/parameterBus';
import type { CylinderDesignState } from './store';

export interface CylinderBusValues {
  D: number;
  d: number;
  stroke: number;
  pMPa: number;
  pushN: number;
  pullN: number;
  bucklingSF: number;
  tubeSF: number;
  wallMm: number;
}

export function cylinderBusValues(s: Pick<CylinderDesignState, 'boreDiameterD' | 'rodDiameterD' | 'strokeS' | 'operatingPressureBar' | 'result'>): CylinderBusValues | null {
  const r = s.result;
  if (!r) return null;
  return {
    D: s.boreDiameterD,
    d: s.rodDiameterD,
    stroke: s.strokeS,
    pMPa: s.operatingPressureBar / 10,
    pushN: r.pushForceKN * 1000,
    pullN: r.pullForceKN * 1000,
    bucklingSF: r.bucklingSafetyFactor,
    tubeSF: r.tubeYieldSafetyFactor,
    wallMm: r.tubeWallThicknessT,
  };
}

export function publishCylinder(v: CylinderBusValues, source: string) {
  const base = { source, route: '/cylinders/', standard: 'ISO 6020-2', tier: 'normative' as const, verified: true };
  publish([
    { ...base, key: 'cylinder.bore', value: v.D, unit: 'diameter_mm', label: { en: 'Cylinder bore', tr: 'Silindir piston çapı' } },
    { ...base, key: 'cylinder.rod', value: v.d, unit: 'diameter_mm', label: { en: 'Cylinder rod Ø', tr: 'Silindir mil çapı' } },
    { ...base, key: 'cylinder.stroke', value: v.stroke, unit: 'length_mm', label: { en: 'Cylinder stroke', tr: 'Silindir stroku' } },
    { ...base, key: 'cylinder.pressure', value: v.pMPa, unit: 'pressure_mpa', label: { en: 'Cylinder pressure', tr: 'Silindir basıncı' } },
    { ...base, key: 'cylinder.push_force', value: v.pushN, unit: 'force_n', label: { en: 'Cylinder push force', tr: 'Silindir itme kuvveti' } },
    { ...base, key: 'cylinder.pull_force', value: v.pullN, unit: 'force_n', label: { en: 'Cylinder pull force', tr: 'Silindir çekme kuvveti' } },
    { ...base, key: 'cylinder.buckling_sf', value: v.bucklingSF, unit: 'safety_factor', standard: 'ISO/TR 10461', label: { en: 'Rod buckling safety', tr: 'Mil burkulma emniyeti' } },
    { ...base, key: 'cylinder.tube_sf', value: v.tubeSF, unit: 'safety_factor', standard: 'DIN 2413', label: { en: 'Tube yield safety', tr: 'Boru akma emniyeti' } },
    { ...base, key: 'cylinder.tube_wall', value: v.wallMm, unit: 'length_mm', standard: 'DIN 2413', label: { en: 'Tube wall', tr: 'Boru et kalınlığı' } },
  ]);
}

/** The 3D assembly was built from these cylinder values. */
export function linkCylinderTo3D() {
  const who = { en: '3D cylinder assembly', tr: '3D silindir montajı' };
  for (const [k, u] of [['cylinder.bore', 'diameter_mm'], ['cylinder.rod', 'diameter_mm'], ['cylinder.stroke', 'length_mm'], ['cylinder.tube_wall', 'length_mm']] as const) consume(k, u, 'design-studio', who);
}

/** The rod went to /shafts as a ShaftDesign segment set. */
export function linkCylinderRodToShaft() {
  consume('cylinder.rod', 'diameter_mm', 'shafts', { en: 'Shaft design (piston rod)', tr: 'Mil tasarımı (piston mili)' });
}

export function startCylinderBusSync(store: { getState: () => CylinderDesignState; subscribe: (fn: (s: CylinderDesignState, p: CylinderDesignState) => void) => () => void }): () => void {
  const push = (s: CylinderDesignState) => {
    const v = cylinderBusValues(s);
    if (v) publishCylinder(v, 'cylinders');
  };
  push(store.getState());
  return store.subscribe((s, p) => {
    if (s.result !== p.result) push(s);
  });
}
