import type { EngineeringNodeSchema, ValidationResult } from '@/flow/types/core';
import { getFlowHostAdapter } from '@/flow/core/hostAdapter';

/**
 * CAD integration nodes.
 *
 * Layer: flow/nodes — headless. Host CAD state is reached only through the
 * `FlowHostAdapter` (read) or returned as a descriptor that the UI applies on
 * an explicit user action (write). `compute()` never mutates anything.
 */

// ------------------------------------------------------------------
// CAD: EXPOSE PARAMETER (READ)
// ------------------------------------------------------------------
export const ExposeParameterNode: EngineeringNodeSchema = {
    id: 'cad-expose-parameter',
    version: '1.1.0',
    title: 'Get CAD Dimension',
    description: 'Reads a named dimension from the CAD canvas (through the host adapter). Returns 0 when not found.',
    category: 'input',
    deterministic: false, // reads external, mutable host state
    tier: 'heuristic',
    source: 'Host read-through; no engineering formula.',
    inputs: [
        { id: 'paramName', label: 'Dim Name', type: 'string', required: true, defaultValue: 'Length_A' }
    ],
    outputs: [
        { id: 'value', label: 'Value', type: 'number' }
    ],
    validate: () => ({ valid: true, errors: [], warnings: [] }),
    compute: (inputs: { paramName: string }) => {
        const read = getFlowHostAdapter().readCadParameter;
        const value = read ? read(String(inputs.paramName ?? '')) : undefined;
        return { value: typeof value === 'number' && Number.isFinite(value) ? value : 0 };
    }
};

// ------------------------------------------------------------------
// CAD: DRIVE GEOMETRY (WRITE, via explicit apply)
// ------------------------------------------------------------------

export type GeometryPatchTarget = 'design-part' | 'cad-entity';

/**
 * A pending parameter change for another module. Produced by the pure
 * `cad-update-geometry` node; applied only when the user presses "Apply"
 * (`CrossModuleBridge.applyFlowGeometryPatch`).
 */
export interface GeometryPatch {
    kind: 'geometry-patch';
    target: GeometryPatchTarget;
    entityId: string;
    property: string;
    /** Always millimetres (port type `length_mm`). */
    value: number;
}

export const GEOMETRY_PATCH_TARGETS: GeometryPatchTarget[] = ['design-part', 'cad-entity'];
/** 2D CAD entities only expose these size parameters (CIRCLE / ARC). */
export const CAD_ENTITY_PROPERTIES = ['radius', 'diameter'] as const;

const PROPERTY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function isGeometryPatch(value: unknown): value is GeometryPatch {
    if (!value || typeof value !== 'object') return false;
    const v = value as Record<string, unknown>;
    return v.kind === 'geometry-patch'
        && (v.target === 'design-part' || v.target === 'cad-entity')
        && typeof v.entityId === 'string'
        && typeof v.property === 'string'
        && typeof v.value === 'number';
}

interface DriveInputs {
    target?: string;
    entityId?: string;
    property?: string;
    value?: number;
}

export function validateDriveGeometry(inputs: DriveInputs): ValidationResult {
    const errors: string[] = [];
    const target = inputs.target ?? 'design-part';
    if (!GEOMETRY_PATCH_TARGETS.includes(target as GeometryPatchTarget)) {
        errors.push(`Unknown target '${target}'. Use ${GEOMETRY_PATCH_TARGETS.join(' or ')}.`);
    }
    if (!inputs.entityId || !String(inputs.entityId).trim()) {
        errors.push('Entity ID is empty.');
    }
    const property = String(inputs.property ?? '');
    if (!PROPERTY_RE.test(property)) {
        errors.push(`Property '${property}' is not a valid parameter name.`);
    } else if (target === 'cad-entity' && !(CAD_ENTITY_PROPERTIES as readonly string[]).includes(property)) {
        errors.push(`2D CAD entities only accept ${CAD_ENTITY_PROPERTIES.join(' / ')}.`);
    }
    const value = Number(inputs.value);
    if (!Number.isFinite(value) || value <= 0) {
        errors.push('Value must be a positive length in mm.');
    }
    return { valid: errors.length === 0, errors, warnings: [] };
}

export const UpdateGeometryNode: EngineeringNodeSchema = {
    id: 'cad-update-geometry',
    version: '2.0.0',
    title: 'Drive Geometry',
    description: 'Prepares a size change (mm) for a 3D Design Studio part parameter or a 2D CAD circle/arc. Nothing changes until you press Apply in the inspector.',
    category: 'export',
    deterministic: true,
    tier: 'heuristic',
    source: 'Pure parameter-patch descriptor; side effect only on explicit user Apply.',
    keyOutput: 'ready',
    inputs: [
        { id: 'target', label: 'Target', type: 'string', required: true, defaultValue: 'design-part', options: GEOMETRY_PATCH_TARGETS, hint: 'design-part = 3D Design Studio part params; cad-entity = 2D CAD circle/arc.' },
        { id: 'entityId', label: 'Entity ID', type: 'string', required: true, defaultValue: '', hint: 'Part id (Design Studio) or entity id (2D CAD).' },
        { id: 'property', label: 'Property', type: 'string', required: true, defaultValue: 'radius', hint: 'Existing numeric parameter, e.g. width, length, radius.' },
        { id: 'value', label: 'Value', type: 'length_mm', required: true, defaultValue: 10, min: 0 }
    ],
    outputs: [
        { id: 'patch', label: 'Patch', type: 'json' },
        { id: 'ready', label: 'Ready', type: 'boolean' }
    ],
    validate: (inputs: DriveInputs) => validateDriveGeometry(inputs),
    compute: (inputs: DriveInputs) => {
        const patch: GeometryPatch = {
            kind: 'geometry-patch',
            target: (inputs.target ?? 'design-part') as GeometryPatchTarget,
            entityId: String(inputs.entityId ?? '').trim(),
            property: String(inputs.property ?? ''),
            value: Number(inputs.value),
        };
        return { patch, ready: true };
    }
};

/**
 * Saved-graph migration for `cad-update-geometry` < 2.0.0: the old node had no
 * `target` and a generic `number` value port. Old graphs drove the legacy
 * CADCanvas `shapes` (circle radius) and never actually changed anything, so the
 * closest real target is a 2D CAD entity. Returns the data unchanged when it is
 * not an old Drive Geometry node.
 */
export function migrateDriveGeometryData<T extends Record<string, unknown>>(data: T): T {
    if (data?.schemaId !== 'cad-update-geometry') return data;
    const version = typeof data.nodeVersion === 'string' ? data.nodeVersion : '1.0.0';
    if (!version.startsWith('1.')) return data;
    return {
        ...data,
        target: typeof data.target === 'string' ? data.target : 'cad-entity',
        nodeVersion: UpdateGeometryNode.version,
    };
}
