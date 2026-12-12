
import type { CalculatorSchemaV2 } from '@/types/calculator-schema-v2';
import { createValidatedValue } from '@/types/engineering';
import { BeltDriveBlueprint } from '@/components/visualizers/BeltDriveBlueprint';
import { BELT_DRIVE_TYPES, BELT_PROFILES, resolveBeltProfile, pitchDiameterFromTeeth, gold2_14mCatalogKw, timingOutsideDiameterMm, timingPldForProfile, type BeltDriveKind } from '@/data/mechanical/driveTypes';
import {
    openBeltPitchLengthMm,
    snapTimingBeltCatalog,
} from '@/components/visualizers/techframe-utils';
import { estimateBeltLinearDensityKgM, rateOpenBelt } from '@/lib/openDriveRating';
import { calculateBeltTensioning } from '@/lib/beltTensioning';

const beltDriveSchema: CalculatorSchemaV2 = {
    id: 'belt-drive',
    metadata: {
        title: 'Belt Drive Calculator',
        description: 'Calculate speeds, belt length, running tensions, and installation tension (strand force, span frequency, deflection test) for open belt drives.',
        category: 'mechanical',
        version: '1.0.0',
        author: 'AluCAD Engineering',
        lastUpdated: '2026-02-25',
        tags: ['belt', 'pulley', 'transmission', 'machine-elements'],
        verifiedStandards: ['ISO 5291', 'ISO 13050', 'Megadyne MEGASYNC / MEGAPOWER']
    },

    inputs: [
        {
            key: 'rpm1',
            label: 'Driver Speed (n1)',
            unit: 'RPM' as any,
            defaultValue: 1450,
            description: 'Rotational speed of the driving pulley.',
            validation: { required: true, min: 1 }
        },
        {
            key: 'd1',
            label: 'Driver Diameter (d1)',
            unit: 'mm',
            defaultValue: 100,
            description: 'Pitch diameter of the driving pulley.',
            validation: { required: true, min: 10 }
        },
        {
            key: 'd2',
            label: 'Driven Diameter (d2)',
            unit: 'mm',
            defaultValue: 250,
            description: 'Pitch diameter of the driven pulley.',
            validation: { required: true, min: 10 }
        },
        {
            key: 'z1',
            label: 'Driver Teeth (z1)',
            unit: '-',
            defaultValue: 30,
            description: 'Number of teeth on the driving pulley (timing belts).',
            validation: { required: true, min: 10 },
            group: 'geometry'
        },
        {
            key: 'z2',
            label: 'Driven Teeth (z2)',
            unit: '-',
            defaultValue: 60,
            description: 'Number of teeth on the driven pulley (timing belts).',
            validation: { required: true, min: 10 },
            group: 'geometry'
        },
        {
            key: 'centerDist',
            label: 'Center Distance (C)',
            unit: 'mm',
            defaultValue: 500,
            description: 'Distance between the centers of the two pulleys.',
            validation: { required: true, min: 100 }
        },
        {
            key: 'power',
            label: 'Power to Transmit (P)',
            unit: 'kW',
            defaultValue: 5,
            description: 'Design power for the transmission.',
            validation: { required: true, min: 0.1 }
        },
        {
            key: 'serviceFactor',
            label: 'Service Factor (Ks)',
            unit: '-',
            defaultValue: 1.25,
            description: 'Application factor for shock, duty cycle, and start frequency.',
            validation: { required: true, min: 1, max: 3, step: 0.05 },
            group: 'load'
        },
        {
            key: 'beltType',
            label: 'Belt Type',
            unit: '-',
            defaultValue: 'classical-v',
            options: [
                { label: BELT_DRIVE_TYPES.flat.label, value: 'flat' },
                { label: BELT_DRIVE_TYPES['classical-v'].label, value: 'classical-v' },
                { label: BELT_DRIVE_TYPES['narrow-v'].label, value: 'narrow-v' },
                { label: BELT_DRIVE_TYPES['cogged-v'].label, value: 'cogged-v' },
                { label: BELT_DRIVE_TYPES['poly-v'].label, value: 'poly-v' },
                { label: BELT_DRIVE_TYPES.timing.label, value: 'timing' }
            ],
            description: 'Select belt family; this changes slip model, velocity limit, and pretension estimate.',
            validation: { required: true }
        },
        {
            key: 'beltProfile',
            label: 'Belt Section / Profile',
            unit: '-',
            defaultValue: 'a',
            options: BELT_PROFILES.map((profile) => ({ label: profile.label, value: profile.id })),
            description: 'Production profile used for min pulley, speed, and required belt/rib count checks.',
            validation: { required: true },
            group: 'selection'
        },
        {
            key: 'friction',
            label: 'Friction Coefficient (μ)',
            unit: '-',
            defaultValue: 0.3,
            description: 'Friction between belt and pulley. Ignored for timing belts.',
            validation: { required: true, min: 0.1, max: 0.8 }
        },
        {
            key: 'beltCount',
            label: 'Installed Belts / Ribs',
            unit: '-',
            defaultValue: 0,
            description: 'Number of belts or ribs actually fitted. 0 = use the required number.',
            validation: { required: false, min: 0, step: 1 },
            group: 'tensioning'
        },
        {
            key: 'beltWidth',
            label: 'Timing Belt Width',
            unit: 'mm',
            defaultValue: 0,
            description: 'Width of the fitted belt. 0 = required multiple of the profile reference width.',
            validation: { required: false, min: 0 },
            group: 'tensioning'
        },
        {
            key: 'beltMass',
            label: 'Belt Mass Override',
            unit: 'g/m' as any,
            defaultValue: 0,
            description: 'g/m per V-belt or rib; per mm of width for timing belts. 0 = built-in catalogue value.',
            validation: { required: false, min: 0 },
            group: 'tensioning'
        },
        {
            key: 'measuredHz',
            label: 'Measured Frequency',
            unit: 'Hz' as any,
            defaultValue: 0,
            description: 'Span frequency read with a tension meter or phone app, drive stopped. 0 = not measured.',
            validation: { required: false, min: 0 },
            group: 'tensioning'
        }
    ],

    outputs: [
        {
            key: 'rpm2',
            label: 'Driven Speed (n2)',
            unit: 'RPM' as any,
            formulaLatex: 'n_2 = n_1 \\cdot \\frac{d_1}{d_2}',
            description: 'Rotational speed of the driven pulley.',
            precision: 0
        },
        {
            key: 'designPower',
            label: 'Design Power (Pd)',
            unit: 'kW',
            formulaLatex: 'P_d = P \\cdot K_s',
            description: 'Power after service factor.',
            precision: 2
        },
        {
            key: 'beltVelocity',
            label: 'Belt Velocity (v)',
            unit: 'm/s' as any,
            formulaLatex: 'v = \\frac{\\pi \\cdot d_1 \\cdot n_1}{60000}',
            description: 'Linear speed of the belt.',
            precision: 2
        },
        {
            key: 'beltLength',
            label: 'Catalog Belt Length (L)',
            unit: 'mm',
            formulaLatex: 'L = z_{belt} \\cdot p',
            description: 'Standard pitch length from integer belt tooth count (timing) or ISO 5291 geometry (friction belts).',
            precision: 1
        },
        {
            key: 'beltTeeth',
            label: 'Belt Teeth (z)',
            unit: '-',
            formulaLatex: 'z_{belt} = round(L_{theoretical} / p)',
            description: 'Integer tooth count — physical belts cannot have fractional teeth (ISO 13050).',
            precision: 0,
        },
        {
            key: 'catalogLength',
            label: 'Theoretical Length (Lth)',
            unit: 'mm',
            formulaLatex: 'L_{th} = 2C + \\frac{\\pi}{2}(d_1+d_2) + \\frac{(d_2-d_1)^2}{4C}',
            description: 'Continuous geometry length before integer tooth snap.',
            precision: 1,
        },
        {
            key: 'centerDistActual',
            label: 'Actual Center Distance (C)',
            unit: 'mm',
            formulaLatex: 'C_{actual} \\leftarrow L = z_{belt} \\cdot p',
            description: 'Back-solved shaft center distance for the standard integer-tooth belt length.',
            precision: 2,
        },
        {
            key: 'od1',
            label: 'Driver Outside Ø (Do1)',
            unit: 'mm',
            formulaLatex: 'D_o = d_p - 2a \\; (PLD)',
            description: 'Hobbing outside diameter: pitch diameter minus profile PLD (2a).',
            precision: 2,
        },
        {
            key: 'od2',
            label: 'Driven Outside Ø (Do2)',
            unit: 'mm',
            formulaLatex: 'D_o = d_p - 2a \\; (PLD)',
            description: 'Hobbing outside diameter for driven pulley.',
            precision: 2,
        },
        {
            key: 'arcOfContact',
            label: 'Arc of Contact (θ)',
            unit: 'deg' as any,
            formulaLatex: '\\theta = 180 - 2\\arcsin\\left(\\frac{d_2-d_1}{2C}\\right)',
            description: 'Wrap angle around the smaller pulley.',
            precision: 1
        },
        {
            key: 'tensionRatio',
            label: 'Tension Ratio (T1/T2)',
            unit: '-',
            formulaLatex: '\\frac{T_1}{T_2} = e^{\\mu \\theta / \\sin\\beta}',
            description: 'Friction-belt tension ratio. Timing belts report 0 because tooth engagement is the governing model.',
            precision: 2
        },
        {
            key: 'effectiveTension',
            label: 'Effective Tension (Te)',
            unit: 'N',
            formulaLatex: 'T_e = \\frac{P_d \\cdot 1000}{v}',
            description: 'Tight-minus-slack tension required to transmit design power.',
            precision: 1
        },
        {
            key: 'T2',
            label: 'Slack Side Tension (T2)',
            unit: 'N',
            formulaLatex: 'T_2 = \\frac{P \\cdot 1000}{v(T_1/T_2 - 1)}',
            description: 'Slack-side belt tension for the given power.',
            precision: 1
        },
        {
            key: 'T1',
            label: 'Tight Side Tension (T1)',
            unit: 'N',
            formulaLatex: 'T_1 = (T_1/T_2) \\cdot T_2',
            description: 'Tight-side belt tension for the given power.',
            precision: 1
        },
        {
            key: 'speedUtilization',
            label: 'Speed Limit Usage',
            unit: '%' as any,
            formulaLatex: '\\eta_v = v / v_{limit}',
            description: 'Belt speed as percentage of the selected belt family guideline limit.',
            precision: 0
        },
        {
            key: 'profileCapacity',
            label: 'Profile Capacity',
            unit: 'kW',
            formulaLatex: 'P_{cap} = P_{nom} C_v C_\\theta',
            description: 'Estimated capacity per belt/rib/base-width from selected profile and geometry corrections.',
            precision: 2
        },
        {
            key: 'requiredElements',
            label: 'Required Belts / Ribs',
            unit: '-',
            formulaLatex: 'N = ceil(P_d / P_{cap})',
            description: 'Preliminary number of belts, ribs, or base belt widths needed.',
            precision: 0
        },
        {
            key: 'minPulleyUsage',
            label: 'Min Pulley Usage',
            unit: '%' as any,
            formulaLatex: 'D_{min,actual}/D_{min,profile}',
            description: 'Small pulley diameter versus the selected profile minimum.',
            precision: 0
        },
        {
            key: 'Tc',
            label: 'Centrifugal Tension (Tc)',
            unit: 'N',
            formulaLatex: 'T_c = \\mu v^2',
            description: 'Belt mass-velocity tension subtracted from Euler available tension.',
            precision: 1
        },
        {
            key: 'shaftLoad',
            label: 'Shaft Load (Fs)',
            unit: 'N',
            formulaLatex: 'F_s = \\sqrt{T_1^2 + T_2^2 - 2 T_1 T_2 \\cos\\theta}',
            description: 'Resultant radial load on each shaft from belt tensions.',
            precision: 0
        },
        {
            key: 'flexHz',
            label: 'Flex Frequency',
            unit: 'Hz' as any,
            formulaLatex: 'f = 2v / L',
            description: 'Belt flex cycles per second (two pulleys). High values drive heat and fatigue.',
            precision: 1
        },
        {
            key: 'teethInMesh',
            label: 'Teeth in Mesh',
            unit: '-',
            formulaLatex: 'z_m = z_1 \\theta / 2\\pi',
            description: 'Timing: number of teeth in wrap on the small pulley. Target ≥ 6.',
            precision: 1
        },
        {
            key: 'tensionF0New',
            label: 'Strand Force, New Belt',
            unit: 'N',
            formulaLatex: 'F_{new} = 1.3 \\cdot F_0',
            description: 'Static strand force per belt to set when fitting a new belt. Timing belts use the same value as F0.',
            precision: 0
        },
        {
            key: 'tensionF0',
            label: 'Strand Force, Run-in Belt (F0)',
            unit: 'N',
            formulaLatex: 'F_0 = \\frac{T_e}{2z} \\cdot \\frac{r+1}{r-1} + m v^2',
            description: 'Required static strand force per belt after running in.',
            precision: 0
        },
        {
            key: 'tensionHzNew',
            label: 'Frequency, New Belt',
            unit: 'Hz' as any,
            formulaLatex: 'f = \\frac{1}{2 L_s}\\sqrt{F/m}',
            description: 'Target span frequency for a new belt, measured with the drive stopped.',
            precision: 1
        },
        {
            key: 'tensionHz',
            label: 'Frequency, Run-in Belt',
            unit: 'Hz' as any,
            formulaLatex: 'f = \\frac{1}{2 L_s}\\sqrt{F_0/m}',
            description: 'Target span frequency when re-tensioning a run-in belt.',
            precision: 1
        },
        {
            key: 'tensionHzMin',
            label: 'Frequency, Lower Limit',
            unit: 'Hz' as any,
            formulaLatex: 'f_{min}',
            description: 'Below this the belt is under-tensioned.',
            precision: 1
        },
        {
            key: 'tensionHzMax',
            label: 'Frequency, Upper Limit',
            unit: 'Hz' as any,
            formulaLatex: 'f_{max}',
            description: 'Above this the belt and bearings are overloaded.',
            precision: 1
        },
        {
            key: 'spanLength',
            label: 'Free Span Length (Ls)',
            unit: 'mm',
            formulaLatex: 'L_s = \\sqrt{C^2 - ((d_2-d_1)/2)^2}',
            description: 'Straight belt length between the pulley contact points.',
            precision: 1
        },
        {
            key: 'deflection',
            label: 'Test Deflection',
            unit: 'mm',
            formulaLatex: '\\delta = L_s / 64',
            description: 'Push the belt by this amount at mid-span.',
            precision: 1
        },
        {
            key: 'deflectionForceNew',
            label: 'Deflection Force, New Belt',
            unit: 'N',
            formulaLatex: 'P = F_{new} / 16',
            description: 'Force at mid-span that gives the test deflection on a new belt.',
            precision: 1
        },
        {
            key: 'deflectionForce',
            label: 'Deflection Force, Run-in Belt',
            unit: 'N',
            formulaLatex: 'P = F_0 / 16',
            description: 'Force at mid-span that gives the test deflection on a run-in belt.',
            precision: 1
        },
        {
            key: 'staticShaftLoad',
            label: 'Static Shaft Load',
            unit: 'N',
            formulaLatex: 'F_s = 2 z F_{new} \\sin(\\theta/2)',
            description: 'Radial load on each shaft at standstill after installation, all belts.',
            precision: 0
        },
        {
            key: 'tensionMass',
            label: 'Mass per Belt',
            unit: 'kg/m' as any,
            formulaLatex: 'm',
            description: 'Mass per metre of one complete belt used for the frequency target.',
            precision: 3
        },
        {
            key: 'measuredForce',
            label: 'Measured Strand Force',
            unit: 'N',
            formulaLatex: 'F = 4 m L_s^2 f^2',
            description: 'Strand force calculated from the measured frequency.',
            precision: 0
        }
    ],

    calculationEngine: (inputs) => {
        const n1 = Number(inputs.rpm1.value);
        const C_target = Number(inputs.centerDist.value);
        const P_kw = Number(inputs.power.value);
        const Ks = Number(inputs.serviceFactor?.value ?? 1.25);
        const mu = Number(inputs.friction.value);
        const type = (inputs.beltType.value as BeltDriveKind) || 'classical-v';
        const belt = BELT_DRIVE_TYPES[type] ?? BELT_DRIVE_TYPES['classical-v'];
        const profile = resolveBeltProfile(String(inputs.beltProfile?.value ?? 'a'), type);
        const pitchMm = profile.pitchMm;
        const isTiming = belt.positiveDrive && pitchMm != null && pitchMm > 0;
        const z1 = Math.round(Number(inputs.z1?.value ?? 30));
        const z2 = Math.round(Number(inputs.z2?.value ?? 60));
        const d1 = isTiming ? pitchDiameterFromTeeth(pitchMm!, z1) : Number(inputs.d1.value);
        const d2 = isTiming ? pitchDiameterFromTeeth(pitchMm!, z2) : Number(inputs.d2.value);
        const pld = isTiming ? timingPldForProfile(profile) : 0;
        const od1 = isTiming ? timingOutsideDiameterMm(pitchMm!, z1, pld) : 0;
        const od2 = isTiming ? timingOutsideDiameterMm(pitchMm!, z2, pld) : 0;
        const designPower = P_kw * Ks;

        // Driven RPM
        const n2 = n1 * (d1 / d2);

        // Belt Velocity (m/s)
        const v = (Math.PI * d1 * n1) / 60000;

        const dSmall = Math.min(d1, d2);
        const dLarge = Math.max(d1, d2);

        let C = C_target;
        let L = openBeltPitchLengthMm(dSmall, dLarge, C);
        let beltTeeth = 0;
        let L_theoretical = L;
        let C_actual = C_target;

        if (isTiming) {
            const snap = snapTimingBeltCatalog(dSmall, dLarge, C_target, pitchMm!);
            beltTeeth = snap.beltTeeth;
            L_theoretical = snap.L_theoretical;
            L = snap.L_standard;
            C_actual = snap.C_actual;
            C = C_actual;
        }

        // Arc of Contact (smaller pulley) — uses snapped C for timing
        const wrapArg = Math.abs(d2 - d1) / (2 * Math.max(C, 1e-9));
        const theta_rad = Math.PI - 2 * Math.asin(Math.max(-1, Math.min(1, wrapArg)));
        const theta_deg = theta_rad * (180 / Math.PI);

        // Tension Ratio
        let ratio = 0;
        if (belt.positiveDrive) {
            ratio = 0;
        } else if (belt.grooveHalfAngleDeg != null) {
            const beta = belt.grooveHalfAngleDeg * (Math.PI / 180);
            ratio = Math.exp((mu * theta_rad) / Math.sin(beta));
        } else {
            ratio = Math.exp(mu * theta_rad);
        }
        const effectiveTension = v > 0 ? (designPower * 1000) / v : 0;

        const warnings: { field: string; message: string; messageTr?: string; severity: 'info' | 'warning' | 'critical' }[] = [];
        if (d1 <= 0 || d2 <= 0) {
            warnings.push({ field: 'd1', message: 'Pulley diameters must be positive.', messageTr: 'Kasnak çapları pozitif olmalı.', severity: 'critical' });
        }
        if (n1 <= 0) {
            warnings.push({ field: 'rpm1', message: 'Input speed must be positive.', messageTr: 'Giriş devri pozitif olmalı.', severity: 'critical' });
        }
        if (Math.min(d1, d2) > 0 && Math.max(d1, d2) / Math.min(d1, d2) > 8) {
            warnings.push({ field: 'd2', message: `Ratio ${(Math.max(d1, d2) / Math.min(d1, d2)).toFixed(1)}:1 exceeds practical 8:1 limit.`, messageTr: `Oran ${(Math.max(d1, d2) / Math.min(d1, d2)).toFixed(1)}:1, pratik 8:1 sınırını aşıyor.`, severity: 'warning' });
        }
        if (C_target < dLarge / 2) {
            warnings.push({ field: 'centerDist', message: `Center distance ${C_target} mm < large pulley radius ${(dLarge / 2).toFixed(0)} mm — physically impossible.`, messageTr: `Eksen mesafesi ${C_target} mm, büyük kasnak yarıçapından (${(dLarge / 2).toFixed(0)} mm) küçük — fiziksel olarak imkânsız.`, severity: 'critical' });
        }
        if (isTiming && (z1 < 12 || z2 < 12)) {
            warnings.push({ field: z1 < 12 ? 'z1' : 'z2', message: `Timing pulley z=${Math.min(z1, z2)} < 12 teeth may cause excessive chordal action.`, messageTr: `Triger kasnağı z=${Math.min(z1, z2)} < 12 diş: çokgen etkisi titreşim yapabilir.`, severity: 'warning' });
        }
        if (v <= 0) {
            warnings.push({ field: 'beltVelocity', message: 'Belt velocity is zero — check diameters and RPM.', messageTr: 'Kayış hızı sıfır — çapları ve devri kontrol edin.', severity: 'critical' });
        }
        if (isTiming && Math.abs(C_actual - C_target) > 0.5) {
            warnings.push({
                field: 'centerDist',
                message: `Integer belt teeth (${beltTeeth}) snaps center distance to ${C_actual.toFixed(1)} mm (target ${C_target.toFixed(0)} mm).`, messageTr: `Tam sayı kayış dişi (${beltTeeth}) eksen mesafesini ${C_actual.toFixed(1)} mm yapar (hedef ${C_target.toFixed(0)} mm).`,
                severity: 'info',
            });
        }
        if (theta_deg < 120) {
            warnings.push({ field: 'arcOfContact', message: `Wrap angle ${theta_deg.toFixed(1)} deg < 120 deg. Increase center distance or pulley sizes.`, messageTr: `Sarım açısı ${theta_deg.toFixed(1)}° < 120°. Eksen mesafesini veya kasnak çaplarını artırın.`, severity: 'warning' });
        }

        // Geometric physical interference & impossible span diagnostics
        const minC_contact = (od1 > 0 && od2 > 0) ? (od1 + od2) / 2 : (d1 + d2) / 2;
        if (C <= minC_contact) {
            warnings.push({
                field: 'centerDist',
                message: `Impossible geometry: the centre distance (C=${C.toFixed(1)} mm) is smaller than half the sum of the pulley outside diameters (min ${minC_contact.toFixed(1)} mm). The pulleys collide.`,
                messageTr: `İmkânsız ölçü: eksen mesafesi (C=${C.toFixed(1)} mm), kasnak dış çaplarının yarı toplamından küçük (en az ${minC_contact.toFixed(1)} mm). Kasnaklar çarpışır.`,
                severity: 'critical',
            });
        } else if (C < minC_contact + 10) {
            warnings.push({
                field: 'centerDist',
                message: 'Clearance between the pulley rims is very small (< 10 mm). Risk of contact from vibration or while fitting the belt.',
                messageTr: 'Kasnak kenarları arası boşluk çok dar (< 10 mm). Titreşimde veya kayış takılırken temas riski.',
                severity: 'warning',
            });
        }

        if (Math.abs(d2 - d1) / (2 * Math.max(C, 1e-6)) >= 1.0) {
            warnings.push({
                field: 'centerDist',
                message: `Impossible geometry: the pulley diameter difference (|d2 − d1|=${Math.abs(d2 - d1).toFixed(1)} mm) exceeds 2C. An open belt cannot wrap these pulleys.`,
                messageTr: `İmkânsız ölçü: kasnak çap farkı (|d2 − d1|=${Math.abs(d2 - d1).toFixed(1)} mm) 2C'yi aşıyor. Açık kayış bu kasnakları saramaz.`,
                severity: 'critical',
            });
        }
        if (v > belt.velocityLimit) {
            warnings.push({ field: 'beltVelocity', message: `${belt.label} speed ${v.toFixed(1)} m/s exceeds ${belt.velocityLimit} m/s guideline.`, messageTr: `${belt.label}: hız ${v.toFixed(1)} m/s, ${belt.velocityLimit} m/s öneri sınırını aşıyor.`, severity: 'warning' });
        }
        if (belt.positiveDrive && profile.pitchMm) {
            warnings.push({ field: 'beltType', message: 'Timing belt: verify catalog length (Lp) and tooth count against manufacturer table.', messageTr: 'Triger kayışı: katalog boyunu (Lp) ve diş sayısını üretici tablosuyla doğrulayın.', severity: 'info' });
        }

        const beltRating = rateOpenBelt({
            d1,
            d2,
            C,
            n1,
            designPowerKW: designPower,
            wrapRad: theta_rad,
            tensionRatio: ratio,
            positiveDrive: belt.positiveDrive,
            pretensionFactor: belt.pretensionFactor,
            linearDensityKgM: estimateBeltLinearDensityKgM(profile.topWidthMm, profile.heightMm),
            beltLengthMm: L,
            z1: isTiming ? z1 : undefined,
        });
        const T1 = beltRating.T1;
        const T2 = beltRating.T2;
        if (beltRating.flexHz > 30) {
            warnings.push({
                field: 'beltVelocity',
                message: `Belt flex frequency ${beltRating.flexHz.toFixed(0)} Hz is high — heat and cord fatigue risk. Lengthen the belt or slow the drive.`, messageTr: `Kayış bükülme frekansı ${beltRating.flexHz.toFixed(0)} Hz yüksek — ısınma ve kord yorulması riski. Kayışı uzatın veya hızı düşürün.`,
                severity: 'warning',
            });
        }
        if (belt.positiveDrive && beltRating.teethInMesh > 0 && beltRating.teethInMesh < 6) {
            warnings.push({
                field: 'z1',
                message: `Only ${beltRating.teethInMesh.toFixed(1)} timing teeth in mesh (target ≥ 6). Increase wrap or driver teeth.`, messageTr: `Kavramada yalnız ${beltRating.teethInMesh.toFixed(1)} diş var (hedef ≥ 6). Sarımı veya tahrik kasnağının diş sayısını artırın.`,
                severity: 'warning',
            });
        }
        if (beltRating.centrifugalShare > 0.25) {
            warnings.push({
                field: 'beltVelocity',
                message: `Centrifugal tension is ${(beltRating.centrifugalShare * 100).toFixed(0)}% of tight-side tension. Reduce speed or belt mass.`, messageTr: `Merkezkaç gerilmesi sıkı taraf geriliminin %${(beltRating.centrifugalShare * 100).toFixed(0)}'i. Hızı veya kayış kütlesini azaltın.`,
                severity: 'warning',
            });
        }
        const speedLimit = Math.min(belt.velocityLimit, profile.maxSpeedMs);
        const speedUtilization = speedLimit > 0 ? (v / speedLimit) * 100 : 0;
        const wrapCorrection = Math.max(0.55, Math.min(1.05, theta_deg / 180));
        const speedCorrection = Math.max(0.35, Math.min(1.45, Math.pow(Math.max(v, 0.1) / 10, 0.35)));

        let profileCapacity = profile.nominalKwAt10Ms * wrapCorrection * speedCorrection;
        if (isTiming) {
            const zDriver = z1;
            if (profile.catalogRating === 'gold2-14m') {
                const catalogKw = gold2_14mCatalogKw(n1, zDriver);
                if (catalogKw != null) {
                    const widthScale = (profile.referenceWidthMm ?? 40) / 40;
                    profileCapacity = catalogKw * widthScale;
                }
            }
        }

        const requiredElements = profileCapacity > 0 ? Math.max(1, Math.ceil(designPower / profileCapacity)) : 0;
        const minSmallPulley = Math.min(d1, d2);
        const minPulleyUsage = (minSmallPulley / profile.minSmallPulleyMm) * 100;

        if (profile.minTeeth != null && profile.pitchMm) {
            const zSmall = Math.min(z1, z2);
            if (zSmall < profile.minTeeth) {
                warnings.push({
                    field: isTiming ? 'z1' : 'd1',
                    message: `Small pulley z=${zSmall} teeth (d=${minSmallPulley.toFixed(1)} mm) below ${profile.label} minimum z=${profile.minTeeth} (pitch dia. ${profile.minSmallPulleyMm.toFixed(1)} mm).`, messageTr: `Küçük kasnak z=${zSmall} diş (d=${minSmallPulley.toFixed(1)} mm), ${profile.label} için en az z=${profile.minTeeth} (hatve çapı ${profile.minSmallPulleyMm.toFixed(1)} mm) değerinin altında.`,
                    severity: 'critical',
                });
            }
        } else if (minSmallPulley < profile.minSmallPulleyMm) {
            warnings.push({ field: 'd1', message: `Small pulley ${minSmallPulley.toFixed(0)} mm is below ${profile.label} minimum ${profile.minSmallPulleyMm.toFixed(0)} mm.`, messageTr: `Küçük kasnak ${minSmallPulley.toFixed(0)} mm, ${profile.label} için en küçük ${profile.minSmallPulleyMm.toFixed(0)} mm değerinin altında.`, severity: 'critical' });
        }
        if (requiredElements > 6 && !belt.positiveDrive) {
            warnings.push({ field: 'power', message: `${requiredElements} ${profile.elementLabel}s required; select larger profile or increase pulley diameter.`, messageTr: `${requiredElements} adet kayış/kanal gerekiyor; daha büyük profil seçin veya kasnak çapını artırın.`, severity: 'warning' });
        }
        if (belt.positiveDrive && requiredElements > 1) {
            warnings.push({
                field: 'power',
                message: `Design power ${designPower.toFixed(2)} kW exceeds ${profile.referenceWidthMm ?? 40} mm catalog rating (${profileCapacity.toFixed(2)} kW at n1=${n1} rpm). Increase belt width or driver teeth.`, messageTr: `Tasarım gücü ${designPower.toFixed(2)} kW, ${profile.referenceWidthMm ?? 40} mm genişliğin katalog değerini (n1=${n1} d/dk'da ${profileCapacity.toFixed(2)} kW) aşıyor. Kayış genişliğini veya tahrik kasnağının diş sayısını artırın.`,
                severity: 'warning',
            });
        }

        // Installation tension
        const installedElements = Number(inputs.beltCount?.value ?? 0) > 0
            ? Math.round(Number(inputs.beltCount.value))
            : requiredElements;
        const massOverride = Number(inputs.beltMass?.value ?? 0) / 1000;
        const beltWidthMm = Number(inputs.beltWidth?.value ?? 0) > 0
            ? Number(inputs.beltWidth.value)
            : (profile.referenceWidthMm ?? 0) * requiredElements;
        const tensioning = calculateBeltTensioning({
            family: type,
            profileId: profile.id,
            d1,
            d2,
            C,
            Te: effectiveTension,
            v,
            wrapRad: theta_rad,
            eulerRatio: ratio,
            elements: installedElements,
            widthMm: beltWidthMm,
            massOverrideKgM: massOverride,
            measuredHz: Number(inputs.measuredHz?.value ?? 0),
        });
        if (tensioning.valid && !isTiming && installedElements < requiredElements) {
            warnings.push({ field: 'beltCount', message: `${installedElements} installed, but ${requiredElements} ${profile.elementLabel}(s) are required for the design power.`, messageTr: `${installedElements} adet takılı, ancak tasarım gücü için ${requiredElements} adet gerekli.`, severity: 'warning' });
        }
        if (tensioning.valid && !tensioning.massIsCatalogue) {
            warnings.push({ field: 'beltMass', message: `Belt mass for ${profile.label} is an estimate. Enter the manufacturer value before using the frequency target.`, messageTr: `${profile.label} için kayış kütlesi tahmini. Frekans hedefini kullanmadan önce üretici değerini girin.`, severity: 'warning' });
        }
        if (tensioning.verdict === 'low') {
            warnings.push({ field: 'measuredHz', message: `Belt too slack: ${tensioning.measuredForce.toFixed(0)} N measured, at least ${tensioning.Fmin.toFixed(0)} N needed. Slip or tooth jump risk.`, messageTr: `Kayış gevşek: ölçülen ${tensioning.measuredForce.toFixed(0)} N, en az ${tensioning.Fmin.toFixed(0)} N gerekli. Kayma veya diş atlama riski.`, severity: 'critical' });
        } else if (tensioning.verdict === 'high') {
            warnings.push({ field: 'measuredHz', message: `Belt too tight: ${tensioning.measuredForce.toFixed(0)} N measured, limit ${tensioning.Fmax.toFixed(0)} N. Bearings and belt are overloaded.`, messageTr: `Kayış fazla gergin: ölçülen ${tensioning.measuredForce.toFixed(0)} N, sınır ${tensioning.Fmax.toFixed(0)} N. Rulmanlar ve kayış aşırı yüklenir.`, severity: 'critical' });
        }

        return {
            outputs: {
                rpm2: createValidatedValue(n2, 'RPM' as any, 'derived'),
                designPower: createValidatedValue(designPower, 'kW', 'derived'),
                beltVelocity: createValidatedValue(v, 'm/s' as any, 'derived'),
                beltLength: createValidatedValue(L, 'mm', 'derived'),
                ...(belt.positiveDrive && pitchMm != null && pitchMm > 0
                    ? {
                        beltTeeth: createValidatedValue(beltTeeth, '-', 'derived'),
                        catalogLength: createValidatedValue(L_theoretical, 'mm', 'derived'),
                        centerDistActual: createValidatedValue(C_actual, 'mm', 'derived'),
                        od1: createValidatedValue(od1, 'mm', 'derived'),
                        od2: createValidatedValue(od2, 'mm', 'derived'),
                    }
                    : {}),
                arcOfContact: createValidatedValue(theta_deg, 'deg' as any, 'derived'),
                tensionRatio: createValidatedValue(ratio, '-', 'derived'),
                effectiveTension: createValidatedValue(effectiveTension, 'N', 'derived'),
                T2: createValidatedValue(T2, 'N', 'derived'),
                T1: createValidatedValue(T1, 'N', 'derived'),
                speedUtilization: createValidatedValue(speedUtilization, '%' as any, 'derived'),
                profileCapacity: createValidatedValue(profileCapacity, 'kW', 'derived'),
                requiredElements: createValidatedValue(requiredElements, '-', 'derived'),
                minPulleyUsage: createValidatedValue(minPulleyUsage, '%' as any, 'derived'),
                Tc: createValidatedValue(beltRating.Tc, 'N', 'derived'),
                shaftLoad: createValidatedValue(beltRating.shaftLoadN, 'N', 'derived'),
                flexHz: createValidatedValue(beltRating.flexHz, 'Hz' as any, 'derived'),
                teethInMesh: createValidatedValue(beltRating.teethInMesh, '-', 'derived'),
                ...(tensioning.valid
                    ? {
                        tensionF0New: createValidatedValue(tensioning.F0New, 'N', 'derived'),
                        tensionF0: createValidatedValue(tensioning.F0, 'N', 'derived'),
                        tensionHzNew: createValidatedValue(tensioning.f0New, 'Hz' as any, 'derived'),
                        tensionHz: createValidatedValue(tensioning.f0, 'Hz' as any, 'derived'),
                        tensionHzMin: createValidatedValue(tensioning.fMin, 'Hz' as any, 'derived'),
                        tensionHzMax: createValidatedValue(tensioning.fMax, 'Hz' as any, 'derived'),
                        spanLength: createValidatedValue(tensioning.spanMm, 'mm', 'derived'),
                        deflection: createValidatedValue(tensioning.deflectionMm, 'mm', 'derived'),
                        deflectionForceNew: createValidatedValue(tensioning.deflectionForceNew, 'N', 'derived'),
                        deflectionForce: createValidatedValue(tensioning.deflectionForce, 'N', 'derived'),
                        staticShaftLoad: createValidatedValue(tensioning.shaftLoadStatic, 'N', 'derived'),
                        tensionMass: createValidatedValue(tensioning.massKgM, 'kg/m' as any, 'derived'),
                    }
                    : {}),
                ...(tensioning.verdict !== 'not-measured'
                    ? { measuredForce: createValidatedValue(tensioning.measuredForce, 'N', 'derived') }
                    : {}),
            },
            verified: true,
            warnings,
            timestamp: Date.now()
        };
    },

    documentation: {
        assumptions: [
            { id: 'thin-belt', text: 'Belt thickness is much smaller than pulley diameter.', impact: 'low' },
            { id: 'quasi-static', text: 'Centrifugal tension Tc = μ v² is subtracted from Euler available tension (ISO 1081).', impact: 'low' },
            { id: 'install-tension', text: 'Installation tension: design tension ratio capped at 5:1 (V) or 4:1 (ribbed) at 180° wrap; timing belts keep 10–30 % of Te on the slack side. New friction belts are set 1.3 times higher, then checked after running in.', impact: 'high' },
            { id: 'taut-string', text: 'Frequency and deflection targets treat the span as a taut string. Belt stiffness is neglected, so short spans read higher than calculated.', impact: 'medium' },
            { id: 'belt-mass', text: 'Belt mass per metre: Gates 508C constants. Other makes can differ by 10–30 %; enter the manufacturer value for an exact frequency.', impact: 'medium' },
            { id: 'catalog-rating', text: 'Final belt section, tooth pitch, and number of ribs must be selected from manufacturer/standard rating tables.', impact: 'high' }
        ],
        standards: [
            { code: 'ISO 5291', title: 'V-belt drives — Grooved pulleys' },
            { code: 'ISO 13050', title: 'Metric synchronous belt drives — Pulleys and belts' },
        ],
        formulaLatex: 'L = 2C + \\frac{\\pi}{2}(d_1+d_2) + \\frac{(d_2-d_1)^2}{4C}'
    },

    tier: 'free',
    visualization: {
        type: 'svg-parametric',
        aspectRatio: 1.6,
        render: (result, inputs) => {
            const beltType = String(inputs.beltType?.value ?? inputs.beltType ?? 'classical-v') as BeltDriveKind;
            const profile = resolveBeltProfile(String(inputs.beltProfile?.value ?? 'a'), beltType);
            const timing = beltType === 'timing' && profile.pitchMm != null && profile.pitchMm > 0;
            const z1 = Math.round(Number(inputs.z1?.value ?? inputs.z1 ?? 30));
            const z2 = Math.round(Number(inputs.z2?.value ?? inputs.z2 ?? 60));
            const d1 = timing
                ? pitchDiameterFromTeeth(profile.pitchMm!, z1)
                : Number(inputs.d1?.value ?? inputs.d1 ?? 100);
            const d2 = timing
                ? pitchDiameterFromTeeth(profile.pitchMm!, z2)
                : Number(inputs.d2?.value ?? inputs.d2 ?? 250);
            const od1 = timing ? timingOutsideDiameterMm(profile.pitchMm!, z1, timingPldForProfile(profile)) : undefined;
            const od2 = timing ? timingOutsideDiameterMm(profile.pitchMm!, z2, timingPldForProfile(profile)) : undefined;
            const C_target = Number(inputs.centerDist?.value ?? inputs.centerDist ?? 500);
            const C_actual = timing ? (result.outputs.centerDistActual?.value as number) : undefined;
            return (
                <BeltDriveBlueprint
                    d1={d1}
                    d2={d2}
                    od1={od1}
                    od2={od2}
                    z1={timing ? z1 : undefined}
                    z2={timing ? z2 : undefined}
                    centerDist={timing && C_actual != null ? C_actual : C_target}
                    centerDistTarget={timing ? C_target : undefined}
                    beltType={beltType}
                    rpm1={Number(inputs.rpm1?.value ?? inputs.rpm1 ?? 1450)}
                    rpm2={result.outputs.rpm2?.value as number}
                    beltVelocity={result.outputs.beltVelocity?.value as number}
                    beltLength={result.outputs.beltLength?.value as number}
                    arcOfContact={result.outputs.arcOfContact?.value as number}
                    T1={result.outputs.T1?.value as number}
                    T2={result.outputs.T2?.value as number}
                    Tc={result.outputs.Tc?.value as number}
                    shaftLoad={result.outputs.shaftLoad?.value as number}
                    flexHz={result.outputs.flexHz?.value as number}
                    teethInMesh={result.outputs.teethInMesh?.value as number}
                    pitch={profile.pitchMm}
                    beltWidth={profile.topWidthMm}
                    beltHeight={profile.heightMm}
                    profileLabel={profile.label}
                    profileId={profile.id}
                />
            );
        },
    },
};

export default beltDriveSchema;
