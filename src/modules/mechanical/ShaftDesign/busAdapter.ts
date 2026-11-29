/**
 * ShaftDesign ↔ parameter bus. Publishes the solved shaft (DIN 743) so the 3D studio,
 * FEA, keyway/bearing tools, Flow and AeGiS can consume it. No React here; the page
 * calls `startShaftBusSync()` once.
 */

import { publish, consume } from '@/system/parameterBus';
import type { ShaftDesignState } from './store';

export interface ShaftBusValues {
  d: number;
  dBody: number;
  L: number;
  T: number;
  F: number;
  rpm: number;
  matId: string;
  minSF: number;
  Ra: number;
  Rb: number;
}

export function publishShaft(v: ShaftBusValues, source: string) {
  const base = { source, route: '/shafts/', standard: 'DIN 743', tier: 'normative' as const, verified: true };
  publish([
    { ...base, key: 'shaft.d_journal', value: v.d, unit: 'diameter_mm', label: { en: 'Shaft bearing-seat Ø', tr: 'Mil rulman yatağı Ø' } },
    { ...base, key: 'shaft.d_max', value: v.dBody, unit: 'diameter_mm', label: { en: 'Shaft max Ø', tr: 'Mil maks. Ø' } },
    { ...base, key: 'shaft.length', value: v.L, unit: 'length_mm', label: { en: 'Shaft length', tr: 'Mil boyu' } },
    { ...base, key: 'shaft.torque', value: v.T, unit: 'torque_nm', label: { en: 'Shaft torque', tr: 'Mil torku' } },
    { ...base, key: 'shaft.radial_force', value: v.F, unit: 'force_n', label: { en: 'Shaft radial load', tr: 'Mil radyal yükü' } },
    { ...base, key: 'shaft.rpm', value: v.rpm, unit: 'rpm', label: { en: 'Shaft speed', tr: 'Mil devri' } },
    { ...base, key: 'shaft.material', value: v.matId, unit: 'material_id', label: { en: 'Shaft material', tr: 'Mil malzemesi' } },
    { ...base, key: 'shaft.min_sf', value: v.minSF, unit: 'safety_factor', label: { en: 'Shaft min. safety', tr: 'Mil min. emniyet' } },
    { ...base, key: 'shaft.reaction_a', value: v.Ra, unit: 'force_n', label: { en: 'Bearing A load', tr: 'A yatağı yükü' } },
    { ...base, key: 'shaft.reaction_b', value: v.Rb, unit: 'force_n', label: { en: 'Bearing B load', tr: 'B yatağı yükü' } },
  ]);
}

/** Bus values from the /shafts store (null until the engine has solved). */
export function shaftBusValues(s: Pick<ShaftDesignState, 'segments' | 'supportAPos' | 'radialLoads' | 'torque' | 'operatingRpm' | 'materialId' | 'result'>): ShaftBusValues | null {
  if (!s.result || !s.segments.length) return null;
  let x = 0;
  let dA = s.segments[0].diameter;
  for (const seg of s.segments) {
    if (s.supportAPos >= x && s.supportAPos <= x + seg.length) dA = seg.diameter;
    x += seg.length;
  }
  return {
    d: dA,
    dBody: Math.max(...s.segments.map((g) => g.diameter)),
    L: x,
    T: s.torque.torqueNm,
    F: Math.max(0, ...s.radialLoads.map((l) => Math.abs(l.forceN))),
    rpm: s.operatingRpm,
    matId: s.materialId,
    minSF: s.result.minSafetyFactor,
    Ra: s.result.supportReactions.RaN,
    Rb: s.result.supportReactions.RbN,
  };
}

/** The 3D studio part was built from these shaft values. */
export function linkShaftTo3D() {
  const who = { en: '3D studio part', tr: '3D stüdyo parçası' };
  consume('shaft.d_max', 'diameter_mm', 'design-studio', who);
  consume('shaft.d_journal', 'diameter_mm', 'design-studio', who);
  consume('shaft.length', 'length_mm', 'design-studio', who);
}

/** Keep the bus in sync with the /shafts store. Returns an unsubscribe. */
export function startShaftBusSync(store: { getState: () => ShaftDesignState; subscribe: (fn: (s: ShaftDesignState, p: ShaftDesignState) => void) => () => void }): () => void {
  const push = (s: ShaftDesignState) => {
    const v = shaftBusValues(s);
    if (v) publishShaft(v, 'shafts');
  };
  push(store.getState());
  return store.subscribe((s, p) => {
    if (s.result !== p.result) push(s);
  });
}
