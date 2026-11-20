/**
 * Explicit unit-conversion nodes and generic check nodes.
 *
 * Ports never convert implicitly; when two quantities differ only by a factor or a
 * semantic label, the user inserts one of these nodes so the conversion is visible
 * in the graph and in the report.
 *
 * Layer: flow/nodes (no React / DOM).
 */

import type { EngineeringNodeSchema, EngineeringPortType } from '../../types/core';

function converter(
    id: string,
    title: string,
    from: EngineeringPortType,
    to: EngineeringPortType,
    fn: (v: number) => number,
    formula: string,
    defaultValue: number,
): EngineeringNodeSchema {
    return {
        id,
        version: '1.0.0',
        title,
        description: `Explicit conversion ${from} → ${to} (${formula}).`,
        category: 'utility',
        deterministic: true,
        isoStandard: 'ISO 80000',
        tier: 'normative',
        source: 'ISO 80000-1 (quantities and units)',
        formula,
        keyOutput: 'value',
        inputs: [{ id: 'value', label: 'In', type: from, required: true, defaultValue }],
        outputs: [{ id: 'value', label: 'Out', type: to }],
        validate: (i: any) => {
            const v = Number(i.value);
            return { valid: Number.isFinite(v), errors: Number.isFinite(v) ? [] : ["Port 'value': not a number."], warnings: [] };
        },
        compute: (i: any) => ({ value: fn(Number(i.value)) }),
    };
}

export const LengthToDiameterNode = converter('conv-length-to-diameter', 'Length → Diameter', 'length_mm', 'diameter_mm', (v) => v, 'Ø [mm] = L [mm] (re-label)', 30);
export const DiameterToLengthNode = converter('conv-diameter-to-length', 'Diameter → Length', 'diameter_mm', 'length_mm', (v) => v, 'L [mm] = Ø [mm] (re-label)', 30);
export const RpmToRadSNode = converter('conv-rpm-to-rad-s', 'rpm → rad/s', 'rpm', 'angular_velocity_rad_s', (v) => (2 * Math.PI * v) / 60, 'ω = 2π·n/60', 1450);
export const RadSToRpmNode = converter('conv-rad-s-to-rpm', 'rad/s → rpm', 'angular_velocity_rad_s', 'rpm', (v) => (60 * v) / (2 * Math.PI), 'n = 60·ω/(2π)', 150);
export const CelsiusToKelvinNode = converter('conv-c-to-k', '°C → K', 'temperature_c', 'temperature_k', (v) => v + 273.15, 'T[K] = T[°C] + 273.15', 20);
export const KelvinToCelsiusNode = converter('conv-k-to-c', 'K → °C', 'temperature_k', 'temperature_c', (v) => v - 273.15, 'T[°C] = T[K] − 273.15', 293.15);
export const NumberToSafetyFactorNode = converter('conv-number-to-sf', 'Number → Safety factor', 'number', 'safety_factor', (v) => v, 'S = value (tag a legacy plain-number safety factor)', 1.5);

export const SafetyCheckNode: EngineeringNodeSchema = {
    id: 'val-sf-check',
    version: '1.0.0',
    title: 'Safety Check',
    description: 'Pass / fail of a safety factor against a required minimum; colours the node and the downstream wires.',
    category: 'validation',
    deterministic: true,
    isoStandard: 'Design check',
    tier: 'normative',
    source: 'Partial-safety comparison S ≥ S_req (limit-state verification, EN 1990 §6)',
    formula: 'pass ⇔ S ≥ S_req · margin = S / S_req',
    keyOutput: 'sf',
    check: { outputId: 'sf', mode: 'min', pass: 1.5, warn: 1.0, passFromInput: 'required' },
    inputs: [
        { id: 'sf', label: 'Safety factor S', type: 'safety_factor', required: true, defaultValue: 2 },
        { id: 'required', label: 'Required S_req', type: 'safety_factor', required: true, defaultValue: 1.5, min: 1 },
    ],
    outputs: [
        { id: 'sf', label: 'S', type: 'safety_factor' },
        { id: 'margin', label: 'Margin S/S_req', type: 'ratio' },
        { id: 'pass', label: 'Pass', type: 'boolean' },
        { id: 'validation_report', label: 'Report', type: 'validation_report' },
    ],
    validate: (i: any) => {
        const e: string[] = [];
        if (!(Number(i.sf) >= 0)) e.push("Port 'sf': safety factor must be ≥ 0.");
        if (!(Number(i.required) > 0)) e.push("Port 'required': must be > 0.");
        return { valid: e.length === 0, errors: e, warnings: [] };
    },
    compute: (i: any) => {
        const sf = Number(i.sf);
        const req = Number(i.required);
        const pass = sf >= req;
        return {
            sf,
            margin: Number((sf / req).toPrecision(5)),
            pass,
            validation_report: {
                valid: pass,
                errors: pass ? [] : [`S = ${sf.toFixed(3)} < required ${req}`],
                warnings: [],
            },
        };
    },
};

export const UtilisationCheckNode: EngineeringNodeSchema = {
    id: 'val-utilisation',
    version: '1.0.0',
    title: 'Utilisation Check',
    description: 'Stress utilisation η = σ / σallow; passes at η ≤ limit.',
    category: 'validation',
    deterministic: true,
    isoStandard: 'Design check',
    tier: 'normative',
    source: 'Allowable-stress comparison (EN 1993-1-1 §6.2.1 form η = σ/fy ≤ 1)',
    formula: 'η = σ / σallow',
    keyOutput: 'eta',
    check: { outputId: 'eta', mode: 'max', pass: 0.8, warn: 1.0, passFromInput: 'limit' },
    inputs: [
        { id: 'stress', label: 'Stress σ', type: 'stress_mpa', required: true, defaultValue: 120 },
        { id: 'allow', label: 'Allowable σallow', type: 'yield_strength_mpa', required: true, defaultValue: 235 },
        { id: 'limit', label: 'Limit η', type: 'ratio', defaultValue: 0.8, min: 0.1, max: 1 },
    ],
    outputs: [
        { id: 'eta', label: 'Utilisation η', type: 'ratio' },
        { id: 'sf', label: 'Safety 1/η', type: 'safety_factor' },
    ],
    validate: (i: any) => {
        const e: string[] = [];
        if (!(Number(i.allow) > 0)) e.push("Port 'allow': allowable stress must be > 0 MPa.");
        if (!(Number(i.stress) >= 0)) e.push("Port 'stress': must be ≥ 0 MPa.");
        return { valid: e.length === 0, errors: e, warnings: [] };
    },
    compute: (i: any) => {
        const eta = Number(i.stress) / Number(i.allow);
        return { eta: Number(eta.toPrecision(5)), sf: eta > 0 ? Number((1 / eta).toPrecision(5)) : 1e9 };
    },
};

export const CONVERTER_AND_CHECK_NODES: EngineeringNodeSchema[] = [
    LengthToDiameterNode,
    DiameterToLengthNode,
    RpmToRadSNode,
    RadSToRpmNode,
    CelsiusToKelvinNode,
    KelvinToCelsiusNode,
    NumberToSafetyFactorNode,
    SafetyCheckNode,
    UtilisationCheckNode,
];
