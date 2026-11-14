/**
 * Hertz contact stress: two spheres (point contact) and two parallel cylinders (line contact).
 * Pure TypeScript — no React, no window, no document.
 *
 * Methodology (AGENTS.md §6.1) — Scientific tier:
 *  - Contact size, maximum pressure and stresses along the load axis:
 *    Budynas & Nisbett, "Shigley's Mechanical Engineering Design", 10th ed., §3-19 "Contact
 *    Stresses" (sphere and cylinder closed forms; equation numbers not re-checked). A flat plate
 *    is a diameter of infinity; a concave (internal) surface is a negative diameter.
 *  - Magnitude and depth of the maximum shear stress: Johnson, K. L., "Contact Mechanics",
 *    Cambridge University Press, 1985, §4.2 (spheres: tau_max = 0.31 p0 at z = 0.48 a for
 *    nu = 0.3) and §4.3 (cylinders: tau_max = 0.30 p0 at z = 0.78 b). This engine evaluates
 *    the closed-form axis stresses and searches the depth numerically, so those printed
 *    values are a check, not an input.
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata, requirePositive } from '@/lib/calculations/engineTrace';

export const HERTZ_ENGINE_VERSION = '1.0.0';

export type ContactGeometry = 'sphere' | 'cylinder';

export interface ContactBody {
    /** Diameter, mm. Use Infinity for a flat, a negative value for a concave surface. */
    readonly diameter_mm: number;
    readonly elasticModulus_mpa: number;
    readonly poisson: number;
}

export interface HertzInput {
    readonly geometry: ContactGeometry;
    readonly body1: ContactBody;
    readonly body2: ContactBody;
    readonly force_n: number;
    /** Contact length, mm (cylinders only). */
    readonly length_mm?: number;
}

export interface HertzResult {
    /** Contact radius a (spheres) or half-width b (cylinders), mm. */
    readonly contactHalfWidth_mm: number;
    readonly maxPressure_mpa: number;
    readonly maxShear_mpa: number;
    readonly maxShearDepth_mm: number;
    /** tau_max / p_max. */
    readonly shearRatio: number;
    /** z / a or z / b at the maximum shear. */
    readonly depthRatio: number;
    /** Von Mises stress maximum along the axis, MPa. */
    readonly maxVonMises_mpa: number;
    readonly maxVonMisesDepth_mm: number;
    /** Stress profile along the load axis (negative = compression). */
    readonly profile: ReadonlyArray<{ readonly z_mm: number; readonly sigmaX: number; readonly sigmaY: number; readonly sigmaZ: number; readonly tauMax: number }>;
}

function inverse(d: number): number {
    return Number.isFinite(d) ? 1 / d : 0;
}

/** Principal stresses on the axis for unit p_max at depth ratio t = z/a or z/b. */
function axisStresses(geometry: ContactGeometry, t: number, nu: number): [number, number, number] {
    if (geometry === 'sphere') {
        // Shigley §3-19 sphere axis stresses, p_max = 1.
        const sx = t === 0 ? -(1 + 2 * nu) / 2 : -((1 - t * Math.atan(1 / t)) * (1 + nu) - 1 / (2 * (1 + t * t)));
        const sz = -1 / (1 + t * t);
        return [sx, sx, sz];
    }
    // Shigley §3-19 cylinder axis stresses, p_max = 1.
    const root = Math.sqrt(1 + t * t);
    const sx = -2 * nu * (root - t);
    const sy = -((1 + 2 * t * t) / root - 2 * t);
    const sz = -1 / root;
    return [sx, sy, sz];
}

export function calculateHertzContact(input: HertzInput): { result: HertzResult; metadata: EngineMetadata } {
    requirePositive(input.force_n, 'force_n');
    for (const [name, b] of [['body1', input.body1], ['body2', input.body2]] as const) {
        requirePositive(b.elasticModulus_mpa, `${name}.elasticModulus_mpa`);
        if (!(b.poisson >= 0 && b.poisson < 0.5)) throw new Error(`${name}.poisson must be in [0, 0.5)`);
        if (b.diameter_mm === 0 || Number.isNaN(b.diameter_mm)) throw new Error(`${name}.diameter_mm must be non-zero`);
    }
    const curvature = inverse(input.body1.diameter_mm) + inverse(input.body2.diameter_mm);
    if (!(curvature > 0)) throw new Error('Combined curvature must be positive (the bodies must be able to touch convexly)');

    const compliance =
        (1 - input.body1.poisson ** 2) / input.body1.elasticModulus_mpa + (1 - input.body2.poisson ** 2) / input.body2.elasticModulus_mpa;
    const F = input.force_n;

    let half: number;
    let pmax: number;
    if (input.geometry === 'sphere') {
        half = Math.cbrt(((3 * F) / 8) * (compliance / curvature));
        pmax = (3 * F) / (2 * Math.PI * half * half);
    } else {
        const l = input.length_mm ?? Number.NaN;
        requirePositive(l, 'length_mm');
        half = Math.sqrt(((2 * F) / (Math.PI * l)) * (compliance / curvature));
        pmax = (2 * F) / (Math.PI * half * l);
    }

    // Use the body with the larger stress (both share p_max; nu of the softer side is a
    // reasonable choice, Shigley evaluates with the body of interest).
    const nu = input.body1.elasticModulus_mpa <= input.body2.elasticModulus_mpa ? input.body1.poisson : input.body2.poisson;

    const profile: { z_mm: number; sigmaX: number; sigmaY: number; sigmaZ: number; tauMax: number }[] = [];
    let bestShear = -1;
    let bestShearT = 0;
    let bestVm = -1;
    let bestVmT = 0;
    const steps = 3000;
    for (let i = 0; i <= steps; i++) {
        const t = (3 * i) / steps;
        const [sx, sy, sz] = axisStresses(input.geometry, t, nu);
        const tau = Math.max(Math.abs(sx - sy), Math.abs(sy - sz), Math.abs(sx - sz)) / 2;
        const vm = Math.sqrt(0.5 * ((sx - sy) ** 2 + (sy - sz) ** 2 + (sz - sx) ** 2));
        if (tau > bestShear) { bestShear = tau; bestShearT = t; }
        if (vm > bestVm) { bestVm = vm; bestVmT = t; }
        if (i % 100 === 0) profile.push({ z_mm: t * half, sigmaX: sx * pmax, sigmaY: sy * pmax, sigmaZ: sz * pmax, tauMax: tau * pmax });
    }

    const result: HertzResult = {
        contactHalfWidth_mm: half,
        maxPressure_mpa: pmax,
        maxShear_mpa: bestShear * pmax,
        maxShearDepth_mm: bestShearT * half,
        shearRatio: bestShear,
        depthRatio: bestShearT,
        maxVonMises_mpa: bestVm * pmax,
        maxVonMisesDepth_mm: bestVmT * half,
        profile,
    };

    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'bearings.hertz-contact',
            engineVersion: HERTZ_ENGINE_VERSION,
            tier: 'Scientific',
            standardReference:
                "Shigley's Mechanical Engineering Design, 10th ed., §3-19; Johnson, Contact Mechanics (1985) §4.2-4.3",
            methodologyCitation:
                'Hertz theory: contact size and maximum pressure in closed form, stresses along the load axis, maximum shear and von Mises found by a depth search',
            assumptions: [
                'Linear-elastic, isotropic, homogeneous bodies; frictionless, non-conforming contact',
                'Contact size small compared with the body radii',
                'Cylinders: parallel axes, uniform load along the length, plane strain',
                'Stresses reported on the load axis only; Poisson ratio of the softer body used for the depth profile',
            ],
            input,
            result: { ...result, profile: undefined },
        }),
    };
}
