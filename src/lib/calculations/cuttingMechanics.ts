/**
 * Cutting force / power (Kienzle) and tool life (Taylor) — pure engine, no React or DOM.
 *
 * Kienzle (1952): specific cutting force kc = kc1.1 · h^-mc, main cutting force
 * Fc = b · h · kc · K, with b the undeformed chip width and h the undeformed chip thickness.
 * Correction factors follow the usual German textbook form (Paucksch / Tschätsch):
 * rake angle Kγ = 1 − 0.015 · (γ − γ0), tool-material factor Ksch, tool-wear factor Kver.
 *
 * Taylor (1907): v · T^n = C, extended form v · T^n · f^a · ap^b = C. Economic tool life
 * (minimum cost per part) T = (1/n − 1) · (tc + Ct / Co); maximum production rate
 * T = (1/n − 1) · tc (Gilbert 1950, as taught in Groover, Fundamentals of Modern
 * Manufacturing, machining economics chapter).
 *
 * Units: mm, mm/rev, mm/tooth, m/min, N, kW, N·m, min. Semantic suffixes on every field.
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata, requireNonNegative, requirePositive } from './engineTrace';

const DEG = Math.PI / 180;

// ─── Material table ──────────────────────────────────────────────────────────

export interface KienzleMaterial {
    readonly id: string;
    readonly name: string;
    /** kc1.1: specific cutting force at h = 1 mm, b = 1 mm (N/mm²). */
    readonly kc11_npmm2: number;
    readonly mc: number;
    /** Reference rake angle γ0 the kc1.1 value was measured with (degrees). */
    readonly rakeRef_deg: number;
    readonly source: string;
}

const TABELLENBUCH = 'Kienzle values as tabulated in German workshop tables (Europa Tabellenbuch Metall; König/Klocke, Fertigungsverfahren 1) — keyed in from memory, not proof-read';
const SANDVIK = 'Sandvik Coromant Technical Guide, ISO material groups (kc1 at hex = 1 mm) — approximate group value from memory';

export const KIENZLE_MATERIALS: readonly KienzleMaterial[] = [
    { id: 's235', name: 'S235JR (St 37)', kc11_npmm2: 1780, mc: 0.17, rakeRef_deg: 6, source: TABELLENBUCH },
    { id: 'e295', name: 'E295 (St 50-2)', kc11_npmm2: 1990, mc: 0.26, rakeRef_deg: 6, source: TABELLENBUCH },
    { id: 'c45e', name: 'C45E (Ck 45)', kc11_npmm2: 2220, mc: 0.14, rakeRef_deg: 6, source: TABELLENBUCH },
    { id: '16mncr5', name: '16MnCr5', kc11_npmm2: 2100, mc: 0.26, rakeRef_deg: 6, source: TABELLENBUCH },
    { id: '42crmo4', name: '42CrMo4', kc11_npmm2: 2500, mc: 0.26, rakeRef_deg: 6, source: TABELLENBUCH },
    { id: 'gjl250', name: 'EN-GJL-250 (GG 25)', kc11_npmm2: 1160, mc: 0.26, rakeRef_deg: 2, source: TABELLENBUCH },
    { id: 'x5crni', name: 'X5CrNi18-10 (1.4301)', kc11_npmm2: 2350, mc: 0.21, rakeRef_deg: 6, source: SANDVIK },
    { id: 'al-aged', name: 'Wrought Al alloy, aged (e.g. 6082-T6)', kc11_npmm2: 650, mc: 0.25, rakeRef_deg: 6, source: SANDVIK },
];

export const TOOL_MATERIAL_FACTOR = { hss: 1.2, carbide: 1.0, ceramic: 0.9 } as const;
export type ToolMaterial = keyof typeof TOOL_MATERIAL_FACTOR;

// ─── Cutting force ───────────────────────────────────────────────────────────

export type CuttingOperation = 'turning' | 'milling' | 'drilling';
export type MillingEngagement = 'side' | 'face-centred';

export interface KienzleCorrections {
    readonly rake_deg?: number;
    readonly toolMaterial?: ToolMaterial;
    /** Tool-wear factor Kver; 1.0 sharp, about 1.3 at the end of tool life. */
    readonly wearFactor?: number;
}

interface CuttingCommon {
    readonly kc11_npmm2: number;
    readonly mc: number;
    readonly rakeRef_deg?: number;
    readonly corrections?: KienzleCorrections;
    readonly cuttingSpeed_m_per_min: number;
    /** Overall drive efficiency between motor and spindle (0 … 1]. */
    readonly efficiency?: number;
}

export interface TurningInput extends CuttingCommon {
    readonly operation: 'turning';
    readonly feed_mm_per_rev: number;
    readonly depthOfCut_mm: number;
    readonly approachAngle_deg: number;
    readonly workpieceDiameter_mm: number;
}

export interface MillingInput extends CuttingCommon {
    readonly operation: 'milling';
    readonly feedPerTooth_mm: number;
    readonly axialDepth_mm: number;
    readonly radialWidth_mm: number;
    readonly cutterDiameter_mm: number;
    readonly teeth: number;
    readonly approachAngle_deg: number;
    readonly engagement: MillingEngagement;
}

export interface DrillingInput extends CuttingCommon {
    readonly operation: 'drilling';
    readonly feed_mm_per_rev: number;
    readonly drillDiameter_mm: number;
    readonly pointAngle_deg: number;
}

export type CuttingForceInput = TurningInput | MillingInput | DrillingInput;

export interface CuttingForceResult {
    readonly chipThickness_mm: number;
    readonly chipWidth_mm: number;
    readonly specificCuttingForce_npmm2: number;
    readonly correctionFactor: number;
    /** Turning: main cutting force; drilling: force per lip; milling: mean force per engaged tooth. */
    readonly cuttingForce_n: number;
    /** Milling only: mean number of teeth in cut. */
    readonly teethInCut?: number;
    readonly spindleSpeed_rpm: number;
    readonly cuttingPower_kw: number;
    readonly motorPower_kw: number;
    readonly spindleTorque_nm: number;
    /** Material removal rate (cm³/min). */
    readonly removalRate_cm3_per_min: number;
}

export interface CuttingForceOutput {
    readonly result: CuttingForceResult;
    readonly metadata: EngineMetadata;
}

export function calculateCuttingForce(input: CuttingForceInput): CuttingForceOutput {
    requirePositive(input.kc11_npmm2, 'kc1.1');
    requirePositive(input.mc, 'mc');
    requirePositive(input.cuttingSpeed_m_per_min, 'Cutting speed');
    const efficiency = input.efficiency ?? 0.8;
    if (!(efficiency > 0 && efficiency <= 1)) throw new Error('Efficiency must be in (0, 1]');
    const corr = input.corrections ?? {};
    const rakeRef = input.rakeRef_deg ?? 6;
    const rake = corr.rake_deg ?? rakeRef;
    const kGamma = 1 - 0.015 * (rake - rakeRef);
    const kTool = TOOL_MATERIAL_FACTOR[corr.toolMaterial ?? 'carbide'];
    const kWear = corr.wearFactor ?? 1;
    requirePositive(kWear, 'Wear factor');
    const warnings: string[] = [];
    if (kGamma <= 0) throw new Error('Rake angle correction is not positive: rake angle out of range');
    if (Math.abs(rake - rakeRef) > 15) warnings.push('Rake angle differs from the reference rake angle by more than 15°: the linear rake correction is an extrapolation.');
    if (input.mc >= 1) throw new Error('mc must be below 1');
    const K = kGamma * kTool * kWear;

    let h: number;
    let b: number;
    let teethInCut: number | undefined;
    let n_rpm: number;
    let power_kw: number;
    let torque_nm: number;
    let mrr_mm3_min: number;
    let force_n: number;

    if (input.operation === 'turning') {
        requirePositive(input.feed_mm_per_rev, 'Feed');
        requirePositive(input.depthOfCut_mm, 'Depth of cut');
        requirePositive(input.workpieceDiameter_mm, 'Workpiece diameter');
        if (!(input.approachAngle_deg > 0 && input.approachAngle_deg < 180)) throw new Error('Approach angle must be between 0° and 180°');
        const s = Math.sin(input.approachAngle_deg * DEG);
        h = input.feed_mm_per_rev * s;
        b = input.depthOfCut_mm / s;
        force_n = b * h * input.kc11_npmm2 * Math.pow(h, -input.mc) * K;
        n_rpm = (input.cuttingSpeed_m_per_min * 1000) / (Math.PI * input.workpieceDiameter_mm);
        power_kw = (force_n * input.cuttingSpeed_m_per_min) / 60000;
        torque_nm = (force_n * input.workpieceDiameter_mm) / 2000;
        mrr_mm3_min = input.depthOfCut_mm * input.feed_mm_per_rev * input.cuttingSpeed_m_per_min * 1000;
        if (input.depthOfCut_mm > input.workpieceDiameter_mm / 2) throw new Error('Depth of cut exceeds the workpiece radius');
    } else if (input.operation === 'milling') {
        requirePositive(input.feedPerTooth_mm, 'Feed per tooth');
        requirePositive(input.axialDepth_mm, 'Axial depth of cut');
        requirePositive(input.radialWidth_mm, 'Radial width of cut');
        requirePositive(input.cutterDiameter_mm, 'Cutter diameter');
        if (!Number.isInteger(input.teeth) || input.teeth < 1) throw new Error('Number of teeth must be a whole number ≥ 1');
        if (!(input.approachAngle_deg > 0 && input.approachAngle_deg <= 90)) throw new Error('Approach angle must be in (0°, 90°]');
        if (input.radialWidth_mm > input.cutterDiameter_mm) throw new Error('Radial width of cut exceeds the cutter diameter');
        const D = input.cutterDiameter_mm;
        const ae = input.radialWidth_mm;
        const s = Math.sin(input.approachAngle_deg * DEG);
        // Engagement angle φs (rad) and mean chip thickness hm = fz·sinκ·(cosφ1 − cosφ2)/(φ2 − φ1).
        const phi = input.engagement === 'side' ? Math.acos(1 - (2 * ae) / D) : 2 * Math.asin(ae / D);
        h = (input.feedPerTooth_mm * s * ((2 * ae) / D)) / phi;
        b = input.axialDepth_mm / s;
        force_n = b * h * input.kc11_npmm2 * Math.pow(h, -input.mc) * K;
        teethInCut = (input.teeth * phi) / (2 * Math.PI);
        n_rpm = (input.cuttingSpeed_m_per_min * 1000) / (Math.PI * D);
        power_kw = (force_n * teethInCut * input.cuttingSpeed_m_per_min) / 60000;
        torque_nm = (force_n * teethInCut * D) / 2000;
        mrr_mm3_min = input.axialDepth_mm * ae * input.feedPerTooth_mm * input.teeth * n_rpm;
        if (input.engagement === 'side' && ae > D / 2) warnings.push('Side milling with ae > D/2: check that the engagement type matches the cut.');
    } else {
        requirePositive(input.feed_mm_per_rev, 'Feed');
        requirePositive(input.drillDiameter_mm, 'Drill diameter');
        if (!(input.pointAngle_deg > 60 && input.pointAngle_deg < 180)) throw new Error('Point angle must be between 60° and 180°');
        const half = (input.pointAngle_deg / 2) * DEG;
        const D = input.drillDiameter_mm;
        // Two lips, each with feed f/2, chip width (D/2)/sin(σ/2), force acting at r = D/4.
        h = (input.feed_mm_per_rev / 2) * Math.sin(half);
        b = D / (2 * Math.sin(half));
        force_n = b * h * input.kc11_npmm2 * Math.pow(h, -input.mc) * K;
        n_rpm = (input.cuttingSpeed_m_per_min * 1000) / (Math.PI * D);
        torque_nm = (force_n * D) / 2000; // 2 lips × Fc × D/4
        power_kw = (torque_nm * 2 * Math.PI * n_rpm) / 60000;
        mrr_mm3_min = ((Math.PI * D * D) / 4) * input.feed_mm_per_rev * n_rpm;
        warnings.push('Drilling: the chisel-edge contribution to torque is neglected (Kienzle lip model).');
    }

    if (h < 0.05 || h > 1.5) warnings.push('Chip thickness outside about 0.05–1.5 mm: kc1.1 / mc are extrapolated outside their usual measured range.');

    const result: CuttingForceResult = {
        chipThickness_mm: h,
        chipWidth_mm: b,
        specificCuttingForce_npmm2: input.kc11_npmm2 * Math.pow(h, -input.mc) * K,
        correctionFactor: K,
        cuttingForce_n: force_n,
        teethInCut,
        spindleSpeed_rpm: n_rpm,
        cuttingPower_kw: power_kw,
        motorPower_kw: power_kw / efficiency,
        spindleTorque_nm: torque_nm,
        removalRate_cm3_per_min: mrr_mm3_min / 1000,
    };

    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'cutting-force-kienzle',
            engineVersion: '1.0.0',
            tier: 'Scientific',
            standardReference: 'Kienzle, O.: Die Bestimmung von Kräften und Leistungen an spanenden Werkzeugen, VDI-Z 94 (1952); correction factors per Paucksch, Zerspantechnik; milling mean chip thickness as in the Sandvik Coromant Technical Guide',
            methodologyCitation: 'Fc = b·h^(1−mc)·kc1.1·Kγ·Ksch·Kver; Pc = Fc·vc/60000',
            assumptions: [
                'kc1.1 and mc are material constants measured at the reference rake angle',
                'Rake correction Kγ = 1 − 0.015·(γ − γ0)',
                'Milling uses the mean chip thickness and the mean number of teeth in cut',
                'Drilling ignores the chisel edge',
            ],
            input,
            result,
            warnings,
        }),
    };
}

// ─── Taylor tool life ────────────────────────────────────────────────────────

export interface TaylorInput {
    readonly cuttingSpeed_m_per_min: number;
    readonly n: number;
    readonly C_m_per_min: number;
    /** Extended Taylor: v·T^n·f^a·ap^b = C. Leave undefined for the basic form. */
    readonly feed_mm_per_rev?: number;
    readonly feedExponent?: number;
    readonly depthOfCut_mm?: number;
    readonly depthExponent?: number;
    /** Economics (optional): tool change time, cost per cutting edge, machine + labour rate. */
    readonly toolChangeTime_min?: number;
    readonly toolCostPerEdge?: number;
    readonly machineRatePerMin?: number;
}

export interface TaylorResult {
    readonly toolLife_min: number;
    /** Effective constant C / (f^a · ap^b). */
    readonly effectiveC_m_per_min: number;
    readonly minCostToolLife_min?: number;
    readonly minCostSpeed_m_per_min?: number;
    readonly maxRateToolLife_min?: number;
    readonly maxRateSpeed_m_per_min?: number;
}

export interface TaylorOutput {
    readonly result: TaylorResult;
    readonly metadata: EngineMetadata;
}

export function calculateTaylorToolLife(input: TaylorInput): TaylorOutput {
    requirePositive(input.cuttingSpeed_m_per_min, 'Cutting speed');
    requirePositive(input.C_m_per_min, 'Taylor constant C');
    if (!(input.n > 0 && input.n < 1)) throw new Error('Taylor exponent n must be between 0 and 1');
    const warnings: string[] = [];
    let factor = 1;
    if (input.feed_mm_per_rev !== undefined && input.feedExponent !== undefined) {
        requirePositive(input.feed_mm_per_rev, 'Feed');
        factor *= Math.pow(input.feed_mm_per_rev, input.feedExponent);
    }
    if (input.depthOfCut_mm !== undefined && input.depthExponent !== undefined) {
        requirePositive(input.depthOfCut_mm, 'Depth of cut');
        factor *= Math.pow(input.depthOfCut_mm, input.depthExponent);
    }
    const Ceff = input.C_m_per_min / factor;
    const T = Math.pow(Ceff / input.cuttingSpeed_m_per_min, 1 / input.n);
    if (input.n < 0.05 || input.n > 0.8) warnings.push('Taylor exponent n outside 0.05–0.8, unusual for HSS, carbide or ceramic tools.');
    if (T < 1 || T > 480) warnings.push('Tool life outside 1–480 min: the Taylor fit is extrapolated far from typical test data.');

    let economics: Partial<TaylorResult> = {};
    if (input.toolChangeTime_min !== undefined) {
        requireNonNegative(input.toolChangeTime_min, 'Tool change time');
        const k = 1 / input.n - 1;
        const tMax = k * input.toolChangeTime_min;
        economics = { maxRateToolLife_min: tMax, maxRateSpeed_m_per_min: tMax > 0 ? Ceff / Math.pow(tMax, input.n) : undefined };
        if (input.toolCostPerEdge !== undefined && input.machineRatePerMin !== undefined) {
            requireNonNegative(input.toolCostPerEdge, 'Tool cost per edge');
            requirePositive(input.machineRatePerMin, 'Machine rate');
            const tMin = k * (input.toolChangeTime_min + input.toolCostPerEdge / input.machineRatePerMin);
            economics = { ...economics, minCostToolLife_min: tMin, minCostSpeed_m_per_min: tMin > 0 ? Ceff / Math.pow(tMin, input.n) : undefined };
        }
    }

    const result: TaylorResult = { toolLife_min: T, effectiveC_m_per_min: Ceff, ...economics };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'tool-life-taylor',
            engineVersion: '1.0.0',
            tier: 'Scientific',
            standardReference: 'Taylor, F. W.: On the Art of Cutting Metals, Trans. ASME 28 (1907); economic tool life per Gilbert (1950) as in Groover, Fundamentals of Modern Manufacturing (machining economics chapter); tool-life test procedure ISO 3685',
            methodologyCitation: 'v·T^n·f^a·ap^b = C; T_mincost = (1/n − 1)(tc + Ct/Co); T_maxrate = (1/n − 1)·tc',
            assumptions: ['n and C come from tool-life tests of the same tool/work pair', 'Economics ignore non-cutting time per part'],
            input,
            result,
            warnings,
        }),
    };
}

/** Fit n and C from two tool-life tests (v1, T1), (v2, T2). */
export function fitTaylor(v1: number, T1: number, v2: number, T2: number): { n: number; C_m_per_min: number } {
    [v1, T1, v2, T2].forEach((x, i) => requirePositive(x, ['v1', 'T1', 'v2', 'T2'][i]));
    if (v1 === v2 || T1 === T2) throw new Error('The two tests must differ in speed and tool life');
    const n = Math.log(v1 / v2) / Math.log(T2 / T1);
    if (!(n > 0)) throw new Error('Higher speed must give shorter tool life');
    return { n, C_m_per_min: v1 * Math.pow(T1, n) };
}
