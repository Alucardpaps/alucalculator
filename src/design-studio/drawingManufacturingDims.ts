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
import type { DesignPart } from './designStore';
import { calculateInvoluteGearSpecs } from '@/engines/math/gear-involute-factory';
import { calculateSheetMetalAnalysis, type SheetMetalSpec } from './sheetMetalEngine';
import { t12 } from '@/locales/t12';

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

export interface PartManufacturingSpec {
  archetype: 'shaft' | 'gear' | 'sheet-metal' | 'plate' | 'general';
  dims: MfgDim[];
  ordinates: MfgOrdinate[];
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
  back: { n: neg(Z), u: X, v: Y },
  right: { n: X, u: Z, v: Y },
  left: { n: neg(X), u: Z, v: Y },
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
export function extractPartManufacturingSpec(part: DesignPart, lang: string = 'en', box?: LocalBox): PartManufacturingSpec {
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
        feature: L(`Keyway depth t1 = ${fmtMm(t1)}`, `Kama kanalı derinliği t1 = ${fmtMm(t1)}`), standard: 'DIN 6885-1',
        variants: [
          { a: at(-R, 0, zEnd), b: at(R - t1, 0, zEnd), side: neg(Y) },
          { a: at(-R, 0, zEnd), b: at(R - t1, 0, zEnd), side: Y },
        ],
      });
      notes.push(L(
        `Keyway DIN 6885-1 A ${fmtMm(b)}×${fmtMm(t1)}, groove width N9, t1 +${tol}, through.`,
        `Kama kanalı DIN 6885-1 A ${fmtMm(b)}×${fmtMm(t1)}, kanal genişliği N9, t1 +${tol}, boydan boya.`,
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
      [L(`Base tangent length (k = ${k})`, `Diş kalınlığı ölçüsü (k = ${k})`), 'Wk', `${f(wk)} mm`],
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

  // Hole positions: running dimensions from the part's datum edges (ISO 129-1 §9.1.3).
  const ordinates: MfgOrdinate[] = [];
  if (box && part.holes && part.holes.length > 0) {
    const byFace = new Map<string, typeof part.holes>();
    for (const h of part.holes) {
      const key = h.face || 'top';
      byFace.set(key, [...(byFace.get(key) || []), h]);
    }
    for (const [face, holes] of byFace) {
      const fr = FACE_FRAME[face] || FACE_FRAME.top;
      const pts = holes.slice(0, 12).map((h, i) => ({ p: add(mul(fr.u, h.x), mul(fr.v, h.y)), tag: `H${i + 1}` }));
      for (const [dir, other] of [[fr.u, fr.v], [fr.v, fr.u]] as Array<[V3, V3]>) {
        const ai = dir.findIndex((c) => c !== 0);
        const oi = other.findIndex((c) => c !== 0);
        const datum: V3 = [0, 0, 0];
        datum[ai] = box.min[ai];
        datum[oi] = box.min[oi];
        const unique = new Map<number, { p: V3; tag?: string }>();
        for (const pt of pts) unique.set(Math.round(pt.p[ai] * 10) / 10, { p: [...pt.p] as V3, tag: pt.tag });
        const sorted = [...unique.values()].sort((a, b) => a.p[ai] - b.p[ai]);
        ordinates.push({
          id: `ord-${face}-${ai}`,
          feature: L(`Hole positions (${face})`, `Delik konumları (${face})`),
          datum, dir, side: neg(other), normal: fr.n, points: sorted,
        });
      }
    }
  }

  return { archetype, dims, ordinates, table, notes };
}
