/**
 * ISO 6020-2 compact hydraulic cylinders (16 MPa / 160 bar nominal, bores 25–200, ISO 3320 bores).
 * Pure data, no React / DOM.
 *
 * Source: Atos table B137-29/E "Hydraulic cylinders type CK — square heads with tie rods to
 * ISO 6020-2" (nominal 160 bar, max 250 bar). The mounting and rod-end dimensions in that table are
 * the ISO 6020-2 interchange dimensions (Normative series), reproduced by the maker; tolerance classes
 * are as printed there (KK 6g, KF 6H, B f9, CH h14, RD f8, CD H9, EW h14, TD f8, TG js13).
 * Housing and rod finish (bore H8, rod f7, Ra ≤ 0.25 µm), port threads to ISO 1179-1, tie-rod
 * tightening torques and stroke tolerances are maker data (Scientific tier, Atos B137 §4, §7–§9, §11).
 *
 * ISO 6020-1 (round, 160 bar) and ISO 6022 (250 bar) are NOT tabulated here: no readable source.
 */

export interface Iso6020RodOption {
    /** Piston rod diameter MM, mm. */
    readonly rod_mm: number;
    /** Male rod thread KK (6g). */
    readonly kk: string;
    /** Female rod thread KF (6H). */
    readonly kf: string;
    /** Thread length A (ISO 4395 short), mm. */
    readonly a_mm: number;
    /** Front head pilot B (f9), mm. */
    readonly b_mm: number;
    /** Spanner flats CH (h14), mm. */
    readonly ch_mm: number;
    /** Rod guide length F (max), mm. */
    readonly f_mm: number;
    /** RD (f8), mm. */
    readonly rd_mm: number;
    /** WF (±2), mm. */
    readonly wf_mm: number;
    /** WH (±2), mm. */
    readonly wh_mm: number;
}

export interface Iso6020Bore {
    readonly bore_mm: number;
    readonly rods: readonly Iso6020RodOption[];
    /** Square head E, mm (±1.5 up to Ø80, ±2 above). */
    readonly e_mm: number;
    /** Tie-rod square TG (js13), mm. */
    readonly tg_mm: number;
    /** Tie-rod thread RT. */
    readonly rt: string;
    /** Tie-rod nominal diameter, mm (from RT). */
    readonly tieRod_mm: number;
    /** Tie-rod tightening torque MT, N·m, and wrench size, mm. */
    readonly tieRodTorque_nm: number;
    readonly tieRodWrench_mm: number;
    /** Port EE (ISO 1179-1, G thread) and internal pipe diameter, mm. */
    readonly ee: string;
    readonly portPipe_mm: number;
    /** Clevis / rod-eye pin bore CD (H9), mm, and clevis width EW (h14), mm. */
    readonly cd_mm: number;
    readonly ew_mm: number;
    /** Trunnion diameter TD (f8), mm. */
    readonly td_mm: number;
    /** ZJ (±1) and PJ (±1.5) at zero stroke, mm. */
    readonly zj_mm: number;
    readonly pj_mm: number;
}

type RodRow = [rod: number, kk: string, kf: string, a: number, b: number, ch: number, f: number, rd: number, wf: number, wh: number];
const rods = (rows: RodRow[]): Iso6020RodOption[] =>
    rows.map(([rod_mm, kk, kf, a_mm, b_mm, ch_mm, f_mm, rd_mm, wf_mm, wh_mm]) => ({ rod_mm, kk, kf, a_mm, b_mm, ch_mm, f_mm, rd_mm, wf_mm, wh_mm }));

export const ISO_6020_2: readonly Iso6020Bore[] = [
    { bore_mm: 25, rods: rods([[12, 'M10×1.25', 'M8×1', 14, 24, 10, 10, 38, 25, 15], [18, 'M14×1.5', 'M12×1.25', 18, 30, 15, 10, 38, 25, 15]]),
      e_mm: 40, tg_mm: 28.3, rt: 'M5×0.8', tieRod_mm: 5, tieRodTorque_nm: 5, tieRodWrench_mm: 8, ee: 'G1/4', portPipe_mm: 7.5, cd_mm: 10, ew_mm: 12, td_mm: 12, zj_mm: 114, pj_mm: 53 },
    { bore_mm: 32, rods: rods([[14, 'M12×1.25', 'M10×1.25', 16, 26, 12, 10, 42, 35, 25], [22, 'M16×1.5', 'M16×1.5', 22, 34, 19, 10, 42, 35, 25]]),
      e_mm: 45, tg_mm: 33.2, rt: 'M6×1', tieRod_mm: 6, tieRodTorque_nm: 9, tieRodWrench_mm: 10, ee: 'G1/4', portPipe_mm: 7.5, cd_mm: 12, ew_mm: 16, td_mm: 16, zj_mm: 128, pj_mm: 56 },
    { bore_mm: 40, rods: rods([[18, 'M14×1.5', 'M12×1.25', 18, 30, 15, 10, 62, 35, 25], [22, 'M16×1.5', 'M16×1.5', 22, 34, 19, 10, 62, 35, 25], [28, 'M20×1.5', 'M20×1.5', 28, 42, 22, 10, 62, 35, 25]]),
      e_mm: 63, tg_mm: 41.7, rt: 'M8×1.25', tieRod_mm: 8, tieRodTorque_nm: 20, tieRodWrench_mm: 13, ee: 'G3/8', portPipe_mm: 9, cd_mm: 14, ew_mm: 20, td_mm: 20, zj_mm: 153, pj_mm: 73 },
    { bore_mm: 50, rods: rods([[22, 'M16×1.5', 'M16×1.5', 22, 34, 19, 16, 74, 41, 25], [28, 'M20×1.5', 'M20×1.5', 28, 42, 22, 16, 74, 41, 25], [36, 'M27×2', 'M27×2', 36, 50, 30, 16, 74, 41, 25]]),
      e_mm: 75, tg_mm: 52.3, rt: 'M12×1.75', tieRod_mm: 12, tieRodTorque_nm: 70, tieRodWrench_mm: 19, ee: 'G1/2', portPipe_mm: 14, cd_mm: 20, ew_mm: 30, td_mm: 25, zj_mm: 159, pj_mm: 74 },
    { bore_mm: 63, rods: rods([[28, 'M20×1.5', 'M20×1.5', 28, 42, 22, 16, 75, 48, 32], [36, 'M27×2', 'M27×2', 36, 50, 30, 16, 88, 48, 32], [45, 'M33×2', 'M33×2', 45, 60, 39, 16, 88, 48, 32]]),
      e_mm: 90, tg_mm: 64.3, rt: 'M12×1.75', tieRod_mm: 12, tieRodTorque_nm: 70, tieRodWrench_mm: 19, ee: 'G1/2', portPipe_mm: 14, cd_mm: 20, ew_mm: 30, td_mm: 32, zj_mm: 168, pj_mm: 80 },
    { bore_mm: 80, rods: rods([[36, 'M27×2', 'M27×2', 36, 50, 30, 20, 82, 51, 31], [45, 'M33×2', 'M33×2', 45, 60, 39, 20, 105, 51, 31], [56, 'M42×2', 'M42×2', 56, 72, 48, 20, 105, 51, 31]]),
      e_mm: 115, tg_mm: 82.7, rt: 'M16×2', tieRod_mm: 16, tieRodTorque_nm: 160, tieRodWrench_mm: 24, ee: 'G3/4', portPipe_mm: 16, cd_mm: 28, ew_mm: 40, td_mm: 40, zj_mm: 190, pj_mm: 93 },
    { bore_mm: 100, rods: rods([[45, 'M33×2', 'M33×2', 45, 60, 39, 22, 92, 57, 35], [56, 'M42×2', 'M42×2', 56, 72, 48, 22, 125, 57, 35], [70, 'M48×2', 'M48×2', 63, 88, 62, 22, 125, 57, 35]]),
      e_mm: 130, tg_mm: 96.9, rt: 'M16×2', tieRod_mm: 16, tieRodTorque_nm: 160, tieRodWrench_mm: 24, ee: 'G3/4', portPipe_mm: 16, cd_mm: 36, ew_mm: 50, td_mm: 50, zj_mm: 203, pj_mm: 101 },
    { bore_mm: 125, rods: rods([[56, 'M42×2', 'M42×2', 56, 72, 48, 22, 105, 57, 35], [70, 'M48×2', 'M48×2', 63, 88, 62, 22, 150, 57, 35], [90, 'M64×3', 'M64×3', 85, 108, 80, 22, 150, 57, 35]]),
      e_mm: 165, tg_mm: 125.9, rt: 'M22×2.5', tieRod_mm: 22, tieRodTorque_nm: 460, tieRodWrench_mm: 32, ee: 'G1', portPipe_mm: 20, cd_mm: 45, ew_mm: 60, td_mm: 63, zj_mm: 232, pj_mm: 117 },
    { bore_mm: 160, rods: rods([[70, 'M48×2', 'M48×2', 63, 88, 62, 25, 125, 57, 32], [90, 'M64×3', 'M64×3', 85, 108, 80, 25, 170, 57, 32], [110, 'M80×3', 'M80×3', 95, 133, 100, 25, 170, 57, 32]]),
      e_mm: 205, tg_mm: 154.9, rt: 'M27×3', tieRod_mm: 27, tieRodTorque_nm: 820, tieRodWrench_mm: 41, ee: 'G1', portPipe_mm: 20, cd_mm: 56, ew_mm: 70, td_mm: 80, zj_mm: 245, pj_mm: 130 },
    { bore_mm: 200, rods: rods([[90, 'M64×3', 'M64×3', 85, 108, 80, 25, 150, 57, 32], [110, 'M80×3', 'M80×3', 95, 133, 100, 25, 210, 57, 32], [140, 'M100×3', 'M100×3', 112, 163, 128, 25, 210, 57, 32]]),
      e_mm: 245, tg_mm: 190.2, rt: 'M30×3.5', tieRod_mm: 30, tieRodTorque_nm: 1160, tieRodWrench_mm: 46, ee: 'G1 1/4', portPipe_mm: 30, cd_mm: 70, ew_mm: 80, td_mm: 100, zj_mm: 299, pj_mm: 165 },
];

/** Housing / rod finish and stroke tolerance, Atos B137 §4, §7, §9 (maker data). */
export const ISO_6020_2_FINISH = {
    boreFit: 'H8',
    boreRa_um: 0.25,
    rodFit: 'f7',
    rodRa_um: 0.25,
    rodChrome_um: 20,
    /** Stroke tolerance, mm: 0/+2 up to 1250, 0/+5 to 3150, 0/+8 above. */
    strokeTolerance(stroke_mm: number): { lower: number; upper: number } {
        return { lower: 0, upper: stroke_mm <= 1250 ? 2 : stroke_mm <= 3150 ? 5 : 8 };
    },
    nominalPressure_bar: 160,
    maxPressure_bar: 250,
} as const;

export function findIso6020Bore(bore_mm: number): Iso6020Bore | undefined {
    return ISO_6020_2.find((b) => b.bore_mm === bore_mm);
}

export function findIso6020Rod(bore_mm: number, rod_mm: number): Iso6020RodOption | undefined {
    return findIso6020Bore(bore_mm)?.rods.find((r) => r.rod_mm === rod_mm);
}
