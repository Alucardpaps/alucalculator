import { describe, expect, it } from 'vitest';
import { colebrookResidual, darcyFriction, npshAvailable, pipeSegment, swameeJain } from '@/engines/diagram/calc/pipeFlow';
import { cylinderCircuit, pumpPowerKw, requiredPressureBar, smallestIsoBore } from '@/engines/diagram/calc/fluidPower';
import { cAbs, cAdd, feederImpedance, ik3kA, loadCurrent, transformerImpedance, voltageDropAnnexG } from '@/engines/diagram/calc/electrical';
import { equalFrictionDiameter, huebscherDe, rectangleForDe, roundDuctGradient, roundUpR20 } from '@/engines/diagram/calc/duct';
import { gateProbabilities, hasRepeatedEvents, kOfN, minimalCutSets, type FtNode } from '@/engines/diagram/calc/faultTree';
import { CpmCycleError, criticalPath } from '@/engines/diagram/calc/cpm';
import { propagate, torqueNm } from '@/engines/diagram/calc/powerTrain';
import { sha256Hex } from '@/engines/diagram/sha256';

describe('pipe flow (Darcy–Weisbach / Colebrook)', () => {
  it('laminar f = 64/Re', () => {
    expect(darcyFriction(1000, 0).f).toBeCloseTo(0.064, 10);
    expect(darcyFriction(1000, 0).regime).toBe('laminar');
  });
  it('smooth pipe at Re = 1e5 gives the Moody value 0.0180', () => {
    const { f } = darcyFriction(1e5, 0);
    expect(f).toBeCloseTo(0.018, 3);
    expect(Math.abs(colebrookResidual(f, 1e5, 0))).toBeLessThan(1e-9);
  });
  it('Re = 1e6, ε/D = 1e-4 gives 0.0134 (Moody chart)', () => {
    expect(darcyFriction(1e6, 1e-4).f).toBeCloseTo(0.0134, 3);
  });
  it('Swamee–Jain within 1.5 % of iterated Colebrook', () => {
    const f = darcyFriction(1e5, 1e-3).f;
    expect(Math.abs(swameeJain(1e5, 1e-3) - f) / f).toBeLessThan(0.015);
  });
  it('segment: velocity, Re and Δp = f·L/D·ρv²/2 + ΣK·ρv²/2', () => {
    const r = pipeSegment({ q: 0.01, d: 0.1, length: 100, roughness: 0, sumK: 2, rho: 1000, mu: 1e-3 });
    expect(r.velocity).toBeCloseTo(1.27324, 4);
    expect(r.re).toBeCloseTo(127324, -1);
    const dyn = (1000 * r.velocity ** 2) / 2;
    expect(r.dp).toBeCloseTo(r.f * 1000 * dyn + 2 * dyn, 6);
    expect(r.headLoss).toBeCloseTo(r.dp / (1000 * 9.80665), 9);
  });
  it('NPSHa = (p_abs − p_v)/(ρg) + z_s − h_loss', () => {
    expect(npshAvailable(101325, 2340, 1.5, 0.5, 998.2)).toBeCloseTo(98985 / (998.2 * 9.80665) + 1, 6);
  });
});

describe('hydraulic cylinder circuit', () => {
  it('Ø63/36 at 160 bar, 40 L/min', () => {
    const r = cylinderCircuit({ boreMm: 63, rodMm: 36, strokeMm: 500, pressureBar: 160, flowLMin: 40, etaHm: 1 });
    expect(r.areaPistonMm2).toBeCloseTo(3117.245, 2);
    expect(r.forceExtendKn).toBeCloseTo(49.876, 2);
    expect(r.speedExtendMs).toBeCloseTo(0.21386, 4);
    expect(r.areaRatio).toBeCloseTo(63 ** 2 / (63 ** 2 - 36 ** 2), 9);
    expect(r.cycleTimeS).toBeCloseTo(0.5 / r.speedExtendMs + 0.5 / r.speedRetractMs, 9);
  });
  it('required pressure is the inverse of the force', () => {
    expect(requiredPressureBar(49.876, 63, 1)).toBeCloseTo(160, 1);
  });
  it('smallest ISO 3320 bore for 40 kN at 150 bar, η 0.95 is 63 mm', () => {
    expect(smallestIsoBore(40, 150, 0.95)).toBe(63);
    expect(smallestIsoBore(1e6, 100, 0.95)).toBeNull();
  });
  it('pump power p·Q/η', () => {
    expect(pumpPowerKw(160, 40, 0.85)).toBeCloseTo((160e5 * (40 / 60000)) / 0.85 / 1000, 9);
  });
});

describe('electrical (IEC 60364-5-52 Annex G, IEC 60909-0)', () => {
  it('Annex G voltage drop, three-phase Cu 16 mm², 100 m, 40 A, cosφ 0.8', () => {
    const r = voltageDropAnnexG({ phases: 3, conductor: 'Cu', lengthM: 100, csaMm2: 16, currentA: 40, cosPhi: 0.8, u0V: 230 });
    expect(r.uV).toBeCloseTo(4.692, 3);
    expect(r.percent).toBeCloseTo(2.04, 2);
    const s = voltageDropAnnexG({ phases: 1, conductor: 'Cu', lengthM: 100, csaMm2: 16, currentA: 40, cosPhi: 0.8, u0V: 230 });
    expect(s.uV).toBeCloseTo(2 * r.uV, 9);
  });
  it('load current', () => {
    expect(loadCurrent(6, 0.95, 3, 400)).toBeCloseTo(9.116, 3);
    expect(loadCurrent(2.3, 1, 1, 400)).toBeCloseTo(2300 / (400 / Math.sqrt(3)), 9);
  });
  it('I"k3 behind a 630 kVA 6 % transformer on a 500 MVA network ≈ 16.15 kA', () => {
    const zq = feederImpedance(1.1, 400, 500);
    expect(cAbs(zq)).toBeCloseTo(((1.1 * 400 ** 2) / 500e6) * 0.995 * Math.sqrt(1.01), 12);
    const zt = transformerImpedance({ srKva: 630, ukrPct: 6, pkrKw: 6.5, urV: 400, cMax: 1.1 });
    expect(zt.re).toBeCloseTo(0.0026203 * 1.00921, 6);
    expect(ik3kA(1.1, 400, cAdd(zq, zt))).toBeCloseTo(16.15, 1);
  });
});

describe('duct sizing (equal friction, Huebscher, ISO 3 R20)', () => {
  it('diameter reproduces the target friction rate', () => {
    const d = equalFrictionDiameter(0.5, 1, 1.204, 1.82e-5, 0.09e-3);
    expect(roundDuctGradient(0.5, d, 1.204, 1.82e-5, 0.09e-3)).toBeCloseTo(1, 4);
  });
  it('Huebscher: square duct De = 1.093·a; rectangle round-trip', () => {
    expect(huebscherDe(1, 1)).toBeCloseTo(1.0932, 4);
    const r = rectangleForDe(400, 2);
    expect(r.a / r.b).toBeCloseTo(2, 9);
    expect(huebscherDe(r.a, r.b)).toBeCloseTo(400, 6);
  });
  it('rounds up to R20 preferred numbers', () => {
    expect(roundUpR20(283)).toBe(315);
    expect(roundUpR20(250)).toBe(250);
    expect(roundUpR20(101)).toBe(112);
    expect(roundUpR20(95)).toBe(100);
  });
});

describe('fault tree (IEC 61025)', () => {
  const m = (nodes: FtNode[]) => new Map(nodes.map((n) => [n.id, n]));
  it('AND, OR, 2-out-of-3', () => {
    const t = m([
      { id: 'a', type: 'basic', p: 0.1 },
      { id: 'b', type: 'basic', p: 0.2 },
      { id: 'and', type: 'and', inputs: ['a', 'b'] },
      { id: 'or', type: 'or', inputs: ['a', 'b'] },
    ]);
    expect(gateProbabilities(t, 'and').get('and')).toBeCloseTo(0.02, 12);
    expect(gateProbabilities(t, 'or').get('or')).toBeCloseTo(0.28, 12);
    expect(kOfN([0.1, 0.1, 0.1], 2)).toBeCloseTo(0.028, 12);
  });
  it('minimal cut sets remove supersets and detect repeated events', () => {
    const t = m([
      { id: 'A', type: 'basic', p: 0.1 },
      { id: 'B', type: 'basic', p: 0.1 },
      { id: 'C', type: 'basic', p: 0.1 },
      { id: 'g1', type: 'and', inputs: ['A', 'B'] },
      { id: 'g2', type: 'and', inputs: ['A', 'C'] },
      { id: 'g3', type: 'or', inputs: ['A', 'g1'] },
      { id: 'top', type: 'or', inputs: ['g1', 'g2'] },
    ]);
    expect(minimalCutSets(t, 'top')).toEqual([['A', 'B'], ['A', 'C']]);
    expect(minimalCutSets(t, 'g3')).toEqual([['A']]);
    expect(hasRepeatedEvents(t, 'top')).toBe(true);
  });
});

describe('critical path method', () => {
  const tasks = [
    { id: 's', duration: 0 }, { id: 'a', duration: 10 }, { id: 'b', duration: 15 }, { id: 'c', duration: 8 },
    { id: 'd', duration: 6 }, { id: 'e', duration: 4 }, { id: 'f', duration: 3 }, { id: 'z', duration: 0 },
  ];
  const links = [
    { from: 's', to: 'a' }, { from: 'a', to: 'b' }, { from: 'a', to: 'c' }, { from: 'b', to: 'd' }, { from: 'c', to: 'd' },
    { from: 'd', to: 'e' }, { from: 'd', to: 'f', lag: 1 }, { from: 'e', to: 'z' }, { from: 'f', to: 'z' },
  ];
  it('duration, floats and critical tasks', () => {
    const r = criticalPath(tasks, links);
    expect(r.projectDuration).toBe(35);
    expect(r.tasks.get('c')!.totalFloat).toBe(7);
    expect(r.tasks.get('c')!.freeFloat).toBe(7);
    expect(r.tasks.get('f')!.es).toBe(32);
    expect(r.tasks.get('f')!.critical).toBe(true);
    expect(r.criticalPath.slice(0, 4)).toEqual(['s', 'a', 'b', 'd']);
  });
  it('rejects cycles', () => {
    expect(() => criticalPath([{ id: 'x', duration: 1 }, { id: 'y', duration: 1 }], [{ from: 'x', to: 'y' }, { from: 'y', to: 'x' }])).toThrow(CpmCycleError);
  });
});

describe('power-transmission chain', () => {
  it('speed, power and torque along motor → belt → gearbox', () => {
    const st = propagate(4, 1450, [{ ratio: 2, efficiency: 0.95 }, { ratio: 12.5, efficiency: 0.95 }]);
    expect(st[0].torqueNm).toBeCloseTo(26.343, 3);
    expect(st[2].speedRpm).toBeCloseTo(58, 9);
    expect(st[2].powerKw).toBeCloseTo(3.61, 9);
    expect(st[2].torqueNm).toBeCloseTo(torqueNm(3.61, 58), 9);
    expect(st[2].torqueNm).toBeCloseTo(594.37, 1);
  });
});

describe('sha256', () => {
  it('FIPS 180-4 test vectors', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});
