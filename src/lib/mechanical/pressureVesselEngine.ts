/**
 * Pressure vessel shells and formed heads under internal pressure — pure functions.
 * Units: MPa, mm. Thicknesses returned INCLUDE the corrosion allowance c.
 *
 * Normative tier — ASME BPVC Section VIII Division 1 (thin-shell rules, inside dimensions):
 *   UG-32(d) 2:1 ellipsoidal       t = P·D / (2SE − 0.2P)
 *   UG-32(e) torispherical L = D, r = 0.06D   t = 0.885·P·L / (SE − 0.1P)
 *   UG-32(f) hemispherical         t = P·L / (2SE − 0.2P),  L = inside radius
 *   UG-34(c)(2) flat welded head   t = d·√(C·P / (SE)),  C = 0.33 (sketch with m = 1)
 *
 * Normative tier — EN 13445-3:2021 §7 (inside diameter Di, corroded):
 *   §7.4.2 eq. (7.4-1) cylinder        e = P·Di / (2fz − P)
 *   §7.4.3 eq. (7.4-4) sphere          e = P·Di / (4fz − P)
 *   §7.5.2             hemispherical   as a sphere
 *   §7.5.3 torispherical, crown R = Di, knuckle r = 0.06·Di only:
 *     es = P·R / (2fz − 0.5P)                         (7.5-1)  crown membrane
 *     ey = β·P·(0.75R + 0.2Di) / f                    (7.5-2)  knuckle yield, β(Y = e/R) by
 *          β0.06 = N(−0.3635Z³ + 2.2124Z² − 3.2937Z + 1.8873), Z = log10(1/Y),
 *          N = 1.006 − 1/(6.2 + (90Y)⁴), Y = min(e/R, 0.04)   (iterated in e)
 *     eb = (0.75R + 0.2Di)·[P/(111·fb)·(Di/r)^0.825]^(1/1.5)  (7.5-3)  knuckle buckling, fb = Rp0.2/1.5
 *   §6.2.1 nominal design stress, non-austenitic steel: f = min(Rp0.2/1.5, Rm/2.4).
 *   Austenitic steels are taken with the same expression (conservative: EN allows Rp1.0-based f).
 *
 * Only the r = 0.06·Di knuckle is implemented for EN 13445: the β0.06 polynomial was checked
 * against an independent worked calculation; the β0.1/β0.2 coefficients (needed for Klöpper,
 * Korbbogen and the §7.5.4 ellipsoidal equivalent) were not, so those return null.
 */
import { buildEngineMetadata } from '@/lib/calculations/engineTrace';
import type { EngineMetadata } from '@/engine/project/ProjectSchema';

export const PRESSURE_VESSEL_ENGINE_VERSION = '1.0.0';

export interface AsmeHeadInput { P: number; D: number; S: number; E: number; c: number }

export function asmeHeads({ P, D, S, E, c }: AsmeHeadInput) {
    const R = D / 2;
    return {
        ellipsoidal: (P * D) / Math.max(1, 2 * S * E - 0.2 * P) + c,
        torispherical: (0.885 * P * D) / Math.max(1, S * E - 0.1 * P) + c,
        hemispherical: (P * R) / Math.max(1, 2 * S * E - 0.2 * P) + c,
        flat: D * Math.sqrt((0.33 * P) / Math.max(1, S * E)) + c,
    };
}

/** EN 13445-3 §6.2.1 — nominal design stress for normal operating load cases (steel other than austenitic). */
export function en13445DesignStress(Rp02: number, Rm: number): number {
    return Math.min(Rp02 / 1.5, Rm / 2.4);
}

/** EN 13445-3 §7.5.3.5 — β for a knuckle r = 0.06·Di as a function of Y = e/R. */
export function en13445Beta006(Y: number): number {
    const y = Math.min(Math.max(Y, 1e-6), 0.04);
    const Z = Math.log10(1 / y);
    const N = 1.006 - 1 / (6.2 + Math.pow(90 * y, 4));
    return N * (-0.3635 * Z ** 3 + 2.2124 * Z ** 2 - 3.2937 * Z + 1.8873);
}

export interface En13445Input {
    P: number;   // design pressure, MPa
    Di: number;  // inside diameter (uncorroded), mm
    f: number;   // nominal design stress, MPa
    z: number;   // weld joint coefficient (1, 0.85, 0.7)
    c: number;   // corrosion allowance, mm
    fb?: number; // knuckle-buckling design stress (Rp0.2/1.5), MPa — defaults to f
}

export interface En13445Torispherical { es: number; ey: number; eb: number; e: number; beta: number; governing: 'es' | 'ey' | 'eb'; iterations: number }

export function en13445(input: En13445Input) {
    const { P, f, z, c } = input;
    const Di = input.Di + 2 * c; // corroded inside diameter
    const cylinder = (P * Di) / (2 * f * z - P) + c;
    const sphere = (P * Di) / (4 * f * z - P) + c;

    // torispherical, R = Di, r = 0.06·Di
    const R = Di, r = 0.06 * Di;
    const fb = input.fb ?? f;
    const es = (P * R) / (2 * f * z - 0.5 * P);
    const eb = (0.75 * R + 0.2 * Di) * Math.pow((P / (111 * fb)) * Math.pow(Di / r, 0.825), 1 / 1.5);
    let e = es, beta = en13445Beta006(e / R), ey = 0, it = 0;
    for (; it < 50; it++) {
        beta = en13445Beta006(e / R);
        ey = (beta * P * (0.75 * R + 0.2 * Di)) / f;
        if (Math.abs(ey - e) < 1e-6) break;
        e = ey;
    }
    const req = Math.max(es, ey, eb);
    const torispherical: En13445Torispherical = {
        es: es + c, ey: ey + c, eb: eb + c, e: req + c, beta,
        governing: req === es ? 'es' : req === ey ? 'ey' : 'eb',
        iterations: it,
    };
    const valid = 2 * f * z - P > 0;
    return { cylinder: valid ? cylinder : NaN, sphere, hemispherical: sphere, torispherical, ellipsoidal: null as number | null, flat: null as number | null };
}

export function pressureVesselMetadata(input: object, result: object, warnings: string[] = []): EngineMetadata {
    return buildEngineMetadata({
        moduleName: 'pressure-vessel',
        engineVersion: PRESSURE_VESSEL_ENGINE_VERSION,
        tier: 'Normative',
        standardReference: 'ASME BPVC VIII-1 UG-27, UG-32(d)(e)(f), UG-34, UG-99; EN 13445-3:2021 §6.2.1, §7.4.2, §7.4.3, §7.5.2, §7.5.3 (r = 0.06·Di)',
        methodologyCitation: 'Design-by-formula wall thickness for internal pressure, corrosion allowance added',
        assumptions: ['internal pressure only', 'no nozzles, external loads or creep', 'material allowable at design temperature supplied by the user'],
        input,
        result,
        warnings,
    });
}
