/**
 * Section properties of an arbitrary closed polygon with holes (Green's theorem) — pure engine.
 *
 * For each contour with vertices (x_i, y_i), a_i = x_i·y_{i+1} − x_{i+1}·y_i:
 *   A   = ½ Σ a_i
 *   Sx  = 1/6 Σ (y_i + y_{i+1}) a_i,     Sy = 1/6 Σ (x_i + x_{i+1}) a_i
 *   Ixx = 1/12 Σ (y_i² + y_i y_{i+1} + y_{i+1}²) a_i
 *   Iyy = 1/12 Σ (x_i² + x_i x_{i+1} + x_{i+1}²) a_i
 *   Ixy = 1/24 Σ (x_i y_{i+1} + 2 x_i y_i + 2 x_{i+1} y_{i+1} + x_{i+1} y_i) a_i
 * Orientation is normalised: the outer contour counts positive, every hole negative.
 * Values are then moved to the centroid (parallel-axis theorem) and rotated to principal axes.
 *
 * Units: mm, mm², mm³, mm⁴, kg/m³, kg/m. Ixy is the product of inertia ∫xy dA.
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata, requirePositive } from './engineTrace';

export interface Point2_mm {
    readonly x: number;
    readonly y: number;
}

export interface PolygonSectionInput {
    readonly outer: readonly Point2_mm[];
    readonly holes?: readonly (readonly Point2_mm[])[];
    /** Density for mass per metre (kg/m³), default 2700 (aluminium). */
    readonly density_kg_per_m3?: number;
}

export interface PolygonSectionResult {
    readonly area_mm2: number;
    readonly centroidX_mm: number;
    readonly centroidY_mm: number;
    /** Second moments about centroidal axes parallel to x / y. */
    readonly ix_mm4: number;
    readonly iy_mm4: number;
    readonly ixy_mm4: number;
    readonly i1_mm4: number;
    readonly i2_mm4: number;
    /** Angle from the x axis to the major principal axis (degrees, CCW). */
    readonly principalAngle_deg: number;
    readonly polarMoment_mm4: number;
    /** Elastic section moduli to the extreme fibres (min of both sides). */
    readonly wx_mm3: number;
    readonly wy_mm3: number;
    readonly rx_mm: number;
    readonly ry_mm: number;
    readonly bboxWidth_mm: number;
    readonly bboxHeight_mm: number;
    readonly massPerMetre_kg_per_m: number;
}

interface Raw { A: number; Sx: number; Sy: number; Ixx: number; Iyy: number; Ixy: number }

function contourIntegrals(pts: readonly Point2_mm[]): Raw {
    let A = 0, Sx = 0, Sy = 0, Ixx = 0, Iyy = 0, Ixy = 0;
    for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const q = pts[(i + 1) % pts.length];
        const a = p.x * q.y - q.x * p.y;
        A += a;
        Sx += (p.y + q.y) * a;
        Sy += (p.x + q.x) * a;
        Ixx += (p.y * p.y + p.y * q.y + q.y * q.y) * a;
        Iyy += (p.x * p.x + p.x * q.x + q.x * q.x) * a;
        Ixy += (p.x * q.y + 2 * p.x * p.y + 2 * q.x * q.y + q.x * p.y) * a;
    }
    return { A: A / 2, Sx: Sx / 6, Sy: Sy / 6, Ixx: Ixx / 12, Iyy: Iyy / 12, Ixy: Ixy / 24 };
}

function validateContour(pts: readonly Point2_mm[], name: string): void {
    if (pts.length < 3) throw new Error(`${name} needs at least 3 points`);
    for (const p of pts) if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new Error(`${name} has a non-numeric coordinate`);
}

const HOLE_OUTSIDE = 'A hole is not fully inside the outer contour; the result is not meaningful.';

function pointInPolygon(p: Point2_mm, poly: readonly Point2_mm[]): boolean {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
}

export function calculatePolygonSection(input: PolygonSectionInput): { result: PolygonSectionResult; metadata: EngineMetadata } {
    validateContour(input.outer, 'Outer contour');
    const holes = input.holes ?? [];
    holes.forEach((h, i) => validateContour(h, `Hole ${i + 1}`));
    const rho = input.density_kg_per_m3 ?? 2700;
    requirePositive(rho, 'Density');
    const warnings: string[] = [];

    const total: Raw = { A: 0, Sx: 0, Sy: 0, Ixx: 0, Iyy: 0, Ixy: 0 };
    const add = (r: Raw, sign: number) => {
        const s = sign * Math.sign(r.A);
        total.A += s * r.A; total.Sx += s * r.Sx; total.Sy += s * r.Sy;
        total.Ixx += s * r.Ixx; total.Iyy += s * r.Iyy; total.Ixy += s * r.Ixy;
    };
    const outerRaw = contourIntegrals(input.outer);
    if (Math.abs(outerRaw.A) < 1e-12) throw new Error('Outer contour has zero area');
    add(outerRaw, 1);
    holes.forEach((h, i) => {
        const r = contourIntegrals(h);
        if (Math.abs(r.A) < 1e-12) throw new Error(`Hole ${i + 1} has zero area`);
        if (h.some((p) => !pointInPolygon(p, input.outer))) { if (!warnings.includes(HOLE_OUTSIDE)) warnings.push(HOLE_OUTSIDE); }
        add(r, -1);
    });
    if (!(total.A > 0)) throw new Error('Holes remove all of the area');

    const cx = total.Sy / total.A;
    const cy = total.Sx / total.A;
    const ix = total.Ixx - total.A * cy * cy;
    const iy = total.Iyy - total.A * cx * cx;
    const ixy = total.Ixy - total.A * cx * cy;
    const avg = (ix + iy) / 2;
    const rad = Math.sqrt(((ix - iy) / 2) ** 2 + ixy * ixy);
    const angle = 0.5 * Math.atan2(-2 * ixy, ix - iy);

    const xs = input.outer.map((p) => p.x);
    const ys = input.outer.map((p) => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const cyFar = Math.max(maxY - cy, cy - minY);
    const cxFar = Math.max(maxX - cx, cx - minX);

    const result: PolygonSectionResult = {
        area_mm2: total.A,
        centroidX_mm: cx,
        centroidY_mm: cy,
        ix_mm4: ix,
        iy_mm4: iy,
        ixy_mm4: Math.abs(ixy) < 1e-9 * (ix + iy) ? 0 : ixy,
        i1_mm4: avg + rad,
        i2_mm4: avg - rad,
        principalAngle_deg: Math.abs(rad) < 1e-9 * (ix + iy) ? 0 : (angle * 180) / Math.PI,
        polarMoment_mm4: ix + iy,
        wx_mm3: ix / cyFar,
        wy_mm3: iy / cxFar,
        rx_mm: Math.sqrt(ix / total.A),
        ry_mm: Math.sqrt(iy / total.A),
        bboxWidth_mm: maxX - minX,
        bboxHeight_mm: maxY - minY,
        massPerMetre_kg_per_m: total.A * 1e-6 * rho,
    };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'polygon-section-properties',
            engineVersion: '1.0.0',
            tier: 'Scientific',
            standardReference: "Green's theorem polygon integrals (e.g. Steger, On the Calculation of Moments of Polygons, TU München report FGBV-96-04, 1996); parallel-axis and Mohr transformation as in Gere & Goodno, Mechanics of Materials, ch. 12",
            methodologyCitation: 'Exact polygon area / first / second moments, holes subtracted, principal axes by Mohr',
            assumptions: ['Straight edges between points (curves must be discretised)', 'Contours are simple (not self-intersecting)', 'Section moduli use the outer contour extreme fibres'],
            input: { outer: input.outer.length, holes: holes.map((h) => h.length), density_kg_per_m3: rho, outerPts: input.outer, holePts: holes },
            result,
            warnings,
        }),
    };
}

// ─── Preset shapes (point generators) ────────────────────────────────────────

export function rectanglePoints(b: number, h: number, x0 = 0, y0 = 0): Point2_mm[] {
    return [{ x: x0, y: y0 }, { x: x0 + b, y: y0 }, { x: x0 + b, y: y0 + h }, { x: x0, y: y0 + h }];
}

export function circlePoints(r: number, segments = 180, cx = 0, cy = 0): Point2_mm[] {
    return Array.from({ length: segments }, (_, i) => {
        const t = (2 * Math.PI * i) / segments;
        return { x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) };
    });
}

/** Sharp-cornered angle with legs a (along x) and b (along y), thickness t, heel at origin. */
export function angleSectionPoints(a: number, b: number, t: number): Point2_mm[] {
    return [{ x: 0, y: 0 }, { x: a, y: 0 }, { x: a, y: t }, { x: t, y: t }, { x: t, y: b }, { x: 0, y: b }];
}

export function parsePointList(text: string): Point2_mm[] {
    const pts: Point2_mm[] = [];
    for (const line of text.split(/[\n;]+/)) {
        const nums = line.trim().split(/[\s,]+/).filter(Boolean).map(Number);
        if (nums.length === 0) continue;
        if (nums.length !== 2 || nums.some((n) => !Number.isFinite(n))) throw new Error(`Cannot read point "${line.trim()}" — use "x, y" per line`);
        pts.push({ x: nums[0], y: nums[1] });
    }
    return pts;
}
