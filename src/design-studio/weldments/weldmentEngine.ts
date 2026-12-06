/**
 * ⚡ WELDMENT CALCULATION & JOINT FIT-UP ENGINE
 *
 * Implements deterministic standards-compliant formulations:
 * - ISO 2553:2019 (Welded, brazed and soldered joints - Symbolic representation on drawings)
 * - EN 1993-1-8:2005 (Eurocode 3: Design of joints - Section 4: Welded connections)
 * - AWS D1.1 / D1.2 (Structural Welding Code - Steel & Aluminum)
 * - EN 1011-1:2009 (Welding - Recommendations for welding of metallic materials)
 */

import type { DesignPart, Point3D } from '../designStore';
import type { WeldBead, WeldCalculationReport, WeldFillerWire, WeldJointType, WeldProcess } from './weldmentTypes';

// Material Densities (g/cm³)
const FILLER_DENSITIES: Record<WeldFillerWire, number> = {
  'ER70S-6': 7.85,
  'E7018': 7.85,
  'AlSi5_4043': 2.70,
  'AlMg5_5356': 2.66,
  'ER308L': 8.00,
};

// Ultimate Tensile Strengths fu (MPa) and Correlation Factor βw per EN 1993-1-8 Table 4.1
const MATERIAL_STRENGTH_MAP: Record<WeldFillerWire, { fu: number; betaW: number }> = {
  'ER70S-6': { fu: 490, betaW: 0.90 }, // S355 equivalent wire
  'E7018': { fu: 490, betaW: 0.90 },
  'AlSi5_4043': { fu: 190, betaW: 0.80 }, // 6061 filler
  'AlMg5_5356': { fu: 275, betaW: 0.80 },
  'ER308L': { fu: 550, betaW: 1.00 },
};

/**
 * Thermal efficiency factor k per process (EN 1011-1:2009 Table 1, ISO 4063 numbers).
 * Methodology Tier: Normative.
 */
export const PROCESS_THERMAL_EFFICIENCY: Record<WeldProcess, number> = {
  '111': 0.8, // MMA / stick
  '121': 1.0, // SAW
  '131': 0.8, // MIG
  '135': 0.8, // MAG
  '141': 0.6, // TIG
};

/**
 * Throat thickness a from the weld size field.
 * - Fillet / seam: size is the leg length z, a = z · cos 45° ≈ 0.7071 z (ISO 2553:2019 §6, EN 1993-1-8 §4.5.2).
 * - Butt / bevel / plug: size is the penetration (plate) thickness, full-penetration a = t (EN 1993-1-8 §4.7.1).
 * Methodology Tier: Normative.
 */
export function throatFromSize(type: WeldJointType, sizeMm: number): number {
  const f = type === 'fillet' || type === 'seam' ? 0.7071 : 1;
  return Math.round(sizeMm * f * 10) / 10;
}

/** Inverse of {@link throatFromSize}: the size field that gives throat a. */
export function sizeFromThroat(type: WeldJointType, throatMm: number): number {
  const f = type === 'fillet' || type === 'seam' ? 0.7071 : 1;
  return Math.round((throatMm / f) * 10) / 10;
}

/** Editing limits for a weld bead (mm / degrees). */
export const WELD_LIMITS = {
  sizeMm: { min: 2, max: 50 },
  lengthMm: { min: 5, max: 5000 },
  grooveAngleDeg: { min: 0, max: 90 },
  rootOpeningMm: { min: 0, max: 10 },
  segmentLengthMm: { min: 5, max: 1000 },
  pitchMm: { min: 10, max: 2000 },
} as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Normalises an edit to a weld bead so the stored bead stays consistent:
 * clamps numeric fields to {@link WELD_LIMITS}, keeps leg size z and throat a in step
 * (an explicit throat wins and back-computes the size), recomputes a when the type
 * changes, and keeps the intermittent pitch longer than the segment.
 * Pure — returns the next bead without touching any store.
 * Methodology Tier: Normative (ISO 2553:2019, EN 1993-1-8:2005 §4.5).
 */
export function applyWeldBeadEdit(bead: WeldBead, patch: Partial<WeldBead>): WeldBead {
  const next: WeldBead = { ...bead, ...patch };
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

  if (num(patch.throatThicknessA) !== undefined) {
    const a = num(patch.throatThicknessA)!;
    const z = clamp(sizeFromThroat(next.type, a), WELD_LIMITS.sizeMm.min, WELD_LIMITS.sizeMm.max);
    next.legSizeMm = z;
    next.throatThicknessA = throatFromSize(next.type, z);
  } else if (patch.legSizeMm !== undefined || patch.type !== undefined) {
    const z = clamp(num(next.legSizeMm) ?? 5, WELD_LIMITS.sizeMm.min, WELD_LIMITS.sizeMm.max);
    next.legSizeMm = z;
    next.throatThicknessA = throatFromSize(next.type, z);
  }

  if (patch.lengthMm !== undefined) {
    next.lengthMm = clamp(num(patch.lengthMm) ?? bead.lengthMm, WELD_LIMITS.lengthMm.min, WELD_LIMITS.lengthMm.max);
  }
  if (patch.grooveAngleDeg !== undefined) {
    next.grooveAngleDeg = clamp(num(patch.grooveAngleDeg) ?? 60, WELD_LIMITS.grooveAngleDeg.min, WELD_LIMITS.grooveAngleDeg.max);
  }
  if (patch.rootOpeningMm !== undefined) {
    next.rootOpeningMm = clamp(num(patch.rootOpeningMm) ?? 0, WELD_LIMITS.rootOpeningMm.min, WELD_LIMITS.rootOpeningMm.max);
  }
  // A butt / bevel weld needs groove data; give sensible ISO 9692-1 defaults when switching to it.
  if ((next.type === 'butt' || next.type === 'bevel') && patch.type !== undefined) {
    if (next.grooveAngleDeg === undefined) next.grooveAngleDeg = next.type === 'bevel' ? 45 : 60;
    if (next.rootOpeningMm === undefined) next.rootOpeningMm = 2;
  }
  if (next.intermittent) {
    const seg = clamp(num(next.segmentLengthMm) ?? 40, WELD_LIMITS.segmentLengthMm.min, WELD_LIMITS.segmentLengthMm.max);
    const pitch = clamp(num(next.pitchMm) ?? seg * 2, WELD_LIMITS.pitchMm.min, WELD_LIMITS.pitchMm.max);
    next.segmentLengthMm = seg;
    next.pitchMm = Math.max(pitch, seg + 5);
  }
  return next;
}

/**
 * Calculates deterministic mass, volume, and load-bearing capacity for a weld bead.
 * Methodology Tier: Normative (EN 1993-1-8:2005 Clause 4.5.3, ISO 2553:2019).
 */
export function calculateWeldProperties(bead: WeldBead): WeldCalculationReport {
  const z = bead.legSizeMm || 5;
  const a = bead.throatThicknessA || Math.round(z * 0.7071 * 10) / 10;
  const L = bead.lengthMm || 100;

  // Intermittent weld factor
  let runLength = L;
  if (bead.intermittent && bead.segmentLengthMm && bead.pitchMm && bead.pitchMm > 0) {
    const numSegments = Math.max(1, Math.floor(L / bead.pitchMm));
    runLength = numSegments * bead.segmentLengthMm;
  }
  // ISO 2553 §8: a weld on both sides of the joint deposits two runs of the same length.
  const runs = bead.side === 'both' ? 2 : 1;
  const totalLength = runLength * runs;

  // Effective length deducting end crater loss per run (EN 1993-1-8 Clause 4.5.1: Leff = L - 2a)
  const effectiveLength = Math.max(0, runLength - 2 * a) * runs;

  // Cross sectional area (mm²)
  let areaMm2 = 0;
  if (bead.type === 'fillet') {
    // Triangular fillet with slight convex reinforcement (+10% volume)
    areaMm2 = 0.5 * z * z * 1.10;
  } else if (bead.type === 'butt' || bead.type === 'bevel') {
    const angleRad = ((bead.grooveAngleDeg || 60) * Math.PI) / 180;
    const root = bead.rootOpeningMm || 2;
    const t = z; // plate thickness proxy
    areaMm2 = (root * t) + (0.5 * t * t * Math.tan(angleRad / 2)) * 1.15;
  } else {
    // Seam or plug
    areaMm2 = 0.75 * z * z;
  }

  // Volume in cm³ (V = Area_mm² * Length_mm / 1000)
  const weldVolumeCm3 = (areaMm2 * totalLength) / 1000;

  // Mass in kg (Mass = Volume_cm³ * Density_g/cm³ / 1000)
  const density = FILLER_DENSITIES[bead.material] || 7.85;
  const weldMassKg = (weldVolumeCm3 * density) / 1000;

  // Design shear strength Fw,Rd per EN 1993-1-8 (in kN):
  // Fw,Rd = [fu / (sqrt(3) * betaW * gammaM2)] * a * Leff
  const { fu, betaW } = MATERIAL_STRENGTH_MAP[bead.material] || { fu: 490, betaW: 0.90 };
  const gammaM2 = 1.25; // Eurocode 3 partial safety factor for welds
  const fvw_d = fu / (Math.sqrt(3) * betaW * gammaM2); // MPa (N/mm²)
  const designResistanceKn = (fvw_d * a * effectiveLength) / 1000;

  // Typical Heat Input (kJ/mm) per EN 1011-1:2009 Clause 19: Q = k * (U * I * 60) / (v * 1000)
  // for a reference pass (24 V, 180 A, 300 mm/min); k is the process thermal efficiency.
  const k = PROCESS_THERMAL_EFFICIENCY[bead.process || '135'] ?? 0.8;
  const heatInputKjPerMm = Math.round((k * (24 * 180 * 60) / (300 * 1000)) * 100) / 100; // ~0.69 kJ/mm for MAG
  const hazWidthMm = Math.round((1.5 + 0.3 * z) * 10) / 10;

  return {
    throatThicknessMm: a,
    totalLengthMm: totalLength,
    effectiveLengthMm: effectiveLength,
    weldVolumeCm3: Math.round(weldVolumeCm3 * 100) / 100,
    weldMassKg: Math.round(weldMassKg * 1000) / 1000,
    designResistanceKn: Math.round(designResistanceKn * 10) / 10,
    heatInputKjPerMm,
    hazWidthMm,
  };
}

/**
 * Intelligent Fit-up Detection: Analyzes bounding geometry and relative transforms
 * of two parts to calculate the optimal contact seam, joint type, and weld trajectory.
 */
export function detectWeldableJoint(
  partA: DesignPart,
  partB: DesignPart
): {
  suggestedType: WeldJointType;
  position: Point3D;
  rotation: Point3D;
  lengthMm: number;
  defaultLegSizeMm: number;
} | null {
  const pA = partA.params || {};
  const pB = partB.params || {};

  const sizeA = {
    x: Number(pA.width || pA.diameter || 60),
    y: Number(pA.height || pA.thickness || 20),
    z: Number(pA.length || pA.extrudeDepth || pA.depth || 100),
  };
  const sizeB = {
    x: Number(pB.width || pB.diameter || 60),
    y: Number(pB.height || pB.thickness || 20),
    z: Number(pB.length || pB.extrudeDepth || pB.depth || 100),
  };

  const posA = partA.position || { x: 0, y: 0, z: 0 };
  const posB = partB.position || { x: 0, y: 0, z: 0 };

  // Calculate distance between centers
  const dx = posB.x - posA.x;
  const dy = posB.y - posA.y;
  const dz = posB.z - posA.z;

  // Default fillet leg size based on thinner member t_min (AWS D1.1 Table 2.4)
  const tMin = Math.min(sizeA.y, sizeB.y, sizeA.x, sizeB.x);
  const legSize = Math.max(3, Math.min(12, Math.round(tMin * 0.7)));

  // Common contact length
  const seamLength = Math.max(20, Math.min(sizeA.z, sizeB.z));

  // Joint interface positioning
  // If Part B is sitting on top of Part A (T-joint)
  const isTJoint = Math.abs(dy) > Math.abs(dx);
  if (isTJoint) {
    return {
      suggestedType: 'fillet',
      position: {
        x: posB.x + (sizeB.x / 2),
        y: posA.y + (sizeA.y / 2),
        z: (posA.z + posB.z) / 2,
      },
      rotation: { x: 0, y: 0, z: 0 },
      lengthMm: seamLength,
      defaultLegSizeMm: legSize,
    };
  }

  // Butt Joint / Corner Joint along X/Z
  return {
    suggestedType: 'fillet',
    position: {
      x: (posA.x + posB.x) / 2,
      y: (posA.y + posB.y) / 2,
      z: (posA.z + posB.z) / 2,
    },
    rotation: { x: 0, y: 90, z: 0 },
    lengthMm: seamLength,
    defaultLegSizeMm: legSize,
  };
}
