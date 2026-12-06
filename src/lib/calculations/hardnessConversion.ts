/**
 * Hardness conversion for unalloyed and low-alloy steels and cast steel.
 * Pure TypeScript — no React, no window, no document.
 *
 * Methodology (AGENTS.md §6.1) — Normative tier:
 *  ISO 18265:2013 "Metallic materials — Conversion of hardness values", Table A.1
 *  (conversion of hardness-to-hardness and hardness-to-tensile-strength values for
 *  unalloyed and low-alloy steels and cast steel; identical to the former DIN 50150).
 *  Values between table rows are linearly interpolated, as permitted by ISO 18265
 *  clause 6; nothing is extrapolated beyond the table.
 *
 * NOTE (provenance): this table was keyed in by the implementing agent and has not yet
 * been proof-read row by row against a physical copy of ISO 18265. The ledger entry in
 * verificationRegistry.ts is therefore marked PARTIAL until that check is done.
 *
 * ISO 18265 warns that converted values are approximate (different indenters and loads
 * respond differently to work hardening); conversions are no substitute for a direct test.
 * ASTM E140 uses a slightly different data set and is NOT what this table reproduces.
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata } from '@/lib/calculations/engineTrace';

export const HARDNESS_ENGINE_VERSION = '1.0.0';

export type HardnessScale = 'HV' | 'HB' | 'HRC' | 'HRB' | 'Rm';

export interface HardnessRow {
    /** Vickers hardness HV 10. */
    readonly HV: number;
    /** Brinell hardness HBW (0.95 x HV in Table A.1). */
    readonly HB: number | null;
    readonly HRC: number | null;
    readonly HRB: number | null;
    /** Tensile strength, MPa. */
    readonly Rm: number | null;
}

const row = (HV: number, Rm: number | null, HB: number | null, HRB: number | null, HRC: number | null): HardnessRow => ({
    HV, HB, HRC, HRB, Rm,
});

/** ISO 18265:2013 Table A.1 — columns: HV, Rm [MPa], HB, HRB, HRC. */
export const ISO_18265_TABLE_A1: readonly HardnessRow[] = [
    row(80, 255, 76.0, null, null),
    row(90, 285, 85.5, 48.0, null),
    row(100, 320, 95.0, 56.2, null),
    row(110, 350, 105, 62.3, null),
    row(120, 385, 114, 66.7, null),
    row(130, 415, 124, 71.2, null),
    row(140, 450, 133, 75.0, null),
    row(150, 480, 143, 78.7, null),
    row(160, 510, 152, 81.7, null),
    row(170, 545, 162, 85.0, null),
    row(180, 575, 171, 87.1, null),
    row(190, 610, 181, 89.5, null),
    row(200, 640, 190, 91.5, null),
    row(210, 675, 199, 93.5, null),
    row(220, 705, 209, 95.0, null),
    row(230, 740, 219, 96.7, null),
    row(240, 770, 228, 98.1, 20.3),
    row(250, 800, 238, 99.5, 22.2),
    row(260, 835, 247, null, 24.0),
    row(270, 865, 257, null, 25.6),
    row(280, 900, 266, null, 27.1),
    row(290, 930, 276, null, 28.5),
    row(300, 965, 285, null, 29.8),
    row(310, 995, 295, null, 31.0),
    row(320, 1030, 304, null, 32.2),
    row(330, 1060, 314, null, 33.3),
    row(340, 1095, 323, null, 34.4),
    row(350, 1125, 333, null, 35.5),
    row(360, 1155, 342, null, 36.6),
    row(370, 1190, 352, null, 37.7),
    row(380, 1220, 361, null, 38.8),
    row(390, 1255, 371, null, 39.8),
    row(400, 1290, 380, null, 40.8),
    row(410, 1320, 390, null, 41.8),
    row(420, 1350, 399, null, 42.7),
    row(430, 1385, 409, null, 43.6),
    row(440, 1420, 418, null, 44.5),
    row(450, 1455, 428, null, 45.3),
    row(460, 1485, 437, null, 46.1),
    row(470, 1520, 447, null, 46.9),
    row(480, 1555, 456, null, 47.7),
    row(490, 1595, 466, null, 48.4),
    row(500, 1630, 475, null, 49.1),
    row(510, 1665, 485, null, 49.8),
    row(520, 1700, 494, null, 50.5),
    row(530, 1740, 504, null, 51.1),
    row(540, 1775, 513, null, 51.7),
    row(550, 1810, 523, null, 52.3),
    row(560, 1845, 532, null, 53.0),
    row(570, 1880, 542, null, 53.6),
    row(580, 1920, 551, null, 54.1),
    row(590, 1955, 561, null, 54.7),
    row(600, 1995, 570, null, 55.2),
    row(610, 2030, 580, null, 55.7),
    row(620, 2070, 589, null, 56.3),
    row(630, 2105, 599, null, 56.8),
    row(640, 2145, 608, null, 57.3),
    row(650, 2180, 618, null, 57.8),
    row(660, null, null, null, 58.3),
    row(670, null, null, null, 58.8),
    row(680, null, null, null, 59.2),
    row(690, null, null, null, 59.7),
    row(700, null, null, null, 60.1),
    row(720, null, null, null, 61.0),
    row(740, null, null, null, 61.8),
    row(760, null, null, null, 62.5),
    row(780, null, null, null, 63.3),
    row(800, null, null, null, 64.0),
    row(820, null, null, null, 64.7),
    row(840, null, null, null, 65.3),
    row(860, null, null, null, 65.9),
    row(880, null, null, null, 66.4),
    row(900, null, null, null, 67.0),
    row(920, null, null, null, 67.5),
    row(940, null, null, null, 68.0),
];

export const HARDNESS_SCALES: readonly HardnessScale[] = ['HV', 'HB', 'HRC', 'HRB', 'Rm'];

export interface HardnessConversionInput {
    readonly value: number;
    readonly from: HardnessScale;
}

export interface HardnessConversionResult {
    readonly HV: number | null;
    readonly HB: number | null;
    readonly HRC: number | null;
    readonly HRB: number | null;
    readonly Rm_mpa: number | null;
    /** False when the input lies outside the tabulated range of its scale (all outputs null). */
    readonly inRange: boolean;
    /** True when the input falls between two table rows (linear interpolation used). */
    readonly interpolated: boolean;
    /** Tabulated range of the input scale. */
    readonly rangeMin: number;
    readonly rangeMax: number;
}

/** Tabulated range of a scale in ISO 18265 Table A.1. */
export function hardnessScaleRange(scale: HardnessScale): { min: number; max: number } {
    const values = ISO_18265_TABLE_A1.map((r) => r[scale]).filter((v): v is number => v !== null);
    return { min: Math.min(...values), max: Math.max(...values) };
}

export function convertHardness(input: HardnessConversionInput): {
    result: HardnessConversionResult;
    metadata: EngineMetadata;
} {
    if (!Number.isFinite(input.value)) throw new Error('value must be a finite number');
    const { from, value } = input;
    const rows = ISO_18265_TABLE_A1.filter((r) => r[from] !== null);
    const range = hardnessScaleRange(from);

    let lower: HardnessRow | null = null;
    let upper: HardnessRow | null = null;
    for (let i = 0; i < rows.length; i++) {
        const v = rows[i][from] as number;
        if (v === value) { lower = rows[i]; upper = rows[i]; break; }
        if (i < rows.length - 1) {
            const next = rows[i + 1][from] as number;
            if (value > v && value < next) { lower = rows[i]; upper = rows[i + 1]; break; }
        }
    }

    const inRange = lower !== null && upper !== null;
    const interpolated = inRange && lower !== upper;
    const pick = (scale: HardnessScale): number | null => {
        if (!lower || !upper) return null;
        if (scale === from) return value;
        const a = lower[scale];
        const b = upper[scale];
        if (a === null || b === null) return null;
        if (lower === upper) return a;
        const fraction = (value - (lower[from] as number)) / ((upper[from] as number) - (lower[from] as number));
        return a + fraction * (b - a);
    };

    const result: HardnessConversionResult = {
        HV: pick('HV'),
        HB: pick('HB'),
        HRC: pick('HRC'),
        HRB: pick('HRB'),
        Rm_mpa: pick('Rm'),
        inRange,
        interpolated,
        rangeMin: range.min,
        rangeMax: range.max,
    };

    const warnings: string[] = [];
    if (!inRange) warnings.push('Value is outside the range tabulated in ISO 18265 Table A.1; no conversion is given.');

    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'handbook.hardness-conversion',
            engineVersion: HARDNESS_ENGINE_VERSION,
            tier: 'Normative',
            standardReference: 'ISO 18265:2013, Table A.1 (unalloyed and low-alloy steels and cast steel)',
            methodologyCitation:
                'ISO 18265:2013 Table A.1 with linear interpolation between adjacent rows (clause 6); no extrapolation',
            assumptions: [
                'Material is an unalloyed or low-alloy steel or cast steel in the heat-treated, hot-worked or annealed condition',
                'Not valid for cold-worked steel, austenitic steel, tool steel, hardmetal or non-ferrous alloys',
                'Converted values are approximate and do not replace a direct hardness or tensile test',
            ],
            input,
            result,
            warnings,
        }),
    };
}
