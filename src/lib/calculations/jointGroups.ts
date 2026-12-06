/**
 * Bolt groups and fillet-weld groups under an eccentric in-plane load.
 * Pure TypeScript — no React, no window, no document.
 *
 * Methodology (AGENTS.md §6.1) — Scientific tier (elastic method):
 *  - Bolt group: Budynas & Nisbett, "Shigley's Mechanical Engineering Design", 10th ed.,
 *    §8-12 "Bolted and Riveted Joints Loaded in Shear" (shear joints with eccentric
 *    loading): primary shear F' = V / n, secondary shear F''_i = M * r_i / sum(r_j^2),
 *    vector sum per bolt. Verified against Example 8-7.
 *  - Weld group: same text, §9-3 "Stresses in Welded Joints in Torsion": primary shear
 *    tau' = V / A, secondary shear tau'' = M * r / J with J = 0.707 * h * Ju,
 *    throat area A = 0.707 * h * total length, welds treated as lines. Unit polar second
 *    moments verified against the closed forms printed in Table 9-1.
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata, requirePositive } from '@/lib/calculations/engineTrace';

export const JOINT_GROUP_ENGINE_VERSION = '1.0.0';

/** Fillet weld throat = 0.707 x leg (45 deg, equal legs). */
export const FILLET_THROAT_FACTOR = 0.707;

export interface PlanarLoad {
    /** Force components, N. */
    readonly forceX_n: number;
    readonly forceY_n: number;
    /** Point of application in the same coordinate system as the group, mm. */
    readonly pointX_mm: number;
    readonly pointY_mm: number;
}

// ───────────────────────────── Bolt group ─────────────────────────────

export interface BoltGroupInput {
    /** Bolt centres, mm. All bolts are assumed to have the same shear area. */
    readonly bolts: ReadonlyArray<{ readonly x_mm: number; readonly y_mm: number }>;
    readonly load: PlanarLoad;
    /** Shear area of one bolt in the shear plane, mm^2 (0 = skip the stress). */
    readonly boltShearArea_mm2: number;
}

export interface BoltForce {
    readonly x_mm: number;
    readonly y_mm: number;
    readonly primary_n: number;
    readonly secondary_n: number;
    readonly resultant_n: number;
}

export interface BoltGroupResult {
    readonly centroidX_mm: number;
    readonly centroidY_mm: number;
    /** Sum of squared distances to the centroid, mm^2. */
    readonly polarSum_mm2: number;
    /** Moment of the load about the centroid, N*mm (counter-clockwise positive). */
    readonly moment_nmm: number;
    readonly primaryShear_n: number;
    readonly maxSecondaryShear_n: number;
    readonly maxResultant_n: number;
    readonly minResultant_n: number;
    readonly maxShearStress_mpa: number | null;
    readonly bolts: readonly BoltForce[];
}

/** Rectangular pattern centred on the origin. */
export function rectangularPattern(columns: number, rows: number, pitchX_mm: number, pitchY_mm: number) {
    const points: { x_mm: number; y_mm: number }[] = [];
    for (let i = 0; i < columns; i++) {
        for (let j = 0; j < rows; j++) {
            points.push({ x_mm: (i - (columns - 1) / 2) * pitchX_mm, y_mm: (j - (rows - 1) / 2) * pitchY_mm });
        }
    }
    return points;
}

export function calculateBoltGroup(input: BoltGroupInput): { result: BoltGroupResult; metadata: EngineMetadata } {
    const n = input.bolts.length;
    if (n < 2) throw new Error('A bolt group needs at least two bolts');
    const { forceX_n: fx, forceY_n: fy, pointX_mm: px, pointY_mm: py } = input.load;
    if (![fx, fy, px, py].every(Number.isFinite)) throw new Error('Load components and point must be finite numbers');
    if (fx === 0 && fy === 0) throw new Error('The load must be non-zero');

    const cx = input.bolts.reduce((s, b) => s + b.x_mm, 0) / n;
    const cy = input.bolts.reduce((s, b) => s + b.y_mm, 0) / n;
    const polarSum = input.bolts.reduce((s, b) => s + (b.x_mm - cx) ** 2 + (b.y_mm - cy) ** 2, 0);
    if (polarSum <= 0) throw new Error('Bolts must not all be at the same point');

    const moment = (px - cx) * fy - (py - cy) * fx;
    const primaryX = fx / n;
    const primaryY = fy / n;

    const bolts: BoltForce[] = input.bolts.map((b) => {
        const rx = b.x_mm - cx;
        const ry = b.y_mm - cy;
        // Secondary force is perpendicular to r and proportional to r.
        const sx = (-moment * ry) / polarSum;
        const sy = (moment * rx) / polarSum;
        return {
            x_mm: b.x_mm,
            y_mm: b.y_mm,
            primary_n: Math.hypot(primaryX, primaryY),
            secondary_n: Math.hypot(sx, sy),
            resultant_n: Math.hypot(primaryX + sx, primaryY + sy),
        };
    });

    const maxResultant = Math.max(...bolts.map((b) => b.resultant_n));
    const result: BoltGroupResult = {
        centroidX_mm: cx,
        centroidY_mm: cy,
        polarSum_mm2: polarSum,
        moment_nmm: moment,
        primaryShear_n: Math.hypot(primaryX, primaryY),
        maxSecondaryShear_n: Math.max(...bolts.map((b) => b.secondary_n)),
        maxResultant_n: maxResultant,
        minResultant_n: Math.min(...bolts.map((b) => b.resultant_n)),
        maxShearStress_mpa: input.boltShearArea_mm2 > 0 ? maxResultant / input.boltShearArea_mm2 : null,
        bolts,
    };

    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'bolt-torque.bolt-group',
            engineVersion: JOINT_GROUP_ENGINE_VERSION,
            tier: 'Scientific',
            standardReference: "Shigley's Mechanical Engineering Design, 10th ed., §8-12, Example 8-7",
            methodologyCitation:
                'Elastic method: primary shear V/n plus secondary shear M*r_i/sum(r^2), added as vectors for every bolt',
            assumptions: [
                'All bolts have the same size and share the direct shear equally',
                'Connected plates are rigid; rotation is about the centroid of the bolt group',
                'In-plane loading only (no prying or tension from out-of-plane moments)',
                'Friction between the plates is neglected (bearing-type joint)',
            ],
            input,
            result,
        }),
    };
}

// ───────────────────────────── Weld group ─────────────────────────────

export interface WeldSegment {
    readonly x1_mm: number;
    readonly y1_mm: number;
    readonly x2_mm: number;
    readonly y2_mm: number;
}

export type WeldPattern = 'single-vertical' | 'two-vertical' | 'two-horizontal' | 'l-shape' | 'box' | 'c-shape';

/**
 * Standard patterns of Shigley Table 9-1, built from b (horizontal size) and d (vertical size).
 * The C-shape is open to the right (vertical weld on the left); the L-shape is the left vertical plus the bottom weld.
 */
export function weldPatternSegments(pattern: WeldPattern, b_mm: number, d_mm: number): WeldSegment[] {
    const left: WeldSegment = { x1_mm: 0, y1_mm: 0, x2_mm: 0, y2_mm: d_mm };
    const right: WeldSegment = { x1_mm: b_mm, y1_mm: 0, x2_mm: b_mm, y2_mm: d_mm };
    const bottom: WeldSegment = { x1_mm: 0, y1_mm: 0, x2_mm: b_mm, y2_mm: 0 };
    const top: WeldSegment = { x1_mm: 0, y1_mm: d_mm, x2_mm: b_mm, y2_mm: d_mm };
    switch (pattern) {
        case 'single-vertical': return [left];
        case 'two-vertical': return [left, right];
        case 'l-shape': return [left, bottom];
        case 'two-horizontal': return [bottom, top];
        case 'box': return [left, right, bottom, top];
        case 'c-shape': return [left, bottom, top];
    }
}

export interface WeldGroupInput {
    readonly segments: readonly WeldSegment[];
    /** Fillet leg size h, mm. */
    readonly leg_mm: number;
    readonly load: PlanarLoad;
}

export interface WeldGroupResult {
    readonly totalLength_mm: number;
    readonly throatArea_mm2: number;
    readonly centroidX_mm: number;
    readonly centroidY_mm: number;
    /** Unit polar second moment of area Ju, mm^3 (welds as lines). */
    readonly unitPolarMoment_mm3: number;
    /** J = 0.707 * h * Ju, mm^4. */
    readonly polarMoment_mm4: number;
    readonly moment_nmm: number;
    readonly primaryShear_mpa: number;
    readonly maxSecondaryShear_mpa: number;
    readonly maxShear_mpa: number;
    /** Location of the governing point. */
    readonly criticalX_mm: number;
    readonly criticalY_mm: number;
}

export function calculateWeldGroup(input: WeldGroupInput): { result: WeldGroupResult; metadata: EngineMetadata } {
    requirePositive(input.leg_mm, 'leg_mm');
    if (input.segments.length === 0) throw new Error('A weld group needs at least one weld');
    const { forceX_n: fx, forceY_n: fy, pointX_mm: px, pointY_mm: py } = input.load;
    if (![fx, fy, px, py].every(Number.isFinite)) throw new Error('Load components and point must be finite numbers');
    if (fx === 0 && fy === 0) throw new Error('The load must be non-zero');

    let total = 0;
    let sx = 0;
    let sy = 0;
    for (const s of input.segments) {
        const length = Math.hypot(s.x2_mm - s.x1_mm, s.y2_mm - s.y1_mm);
        if (!(length > 0)) throw new Error('Every weld must have a length greater than zero');
        total += length;
        sx += (length * (s.x1_mm + s.x2_mm)) / 2;
        sy += (length * (s.y1_mm + s.y2_mm)) / 2;
    }
    const cx = sx / total;
    const cy = sy / total;

    // Line property: Ju = sum(L^3/12 + L * r_mid^2) (parallel-axis theorem, welds as lines).
    let ju = 0;
    for (const s of input.segments) {
        const length = Math.hypot(s.x2_mm - s.x1_mm, s.y2_mm - s.y1_mm);
        const mx = (s.x1_mm + s.x2_mm) / 2 - cx;
        const my = (s.y1_mm + s.y2_mm) / 2 - cy;
        ju += length ** 3 / 12 + length * (mx * mx + my * my);
    }

    const throat = FILLET_THROAT_FACTOR * input.leg_mm;
    const area = throat * total;
    const polar = throat * ju;
    const moment = (px - cx) * fy - (py - cy) * fx;
    const primaryX = fx / area;
    const primaryY = fy / area;

    let maxShear = -1;
    let maxSecondary = 0;
    let critX = cx;
    let critY = cy;
    for (const s of input.segments) {
        for (const [x, y] of [[s.x1_mm, s.y1_mm], [s.x2_mm, s.y2_mm]] as const) {
            const rx = x - cx;
            const ry = y - cy;
            const tx = (-moment * ry) / polar;
            const ty = (moment * rx) / polar;
            const secondary = Math.hypot(tx, ty);
            const total = Math.hypot(primaryX + tx, primaryY + ty);
            if (secondary > maxSecondary) maxSecondary = secondary;
            if (total > maxShear) { maxShear = total; critX = x; critY = y; }
        }
    }

    const result: WeldGroupResult = {
        totalLength_mm: total,
        throatArea_mm2: area,
        centroidX_mm: cx,
        centroidY_mm: cy,
        unitPolarMoment_mm3: ju,
        polarMoment_mm4: polar,
        moment_nmm: moment,
        primaryShear_mpa: Math.hypot(primaryX, primaryY),
        maxSecondaryShear_mpa: maxSecondary,
        maxShear_mpa: maxShear,
        criticalX_mm: critX,
        criticalY_mm: critY,
    };

    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'welding.weld-group',
            engineVersion: JOINT_GROUP_ENGINE_VERSION,
            tier: 'Scientific',
            standardReference: "Shigley's Mechanical Engineering Design, 10th ed., §9-3, Eqs. (9-5), (9-6), Table 9-1",
            methodologyCitation:
                'Elastic method with welds treated as lines: tau = V/A + M*r/J (vector sum), A = 0.707*h*L, J = 0.707*h*Ju',
            assumptions: [
                'Equal-leg fillet welds of one size; throat = 0.707 x leg',
                'Stress is evaluated on the throat as shear, at the ends of every weld',
                'Connected parts are rigid; rotation is about the centroid of the weld group',
                'In-plane loading only; no bending out of the plane of the welds',
            ],
            input,
            result,
        }),
    };
}

// ─────────────── Weld group resistance — EN 1993-1-8 simplified method ───────────────

export interface WeldGroupResistanceInput {
    /** Largest resultant throat shear from calculateWeldGroup, MPa. */
    readonly maxShear_mpa: number;
    readonly leg_mm: number;
    /** Ultimate tensile strength of the weaker connected part, MPa (EN 1993-1-1 Table 3.1). */
    readonly fu_mpa: number;
    /** Correlation factor βw, EN 1993-1-8 Table 4.1 (S235 0.80, S275 0.85, S355 0.90, S420/S460 1.00). */
    readonly betaW: number;
    /** Partial factor γM2, EN 1993-1-8 Table 2.1 recommended 1.25. */
    readonly gammaM2?: number;
}

export interface WeldGroupResistanceResult {
    /** Design shear strength fvw,d = fu / (√3·βw·γM2), MPa — eq. (4.4). */
    readonly fvwd_mpa: number;
    /** Force per unit length at the critical point Fw,Ed = τ·a, N/mm. */
    readonly fwEd_nPerMm: number;
    /** Design resistance per unit length Fw,Rd = fvw,d·a, N/mm — eq. (4.3). */
    readonly fwRd_nPerMm: number;
    readonly utilisation: number;
    /** Leg that brings the utilisation to 1.0 (τ ∝ 1/a for a fixed layout), mm. */
    readonly requiredLeg_mm: number;
}

/**
 * Normative tier — EN 1993-1-8:2005 §4.5.3.3 (simplified method): the resultant force per unit
 * length on the throat, from the elastic weld-group analysis, must not exceed Fw,Rd = fvw,d·a.
 * Steel only; aluminium welds follow EN 1999-1-1 §8.6.3 instead.
 */
export function weldGroupResistanceEN1993(input: WeldGroupResistanceInput): { result: WeldGroupResistanceResult; metadata: EngineMetadata } {
    requirePositive(input.leg_mm, 'leg_mm');
    requirePositive(input.fu_mpa, 'fu_mpa');
    requirePositive(input.betaW, 'betaW');
    const gammaM2 = input.gammaM2 ?? 1.25;
    requirePositive(gammaM2, 'gammaM2');
    const throat = FILLET_THROAT_FACTOR * input.leg_mm;
    const fvwd = input.fu_mpa / (Math.sqrt(3) * input.betaW * gammaM2);
    const utilisation = input.maxShear_mpa / fvwd;
    const result: WeldGroupResistanceResult = {
        fvwd_mpa: fvwd,
        fwEd_nPerMm: input.maxShear_mpa * throat,
        fwRd_nPerMm: fvwd * throat,
        utilisation,
        requiredLeg_mm: input.leg_mm * utilisation,
    };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'welding.weld-group-resistance',
            engineVersion: JOINT_GROUP_ENGINE_VERSION,
            tier: 'Normative',
            standardReference: 'EN 1993-1-8:2005 §4.5.3.3 eqs. (4.3), (4.4); Table 4.1 (βw); Table 2.1 (γM2)',
            methodologyCitation: 'Simplified method: Fw,Ed ≤ Fw,Rd = fu·a / (√3·βw·γM2), Fw,Ed from the elastic weld-group stress',
            assumptions: ['steel parts with matching filler', 'resultant shear on the throat, direction ignored (simplified method)'],
            input,
            result,
        }),
    };
}
