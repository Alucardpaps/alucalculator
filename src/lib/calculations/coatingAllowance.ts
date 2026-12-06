/**
 * Anodising and plating allowance on a hole / shaft fit — pure engine, Heuristic tier.
 *
 * Rules of thumb:
 *  - Sulphuric (type II) and hard (type III) anodising convert about half the layer from the
 *    base aluminium and build up the other half: growth per surface ≈ 0.5 · layer thickness
 *    (MIL-A-8625 guidance; the real share varies roughly 0.33–0.5 with alloy and process).
 *  - Electroplated zinc, nickel and electroless nickel are deposited: growth per surface =
 *    full layer thickness.
 * A shaft diameter grows by 2·g, a hole diameter shrinks by 2·g.
 *
 * Units: mm for sizes, µm for coating thickness.
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata, requireNonNegative, requirePositive } from './engineTrace';

export const COATING_GROWTH_SHARE = {
    none: 0,
    'anodise-ii': 0.5,
    'anodise-hard': 0.5,
    zinc: 1,
    nickel: 1,
    'electroless-nickel': 1,
} as const;
export type CoatingType = keyof typeof COATING_GROWTH_SHARE;

export interface CoatingSpec {
    readonly type: CoatingType;
    /** Nominal layer thickness (µm). */
    readonly thickness_um: number;
    /** ± tolerance on the layer thickness (µm). */
    readonly thicknessTol_um?: number;
}

export interface CoatingFitInput {
    readonly holeMin_mm: number;
    readonly holeMax_mm: number;
    readonly shaftMin_mm: number;
    readonly shaftMax_mm: number;
    readonly holeCoating: CoatingSpec;
    readonly shaftCoating: CoatingSpec;
}

export interface CoatingFitResult {
    /** Diameter change (µm): hole is negative, shaft positive. */
    readonly holeDiameterChange_um: number;
    readonly shaftDiameterChange_um: number;
    readonly holeAfterMin_mm: number;
    readonly holeAfterMax_mm: number;
    readonly shaftAfterMin_mm: number;
    readonly shaftAfterMax_mm: number;
    /** Clearance (+) / interference (−) before coating, µm. */
    readonly clearanceBeforeMin_um: number;
    readonly clearanceBeforeMax_um: number;
    readonly clearanceAfterMin_um: number;
    readonly clearanceAfterMax_um: number;
    /** Machine-to sizes so the coated part lands on the drawing limits. */
    readonly holeMachineMin_mm: number;
    readonly holeMachineMax_mm: number;
    readonly shaftMachineMin_mm: number;
    readonly shaftMachineMax_mm: number;
    readonly fitChanged: boolean;
}

function diameterChange(spec: CoatingSpec): { nom: number; lo: number; hi: number } {
    const share = COATING_GROWTH_SHARE[spec.type];
    if (share === undefined) throw new Error('Unknown coating type');
    requireNonNegative(spec.thickness_um, 'Coating thickness');
    const tol = spec.thicknessTol_um ?? 0;
    requireNonNegative(tol, 'Coating thickness tolerance');
    const t = spec.type === 'none' ? 0 : spec.thickness_um;
    const tl = spec.type === 'none' ? 0 : Math.max(0, t - tol);
    const th = spec.type === 'none' ? 0 : t + tol;
    return { nom: 2 * share * t, lo: 2 * share * tl, hi: 2 * share * th };
}

export function calculateCoatingFit(input: CoatingFitInput): { result: CoatingFitResult; metadata: EngineMetadata } {
    [input.holeMin_mm, input.holeMax_mm, input.shaftMin_mm, input.shaftMax_mm].forEach((v, i) =>
        requirePositive(v, ['Hole minimum', 'Hole maximum', 'Shaft minimum', 'Shaft maximum'][i]),
    );
    if (input.holeMax_mm < input.holeMin_mm) throw new Error('Hole maximum is below hole minimum');
    if (input.shaftMax_mm < input.shaftMin_mm) throw new Error('Shaft maximum is below shaft minimum');
    const warnings: string[] = ['Growth per surface is a rule of thumb (anodising ≈ half the layer, plating = full layer); confirm with the coater.'];
    const h = diameterChange(input.holeCoating);
    const s = diameterChange(input.shaftCoating);
    if ((input.holeCoating.type.startsWith('anodise') && input.holeCoating.thickness_um > 100) || (input.shaftCoating.type.startsWith('anodise') && input.shaftCoating.thickness_um > 100)) {
        warnings.push('Anodic layer thicker than 100 µm is unusual; growth share is uncertain.');
    }
    const um = 1000;
    const holeAfterMin = input.holeMin_mm - h.hi / um;
    const holeAfterMax = input.holeMax_mm - h.lo / um;
    const shaftAfterMin = input.shaftMin_mm + s.lo / um;
    const shaftAfterMax = input.shaftMax_mm + s.hi / um;
    const cbMin = (input.holeMin_mm - input.shaftMax_mm) * um;
    const cbMax = (input.holeMax_mm - input.shaftMin_mm) * um;
    const caMin = (holeAfterMin - shaftAfterMax) * um;
    const caMax = (holeAfterMax - shaftAfterMin) * um;
    const kind = (lo: number, hi: number) => (lo >= 0 ? 'clearance' : hi <= 0 ? 'interference' : 'transition');
    const fitChanged = kind(cbMin, cbMax) !== kind(caMin, caMax);
    if (fitChanged) warnings.push('Coating changes the fit type (clearance / transition / interference).');
    const result: CoatingFitResult = {
        holeDiameterChange_um: -h.nom,
        shaftDiameterChange_um: s.nom,
        holeAfterMin_mm: holeAfterMin,
        holeAfterMax_mm: holeAfterMax,
        shaftAfterMin_mm: shaftAfterMin,
        shaftAfterMax_mm: shaftAfterMax,
        clearanceBeforeMin_um: cbMin,
        clearanceBeforeMax_um: cbMax,
        clearanceAfterMin_um: caMin,
        clearanceAfterMax_um: caMax,
        holeMachineMin_mm: input.holeMin_mm + h.lo / um,
        holeMachineMax_mm: input.holeMax_mm + h.hi / um,
        shaftMachineMin_mm: input.shaftMin_mm - s.lo / um,
        shaftMachineMax_mm: input.shaftMax_mm - s.hi / um,
        fitChanged,
    };
    if (result.holeMachineMax_mm <= result.holeMachineMin_mm || result.shaftMachineMax_mm <= result.shaftMachineMin_mm) {
        warnings.push('Coating thickness tolerance uses up the whole size tolerance: the machine-to band is empty.');
    }
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'coating-allowance',
            engineVersion: '1.0.0',
            tier: 'Heuristic',
            standardReference: 'Rule of thumb: anodic growth ≈ 50 % of layer per surface (MIL-A-8625 guidance, type II and III); electroplated / electroless layers fully additive (ISO 2081 zinc, ISO 1456 nickel, ISO 4527 electroless nickel define layers, not growth)',
            methodologyCitation: 'Δd_shaft = +2·k·t, Δd_hole = −2·k·t, k = 0.5 anodising, 1.0 plating; thickness tolerance taken worst case',
            assumptions: ['Uniform layer on the whole cylindrical surface', 'No masking, no edge build-up'],
            input,
            result,
            warnings,
        }),
    };
}
