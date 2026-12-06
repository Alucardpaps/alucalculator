/**
 * Power-transmission chain (motor → stages → load).
 * Scientific tier: n_out = n_in / i, P_out = P_in·η, T = P / ω = 9549.3·P[kW] / n[rpm] (N·m).
 * Detailed stage design (ISO 6336 gears, ISO 9982 / DIN 7753 belts …) is done in the
 * existing AluCAD calculators; this block diagram carries the speed / torque / power flow.
 */

export const NM_PER_KW_RPM = 60000 / (2 * Math.PI); // 9549.296…

export function torqueNm(pKw: number, nRpm: number): number {
  return (pKw * NM_PER_KW_RPM) / nRpm;
}

export interface StageIn {
  ratio: number;
  efficiency: number;
}

export interface StageState {
  speedRpm: number;
  powerKw: number;
  torqueNm: number;
}

export function propagate(motorKw: number, motorRpm: number, stages: StageIn[]): StageState[] {
  const out: StageState[] = [{ speedRpm: motorRpm, powerKw: motorKw, torqueNm: torqueNm(motorKw, motorRpm) }];
  let n = motorRpm;
  let p = motorKw;
  for (const s of stages) {
    n = n / s.ratio;
    p = p * s.efficiency;
    out.push({ speedRpm: n, powerKw: p, torqueNm: torqueNm(p, n) });
  }
  return out;
}
