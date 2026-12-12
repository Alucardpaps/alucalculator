import { describe, it, expect } from 'vitest';
import {
  runMepProject,
  designBuilding,
  validateSpec,
  DEFAULT_SPEC,
  DEFAULT_KNOBS,
  MAX_ITERATIONS,
  summarizeForAi,
} from '@/modules/civil/MepStudio/engine';
import { checkDesign } from '@/modules/civil/MepStudio/engine/checker';
import { darcyFriction, huebscherDe, hazenWilliams_barPerM, sha256Hex } from '@/modules/civil/MepStudio/engine/physics';
import { peakFlow, voltageDropPct, diversityFactor, occupancy } from '@/modules/civil/MepStudio/engine/disciplines';
import { parseBuildingBrief } from '@/modules/civil/MepStudio/briefParser';
import { detectAegisCadIntent } from '@/lib/ai/aegisIntent';

describe('MEP physics primitives', () => {
  it('Colebrook–White matches the Moody chart', () => {
    // Re = 1e5, ε/D = 1e-4 → f ≈ 0.0185 (Moody 1944; Colebrook implicit solution)
    expect(darcyFriction(1e5, 1e-4)).toBeCloseTo(0.0185, 3);
    expect(darcyFriction(1000, 1e-4)).toBeCloseTo(0.064, 6); // laminar 64/Re
  });
  it('Huebscher equivalent diameter matches the ASHRAE table (600×400 → 533 mm)', () => {
    expect(Math.round(huebscherDe(600, 400))).toBe(533);
  });
  it('Hazen–Williams per EN 12845 §13.2.2', () => {
    // 400 l/min in 68.9 mm bore, C = 120 → ≈ 0.0063 bar/m
    expect(hazenWilliams_barPerM(400, 68.9)).toBeCloseTo(0.0063, 3);
  });
  it('SHA-256 is the FIPS 180-4 digest', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});

describe('MEP discipline formulas', () => {
  it('EN 16798-1 Cat II: 7 l/s·person + 0.7 l/(s·m²)', () => {
    const r = runMepProject(DEFAULT_SPEC);
    const { netArea, perFloor } = occupancy(DEFAULT_SPEC);
    expect(perFloor).toBe(96); // 960 m² net / 10 m²/p
    expect(r.design.ventilation.floorAirflow_ls).toBeCloseTo(perFloor * 7 + netArea * 0.7, 1);
  });
  it('DIN 1988-300 peak flow, office constants', () => {
    // VS = 0.91·10^0.31 − 0.38 = 1.478 l/s
    expect(peakFlow('office', 10, 0.13)).toBeCloseTo(1.478, 2);
    // never below the largest single draw-off
    expect(peakFlow('office', 0.3, 0.3)).toBeCloseTo(0.3, 6);
  });
  it('EN 12056-2 wastewater Qww = K·√ΣDU', () => {
    const r = runMepProject(DEFAULT_SPEC);
    const fx = r.design.plumbing.fixturesPerFloor;
    const du = (fx.wc * 2 + fx.basin * 0.5 + fx.urinal * 0.5 + fx.sink * 0.8 + fx.shower * 0.6) * DEFAULT_SPEC.floors;
    expect(r.design.plumbing.wastewaterFlow_ls).toBeCloseTo(0.5 * Math.sqrt(du / r.knobs.drainStacks), 2);
  });
  it('IEC 60364-5-52 Annex G voltage drop and IEC 61439-1 diversity', () => {
    // ΔU = √3·I·L·(ρ/S·cosφ + x·sinφ) = 1.732·100·100·(0.0225/35·0.9 + 0.00008·0.436) = 10.63 V → 2.66 % of 400 V
    expect(voltageDropPct(100, 100, 35, 1)).toBeCloseTo(2.66, 2);
    expect(diversityFactor(3)).toBe(0.9);
    expect(diversityFactor(12)).toBe(0.6);
  });
  it('EN 12845 OH1: area per head ≤ 12 m², min pressure 0.35 bar, density × area covered', () => {
    const f = runMepProject(DEFAULT_SPEC).design.fire;
    expect(f.hazardClass).toBe('OH1');
    expect(f.areaPerHead_m2).toBeLessThanOrEqual(12);
    expect(f.remoteHeadPressure_bar).toBeGreaterThanOrEqual(0.35);
    expect(f.designFlow_lmin).toBeGreaterThanOrEqual(5 * 72);
    expect(f.tankVolume_m3).toBe(Math.ceil((f.designFlow_lmin * 60) / 1000));
  });
});

describe('MEP design → check → resolve loop', () => {
  it('default office converges with no open issue and passes its own checker', () => {
    const r = runMepProject(DEFAULT_SPEC);
    expect(r.openIssues).toEqual([]);
    expect(r.iterations.length).toBeLessThanOrEqual(MAX_ITERATIONS + 1);
    expect(r.iterations.at(-1)?.issuesFound).toBe(0);
    expect(r.resolutions.length).toBeGreaterThan(0);
    expect(checkDesign(r.spec, r.knobs, designBuilding(r.spec, r.knobs))).toEqual([]);
    expect(r.metadata.validationStatus).toBe('success');
  });
  it('the first pass really has issues the checker resolves (booster, riser split, ceiling clash)', () => {
    const first = checkDesign(DEFAULT_SPEC, DEFAULT_KNOBS, designBuilding(DEFAULT_SPEC, DEFAULT_KNOBS));
    const ids = first.map((i) => i.id);
    expect(ids).toContain('P1:pressure');
    expect(ids.some((id) => id.startsWith('V1:vent.riser'))).toBe(true);
    const r = runMepProject(DEFAULT_SPEC);
    expect(r.knobs.boosterPump).toBe(true);
    expect(r.knobs.ductRisers).toBe(2); // one split, not one per failing segment
    expect(r.resolutions.some((x) => x.issueId === 'C2:ceiling')).toBe(true);
  });
  it('a shaft that is too small stays an OPEN error (never hidden)', () => {
    const r = runMepProject({ ...DEFAULT_SPEC, shaftArea_m2: 3 });
    expect(r.openIssues.map((i) => i.id)).toContain('C1:shaft');
    expect(r.metadata.validationStatus).toBe('error');
    expect(summarizeForAi(r)).toContain('OPEN C1:shaft');
  });
  it('light hazard sprinklers get pulled within 2 m of the façade (EN 12845 §12.4)', () => {
    const r = runMepProject({ ...DEFAULT_SPEC, use: 'residential', floors: 4 });
    expect(r.design.fire.hazardClass).toBe('LH');
    expect(r.resolutions.some((x) => x.issueId === 'F2:wall')).toBe(true);
    expect(Math.max(r.design.fire.spacingX_m, r.design.fire.spacingY_m) / 2).toBeLessThanOrEqual(2.0);
  });
  it('is deterministic: same spec → same hash and sizes', () => {
    const a = runMepProject(DEFAULT_SPEC);
    const b = runMepProject(DEFAULT_SPEC);
    expect(a.metadata.calculationHash).toBe(b.metadata.calculationHash);
    expect(a.metadata.calculationHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.knobs).toEqual(b.knobs);
  });
  it('covers a tall hotel and a retail block without throwing', () => {
    for (const s of [
      { ...DEFAULT_SPEC, use: 'hotel' as const, floors: 20, floorArea_m2: 900 },
      { ...DEFAULT_SPEC, use: 'retail' as const, floors: 3, floorArea_m2: 4000 },
    ]) {
      const r = runMepProject(s);
      expect(r.design.fire.headsTotal).toBeGreaterThan(0);
      expect(Number.isFinite(r.design.thermal.heatingTotal_kw)).toBe(true);
      expect(r.metadata.warnings?.length).toBe(r.openIssues.length);
    }
  });
  it('rejects specs outside the validated range', () => {
    expect(validateSpec({ ...DEFAULT_SPEC, floors: 0 })).not.toEqual([]);
    expect(validateSpec({ ...DEFAULT_SPEC, clearHeight_m: 3.6 })).not.toEqual([]);
    expect(() => runMepProject({ ...DEFAULT_SPEC, floorArea_m2: -5 })).toThrow(RangeError);
  });
});

describe('MEP brief parser (offline)', () => {
  it('reads a Turkish brief', () => {
    const p = parseBuildingBrief('12 katlı otel, kat başı 1.500 m², kat yüksekliği 3,6 m, kış -8 °C, yaz 36, şaft 14 m²');
    expect(p.spec.use).toBe('hotel');
    expect(p.spec.floors).toBe(12);
    expect(p.spec.floorArea_m2).toBe(1500);
    expect(p.spec.floorHeight_m).toBe(3.6);
    expect(p.spec.winterOutdoor_c).toBe(-8);
    expect(p.spec.summerOutdoor_c).toBe(36);
    expect(p.spec.shaftArea_m2).toBe(14);
  });
  it('reads an English brief and divides a stated total area by floors', () => {
    const p = parseBuildingBrief('6-storey office, total 9,000 m2 gross, OH2 storage areas');
    expect(p.spec.floors).toBe(6);
    expect(p.spec.floorArea_m2).toBe(1500);
    expect(p.spec.hazardClass).toBe('OH2');
  });
  it('does not mistake "m2 kat" for a storey count and rejects out-of-range values', () => {
    const p = parseBuildingBrief('ofis 1200 m2 kat alanı, 60 katlı');
    expect(p.spec.floors).toBe(DEFAULT_SPEC.floors);
    expect(p.rejected.join()).toContain('floors=60');
  });
});

describe('AeGiS → MEP Studio routing', () => {
  it('commands and keywords reach the MEP generator', () => {
    expect(detectAegisCadIntent('/mep 8 katlı ofis 1200 m²')).toMatchObject({ target: 'mep', prompt: '8 katlı ofis 1200 m²', reason: 'command' });
    expect(detectAegisCadIntent('/tesisat otel 10 kat')?.target).toBe('mep');
    expect(detectAegisCadIntent('8 katlı ofis binasının tesisat projesini tasarla')?.target).toBe('mep');
    expect(detectAegisCadIntent('Design the HVAC and building services for a 6-storey office')?.target).toBe('mep');
  });
  it('questions about MEP stay in chat', () => {
    expect(detectAegisCadIntent('Sprinkler tasarım yoğunluğu OH1 için nedir?')).toBeNull();
    expect(detectAegisCadIntent('Review the MEP Studio result: open issues')).toBeNull();
  });
});
