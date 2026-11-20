/**
 * Applying a relation / dimension to the 2D CAD selection — shared by the Constraints panel,
 * the on-canvas "Add Relations" popup and the Alt+key shortcuts.
 *
 * - Rectangles, polylines and polygons are converted to lines joined by relations behind the
 *   scenes (their edges then accept relations one by one).
 * - A dimension that would over-constrain the sketch is added as a reference (driven)
 *   dimension, shown in parentheses, as SolidWorks offers.
 */
import type { CadEntity, Constraint } from '../kernel/types';
import { useCadStore } from '../store/cadStore';
import { solverWrapper } from './SolverWrapper';
import { buildConstraint, buildSmartDimension } from './constraintBuilder';
import { DIMENSIONAL_TYPES, type ConstraintType } from './types';

export type ApplyKind = ConstraintType | 'SMART_DIMENSION';

/** Relations (not dimensions) offered with their Alt+key shortcut. */
export const RELATION_SHORTCUTS: { type: ConstraintType; key: string }[] = [
    { type: 'COINCIDENT', key: 'i' }, { type: 'COLLINEAR', key: 'k' }, { type: 'CONCENTRIC', key: 'o' },
    { type: 'FIXED', key: 'f' }, { type: 'PARALLEL', key: 'b' }, { type: 'PERPENDICULAR', key: 'q' },
    { type: 'HORIZONTAL', key: 'h' }, { type: 'VERTICAL', key: 'v' }, { type: 'TANGENT', key: 'g' },
    { type: 'EQUAL_LENGTH', key: 'e' }, { type: 'SYMMETRIC', key: 'y' }, { type: 'MIDPOINT', key: 'm' },
];

const CONVERTIBLE = new Set(['RECTANGLE', 'POLYLINE', 'HEXAGON']);
const isConvertible = (e: CadEntity) => CONVERTIBLE.has(e.geometry.type);

function selectedEntities(): CadEntity[] {
    const st = useCadStore.getState();
    const byId = new Map(st.entities.map((e) => [e.id, e]));
    return st.selectedIds.map((id) => byId.get(id)).filter(Boolean) as CadEntity[];
}

/** Relation types that apply to the current selection (for the popup and button states). */
export function validRelationTypes(selected: CadEntity[], existing: Constraint[]): ConstraintType[] {
    if (!selected.length) return [];
    if (selected.some(isConvertible)) return [];
    return RELATION_SHORTCUTS.map((r) => r.type).filter((t) => buildConstraint(t, selected, { existing }).ok);
}

export interface ApplyOutcome { ok: boolean; message?: string; reference?: boolean }

export function applyToSelection(kind: ApplyKind, opts: { reference?: boolean } = {}): ApplyOutcome {
    const st = useCadStore.getState();
    let selected = selectedEntities();
    if (!selected.length) return { ok: false, message: 'Select entities first' };
    if (selected.some(isConvertible)) {
        // rectangles / polylines / polygons become constrained lines; the user then picks edges
        st.convertToConstrainedLines(selected.filter(isConvertible).map((e) => e.id));
        selected = selectedEntities();
        return { ok: false, message: 'Converted to lines joined by relations — now pick the edges to relate' };
    }
    const res = kind === 'SMART_DIMENSION'
        ? buildSmartDimension(selected, { existing: st.constraints, driving: opts.reference ? false : undefined })
        : buildConstraint(kind, selected, { existing: st.constraints, driving: opts.reference ? false : undefined });
    if (!res.ok) return { ok: false, message: res.reason };
    let constraint = res.constraint;
    let reference = constraint.driving === false;
    if (!reference && DIMENSIONAL_TYPES.includes(constraint.type) && solverWrapper.ready) {
        const before = solverWrapper.solve(st.entities, st.constraints).report;
        const after = solverWrapper.solve(st.entities, [...st.constraints, ...(res.extra ?? []), constraint]).report;
        const over = after.status === 'conflict' || after.status === 'failed' || after.redundant.length > before.redundant.length;
        if (over) { constraint = { ...constraint, driving: false }; reference = true; }
    }
    st.addConstraints([...(reference ? [] : res.extra ?? []), constraint]);
    return reference
        ? { ok: true, reference: true, message: 'That dimension would over-constrain the sketch — added as a reference (driven) dimension in parentheses' }
        : { ok: true };
}
