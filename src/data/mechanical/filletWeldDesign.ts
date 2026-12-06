/**
 * Fillet weld design resistance: picks the code by base-metal family.
 *  - Steel / stainless: EN 1993-1-8 §4.5.3 (βw from the parent grade, fu of the base metal).
 *  - Aluminium: EN 1999-1-1 §8.6.3 — weld metal checked with fw (Table 8.8) directly, NO βw;
 *    HAZ at the fusion boundary checked with fu,haz = ρu,haz·fu.
 * Pure functions; stresses MPa, forces N, lengths mm.
 *
 * Tier: Normative formulas (EN 1993-1-8 eq. 4.1/4.4; EN 1999-1-1 eq. 8.30–8.33 as recalled).
 * The Table 8.8 fw values and the ρu,haz values in the catalogue were keyed in from memory and are
 * marked unverified in the ledger; a human must check them against EN 1999-1-1 Tables 3.2 and 8.8.
 */
import type { BaseMetalSpec, ElectrodeSpec } from '@/data/weldingData';
import { betaWFromFy, directionalFilletCheck, filletThroatMm, filletThroatStresses } from './en1993Weld';

export const GAMMA_M2_STEEL = 1.25;
export const GAMMA_MW_ALUMINIUM = 1.25;

/**
 * EN 1999-1-1:2007 Table 8.8 — characteristic strength of weld metal fw (MPa), by parent alloy and filler.
 * UNVERIFIED: values from memory of the table; check against the printed standard.
 */
const EN1999_TABLE_8_8: Record<string, Partial<Record<'ER5356' | 'ER4043', number>>> = {
    '5052': { ER5356: 170 },
    '5083': { ER5356: 240 },
    '6061': { ER5356: 190, ER4043: 170 },
    '6082': { ER5356: 210, ER4043: 190 },
};

export function en1999WeldMetalFw(alloy: string, fillerCode: string): number | null {
    const row = EN1999_TABLE_8_8[alloy];
    if (!row) return null;
    const v = row[fillerCode as 'ER5356' | 'ER4043'];
    return typeof v === 'number' ? v : null;
}

/** Parent alloy designation from the catalogue id (al_6082_t6 → 6082). */
export function aluminiumAlloyOf(base: Pick<BaseMetalSpec, 'id'>): string | null {
    const m = /^al_(\d{4})/.exec(base.id);
    return m ? m[1] : null;
}

export interface FilletWeldDesignInput {
    base: BaseMetalSpec;
    electrode: ElectrodeSpec;
    legSize: number;
    length: number;
    numWelds: number;
    F_parallel: number;
    F_transverse: number;
}

export interface FilletWeldDesignResult {
    code: 'EN 1993-1-8' | 'EN 1999-1-1';
    tier: 'Normative';
    source: string;
    a: number;
    Aw: number;
    throatStresses: { Aw: number; sigma_perp: number; tau_perp: number; tau_par: number };
    /** EN 1993: βw (Table 4.1); EN 1999: null (no correlation factor). */
    beta_w: number | null;
    /** Steel: fu of the base metal. Aluminium: fw of the weld metal (Table 8.8), NaN if not tabulated. */
    strengthBasisMPa: number;
    /** Limit for the equivalent throat stress: fu/(βw·γM2) (steel) or fw/γMw (aluminium). */
    weldLimitMPa: number;
    /** Design shear strength of the throat: fvw,d = fu/(√3·βw·γM2) or fw/(√3·γMw). */
    shearStrengthMPa: number;
    weldCheck: { sigma_w: number; U_vm: number; U_perp: number; U: number; sigma_perp_lim: number };
    /** Aluminium only: HAZ check at the fusion boundary (leg face). */
    hazCheck: { fuHaz: number; sigma_haz: number; limit: number; U: number } | null;
    /** Simplified design resistance of the weld group (N); NaN when no strength value is available. */
    FwRdN: number;
    U: number;
    warnings: string[];
}

export function computeFilletWeldDesign(input: FilletWeldDesignInput): FilletWeldDesignResult {
    const { base, electrode, legSize, length, numWelds, F_parallel, F_transverse } = input;
    const a = filletThroatMm(legSize);
    const throatStresses = filletThroatStresses({ F_parallel, F_transverse, a, L: length, n: numWelds });
    const Aw = throatStresses.Aw;
    const warnings: string[] = [];

    if (base.family !== 'aluminum') {
        const beta_w = betaWFromFy(base.fyMPa);
        // fu of the base metal; an undermatched filler governs (kept conservative, as before this change).
        const fu = Math.min(base.fuMPa, electrode.tensileStrength);
        const c = directionalFilletCheck({ ...throatStresses, fu, beta_w, gamma_M2: GAMMA_M2_STEEL });
        const shear = fu / (Math.sqrt(3) * beta_w * GAMMA_M2_STEEL);
        if (electrode.tensileStrength < fu) {
            warnings.push(`EN 1993-1-8 §4.2: filler ${electrode.code} (fu ${electrode.tensileStrength} MPa) is undermatched to the base metal (fu ${base.fuMPa} MPa); the code formulas assume matching filler — the filler fu is used.`);
        }
        return {
            code: 'EN 1993-1-8',
            tier: 'Normative',
            source: 'EN 1993-1-8:2005 §4.5.3.2 eq. (4.1), §4.5.3.3 eq. (4.4), Table 4.1 (βw)',
            a, Aw, throatStresses, beta_w,
            strengthBasisMPa: fu,
            weldLimitMPa: c.fw,
            shearStrengthMPa: shear,
            weldCheck: { sigma_w: c.sigma_w, U_vm: c.U_vm, U_perp: c.U_perp, U: c.U, sigma_perp_lim: c.sigma_perp_lim },
            hazCheck: null,
            FwRdN: shear * Aw,
            U: c.U,
            warnings,
        };
    }

    // ── Aluminium: EN 1999-1-1 §8.6.3 ──
    const alloy = aluminiumAlloyOf(base);
    const fw = alloy ? en1999WeldMetalFw(alloy, electrode.code) : null;
    const fwVal = fw ?? Number.NaN;
    if (fw === null) {
        warnings.push(`EN 1999-1-1 Table 8.8 gives no weld-metal strength fw for alloy ${alloy ?? base.id} with filler ${electrode.code}; no weld resistance is computed. Use a 4xxx/5xxx aluminium filler.`);
    }
    const limit = fwVal / GAMMA_MW_ALUMINIUM;
    const { sigma_perp, tau_perp, tau_par } = throatStresses;
    const sigma_w = Math.sqrt(sigma_perp ** 2 + 3 * (tau_perp ** 2 + tau_par ** 2));
    const U_vm = sigma_w / limit;
    const U_perp = Math.abs(sigma_perp) / limit;
    const weldU = Math.max(U_vm, U_perp);
    const shear = limit / Math.sqrt(3);

    // HAZ at the fusion boundary (leg face, area = leg × length × n). Transverse force taken normal
    // to the leg face, longitudinal force as shear (simplified resolution for a 90° fillet).
    const fuHaz = base.rhoHaz * base.fuMPa;
    const Aleg = legSize * length * numWelds;
    const sHaz = Aleg > 0 ? F_transverse / Aleg : 0;
    const tHaz = Aleg > 0 ? F_parallel / Aleg : 0;
    const sigma_haz = Math.sqrt(sHaz ** 2 + 3 * tHaz ** 2);
    const hazLimit = fuHaz / GAMMA_MW_ALUMINIUM;
    const hazU = sigma_haz / hazLimit;

    const FwRdN = Math.min(shear * Aw, (hazLimit / Math.sqrt(3)) * Aleg);
    return {
        code: 'EN 1999-1-1',
        tier: 'Normative',
        source: 'EN 1999-1-1:2007 §8.6.3.2 eq. (8.30)–(8.31) weld metal with fw (Table 8.8, γMw = 1.25); §8.6.3.3 HAZ fusion boundary with fu,haz = ρu,haz·fu',
        a, Aw, throatStresses,
        beta_w: null,
        strengthBasisMPa: fwVal,
        weldLimitMPa: limit,
        shearStrengthMPa: shear,
        weldCheck: { sigma_w, U_vm, U_perp, U: weldU, sigma_perp_lim: limit },
        hazCheck: { fuHaz, sigma_haz, limit: hazLimit, U: hazU },
        FwRdN,
        U: Math.max(weldU, hazU),
        warnings,
    };
}
