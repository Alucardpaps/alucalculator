/**
 * Port compatibility helpers — unit families, human-readable refusal reasons,
 * compatible-node search and explicit converter suggestions.
 *
 * Rule (flow-engine-architecture): exact type match only, no implicit casting.
 * These helpers never relax that rule; they only explain it and point to the
 * explicit converter node when one exists.
 *
 * Layer: flow/core (no UI, no DOM).
 */

import type { EngineeringNodeSchema, EngineeringPortType, PortDefinition } from '../types/core';
import { PORT_UNITS, arePortsCompatible } from './ports';

export type PortFamily =
    | 'length'
    | 'force'
    | 'torque'
    | 'stress'
    | 'kinematic'
    | 'power'
    | 'dimensionless'
    | 'check'
    | 'life'
    | 'material'
    | 'thermal'
    | 'electrical'
    | 'section'
    | 'file'
    | 'text'
    | 'misc';

const FAMILY_BY_TYPE: Partial<Record<EngineeringPortType, PortFamily>> = {
    module_mm: 'length', diameter_mm: 'length', length_mm: 'length', perimeter_mm: 'length',
    radius_of_gyration_mm: 'length', centroid_mm: 'length', effective_case_depth_mm: 'length', roughness_um: 'length',
    force_n: 'force', spring_rate_n_mm: 'force',
    torque_nm: 'torque', energy_joules: 'torque',
    stress_mpa: 'stress', pressure_mpa: 'stress', yield_strength_mpa: 'stress', material_mpa: 'stress',
    rpm: 'kinematic', velocity_m_s: 'kinematic', acceleration_m_s2: 'kinematic', angular_velocity_rad_s: 'kinematic', frequency_hz: 'kinematic',
    power_kw: 'power',
    ratio: 'dimensionless', tooth_count: 'dimensionless', coil_count: 'dimensionless', pressure_angle_deg: 'dimensionless',
    helix_angle_deg: 'dimensionless', damping_ratio: 'dimensionless', reliability_pct: 'dimensionless', number: 'dimensionless',
    safety_factor: 'check', validation_report: 'check', boolean: 'check',
    life_hours: 'life',
    material_id: 'material', density_g_cm3: 'material', hardness_hrc: 'material', hardness_hbw: 'material', hardness_hv: 'material',
    elongation_pct: 'material', mass_kg: 'material',
    temperature_c: 'thermal', temperature_k: 'thermal', heat_transfer_coeff_w_m2k: 'thermal', thermal_conductivity_w_mk: 'thermal',
    dynamic_viscosity_pa_s: 'thermal', kinematic_viscosity_mm2_s: 'thermal',
    voltage_v: 'electrical', current_a: 'electrical', resistance_ohm: 'electrical', capacitance_f: 'electrical', inductance_h: 'electrical',
    area_mm2: 'section', moment_of_inertia_mm4: 'section', section_modulus_mm3: 'section', section_profile: 'section',
    dxf_file: 'file', pdf_file: 'file', step_file: 'file', svg_geometry: 'file', three_geometry: 'file', gear_geometry: 'file',
    stress_result: 'file', json: 'file',
    string: 'text', chemical_formula: 'text',
};

export function portFamily(type: EngineeringPortType): PortFamily {
    return FAMILY_BY_TYPE[type] ?? 'misc';
}

/**
 * Port colour per family, expressed only through theme tokens (design-system rule:
 * no hex in UI). color-mix keeps families distinguishable in every theme.
 */
export const FAMILY_COLOR: Record<PortFamily, string> = {
    length: 'var(--cyan)',
    force: 'var(--warn)',
    torque: 'color-mix(in oklab, var(--warn) 55%, var(--bad))',
    stress: 'var(--bad)',
    kinematic: 'color-mix(in oklab, var(--cyan) 50%, var(--ok))',
    power: 'color-mix(in oklab, var(--warn) 50%, var(--ok))',
    dimensionless: 'var(--alu-dim)',
    check: 'var(--ok)',
    life: 'color-mix(in oklab, var(--ok) 60%, var(--cyan))',
    material: 'var(--std)',
    thermal: 'color-mix(in oklab, var(--bad) 45%, var(--std))',
    electrical: 'color-mix(in oklab, var(--cyan) 45%, var(--std))',
    section: 'color-mix(in oklab, var(--cyan) 55%, var(--alu))',
    file: 'var(--muted)',
    text: 'var(--muted)',
    misc: 'var(--muted)',
};

export function portColor(type: EngineeringPortType): string {
    return FAMILY_COLOR[portFamily(type)];
}

export function unitOf(type: EngineeringPortType): string {
    return PORT_UNITS[type] ?? type;
}

/**
 * Explicit converter nodes, keyed `${sourceType}->${targetType}`.
 * Only conversions that are exact (same physical quantity, explicit factor or pure
 * re-labelling of the same mm value) are listed.
 */
export const CONVERTER_NODES: Record<string, string> = {
    'length_mm->diameter_mm': 'conv-length-to-diameter',
    'diameter_mm->length_mm': 'conv-diameter-to-length',
    'rpm->angular_velocity_rad_s': 'conv-rpm-to-rad-s',
    'angular_velocity_rad_s->rpm': 'conv-rad-s-to-rpm',
    'temperature_c->temperature_k': 'conv-c-to-k',
    'temperature_k->temperature_c': 'conv-k-to-c',
    'number->safety_factor': 'conv-number-to-sf',
};

export function converterFor(source: EngineeringPortType, target: EngineeringPortType): string | undefined {
    return CONVERTER_NODES[`${source}->${target}`];
}

export interface ConnectionVerdict {
    ok: boolean;
    /** Short machine code for UI styling. */
    code: 'ok' | 'same-node' | 'occupied' | 'cycle' | 'unknown-port' | 'unit-mismatch' | 'semantic-mismatch' | 'unsupported';
    /** Human-readable English reason naming both ports and units. */
    reason: string;
    /** Converter node id the user can insert, when one exists. */
    converter?: string;
}

/** Explains whether `source` can feed `target`; never relaxes exact matching. */
export function explainPortConnection(source: PortDefinition, target: PortDefinition): ConnectionVerdict {
    if (arePortsCompatible(source.type, target.type)) {
        return { ok: true, code: 'ok', reason: `${source.label} → ${target.label} [${unitOf(source.type)}]` };
    }
    const su = unitOf(source.type);
    const tu = unitOf(target.type);
    const converter = converterFor(source.type, target.type);
    if (su === tu) {
        return {
            ok: false,
            code: 'semantic-mismatch',
            reason: `'${source.label}' (${source.type}) and '${target.label}' (${target.type}) share the unit ${su} but mean different quantities.` +
                (converter ? ' Insert the explicit converter node.' : ''),
            converter,
        };
    }
    return {
        ok: false,
        code: 'unit-mismatch',
        reason: `Unit mismatch: '${source.label}' is ${source.type} [${su}] but '${target.label}' expects ${target.type} [${tu}].` +
            (converter ? ' Insert the explicit converter node.' : ' No implicit conversion is allowed.'),
        converter,
    };
}

export interface CompatibleMatch {
    schema: EngineeringNodeSchema;
    port: PortDefinition;
}

/**
 * Nodes that can connect to a dangling port.
 * direction 'from-output': the user dragged from an output → list schemas with a matching *input*.
 * direction 'from-input':  the user dragged from an input  → list schemas with a matching *output*.
 * The first matching port per schema is returned; schemas are sorted by title.
 */
export function findCompatibleNodes(
    portType: EngineeringPortType,
    direction: 'from-output' | 'from-input',
    schemas: Iterable<EngineeringNodeSchema>,
): CompatibleMatch[] {
    const out: CompatibleMatch[] = [];
    for (const schema of schemas) {
        const list = direction === 'from-output' ? schema.inputs : schema.outputs;
        const port = list.find((p) => arePortsCompatible(direction === 'from-output' ? portType : p.type, direction === 'from-output' ? p.type : portType));
        if (port) out.push({ schema, port });
    }
    return out.sort((a, b) => a.schema.title.localeCompare(b.schema.title));
}
