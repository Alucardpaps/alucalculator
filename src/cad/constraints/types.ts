export type ConstraintType =
    | 'COINCIDENT'
    | 'PARALLEL'
    | 'COLLINEAR'
    | 'PERPENDICULAR'
    | 'TANGENT'
    | 'HORIZONTAL'
    | 'VERTICAL'
    | 'DISTANCE'
    | 'ANGLE'
    | 'FIXED'
    | 'EQUAL_LENGTH'
    | 'CONCENTRIC'
    | 'MIDPOINT'
    | 'SYMMETRIC'
    | 'RADIUS'
    | 'DIAMETER';

/**
 * Which point of an entity a constraint acts on.
 * LINE: start / end. ARC: start / end / center. CIRCLE: center. POINT: the point itself.
 * Absent means "the entity as a whole" (the line, the circle's circumference, ...).
 */
export type PointRef = 'start' | 'end' | 'center';

/** Dimensional constraints carry a value; everything else is purely geometric. */
export const DIMENSIONAL_TYPES: readonly ConstraintType[] = ['DISTANCE', 'ANGLE', 'RADIUS', 'DIAMETER'];

export interface Constraint {
    id: string;
    type: ConstraintType;
    /** Ordered list of involved entities. */
    entityIds: string[];
    active: boolean;
    /** Target value: mm for DISTANCE / RADIUS / DIAMETER, degrees for ANGLE. */
    value?: number;
    /**
     * Point of each entity the constraint acts on, aligned with `entityIds`
     * (e.g. COINCIDENT [lineA, lineB] with refs ['end', 'start']).
     */
    refs?: (PointRef | null | undefined)[];
    /**
     * Driving (default) dimensions are solved for and move geometry. `driving: false`
     * marks a reference (driven) dimension: it only displays the measured value.
     */
    driving?: boolean;
    /**
     * Extra stored numbers. FIXED stores the anchored coordinates
     * [x0, y0, x1, y1, ...] (plus the radius last for a circle); SYMMETRIC between two
     * lines stores [1] when start pairs with end.
     */
    params?: number[];
}

export interface SolverState {
    iterations: number;
    error: number;
    converged: boolean;
}

export interface Variable {
    id: string;
    value: number;
    isFixed: boolean;
}
