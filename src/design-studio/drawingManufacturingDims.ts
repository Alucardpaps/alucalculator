/**
 * Manufacturing dimensions for single-part drawings.
 *
 * Methodology — Normative Tier:
 * - Dimensioning rules: ISO 129-1:2018 (each feature dimensioned once, Ø symbol, running /
 *   superimposed dimensions for hole positions), views per ISO 128-3.
 * - Limits and fits: ISO 286-1/-2 (IT6/IT7/IT9/IT11, fundamental deviations h, H, N, P, JS).
 * - Parallel keyways: DIN 6885-1 (shaft groove N9, hub groove JS9, t1 / t2 tolerance +0.1 / +0.2).
 * - Gear data: ISO 21771 (geometry), ISO 1328-1 (accuracy grade), DIN 3960 (base tangent length Wk).
 * - Sheet metal bend data: DIN 6935 (via sheetMetalEngine).
 * - Surface texture indications: ISO 1302 (Ra values on functional faces).
 *
 * Every nominal size comes from the part parameters that also build the mesh (geometryFactory),
 * aligned with the tessellated bounding box — nothing is invented. Coordinates are part-local mm.
 */
import * as THREE from 'three';
import type { DesignPart } from './designStore';
import { ISO_METRIC_HOLES } from './holeStandards';
import { detectMeshFeature } from './assembly/mateGeometry';
import { calculateInvoluteGearSpecs } from '@/engines/math/gear-involute-factory';
import { calculateSheetMetalAnalysis, type SheetMetalSpec } from './sheetMetalEngine';
import { t12, t12f } from '@/locales/t12';
import { axisFeaturesOf } from './drawing/featureAxes';
import { keywayFor } from '@/cad/part/sketchHelpers';
import { analyzeRevolvedMesh } from './drawing/meshRevolve';
import { revolvedSpec } from './drawing/revolvedDims';

export type V3 = [number, number, number];
export type FitCode = 'h6' | 'h9' | 'h11' | 'H7' | 'N9' | 'P9' | 'JS9';

/** ISO 286-1 nominal size ranges (upper limits, mm). */
const SIZE_STEPS = [3, 6, 10, 18, 30, 50, 80, 120, 180, 250, 315, 400, 500];
/** ISO 286-1 Table 1 standard tolerance grades (µm) per size range. */
const IT: Record<6 | 7 | 9 | 11, number[]> = {
  6: [6, 8, 9, 11, 13, 16, 19, 22, 25, 29, 32, 36, 40],
  7: [10, 12, 15, 18, 21, 25, 30, 35, 40, 46, 52, 57, 63],
  9: [25, 30, 36, 43, 52, 62, 74, 87, 100, 115, 130, 140, 155],
  11: [60, 75, 90, 110, 130, 160, 190, 220, 250, 290, 320, 360, 400],
};
/** ISO 286-2 fundamental deviation p (µm); P9 hole: ES = −p (grades above IT7 carry no Δ). */
const P_DEV = [6, 12, 15, 18, 22, 26, 32, 37, 43, 50, 56, 62, 68];

const rangeIdx = (n: number) => {
  const i = SIZE_STEPS.findIndex((s) => n <= s);
  return i < 0 ? SIZE_STEPS.length - 1 : i;
};

/** Upper / lower deviation in mm for a nominal size and an ISO 286 tolerance class. */
export function iso286Limits(nominal: number, fit: FitCode): { upper: number; lower: number } {
  const i = rangeIdx(nominal);
  const um = (v: number) => v / 1000;
  switch (fit) {
    case 'h6': return { upper: 0, lower: -um(IT[6][i]) };
    case 'h9': return { upper: 0, lower: -um(IT[9][i]) };
    case 'h11': return { upper: 0, lower: -um(IT[11][i]) };
    case 'H7': return { upper: um(IT[7][i]), lower: 0 };
    case 'N9': return { upper: 0, lower: -um(IT[9][i]) };
    case 'P9': return { upper: -um(P_DEV[i]), lower: -um(P_DEV[i] + IT[9][i]) };
    case 'JS9': return { upper: um(IT[9][i] / 2), lower: -um(IT[9][i] / 2) };
  }
}

export const fmtMm = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return String(r).replace('-', '−');
};
const signed = (v: number) => (v === 0 ? '0' : `${v > 0 ? '+' : '−'}${Math.abs(Math.round(v * 1000) / 1000)}`);

/** "0/−0.013", "+0.018/0" or "±0.015". */
export function formatLimits(upper: number, lower: number): string {
  if (Math.abs(upper + lower) < 1e-9 && upper > 0) return `±${Math.round(upper * 1000) / 1000}`;
  return `${signed(upper)}/${signed(lower)}`;
}

export interface MfgDimVariant { a: V3; b: V3; side: V3 }

export interface MfgDim {
  id: string;
  /** Printed text, e.g. "Ø20 h6". */
  label: string;
  /** Limit deviations printed after the label, e.g. "0/−0.013". */
  tol?: string;
  /** Nominal size, mm. */
  value: number;
  feature: string;
  standard: string;
  /** ISO 1302 surface texture of the dimensioned feature, e.g. "Ra 0.8". */
  ra?: string;
  /** Placement candidates: a→b is the measured distance, side is where the dimension line goes. */
  variants: MfgDimVariant[];
  /** Local direction that should lie in the drawing plane (e.g. a shaft axis for Ø dimensions). */
  hint?: V3;
  /** Draw inside the feature outline (pockets, slots) when it is large enough on the sheet. */
  inside?: boolean;
  /** Callout that states this size instead when the sheet has no room for the dimension. */
  fallbackCallout?: string;
}

/** Running (superimposed) dimensions from a datum edge, ISO 129-1. */
export interface MfgOrdinate {
  id: string;
  feature: string;
  datum: V3;
  /** Unit measuring direction (local). */
  dir: V3;
  /** Where the running dimension line is placed (local). */
  side: V3;
  /** Normal of the face the features sit on — the view must look along it. */
  normal: V3;
  points: Array<{ p: V3; tag?: string }>;
}

/** Leader note on a feature seen face-on (holes, bores, pockets): ISO 129-1 §8 / ISO 6410 callouts. */
export interface MfgCallout {
  id: string;
  feature: string;
  /** The view must look along this local direction. */
  normal: V3;
  /** Feature centres (part-local mm); the leader goes to the first, every one gets a centre mark. */
  at: V3[];
  /** Feature radius, mm (0 for a point anchor). */
  r: number;
  lines: string[];
}

/** Where the feature dimensions came from. */
export type MfgFeatureSource = 'catalogue' | 'part-studio' | 'mesh' | 'none';

export interface PartManufacturingSpec {
  archetype: 'shaft' | 'gear' | 'sheet-metal' | 'plate' | 'general';
  dims: MfgDim[];
  ordinates: MfgOrdinate[];
  callouts: MfgCallout[];
  source: MfgFeatureSource;
  table?: { title: string; rows: Array<[string, string, string]> };
  notes: string[];
}

export interface LocalBox { min: V3; max: V3 }

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const X: V3 = [1, 0, 0], Y: V3 = [0, 1, 0], Z: V3 = [0, 0, 1];
const neg = (a: V3): V3 => [-a[0], -a[1], -a[2]];

/** DIN 6885-1 groove depth tolerance: +0.1 up to h = 6 (b ≤ 8), +0.2 above. */
const keyDepthTol = (b: number) => (b <= 8 ? 0.1 : 0.2);

/** Face frames for part.holes (same convention as the hole annotations on the sheet). */
const FACE_FRAME: Record<string, { n: V3; u: V3; v: V3 }> = {
  top: { n: Y, u: X, v: Z },
  bottom: { n: neg(Y), u: X, v: Z },
  front: { n: Z, u: X, v: Y },
  back: { n: neg(Z), u: neg(X), v: Y },
  right: { n: X, u: Z, v: Y },
  left: { n: neg(X), u: neg(Z), v: Y },
};

const isStandardGear = (part: DesignPart) => {
  const p = part.params || {};
  if (part.kind !== 'gear-blank') return false;
  if (p.form && !['spur', 'helical'].includes(p.form)) return false;
  if (Number(p.sprocketPitch || p.pitchMm) > 0) return false;
  return !(p.isInternal || p.gearType === 'internal');
};

/**
 * Manufacturing dimensions, data table and notes of one part.
 * `box` is the part's tessellated bounding box in part-local mm (used to align the analytic
 * feature positions with the mesh, and as the datum for running dimensions).
 */
export function extractPartManufacturingSpec(part: DesignPart, lang: string = 'en', box?: LocalBox, geometry?: THREE.BufferGeometry): PartManufacturingSpec {
  const p = part.params || {};
  const L = (en: string, tr: string) => t12(lang, en, tr);
  const dims: MfgDim[] = [];
  const notes: string[] = [];
  let table: PartManufacturingSpec['table'];
  let archetype: PartManufacturingSpec['archetype'] = 'general';

  if (part.kind === 'keyway-shaft' || part.kind === 'd-shaft') {
    archetype = 'shaft';
    const d = Number(p.diameter || 20);
    const R = d / 2;
    const len = Number(p.length || (part.kind === 'd-shaft' ? 50 : 60));
    // geometryFactory centres the bounding box; the keyway / flat trims the +X side, so the
    // shaft axis sits at box.min.x + R rather than at 0.
    const ox = box ? box.min[0] + R : 0;
    const oy = box ? (box.min[1] + box.max[1]) / 2 : 0;
    const oz = box ? (box.min[2] + box.max[2]) / 2 : 0;
    const at = (x: number, y: number, z: number): V3 => [ox + x, oy + y, oz + z];
    const zEnd = -len / 2;

    const h6 = iso286Limits(d, 'h6');
    dims.push({
      id: 'shaft-d', label: `Ø${fmtMm(d)} h6`, tol: formatLimits(h6.upper, h6.lower), value: d,
      feature: L('Shaft journal', 'Mil yatak yüzeyi'), standard: 'ISO 286-2', ra: 'Ra 0.8',
      hint: Z,
      variants: [
        { a: at(0, -R, zEnd), b: at(0, R, zEnd), side: neg(Z) },
        { a: at(-R, 0, zEnd), b: at(R, 0, zEnd), side: neg(Z) },
        { a: at(0, -R, -zEnd), b: at(0, R, -zEnd), side: Z },
        { a: at(-R, 0, -zEnd), b: at(R, 0, -zEnd), side: Z },
      ],
    });
    dims.push({
      id: 'shaft-l', label: fmtMm(len), tol: 'ISO 2768-m', value: len,
      feature: L('Shaft length', 'Mil boyu'), standard: 'ISO 2768-1',
      variants: [
        { a: at(0, -R, zEnd), b: at(0, -R, -zEnd), side: neg(Y) },
        { a: at(0, R, zEnd), b: at(0, R, -zEnd), side: Y },
        { a: at(-R, 0, zEnd), b: at(-R, 0, -zEnd), side: neg(X) },
      ],
    });

    if (part.kind === 'keyway-shaft') {
      const b = Number(p.keyWidth || 6);
      const t1 = Number(p.keyDepth || 3.5);
      const n9 = iso286Limits(b, 'N9');
      dims.push({
        id: 'key-b', label: `${fmtMm(b)} N9`, tol: formatLimits(n9.upper, n9.lower), value: b,
        feature: L('Keyway width (shaft)', 'Kama kanalı genişliği (mil)'), standard: 'DIN 6885-1', ra: 'Ra 3.2',
        variants: [{ a: at(R, -b / 2, zEnd), b: at(R, b / 2, zEnd), side: X }],
      });
      // DIN 6885-1 practice: dimension the groove bottom from the opposite side, d − t1.
      const tol = keyDepthTol(b);
      dims.push({
        id: 'key-t1', label: fmtMm(d - t1), tol: `0/−${tol}`, value: d - t1,
        feature: t12f(lang, 'Keyway depth t1 = {t1}', 'Kama kanalı derinliği t1 = {t1}', { t1: fmtMm(t1) }), standard: 'DIN 6885-1',
        variants: [
          { a: at(-R, 0, zEnd), b: at(R - t1, 0, zEnd), side: neg(Y) },
          { a: at(-R, 0, zEnd), b: at(R - t1, 0, zEnd), side: Y },
        ],
      });
      notes.push(t12f(
        lang,
        'Keyway DIN 6885-1 A {b}×{t1}, groove width N9, t1 +{tol}, through.',
        'Kama kanalı DIN 6885-1 A {b}×{t1}, kanal genişliği N9, t1 +{tol}, boydan boya.',
        { b: fmtMm(b), t1: fmtMm(t1), tol },
      ));
    } else {
      const flat = Math.min(R - 0.1, Number(p.flatOffset || 7));
      dims.push({
        id: 'flat', label: fmtMm(R + flat), tol: '0/−0.1', value: R + flat,
        feature: L('Flat (D-profile)', 'Düz yüzey (D profil)'), standard: 'ISO 129-1', ra: 'Ra 1.6',
        variants: [
          { a: at(-R, 0, zEnd), b: at(flat, 0, zEnd), side: neg(Y) },
          { a: at(-R, 0, zEnd), b: at(flat, 0, zEnd), side: Y },
        ],
      });
    }
    notes.push(L('Break sharp edges 0.3×45° (ISO 13715); journal Ra 0.8, remaining surfaces Ra 3.2.',
      'Keskin kenarlar 0.3×45° kırılacak (ISO 13715); yatak yüzeyi Ra 0.8, diğer yüzeyler Ra 3.2.'));
  } else if (isStandardGear(part)) {
    archetype = 'gear';
    const mod = Number(p.module || 1.5);
    const z = Math.max(4, Math.round(p.teeth || 24));
    const alpha = Number(p.pressureAngle || 20);
    const beta = Number(p.helixAngle || 0);
    const xShift = Number(p.profileShift ?? p.x ?? 0);
    const bFace = Number(p.depth || 15);
    const bore = p.bore > 0 ? Number(p.bore) : (p.boreDiameter > 0 ? Number(p.boreDiameter) : undefined);
    const hasKeyway = p.hasKeyway !== false;
    const s = calculateInvoluteGearSpecs({ module: mod, teeth: z, pressureAngle: alpha, helixAngle: beta, profileShift: xShift, boreDiameter: bore, hasKeyway });
    const ra = s.outsideRadius;
    const rb = s.boreDiameter / 2;
    const yA = -bFace / 2, yB = bFace / 2;
    // Gear axis is local Y (finishAxialSolid); radial directions X and Z.
    const radial: V3[] = [X, Z];

    const h11 = iso286Limits(s.outsideDiameter, 'h11');
    dims.push({
      id: 'gear-da', label: `Ø${fmtMm(Math.round(s.outsideDiameter * 100) / 100)} h11`, tol: formatLimits(h11.upper, h11.lower), value: s.outsideDiameter,
      feature: L('Tip diameter da', 'Diş üstü çapı da'), standard: 'ISO 21771 / ISO 286-2', ra: 'Ra 3.2', hint: Y,
      variants: radial.flatMap((u) => [
        { a: add(mul(u, -ra), mul(Y, yA)), b: add(mul(u, ra), mul(Y, yA)), side: neg(Y) },
        { a: add(mul(u, -ra), mul(Y, yB)), b: add(mul(u, ra), mul(Y, yB)), side: Y },
      ]),
    });
    dims.push({
      id: 'gear-b', label: fmtMm(bFace), tol: 'ISO 2768-m', value: bFace,
      feature: L('Face width b', 'Diş genişliği b'), standard: 'ISO 21771',
      variants: [X, neg(X), Z, neg(Z)].map((u) => ({ a: add(mul(u, ra), mul(Y, yA)), b: add(mul(u, ra), mul(Y, yB)), side: u })),
    });
    if (rb > 0) {
      const H7 = iso286Limits(s.boreDiameter, 'H7');
      dims.push({
        id: 'gear-bore', label: `Ø${fmtMm(s.boreDiameter)} H7`, tol: formatLimits(H7.upper, H7.lower), value: s.boreDiameter,
        feature: L('Bore', 'Göbek deliği'), standard: 'ISO 286-2', ra: 'Ra 1.6', hint: Y,
        variants: radial.flatMap((u) => [
          { a: add(mul(u, -rb), mul(Y, yB)), b: add(mul(u, rb), mul(Y, yB)), side: Y },
          { a: add(mul(u, -rb), mul(Y, yA)), b: add(mul(u, rb), mul(Y, yA)), side: neg(Y) },
        ]),
      });
      if (hasKeyway && s.keyway.width > 0) {
        const bk = s.keyway.width, t = s.keyway.depth;
        const js9 = iso286Limits(bk, 'JS9');
        // Hub groove opens towards local −Z (contour +Y after finishAxialSolid).
        dims.push({
          id: 'hub-b', label: `${fmtMm(bk)} JS9`, tol: formatLimits(js9.upper, js9.lower), value: bk,
          feature: L('Hub keyway width', 'Göbek kama kanalı genişliği'), standard: 'DIN 6885-1', ra: 'Ra 3.2',
          variants: [{ a: [-bk / 2, 0, -(rb + t)], b: [bk / 2, 0, -(rb + t)], side: neg(Z) }],
        });
        const tol = keyDepthTol(bk);
        dims.push({
          id: 'hub-t2', label: fmtMm(s.boreDiameter + t), tol: `+${tol}/0`, value: s.boreDiameter + t,
          feature: L('Hub keyway depth (d + t2)', 'Göbek kama derinliği (d + t2)'), standard: 'DIN 6885-1',
          variants: [{ a: [0, 0, rb], b: [0, 0, -(rb + t)], side: X }, { a: [0, 0, rb], b: [0, 0, -(rb + t)], side: neg(X) }],
        });
      }
    }

    // DIN 3960 base tangent length over k teeth (span measurement for the gear cutter).
    const aRad = (alpha * Math.PI) / 180;
    const k = Math.max(2, Math.round((z * alpha) / 180 + 0.5));
    const invA = Math.tan(aRad) - aRad;
    const wk = mod * Math.cos(aRad) * (Math.PI * (k - 0.5) + z * invA) + 2 * xShift * mod * Math.sin(aRad);
    const grade = Number(p.qualityGrade || p.accuracyGrade || 7);
    const f = (v: number) => fmtMm(Math.round(v * 1000) / 1000);
    const rows: Array<[string, string, string]> = [
      [L('Normal module', 'Normal modül'), 'mn', `${f(mod)} mm`],
      [L('Number of teeth', 'Diş sayısı'), 'z', String(z)],
      [L('Pressure angle', 'Kavrama açısı'), 'αn', `${f(alpha)}°`],
      [L('Helix angle', 'Helis açısı'), 'β', beta ? `${f(Math.abs(beta))}° ${beta > 0 ? 'RH' : 'LH'}` : '0°'],
      [L('Profile shift coeff.', 'Profil kaydırma'), 'x', f(xShift)],
      [L('Reference diameter', 'Taksimat çapı'), 'd', `Ø${f(s.pitchDiameter)}`],
      [L('Tip diameter', 'Diş üstü çapı'), 'da', `Ø${f(s.outsideDiameter)}`],
      [L('Root diameter', 'Diş dibi çapı'), 'df', `Ø${f(s.rootDiameter)}`],
      [L('Face width', 'Diş genişliği'), 'b', `${f(bFace)} mm`],
      [t12f(lang, 'Base tangent length (k = {k})', 'Diş kalınlığı ölçüsü (k = {k})', { k }), 'Wk', `${f(wk)} mm`],
      [L('Accuracy grade', 'Kalite sınıfı'), 'Q', `${grade} (ISO 1328-1)`],
    ];
    if (p.centerDistance > 0) rows.push([L('Centre distance', 'Eksen mesafesi'), 'a', `${f(Number(p.centerDistance))} mm`]);
    table = { title: L('GEAR DATA (ISO 21771 / ISO 1328-1)', 'DİŞLİ VERİLERİ (ISO 21771 / ISO 1328-1)'), rows };
    notes.push(L('Tooth flanks Ra 1.6 (ISO 1302); bore H7 Ra 1.6; edges chamfered 0.5×45°.',
      'Diş yanakları Ra 1.6 (ISO 1302); göbek deliği H7 Ra 1.6; kenarlar 0.5×45° pahlı.'));
  } else if (p.sheetMetalSpec) {
    archetype = 'sheet-metal';
    const spec = p.sheetMetalSpec as SheetMetalSpec;
    try {
      const an = calculateSheetMetalAnalysis(spec);
      const rows: Array<[string, string, string]> = [
        [L('Sheet thickness', 'Sac kalınlığı'), 't', `${fmtMm(spec.thickness)} mm`],
        ...an.rows.slice(0, 6).map((r) => [
          `${L('Bend', 'Büküm')} ${r.index + 1}`,
          `${fmtMm(r.angle)}° R${fmtMm(r.radius)}`,
          `K ${fmtMm(Math.round(r.kFactor * 100) / 100)} · BA ${fmtMm(Math.round(r.ba * 100) / 100)} · ${fmtMm(Math.round(r.bendLineMm * 10) / 10)}`,
        ] as [string, string, string]),
        [L('Flat blank length', 'Açınım boyu'), 'Lf', `${fmtMm(Math.round(an.totalFlatLengthMm * 10) / 10)} mm`],
      ];
      table = { title: L('BEND DATA (DIN 6935)', 'BÜKÜM VERİLERİ (DIN 6935)'), rows };
      notes.push(L('Bend lines measured from the left edge of the flat blank; inside radii as listed.',
        'Büküm çizgileri açınımın sol kenarından ölçülür; iç radyuslar tablodaki gibidir.'));
    } catch {
      /* incomplete spec — overall dimensions only */
    }
  } else if ((part.holes?.length ?? 0) > 0 || /plate|bracket|beam|channel/i.test(part.kind || '')) {
    archetype = 'plate';
  }

  const feat = extractFeatureDimensions(part, lang, box, geometry);
  dims.push(...feat.dims);
  notes.push(...feat.notes);
  if (feat.archetype) archetype = feat.archetype;
  else if (archetype === 'general' && feat.source !== 'none') archetype = 'plate';

  return { archetype, dims, ordinates: feat.ordinates, callouts: feat.callouts, source: feat.source, table: table ?? feat.table, notes };
}

/* ── Feature dimensions for prismatic, Part Studio and imported parts ─────────────────────────── */

interface FeatureResult {
  /** body of revolution measured on the mesh: archetype and data table (gears) */
  archetype?: PartManufacturingSpec['archetype'];
  table?: PartManufacturingSpec['table'];
  dims: MfgDim[];
  ordinates: MfgOrdinate[];
  callouts: MfgCallout[];
  notes: string[];
  source: MfgFeatureSource;
}

type Frame = { n: V3; u: V3; v: V3 };
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const r1 = (v: number) => Math.round(v * 10) / 10;
/** Unit axis vector if `d` is (within 1°) parallel to a local axis, else null. */
const axisAligned = (d: V3): V3 | null => {
  const i = [0, 1, 2].reduce((m, k) => (Math.abs(d[k]) > Math.abs(d[m]) ? k : m), 0);
  if (Math.abs(d[i]) < 0.9998) return null;
  const out: V3 = [0, 0, 0];
  out[i] = Math.sign(d[i]);
  return out;
};
const extentAlong = (box: LocalBox | undefined, n: V3) => {
  if (!box) return Infinity;
  const i = n.findIndex((c) => c !== 0);
  return i < 0 ? Infinity : box.max[i] - box.min[i];
};
const absV = (a: V3): V3 => [Math.abs(a[0]), Math.abs(a[1]), Math.abs(a[2])];

/** Depth text: "THRU" or "↧ 12" (ISO 129-1 depth symbol). */
const depthText = (lang: string, through: boolean, depth: number) => (through ? t12(lang, 'THRU', 'BOYDAN BOYA') : `↧ ${fmtMm(r1(depth))}`);

/**
 * Hole callout text per ISO 273 (clearance, medium series, H13), ISO 965 (6H internal thread),
 * DIN 974-1 counterbores and ISO 15065 90° countersinks.
 */
function holeCalloutLines(
  lang: string,
  h: { type: string; size: string; diameter?: number; depth: number; through: boolean; cbore?: [number, number]; csink?: [number, number]; pitch?: number },
): string[] {
  const std = ISO_METRIC_HOLES.find((s) => s.size === h.size);
  const nominal = std ? std.nominalDiameter : (parseFloat(String(h.size).replace(/[^\d.]/g, '')) || h.diameter || 6);
  const clear = h.diameter && !std ? h.diameter : std ? std.clearanceMedium : nominal;
  const depth = depthText(lang, h.through, h.depth);
  switch (h.type) {
    case 'tap':
    case 'tapped': {
      const pitch = h.pitch || std?.coarsePitch || 1;
      const drill = std ? std.tapDrillDiameter : Math.round((nominal - pitch) * 100) / 100;
      return [`M${fmtMm(nominal)}×${fmtMm(pitch)}-6H ${depth}`, t12f(lang, 'tap drill Ø{d}', 'kılavuz matkabı Ø{d}', { d: fmtMm(drill) })];
    }
    case 'counterbore': {
      const [cd, ch] = h.cbore || [std?.counterboreDiameter ?? clear * 1.8, std?.counterboreDepth ?? nominal];
      return [`Ø${fmtMm(clear)} H13 ${depth}`, `⌴ Ø${fmtMm(cd)} ↧ ${fmtMm(ch)}`];
    }
    case 'countersink': {
      const [cd, ang] = h.csink || [std?.countersinkDiameter ?? clear * 2, 90];
      return [`Ø${fmtMm(clear)} H13 ${depth}`, `⌵ Ø${fmtMm(cd)} × ${fmtMm(ang)}°`];
    }
    case 'simple':
      return [`Ø${fmtMm(h.diameter || clear)} ${depth}`];
    default:
      return [`Ø${fmtMm(clear)} H13 ${depth}`];
  }
}

/** Group identical holes into one "n×" callout. */
function pushGrouped(out: MfgCallout[], key: string, base: Omit<MfgCallout, 'at' | 'id'>, at: V3) {
  const hit = out.find((c) => c.id === key);
  if (hit) hit.at.push(at);
  else out.push({ ...base, id: key, at: [at] });
}
const finishGroups = (cs: MfgCallout[]) => {
  for (const c of cs) if (c.at.length > 1) c.lines = [`${c.at.length}× ${c.lines[0]}`, ...c.lines.slice(1)];
};

/** Running dimensions of feature centres on one face, from the box minimum edges. */
function runningDims(lang: string, id: string, fr: Frame, pts: Array<{ p: V3; tag?: string }>, box: LocalBox): MfgOrdinate[] {
  const out: MfgOrdinate[] = [];
  for (const [dir, other] of [[fr.u, fr.v], [fr.v, fr.u]] as Array<[V3, V3]>) {
    const ai = dir.findIndex((c) => c !== 0);
    const oi = other.findIndex((c) => c !== 0);
    if (ai < 0 || oi < 0) continue;
    const datum: V3 = [0, 0, 0];
    datum[ai] = box.min[ai];
    datum[oi] = box.min[oi];
    const unique = new Map<number, { p: V3; tag?: string }>();
    for (const pt of pts.slice(0, 16)) unique.set(r1(pt.p[ai]), { p: [...pt.p] as V3, tag: pt.tag });
    const sorted = [...unique.values()].sort((a, b) => a.p[ai] - b.p[ai]);
    if (sorted.every((pt) => Math.abs(pt.p[ai] - box.min[ai]) < 0.05)) continue;
    out.push({
      id: `ord-${id}-${ai}`,
      feature: t12f(lang, 'Feature positions ({face})', 'Özellik konumları ({face})', { face: id }),
      datum, dir: absV(dir), side: neg(absV(other)), normal: fr.n, points: sorted,
    });
  }
  return out;
}

/** Width / length of a rectangular feature in a face frame (centre c, sizes along u and v). */
function rectDims(id: string, feature: string, c: V3, fr: Frame, wu: number, lv: number, standard: string, fallbackCallout?: string): MfgDim[] {
  const at = (su: number, sv: number) => add(c, add(mul(fr.u, su), mul(fr.v, sv)));
  return [
    {
      id: `${id}-w`, label: fmtMm(r1(wu)), value: wu, feature, standard, inside: true, fallbackCallout,
      variants: [
        { a: at(-wu / 2, -lv / 2), b: at(wu / 2, -lv / 2), side: neg(fr.v) },
        { a: at(-wu / 2, lv / 2), b: at(wu / 2, lv / 2), side: fr.v },
      ],
    },
    {
      id: `${id}-l`, label: fmtMm(r1(lv)), value: lv, feature, standard, inside: true, fallbackCallout,
      variants: [
        { a: at(wu / 2, -lv / 2), b: at(wu / 2, lv / 2), side: fr.u },
        { a: at(-wu / 2, -lv / 2), b: at(-wu / 2, lv / 2), side: neg(fr.u) },
      ],
    },
  ];
}

interface PlaneLike { origin: V3; normal: V3; xDir: V3 }
interface PsFeature {
  id: string;
  type: string;
  name?: string;
  suppressed?: boolean;
  operation?: string;
  sketchId?: string;
  distance?: number;
  plane?: PlaneLike;
  sketch?: { points: Record<string, { x: number; y: number }>; entities: Array<{ id: string; type: string; c?: string; r?: number; p1?: string; p2?: string; construction?: boolean; centerline?: boolean }> };
  holeType?: string;
  standardSize?: string;
  diameter?: number;
  depth?: number;
  isThroughAll?: boolean;
  threadPitch?: number;
  cboreDiameter?: number;
  cboreDepth?: number;
  csinkDiameter?: number;
  csinkAngle?: number;
  center?: { x: number; y: number };
  kind?: string;
  radius?: number;
}

const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm3 = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/**
 * DIN 6885-1 shaft keyway from a Part Studio cut: a profile on a plane across the shaft axis, offset
 * radially from it and reaching the surface. Dimensions per DIN 6885-1 practice: width b with the N9
 * groove tolerance (ISO 286-2), groove bottom from the opposite side d − t1 with 0/−Δt1, keyway length
 * and its position from the shaft end. The keyway row of the shaft diameter is cross-checked.
 */
function keywayDims(
  f: PsFeature,
  sk: Required<Pick<PsFeature, 'plane' | 'sketch'>>,
  R: number,
  shaftAxis: V3,
  shaftStart: V3,
  L: (en: string, tr: string) => string,
): { dims: MfgDim[]; note: string } | null {
  const pl = sk.plane;
  const n = norm3(pl.normal), x = norm3(pl.xDir);
  const y = norm3([n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]]);
  if (Math.abs(dot(n, shaftAxis)) < 0.9998) return null;
  const ents = sk.sketch.entities.filter((e) => !e.construction && !e.centerline);
  if (ents.some((e) => e.type === 'circle')) return null;
  const rel = sub3(shaftStart, pl.origin);
  const cu = dot(rel, x), cv = dot(rel, y);
  const pts = ents.filter((e) => e.type === 'line' || e.type === 'arc')
    .flatMap((e) => [e.p1, e.p2]).map((id) => (id ? sk.sketch.points[id] : undefined))
    .filter((q): q is { x: number; y: number } => !!q).map((q) => [q.x - cu, q.y - cv] as [number, number]);
  if (pts.length < 3) return null;
  const mc = pts.reduce((m, q) => [m[0] + q[0] / pts.length, m[1] + q[1] / pts.length], [0, 0]);
  const mcl = Math.hypot(mc[0], mc[1]);
  if (mcl < R * 0.3) return null;
  const rd: [number, number] = [mc[0] / mcl, mc[1] / mcl], wd: [number, number] = [-rd[1], rd[0]];
  const rad = pts.map((q) => q[0] * rd[0] + q[1] * rd[1]), wid = pts.map((q) => q[0] * wd[0] + q[1] * wd[1]);
  const bottom = Math.min(...rad), top = Math.max(...rad);
  const b = Math.max(...wid) - Math.min(...wid);
  if (!(bottom > 0 && bottom < R && top >= R - 0.01 && b < R * 1.2)) return null;
  const t1 = R - bottom;
  const r3 = norm3(add(mul(x, rd[0]), mul(y, rd[1]))), w3 = norm3(add(mul(x, wd[0]), mul(y, wd[1])));
  const ax = norm3(shaftAxis);
  const dist = Number(f.distance || 0);
  const dirSign = (f as { direction?: string }).direction === 'reverse' ? -1 : 1;
  const sOff = dot(sub3(pl.origin, shaftStart), ax);
  const sEnd = sOff + dirSign * dot(n, ax) * dist;
  const t0 = Math.max(0, Math.min(sOff, sEnd)), tE = Math.max(sOff, sEnd);
  const tm = (t0 + tE) / 2;
  const P = (t: number, rho: number, w: number): V3 => add(shaftStart, add(mul(ax, t), add(mul(r3, rho), mul(w3, w))));
  const d = 2 * R;
  const n9 = iso286Limits(b, 'N9');
  const dt = keyDepthTol(b);
  const row = keywayFor(d);
  const fid = f.id;
  const dims: MfgDim[] = [
    {
      id: `ps-${fid}-key-b`, label: `${fmtMm(r1(b))} N9`, tol: formatLimits(n9.upper, n9.lower), value: b,
      feature: L('Keyway width (shaft)', 'Kama kanalı genişliği (mil)'), standard: 'DIN 6885-1 / ISO 286-2', ra: 'Ra 3.2',
      variants: [
        { a: P(t0, R, -b / 2), b: P(t0, R, b / 2), side: neg(ax) },
        { a: P(tm, R, -b / 2), b: P(tm, R, b / 2), side: r3 },
      ],
    },
    {
      id: `ps-${fid}-key-t1`, label: fmtMm(r1(d - t1)), tol: `0/−${dt}`, value: d - t1,
      feature: `${L('Keyway depth', 'Kama kanalı derinliği')} t1 = ${fmtMm(r1(t1))}`, standard: 'DIN 6885-1',
      variants: [
        { a: P(t0, -R, 0), b: P(t0, bottom, 0), side: neg(ax) },
        { a: P(tE, -R, 0), b: P(tE, bottom, 0), side: ax },
        { a: P(tm, -R, 0), b: P(tm, bottom, 0), side: w3 },
      ],
    },
    {
      id: `ps-${fid}-key-l`, label: fmtMm(r1(tE - t0)), value: tE - t0, feature: L('Keyway length', 'Kama kanalı boyu'), standard: 'ISO 129-1',
      variants: [{ a: P(t0, R, 0), b: P(tE, R, 0), side: r3 }, { a: P(t0, R, b / 2), b: P(tE, R, b / 2), side: w3 }],
    },
  ];
  if (t0 > 0.05) {
    dims.push({
      id: `ps-${fid}-key-pos`, label: fmtMm(r1(t0)), value: t0, feature: L('Keyway position', 'Kama kanalı konumu'), standard: 'ISO 129-1',
      variants: [{ a: P(0, R, 0), b: P(t0, R, 0), side: r3 }],
    });
  }
  const rowOk = row && Math.abs(row.b - b) < 0.05 && Math.abs(row.t1 - t1) < 0.05;
  const note = `${L('Keyway', 'Kama kanalı')} DIN 6885-1 A ${fmtMm(r1(b))}×${fmtMm(r1(t1))}${row ? (rowOk ? ` (row d ${fmtMm(d)})` : ` — DIN 6885-1 row for Ø${fmtMm(d)} is ${row.b}×${row.t1}`) : ''}, ${L('groove width', 'kanal genişliği')} N9, t1 +${dt}.`;
  return { dims, note };
}

function extractFeatureDimensions(part: DesignPart, lang: string, box?: LocalBox, geometry?: THREE.BufferGeometry): FeatureResult {
  const L = (en: string, tr: string) => t12(lang, en, tr);
  const res: FeatureResult = { dims: [], ordinates: [], callouts: [], notes: [], source: 'none' };
  const positions = new Map<string, { fr: Frame; pts: Array<{ p: V3; tag?: string }> }>();
  const addPos = (key: string, fr: Frame, p: V3, tag: string) => {
    const e = positions.get(key) || { fr, pts: [] };
    e.pts.push({ p, tag });
    positions.set(key, e);
  };

  // 1. Catalogue holes and surface cuts (part.holes / part.cuts, geometryFactory conventions).
  const holes = part.holes || [];
  holes.forEach((h, i) => {
    const face = h.face || 'top';
    const fr = FACE_FRAME[face] || FACE_FRAME.top;
    const c = add(mul(fr.u, h.x), mul(fr.v, h.y));
    const through = h.isThroughAll !== false;
    const lines = holeCalloutLines(lang, { type: h.type, size: h.size, diameter: h.diameter, depth: h.depth || 15, through });
    const std = ISO_METRIC_HOLES.find((s) => s.size === h.size);
    const r = (h.diameter || (std ? (h.type === 'tap' ? std.nominalDiameter : std.clearanceMedium) : 6)) / 2;
    pushGrouped(res.callouts, `hole-${face}-${h.type}-${h.size}-${through ? 'T' : h.depth}`, { feature: L('Hole', 'Delik'), normal: fr.n, r, lines }, c);
    addPos(face, fr, c, `H${i + 1}`);
  });
  const cuts = part.cuts || [];
  cuts.forEach((cut, i) => {
    if (!['rect', 'slot', 'circle'].includes(cut.type) || cut.cutOp === 'revolve' || cut.cutOp === 'helix' || (cut.profile && cut.profile.length >= 3)) return;
    const face = cut.face || 'top';
    const fr = FACE_FRAME[face] || FACE_FRAME.top;
    const c = add(mul(fr.u, cut.x), mul(fr.v, cut.y));
    const through = cut.isThroughAll === true;
    const depth = depthText(lang, through, cut.depth || 10);
    const id = `cut${i + 1}`;
    const square = !cut.angle || Math.abs(((cut.angle % 90) + 90) % 90) < 0.01;
    if (cut.type === 'circle') {
      const d = cut.diameter || 25;
      res.callouts.push({ id, feature: L('Circular pocket', 'Dairesel cep'), normal: fr.n, at: [c], r: d / 2, lines: [`Ø${fmtMm(d)} ${depth}`] });
    } else if (cut.type === 'slot') {
      // geometryFactory: slot length along the face u axis, width along v, round ends.
      const len = cut.length || cut.width || 40, w = cut.width || 12;
      if (square) res.dims.push(...rectDims(id, L('Slot', 'Kanal'), c, fr, len, w, 'ISO 129-1', id));
      // The R callout points at an end radius (leader to the arc, centre mark on its centre).
      const endCentre = add(c, mul(fr.u, Math.max(0, len / 2 - w / 2)));
      res.callouts.push({ id, feature: L('Slot', 'Kanal'), normal: fr.n, at: [endCentre], r: w / 2, lines: [`2× R${fmtMm(r1(w / 2))}`, depth] });
    } else {
      // geometryFactory: pocket width along u, length along v.
      const w = cut.width || 30, len = cut.length || 40;
      if (square) res.dims.push(...rectDims(id, L('Pocket', 'Cep'), c, fr, w, len, 'ISO 129-1', id));
      res.callouts.push({ id, feature: L('Pocket', 'Cep'), normal: fr.n, at: [c], r: 0, lines: [depth] });
    }
    addPos(face, fr, c, `C${i + 1}`);
  });
  if (holes.length || cuts.length) res.source = 'catalogue';

  // 2. Part Studio feature history (part-local mm = Part Studio mm, see PartStudioHost).
  const doc = part.partDoc as { features?: PsFeature[] } | undefined;
  const features = Array.isArray(doc?.features) ? doc!.features.filter((f) => !f.suppressed) : [];
  // Sheet-metal parts: Part Studio cuts are merged into the flat pattern (syncDocCuts) and dimensioned
  // there (drawingFlatView.ts); dimensioning them again on the folded views would state each feature
  // twice (ISO 129-1) and crowd the views.
  const sp = (part.params || {}) as { sheetMetalModel?: unknown; sheetMetalSpec?: unknown };
  const isSheet = !!(sp.sheetMetalModel || sp.sheetMetalSpec);
  if (features.length && !isSheet) {
    const sketches = new Map(features.filter((f) => f.type === 'sketch').map((f) => [f.id, f]));
    const basis = (pl: PlaneLike) => {
      const n = new THREE.Vector3(...pl.normal).normalize();
      const x = new THREE.Vector3(...pl.xDir).normalize();
      const y = new THREE.Vector3().crossVectors(n, x).normalize();
      return { o: pl.origin, n: n.toArray() as V3, x: x.toArray() as V3, y: y.toArray() as V3 };
    };
    type Basis = ReturnType<typeof basis>;
    const toLocal = (b: Basis, u: number, v: number): V3 => add(b.o, add(mul(b.x, u), mul(b.y, v)));
    const frameOf = (b: Basis): Frame | null => {
      const n = axisAligned(b.n), u = axisAligned(b.x), v = axisAligned(b.y);
      return n && u && v ? { n, u, v } : null;
    };
    let hCount = 0, cCount = 0;
    const fillets: number[] = [], chamfers: number[] = [];
    // Exact feature axes (holes incl. sketch points and patterns, the shaft blank): drawing/featureAxes.ts
    const boxExtent = (s0: V3, a: V3) => {
      if (!box) return 0;
      let t = Infinity;
      for (let i = 0; i < 3; i++) {
        if (Math.abs(a[i]) < 1e-9) continue;
        const lim = a[i] > 0 ? box.max[i] : box.min[i];
        t = Math.min(t, (lim - s0[i]) / a[i]);
      }
      return Number.isFinite(t) && t > 0 ? t : 0;
    };
    const axisGroups = axisFeaturesOf(doc as { features?: unknown[] }, boxExtent);
    const shaft = axisGroups.find((g) => g.kind === 'shaft' && g.r > 0 && axisAligned(g.instances[0].axis));
    const shaftAxis = shaft ? axisAligned(shaft.instances[0].axis)! : null;
    if (shaft && shaftAxis) {
      // ISO 129-1: shaft diameter with the Ø symbol, seen in a view along which the axis lies in the plane
      const s0 = shaft.instances[0];
      const d = 2 * shaft.r, R = shaft.r, len = s0.length;
      const radial: V3[] = [X, Y, Z].filter((u) => Math.abs(dot(u, shaftAxis)) < 0.01);
      const end = add(s0.start, mul(s0.axis, len));
      res.dims.push({
        id: `ps-shaft-d`, label: `Ø${fmtMm(r1(d))}`, value: d, feature: L('Shaft diameter', 'Mil çapı'), standard: 'ISO 129-1', hint: shaftAxis,
        variants: radial.flatMap((u) => [
          { a: add(end, mul(u, -R)), b: add(end, mul(u, R)), side: s0.axis },
          { a: add(s0.start, mul(u, -R)), b: add(s0.start, mul(u, R)), side: neg(s0.axis) },
        ]),
      });
    }
    for (const f of features) {
      if (f.type === 'extrude' && f.operation === 'cut' && f.sketchId && shaft && shaftAxis) {
        // DIN 6885-1 keyway: a cut profile on a plane across the shaft axis, offset from the axis
        const sk = sketches.get(f.sketchId);
        const kw = sk?.plane && sk.sketch ? keywayDims(f, sk as Required<Pick<PsFeature, 'plane' | 'sketch'>>, shaft.r, shaftAxis, shaft.instances[0].start, L) : null;
        if (kw) { res.dims.push(...kw.dims); res.notes.push(kw.note); continue; }
      }
      if (f.type === 'extrude' && f.operation === 'cut' && f.sketchId) {
        const sk = sketches.get(f.sketchId);
        if (!sk?.plane || !sk.sketch) continue;
        const b = basis(sk.plane);
        const fr = frameOf(b);
        const dist = Number(f.distance || 0);
        const through = dist >= extentAlong(box, fr?.n ?? Z) - 0.01;
        const depth = depthText(lang, through, dist);
        const pts = sk.sketch.points;
        const ents = sk.sketch.entities.filter((e) => !e.construction && !e.centerline);
        for (const e of ents.filter((e) => e.type === 'circle')) {
          const c = e.c ? pts[e.c] : undefined;
          if (!c || !e.r) continue;
          const at = toLocal(b, c.x, c.y);
          pushGrouped(res.callouts, `ps-${f.id}-${r1(e.r)}`, { feature: L('Extrude cut hole', 'Ekstrüzyon kesme deliği'), normal: b.n, r: e.r, lines: [`Ø${fmtMm(r1(2 * e.r))} ${depth}`] }, at);
          if (fr) addPos(`ps-${fr.n.join('')}`, fr, at, `H${++hCount}`);
        }
        const linePts = ents
          .filter((e) => e.type === 'line' || e.type === 'arc')
          .flatMap((e) => [e.p1, e.p2].map((id) => (id ? pts[id] : undefined)).filter((q): q is { x: number; y: number } => !!q));
        if (linePts.length >= 3) {
          const us = linePts.map((q) => q.x), vs = linePts.map((q) => q.y);
          const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
          const c = toLocal(b, (u0 + u1) / 2, (v0 + v1) / 2);
          const name = String(f.name || L('Extrude cut', 'Ekstrüzyon kes'));
          if (fr && u1 - u0 > 0.05 && v1 - v0 > 0.05) {
            res.dims.push(...rectDims(`ps-${f.id}`, name, c, fr, u1 - u0, v1 - v0, 'ISO 129-1', `ps-${f.id}-depth`));
            addPos(`ps-${fr.n.join('')}`, fr, c, `C${++cCount}`);
          }
          // ISO 129-1: corner radii of the profile ("4× R4"), stated once with the pocket depth
          const radii = ents.filter((e) => e.type === 'arc' && e.c && e.p1 && pts[e.c] && pts[e.p1])
            .map((e) => r1(Math.hypot(pts[e.p1!].x - pts[e.c!].x, pts[e.p1!].y - pts[e.c!].y)));
          const rLine = radii.length && radii.every((r) => r === radii[0]) ? `${radii.length > 1 ? `${radii.length}× ` : ''}R${fmtMm(radii[0])}` : '';
          res.callouts.push({ id: `ps-${f.id}-depth`, feature: name, normal: b.n, at: [c], r: 0, lines: rLine ? [depth, rLine] : [depth] });
        }
      } else if (f.type === 'hole' && f.plane) {
        const b = basis(f.plane);
        const fr = frameOf(b);
        const type = f.holeType || 'simple';
        const lines = holeCalloutLines(lang, {
          type, size: f.standardSize || 'Custom', diameter: f.diameter, depth: Number(f.depth || 0), through: !!f.isThroughAll, pitch: f.threadPitch,
          cbore: f.cboreDiameter ? [f.cboreDiameter, f.cboreDepth || 0] : undefined,
          csink: f.csinkDiameter ? [f.csinkDiameter, f.csinkAngle || 90] : undefined,
        });
        // every drilled position (linked sketch points, patterns, mirrors) — not only the hole centre
        const g = axisGroups.find((x) => x.featureId === f.id);
        const ats: V3[] = g ? g.instances.map((i) => i.start) : [toLocal(b, f.center?.x ?? 0, f.center?.y ?? 0)];
        const key = `ps-hole-${type}-${f.standardSize}-${f.diameter}-${f.isThroughAll ? 'T' : f.depth}-${b.n.join(',')}`;
        for (const at of ats) {
          pushGrouped(res.callouts, key, { feature: L('Hole', 'Delik'), normal: b.n, r: (f.diameter || 6) / 2, lines }, at);
          if (fr) addPos(`ps-${fr.n.join('')}`, fr, at, `H${++hCount}`);
        }
        if (g?.pcd) {
          const co = res.callouts.find((x) => x.id === key);
          if (co) co.lines = [...co.lines, t12f(lang, 'on PCD Ø{d}', 'Ø{d} bölüm dairesinde', { d: fmtMm(r1(g.pcd.d)) })];
        }
      } else if (f.type === 'fillet' && f.radius) {
        const chain = (f as unknown as { edges?: Array<{ pts: V3[] }> }).edges;
        const r = Number(f.radius);
        (f.kind === 'chamfer' ? chamfers : fillets).push(r);
        // ISO 129-1 radius "R8" / 45° chamfer "5 × 45°" at the edge, read in the view along the edge
        for (const [ci, ch] of (chain || []).entries()) {
          const a = ch.pts?.[0], bq = ch.pts?.[ch.pts.length - 1];
          if (!a || !bq || ch.pts.length !== 2) continue;
          const dir = axisAligned(norm3(sub3(bq, a)));
          if (!dir || !box) continue;
          const mid = mul(add(a, bq), 0.5);
          // the rounded / bevelled corner lies between the sharp edge and the part centre
          const cen = mul(add(box.min, box.max), 0.5);
          let inward = sub3(cen, mid);
          inward = sub3(inward, mul(dir, dot(inward, dir)));
          const sgn = (v: number) => (Math.abs(v) < 1e-6 ? 0 : Math.sign(v));
          const bis = norm3(inward.map(sgn) as V3);
          const onFace = add(mid, mul(bis, f.kind === 'chamfer' ? r / Math.SQRT2 : r * (Math.SQRT2 - 1)));
          res.callouts.push({
            id: `ps-${f.id}-${ci}`, feature: f.kind === 'chamfer' ? L('Chamfer', 'Pah') : L('Fillet', 'Radyus'), normal: dir, at: [onFace], r: 0,
            lines: [f.kind === 'chamfer' ? `${fmtMm(r1(r))} × 45°` : `R${fmtMm(r1(r))}`],
          });
        }
      }
    }
    const uniq = (a: number[]) => [...new Set(a.map(r1))].map(fmtMm).join(', ');
    const placedEdges = res.callouts.some((c) => c.id.startsWith('ps-') && /^(R|\d.* × 45°)/.test(c.lines[0] || ''));
    if (fillets.length && !placedEdges) res.notes.push(t12f(lang, 'Fillets R{r} (Part Modeler).', 'Radyuslar R{r} (Parça Modelleyici).', { r: uniq(fillets) }));
    if (chamfers.length && !placedEdges) res.notes.push(t12f(lang, 'Chamfers {c}×45° (ISO 13715).', 'Pahlar {c}×45° (ISO 13715).', { c: uniq(chamfers) }));
    if (res.callouts.length || res.dims.length || fillets.length || chamfers.length) res.source = 'part-studio';
  }

  // 3. Imported / custom meshes without history: detect cylinders (bores and bosses) on the mesh.
  // Sheet-metal parts: bends are cylinders too, and holes are dimensioned from the engine data in
  // the flat pattern view (drawingFlatView.ts) — no mesh measurement.
  // 3a. Body of revolution without history (rings, washers, shafts, flanges, gears from STEP):
  // datum = the axis; diameters, widths, edge breaks, PCD hole patterns, gear data (drawing/revolvedDims.ts).
  if (res.source === 'none' && !isSheet && geometry && (part.kind === 'imported-model' || part.customGeometry)) {
    const info = analyzeRevolvedMesh(geometry, String(part.name || ''));
    if (info) {
      const rv = revolvedSpec(info, lang);
      res.dims.push(...rv.dims);
      res.callouts.push(...rv.callouts);
      res.ordinates.push(...rv.ordinates);
      res.notes.push(...rv.notes, L('Sizes measured on the imported mesh (fitted circles); verify against the source model.',
        'Ölçüler içe aktarılan mesh üzerinde ölçüldü (uydurulmuş daireler); kaynak modelle doğrulayın.'));
      res.table = rv.table;
      res.archetype = rv.archetype === 'general' ? undefined : rv.archetype;
      res.source = 'mesh';
      return res;
    }
  }
  if (res.source === 'none' && !isSheet && geometry && (part.kind === 'imported-model' || part.customGeometry)) {
    const found = scanMeshCylinders(geometry, part.id);
    let bosses = 0, bores = 0;
    for (const cyl of found) {
      const ax = axisAligned(cyl.axis);
      const n = ax ?? cyl.axis;
      const d = r1(2 * cyl.radius);
      if (cyl.inner) {
        const through = cyl.depth >= extentAlong(box, ax ?? Z) * 0.95;
        pushGrouped(res.callouts, `mesh-bore-${d}-${through ? 'T' : r1(cyl.depth)}-${absV(n).join(',')}`,
          { feature: L('Bore (mesh)', 'Delik (mesh)'), normal: n, r: cyl.radius, lines: [`Ø${fmtMm(d)} ${depthText(lang, through, cyl.depth)}`] }, cyl.center);
        const fr = ax ? Object.values(FACE_FRAME).find((f) => dot(f.n, ax) > 0.99) : undefined;
        if (fr) addPos(`mesh-${absV(ax!).join('')}`, fr, cyl.center, `B${++bores}`);
      } else if (ax && bosses < 3) {
        bosses++;
        const half = cyl.depth / 2;
        const radial: V3[] = [X, Y, Z].filter((u) => Math.abs(dot(u, ax)) < 0.01);
        res.dims.push({
          id: `mesh-boss-${bosses}`, label: `Ø${fmtMm(d)}`, value: d, feature: L('Cylinder (mesh)', 'Silindir (mesh)'), standard: 'ISO 129-1', hint: ax,
          variants: radial.flatMap((u) => [
            { a: add(cyl.center, add(mul(u, -cyl.radius), mul(ax, -half))), b: add(cyl.center, add(mul(u, cyl.radius), mul(ax, -half))), side: neg(ax) },
            { a: add(cyl.center, add(mul(u, -cyl.radius), mul(ax, half))), b: add(cyl.center, add(mul(u, cyl.radius), mul(ax, half))), side: ax },
          ]),
        });
      }
    }
    if (found.length) {
      res.source = 'mesh';
      res.notes.push(L('Diameters measured on the imported mesh (least-squares circle fit); verify against the source model.',
        'Çaplar içe aktarılan mesh üzerinde ölçüldü (en küçük kareler daire uydurma); kaynak modelle doğrulayın.'));
    }
  }

  finishGroups(res.callouts);
  if (box) for (const [key, e] of positions) res.ordinates.push(...runningDims(lang, key, e.fr, e.pts, box));
  return res;
}

export interface MeshCylinder { center: V3; axis: V3; radius: number; depth: number; inner: boolean }

/**
 * Cylinders of a tessellated solid (Scientific Tier: normal-covariance axis + Kåsa circle fit, via
 * detectMeshFeature). Seeds are sampled across the triangles; a triangle already lying on a found
 * cylinder is skipped. `inner` = bore (face normals point towards the axis).
 */
export function scanMeshCylinders(geometry: THREE.BufferGeometry, partId: string, maxSeeds = 320, unitToMm = 10): MeshCylinder[] {
  const pos = geometry.attributes.position as THREE.BufferAttribute | undefined;
  if (!pos) return [];
  const idx = geometry.index;
  const triCount = Math.floor(idx ? idx.count / 3 : pos.count / 3);
  const vtx = (t: number, k: number) => new THREE.Vector3().fromBufferAttribute(pos, idx ? idx.getX(t * 3 + k) : t * 3 + k).multiplyScalar(unitToMm);
  const out: MeshCylinder[] = [];
  const stride = Math.max(1, Math.floor(triCount / maxSeeds));
  for (let t = 0; t < triCount && out.length < 24; t += stride) {
    const a = vtx(t, 0), b = vtx(t, 1), c = vtx(t, 2);
    const cen = a.clone().add(b).add(c).divideScalar(3);
    const nrm = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    if (nrm.lengthSq() < 1e-12) continue;
    nrm.normalize();
    const onKnown = out.some((cy) => {
      const ax = new THREE.Vector3(...cy.axis), o = new THREE.Vector3(...cy.center);
      const rel = cen.clone().sub(o);
      const h = rel.dot(ax);
      const radial = rel.addScaledVector(ax, -h).length();
      return Math.abs(radial - cy.radius) < Math.max(0.2, cy.radius * 0.03) && Math.abs(h) <= cy.depth / 2 + 0.5;
    });
    if (onKnown) continue;
    let f: ReturnType<typeof detectMeshFeature> = null;
    try {
      f = detectMeshFeature(geometry, t, partId, unitToMm);
    } catch {
      f = null;
    }
    if (!f || f.kind !== 'hole-axis' || f.radius < 0.25) continue;
    const hole = f;
    const ax = new THREE.Vector3(hole.axis.x, hole.axis.y, hole.axis.z).normalize();
    const o = new THREE.Vector3(hole.center.x, hole.center.y, hole.center.z);
    const rel = cen.clone().sub(o);
    const radialDir = rel.addScaledVector(ax, -rel.dot(ax)).normalize();
    if (out.some((cy) => Math.abs(cy.radius - hole.radius) < 0.05 && new THREE.Vector3(...cy.center).distanceTo(o) < 0.1)) continue;
    out.push({ center: o.toArray() as V3, axis: ax.toArray() as V3, radius: hole.radius, depth: hole.depth ?? 0, inner: radialDir.dot(nrm) < 0 });
  }
  return out;
}
