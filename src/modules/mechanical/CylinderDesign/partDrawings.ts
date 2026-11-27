/**
 * src/modules/mechanical/CylinderDesign/partDrawings.ts
 *
 * 1:1 part drawings of the selected cylinder: geometry primitives in millimetres plus a dimension
 * and tolerance list per part. Pure (no React / DOM) so the same data drives the SVG view, the DXF,
 * the PDF drawing set and the CSV.
 *
 * Tolerance sources, each feature carries its own:
 *   - ISO 286-1/-2 limit deviations computed by src/lib/engine/iso286 (Normative).
 *   - ISO 2768-1 class m for every dimension without an individual tolerance (Normative).
 *   - ISO 6020-2 interchange dimensions and their classes (KK 6g, KF 6H, B f9, CH h14, CD H9,
 *     EW h14, TG js13, E ±1.5/±2) and the bore H8 / rod f7 / Ra 0.25 µm finish, from Atos table
 *     B137-29/E (maker reproduction of ISO 6020-2 — catalogue tier for the finish values).
 *   - ISO 15552 / ISO 6432 rod and thread data (pneumaticCylinderSeries.ts).
 *   - ISO 3601 static O-ring groove from src/lib/calculations/oringGland.ts.
 * Values that no available source fixes (piston guide clearance, seal housings to ISO 5597 /
 * ISO 7425 / ISO 10766, tube OD tolerance, lead-in chamfers, rod straightness) are listed with
 * verified = false and no invented number, so the drawing never shows a guessed tolerance.
 */

import { holeDeviations, shaftDeviations } from '@/lib/engine/iso286';
import { calculateORingGland } from '@/lib/calculations/oringGland';
import { buildEngineMetadata } from '@/lib/calculations/engineTrace';
import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { findIso6020Bore, findIso6020Rod, ISO_6020_2_FINISH } from '@/data/mechanical/hydraulicCylinderSeries';
import { findPneumaticSize } from '@/data/mechanical/pneumaticCylinderSeries';

export const PART_DRAWINGS_VERSION = '1.0.0';

export type DrawingLayer = 'outline' | 'hidden' | 'center' | 'dim' | 'text';
export type Prim =
    | { k: 'line'; x1: number; y1: number; x2: number; y2: number; layer: DrawingLayer }
    | { k: 'circle'; cx: number; cy: number; r: number; layer: DrawingLayer }
    | { k: 'text'; x: number; y: number; h: number; text: string; layer: DrawingLayer; anchor?: 'start' | 'middle' | 'end' };

export type Tier = 'Normative' | 'Scientific' | 'Heuristic';

export interface DimFeature {
    readonly id: string;
    readonly label: string;
    readonly nominal_mm: number;
    /** Fit / class / rule, e.g. "H8", "6g", "ISO 2768-m", "±2". */
    readonly spec: string;
    /** Limit deviations in mm (NaN when not fixed by a source). */
    readonly upper_mm: number;
    readonly lower_mm: number;
    readonly ra_um?: number;
    readonly source: string;
    readonly tier: Tier;
    readonly verified: boolean;
}

export type PartId = 'tube' | 'rod' | 'piston' | 'gland' | 'rearCap' | 'pin' | 'tieRod' | 'oringGroove';

export interface PartSheet {
    readonly id: PartId;
    readonly name: string;
    readonly nameTr: string;
    readonly material: string;
    readonly quantity: number;
    readonly prims: readonly Prim[];
    readonly features: readonly DimFeature[];
    readonly bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

export interface PartSheetInput {
    readonly medium: 'hydraulic_mineral_oil' | 'pneumatic_air' | 'water_glycol';
    readonly bore_mm: number;
    readonly rod_mm: number;
    readonly stroke_mm: number;
    readonly tubeOD_mm: number;
    readonly tubeLength_mm: number;
    readonly rodLength_mm: number;
    readonly pistonLength_mm: number;
    readonly glandLength_mm: number;
    readonly rearCapLength_mm: number;
    readonly pressure_bar: number;
    readonly tubeMaterial: string;
    readonly rodMaterial: string;
    /** Static O-ring cord between tube and heads, mm. */
    readonly oringCord_mm: number;
}

// ─── tolerance helpers ──────────────────────────────────────────────────────

/** ISO 2768-1 class m (medium) permissible deviations for linear dimensions, mm. */
export function iso2768m(nominal: number): number {
    const n = Math.abs(nominal);
    if (n <= 3) return 0.1;
    if (n <= 6) return 0.1;
    if (n <= 30) return 0.2;
    if (n <= 120) return 0.3;
    if (n <= 400) return 0.5;
    if (n <= 1000) return 0.8;
    if (n <= 2000) return 1.2;
    return 2;
}

const fitLimits = (nominal: number, fit: string): { upper: number; lower: number } => {
    const m = /^([A-Za-z]{1,2})(\d{1,2})$/.exec(fit);
    if (!m) return { upper: NaN, lower: NaN };
    const hole = m[1][0] === m[1][0].toUpperCase();
    const d = hole ? holeDeviations(nominal, m[1], Number(m[2])) : shaftDeviations(nominal, m[1], Number(m[2]));
    return { upper: d.upper / 1000, lower: d.lower / 1000 };
};

const iso286 = (id: string, label: string, nominal: number, fit: string, source: string, tier: Tier, ra?: number): DimFeature => {
    const l = fitLimits(nominal, fit);
    return { id, label, nominal_mm: nominal, spec: fit, upper_mm: l.upper, lower_mm: l.lower, ra_um: ra, source: `ISO 286-1/-2 ${fit}; ${source}`, tier, verified: true };
};
const general = (id: string, label: string, nominal: number): DimFeature => {
    const t = iso2768m(nominal);
    return { id, label, nominal_mm: nominal, spec: 'ISO 2768-m', upper_mm: t, lower_mm: -t, source: 'ISO 2768-1 class m (general tolerance)', tier: 'Normative', verified: true };
};
const plusMinus = (id: string, label: string, nominal: number, t: number, source: string, tier: Tier): DimFeature =>
    ({ id, label, nominal_mm: nominal, spec: `±${t}`, upper_mm: t, lower_mm: -t, source, tier, verified: true });
const thread = (id: string, label: string, nominal: number, cls: string, source: string, tier: Tier, verified = true): DimFeature =>
    ({ id, label, nominal_mm: nominal, spec: cls, upper_mm: NaN, lower_mm: NaN, source: `ISO 965-1 class ${cls}; ${source}`, tier, verified });
const open = (id: string, label: string, nominal: number, why: string): DimFeature =>
    ({ id, label, nominal_mm: nominal, spec: '—', upper_mm: NaN, lower_mm: NaN, source: why, tier: 'Heuristic', verified: false });

/** "±0.2" / "+0.039 / 0" text for drawings and tables. */
export function toleranceText(f: DimFeature): string {
    if (!Number.isFinite(f.upper_mm) || !Number.isFinite(f.lower_mm)) return f.spec;
    if (Math.abs(f.upper_mm + f.lower_mm) < 1e-9 && f.upper_mm > 0) return `±${f.upper_mm.toFixed(f.upper_mm < 0.1 ? 3 : 1)}`;
    // ASCII '-': the PDF generator drops U+2212, which would print a negative deviation as positive
    const s = (v: number) => (v === 0 ? '0' : `${v > 0 ? '+' : '-'}${Math.abs(v).toFixed(3)}`);
    return `${f.spec === 'ISO 2768-m' ? '' : f.spec + ' '}(${s(f.upper_mm)} / ${s(f.lower_mm)})`;
}

const KK_NOMINAL = (kk: string) => Number(/M(\d+(?:\.\d+)?)/.exec(kk)?.[1] ?? NaN);

// ─── drawing helpers ────────────────────────────────────────────────────────

class Sheet {
    prims: Prim[] = [];
    line(x1: number, y1: number, x2: number, y2: number, layer: DrawingLayer = 'outline') { this.prims.push({ k: 'line', x1, y1, x2, y2, layer }); }
    rect(x: number, y: number, w: number, h: number, layer: DrawingLayer = 'outline') {
        this.line(x, y, x + w, y, layer); this.line(x + w, y, x + w, y + h, layer); this.line(x + w, y + h, x, y + h, layer); this.line(x, y + h, x, y, layer);
    }
    text(x: number, y: number, h: number, text: string, anchor: 'start' | 'middle' | 'end' = 'middle') { this.prims.push({ k: 'text', x, y, h, text, layer: 'text', anchor }); }
    circle(cx: number, cy: number, r: number, layer: DrawingLayer = 'outline') { this.prims.push({ k: 'circle', cx, cy, r, layer }); }
    /** Horizontal dimension between x1 and x2 at height y (extension lines from yRef). */
    hDim(x1: number, x2: number, yRef: number, y: number, label: string, th: number) {
        this.line(x1, yRef, x1, y + Math.sign(y - yRef) * th * 0.4, 'dim');
        this.line(x2, yRef, x2, y + Math.sign(y - yRef) * th * 0.4, 'dim');
        this.line(x1, y, x2, y, 'dim');
        this.arrow(x1, y, 1, 0, th); this.arrow(x2, y, -1, 0, th);
        this.text((x1 + x2) / 2, y + th * 0.4, th, label);
    }
    /** Vertical (diameter) dimension between y1 and y2 at x (extension lines from xRef). */
    vDim(y1: number, y2: number, xRef: number, x: number, label: string, th: number, side: 'left' | 'right' = 'right') {
        this.line(xRef, y1, x + th * 0.4, y1, 'dim');
        this.line(xRef, y2, x + th * 0.4, y2, 'dim');
        this.line(x, y1, x, y2, 'dim');
        this.arrow(x, y1, 0, 1, th); this.arrow(x, y2, 0, -1, th);
        if (side === 'right') this.text(x + th * 0.5, (y1 + y2) / 2, th, label, 'start');
        else this.text(x - th * 0.5, (y1 + y2) / 2, th, label, 'end');
    }
    arrow(x: number, y: number, dx: number, dy: number, th: number) {
        const a = th * 0.8, w = th * 0.25;
        this.line(x, y, x + dx * a - dy * w, y + dy * a + dx * w, 'dim');
        this.line(x, y, x + dx * a + dy * w, y + dy * a - dx * w, 'dim');
    }
    bounds() {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        const add = (x: number, y: number) => { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); };
        for (const p of this.prims) {
            if (p.k === 'line') { add(p.x1, p.y1); add(p.x2, p.y2); }
            else if (p.k === 'circle') { add(p.cx - p.r, p.cy - p.r); add(p.cx + p.r, p.cy + p.r); }
            else { const w = p.text.length * p.h * 0.6; add(p.x - (p.anchor === 'start' ? 0 : w), p.y - p.h); add(p.x + (p.anchor === 'end' ? 0 : w), p.y + p.h); }
        }
        return { minX, minY, maxX, maxY };
    }
}

const dimLabel = (f: DimFeature, dia = true) => `${dia ? 'Ø' : ''}${f.nominal_mm} ${toleranceText(f)}`.trim();

// ─── part sheets ────────────────────────────────────────────────────────────

export function buildCylinderPartSheets(input: PartSheetInput): { sheets: PartSheet[]; metadata: EngineMetadata } {
    const D = input.bore_mm, d = input.rod_mm;
    const pneumatic = input.medium === 'pneumatic_air';
    const iso6020 = pneumatic ? undefined : findIso6020Bore(D);
    const rodRow = pneumatic ? undefined : findIso6020Rod(D, d);
    const pn = pneumatic ? findPneumaticSize('iso15552', D) ?? findPneumaticSize('iso6432', D) : undefined;
    const th = Math.max(2.5, Math.min(7, D / 12)); // text height, mm on paper at 1:1
    const atos = 'Atos B137-29/E (ISO 6020-2 interchange dimensions)';
    const finishSrc = 'Atos B137-29/E §7, §9 (maker finish for ISO 6020-2 cylinders)';
    const sheets: PartSheet[] = [];

    const boreFeature = pneumatic
        ? { ...iso286('bore', 'Tube bore', D, 'H9', 'common pneumatic profile tube practice — not tabulated by ISO 15552', 'Heuristic'), verified: false }
        : iso286('bore', 'Tube bore', D, ISO_6020_2_FINISH.boreFit, finishSrc, 'Scientific', ISO_6020_2_FINISH.boreRa_um);
    const rodFeature = pneumatic
        ? { ...iso286('rod', 'Piston rod', d, 'f8', 'common pneumatic rod practice — not tabulated by ISO 15552', 'Heuristic'), verified: false }
        : iso286('rod', 'Piston rod', d, ISO_6020_2_FINISH.rodFit, finishSrc, 'Scientific', ISO_6020_2_FINISH.rodRa_um);

    // 1. Tube / barrel
    {
        const s = new Sheet();
        const L = input.tubeLength_mm, Ro = input.tubeOD_mm / 2, Ri = D / 2;
        s.rect(0, -Ro, L, 2 * Ro);
        s.line(0, -Ri, L, -Ri, 'hidden'); s.line(0, Ri, L, Ri, 'hidden');
        s.line(-th, 0, L + th, 0, 'center');
        const fOD = open('od', 'Tube outside diameter', input.tubeOD_mm, 'Honed tube OD tolerance per EN 10305-1 / supplier — not tabulated here');
        const fL = general('length', 'Tube length', L);
        s.hDim(0, L, -Ro, -Ro - 3 * th, `${L} ${toleranceText(fL)}`, th);
        s.vDim(-Ro, Ro, L, L + 3 * th, `Ø${input.tubeOD_mm}`, th);
        s.vDim(-Ri, Ri, L, L + 12 * th, `${dimLabel(boreFeature)}${boreFeature.ra_um ? ` Ra ${boreFeature.ra_um}` : ''}`, th);
        sheets.push({
            id: 'tube', name: 'Cylinder tube', nameTr: 'Silindir borusu', material: input.tubeMaterial, quantity: 1,
            prims: s.prims, bounds: s.bounds(),
            features: [boreFeature, fOD, fL, open('leadin', 'Seal lead-in chamfer at tube ends', NaN, 'Lead-in angle / length per seal maker (ISO 5597 housing table not available)')],
        });
    }

    // 2. Piston rod
    {
        const s = new Sheet();
        const L = input.rodLength_mm, r = d / 2;
        const kk = rodRow?.kk ?? pn?.rodThread ?? '';
        const kkNom = KK_NOMINAL(kk);
        const A = rodRow?.a_mm ?? NaN;
        s.rect(0, -r, L, d);
        s.line(-th, 0, L + th, 0, 'center');
        if (Number.isFinite(kkNom)) {
            const tl = Number.isFinite(A) ? A : 1.5 * kkNom;
            s.rect(L, -kkNom / 2, tl, kkNom);
            s.line(L, -kkNom * 0.42, L + tl, -kkNom * 0.42, 'hidden'); s.line(L, kkNom * 0.42, L + tl, kkNom * 0.42, 'hidden');
            s.hDim(L, L + tl, kkNom / 2, r + 3 * th, `${kk}-6g × ${Number.isFinite(A) ? A : '—'}`, th);
        }
        const fL = general('length', 'Rod length (shoulder to piston end)', L);
        s.hDim(0, L, -r, -r - 3 * th, `${L} ${toleranceText(fL)}`, th);
        s.vDim(-r, r, 0, -3 * th, `${dimLabel(rodFeature)}${rodFeature.ra_um ? ` Ra ${rodFeature.ra_um}` : ''}`, th, 'left');
        const feats: DimFeature[] = [rodFeature, fL];
        if (kk) feats.push(thread('kk', 'Rod-end thread KK', kkNom, '6g', rodRow ? atos : 'ISO 15552 rod-end thread (pneumaticCylinderSeries.ts)', rodRow ? 'Normative' : 'Normative'));
        if (rodRow) {
            feats.push(general('a', 'Thread length A (ISO 4395 short)', rodRow.a_mm));
            feats.push(iso286('ch', 'Spanner flats CH', rodRow.ch_mm, 'h14', atos, 'Normative'));
            feats.push(thread('kf', 'Alternative female thread KF', KK_NOMINAL(rodRow.kf), '6H', atos, 'Normative'));
        } else {
            feats.push(open('a', 'Thread length A', NaN, 'Not tabulated for this series in the available sources'));
        }
        if (!pneumatic) feats.push({ ...open('chrome', 'Hard chrome thickness', NaN, ''), spec: `min. ${ISO_6020_2_FINISH.rodChrome_um} µm`, source: finishSrc, tier: 'Scientific', verified: true });
        feats.push(open('straightness', 'Rod straightness (ISO 1101)', NaN, 'Not given by the available sources — specify per chrome-bar supplier'));
        sheets.push({ id: 'rod', name: 'Piston rod', nameTr: 'Piston mili', material: input.rodMaterial, quantity: 1, prims: s.prims, bounds: s.bounds(), features: feats });
    }

    // 3. Piston
    {
        const s = new Sheet();
        const L = input.pistonLength_mm, R = D / 2;
        const kk = rodRow?.kk ?? pn?.rodThread ?? '';
        const kkNom = KK_NOMINAL(kk);
        s.rect(0, -R, L, D);
        if (Number.isFinite(kkNom)) { s.line(0, -kkNom / 2, L, -kkNom / 2, 'hidden'); s.line(0, kkNom / 2, L, kkNom / 2, 'hidden'); }
        s.line(-th, 0, L + th, 0, 'center');
        const fOD = iso286('od', 'Piston body OD (guide rings carry the load)', D, 'h8', 'clearance to the bore; guide-ring grooves per seal maker (ISO 10766 table not available)', 'Heuristic');
        const fL = general('length', 'Piston length', L);
        s.hDim(0, L, -R, -R - 3 * th, `${L} ${toleranceText(fL)}`, th);
        s.vDim(-R, R, L, L + 3 * th, dimLabel(fOD), th);
        if (Number.isFinite(kkNom)) s.text(L / 2, 0 - th * 0.6, th * 0.8, `${kk}-6H`);
        sheets.push({
            id: 'piston', name: 'Piston', nameTr: 'Piston', material: 'C45 / 42CrMo4', quantity: 1, prims: s.prims, bounds: s.bounds(),
            features: [
                { ...fOD, verified: false },
                fL,
                ...(kk ? [thread('kkInt', 'Piston thread on rod', kkNom, '6H', rodRow ? `${atos} — rod thread at least KK` : 'matches the rod thread', 'Scientific')] : []),
                open('sealGroove', 'Piston seal and guide-ring grooves', NaN, 'Housing per seal maker / ISO 7425-1 and ISO 10766 — tables not available, not drawn'),
            ],
        });
    }

    // 4. Gland / front head
    {
        const s = new Sheet();
        const L = input.glandLength_mm;
        const outer = iso6020 ? iso6020.e_mm : input.tubeOD_mm;
        const pilot = rodRow ? rodRow.b_mm : NaN;
        s.rect(0, -outer / 2, L, outer);
        s.line(0, -d / 2, L, -d / 2, 'hidden'); s.line(0, d / 2, L, d / 2, 'hidden');
        if (Number.isFinite(pilot)) s.rect(-rodRow!.f_mm, -pilot / 2, rodRow!.f_mm, pilot);
        s.line(-th - (rodRow?.f_mm ?? 0), 0, L + th, 0, 'center');
        const feats: DimFeature[] = [];
        if (iso6020) {
            const tol = iso6020.bore_mm <= 80 ? 1.5 : 2;
            feats.push(plusMinus('e', 'Square head E', iso6020.e_mm, tol, atos, 'Normative'));
            s.vDim(-outer / 2, outer / 2, L, L + 3 * th, `□${iso6020.e_mm} ±${tol}`, th);
            feats.push(thread('ee', `Oil port EE ${iso6020.ee} (ISO 1179-1)`, NaN, 'ISO 1179-1', atos, 'Normative'));
        } else {
            feats.push(general('od', 'Head outside diameter', outer));
            s.vDim(-outer / 2, outer / 2, L, L + 3 * th, `Ø${outer}`, th);
        }
        if (rodRow) {
            const fB = iso286('b', 'Front pilot B', rodRow.b_mm, 'f9', atos, 'Normative');
            feats.push(fB, general('f', 'Pilot length F (max)', rodRow.f_mm));
            s.vDim(-pilot / 2, pilot / 2, -rodRow.f_mm, -rodRow.f_mm - 3 * th, dimLabel(fB), th, 'left');
        }
        const fGuide = iso286('guide', 'Rod guide bore', d, 'H8', 'running fit to the f7 rod; guide-bush bore per seal maker', 'Heuristic');
        feats.push({ ...fGuide, verified: false });
        const fL = general('length', 'Head length', L);
        feats.push(fL);
        s.hDim(0, L, -outer / 2, -outer / 2 - 3 * th, `${L} ${toleranceText(fL)}`, th);
        feats.push(open('rodSeal', 'Rod seal + wiper housings', NaN, 'ISO 5597 / ISO 6195 housing tables not available — not drawn'));
        sheets.push({ id: 'gland', name: 'Gland / front head', nameTr: 'Ön kapak / boğaz', material: 'C45 / GGG-50', quantity: 1, prims: s.prims, bounds: s.bounds(), features: feats });
    }

    // 5. Rear cap with clevis pin bore (MP mounting, ISO 6020-2 CD H9 / EW h14)
    {
        const s = new Sheet();
        const L = input.rearCapLength_mm;
        const outer = iso6020 ? iso6020.e_mm : input.tubeOD_mm;
        s.rect(0, -outer / 2, L, outer);
        s.line(-th, 0, L + th, 0, 'center');
        const feats: DimFeature[] = [general('length', 'Rear cap length', L)];
        s.hDim(0, L, -outer / 2, -outer / 2 - 3 * th, `${L} ${toleranceText(feats[0])}`, th);
        if (iso6020) {
            const fCD = iso286('cd', 'Clevis pin bore CD (MP mountings)', iso6020.cd_mm, 'H9', atos, 'Normative');
            const fEW = iso286('ew', 'Clevis width EW', iso6020.ew_mm, 'h14', atos, 'Normative');
            feats.push(fCD, fEW, thread('ee', `Oil port EE ${iso6020.ee} (ISO 1179-1)`, NaN, 'ISO 1179-1', atos, 'Normative'));
            const cx = L + iso6020.cd_mm;
            s.circle(cx, 0, iso6020.cd_mm / 2);
            s.rect(L, -iso6020.ew_mm / 2, iso6020.cd_mm * 1.6, iso6020.ew_mm);
            s.text(cx, -iso6020.ew_mm / 2 - th, th, dimLabel(fCD));
        }
        sheets.push({ id: 'rearCap', name: 'Rear cap', nameTr: 'Arka kapak', material: 'C45 / GGG-50', quantity: 1, prims: s.prims, bounds: s.bounds(), features: feats });
    }

    // 6. Clevis pin (H9 / f8 pair)
    if (iso6020) {
        const s = new Sheet();
        const Dp = iso6020.cd_mm, L = iso6020.ew_mm * 2 + iso6020.cd_mm;
        s.rect(0, -Dp / 2, L, Dp); s.line(-th, 0, L + th, 0, 'center');
        const fPin = iso286('pin', 'Pin diameter (H9/f8 clearance pair)', Dp, 'f8', 'f8 pin in the CD H9 bore — usual clevis-pin pairing, not printed by the source', 'Heuristic');
        const fL = general('length', 'Pin length', L);
        s.hDim(0, L, -Dp / 2, -Dp / 2 - 3 * th, `${L} ${toleranceText(fL)}`, th);
        s.vDim(-Dp / 2, Dp / 2, L, L + 3 * th, dimLabel(fPin), th);
        sheets.push({ id: 'pin', name: 'Clevis pin', nameTr: 'Mafsal pimi', material: '42CrMo4 QT', quantity: 1, prims: s.prims, bounds: s.bounds(), features: [{ ...fPin, verified: false }, fL] });
    }

    // 7. Tie rod
    if (iso6020) {
        const s = new Sheet();
        const L = input.tubeLength_mm + input.glandLength_mm + input.rearCapLength_mm;
        const dr = iso6020.tieRod_mm;
        s.rect(0, -dr / 2, L, dr); s.line(-th, 0, L + th, 0, 'center');
        const tl = 1.5 * dr;
        s.line(0, -dr * 0.42, tl, -dr * 0.42, 'hidden'); s.line(L - tl, -dr * 0.42, L, -dr * 0.42, 'hidden');
        const fL = general('length', 'Tie-rod length (tube + heads)', L);
        s.hDim(0, L, -dr / 2, -dr / 2 - 3 * th, `${L} ${toleranceText(fL)}`, th);
        s.text(L / 2, dr / 2 + 2 * th, th, `${iso6020.rt}-6g · MT ${iso6020.tieRodTorque_nm} N·m · SW ${iso6020.tieRodWrench_mm}`);
        sheets.push({
            id: 'tieRod', name: 'Tie rod', nameTr: 'Saplama', material: 'Steel 8.8', quantity: 4, prims: s.prims, bounds: s.bounds(),
            features: [
                thread('rt', `Tie-rod thread RT ${iso6020.rt}`, iso6020.tieRod_mm, '6g', atos, 'Normative'),
                plusMinus('tg', 'Tie-rod square TG (js13)', iso6020.tg_mm, Number((fitLimits(iso6020.tg_mm, 'js13').upper).toFixed(3)), `ISO 286 js13; ${atos}`, 'Normative'),
                { ...open('mt', 'Tightening torque MT', iso6020.tieRodTorque_nm, ''), spec: `${iso6020.tieRodTorque_nm} N·m`, source: 'Atos B137-29/E §8 (maker data)', tier: 'Scientific', verified: true },
                fL,
                open('threadLength', 'Tie-rod thread length', NaN, 'Not tabulated — drawn as 1.5·d'),
            ],
        });
    }

    // 8. Static O-ring groove (tube ↔ head), ISO 3601
    {
        const g = calculateORingGland({
            cordDiameter: input.oringCord_mm,
            innerDiameter: Math.max(1, D - 2 * input.oringCord_mm * 0.8),
            applicationType: 'static_radial_piston',
            materialId: 'nbr-70',
            operatingPressureBar: input.pressure_bar,
            grooveDiameter: D - 2 * (input.oringCord_mm * 0.8),
        });
        const s = new Sheet();
        const R = D / 2, H = g.glandDepth, b = g.glandWidth;
        const x0 = 0, w = Math.max(4 * b, 30);
        s.line(x0, R, x0 + w, R); // mating bore line
        s.line(x0, R - H, x0 + w, R - H, 'hidden');
        s.rect((w - b) / 2, R - H, b, H);
        s.circle(w / 2, R - H + g.compressedHeight / 2, input.oringCord_mm / 2, 'hidden');
        const sc = Math.max(1, 20 / b);
        const fH = plusMinus('depth', 'Groove depth H', Number(H.toFixed(2)), 0.05, 'ISO 3601-2 static radial gland, src/lib/calculations/oringGland.ts', 'Normative');
        const fB = { ...plusMinus('width', 'Groove width b', Number(b.toFixed(2)), 0.1, 'ISO 3601-2 static radial gland, src/lib/calculations/oringGland.ts', 'Normative'), spec: 'ISO 3601-2', upper_mm: 0.2, lower_mm: 0 };
        s.hDim((w - b) / 2, (w + b) / 2, R - H, R + 3 * th / sc, `b ${fB.nominal_mm} ${toleranceText(fB)}`, th / sc);
        s.vDim(R - H, R, w, w + 2 * th / sc, `H ${fH.nominal_mm} ±0.05`, th / sc);
        sheets.push({
            id: 'oringGroove', name: `Static O-ring groove (cord ${input.oringCord_mm} mm)`, nameTr: `Statik O-ring kanalı (kesit ${input.oringCord_mm} mm)`,
            material: 'NBR 70 O-ring', quantity: 2, prims: s.prims, bounds: s.bounds(),
            features: [
                fH, fB,
                general('rootDia', 'Groove root diameter', Number((D - 2 * H).toFixed(2))),
                { ...open('r', 'Groove corner radius r', Number(g.glandCornerRadius.toFixed(2)), ''), spec: `r ${g.glandCornerRadius.toFixed(2)}`, source: 'ISO 3601-2 via oringGland.ts', tier: 'Normative', verified: true },
                { ...open('squeeze', 'Squeeze', Number(g.squeezePercent.toFixed(1)), ''), spec: `${g.squeezePercent.toFixed(1)} % (${g.squeezeStatus})`, source: 'ISO 3601-2 via oringGland.ts', tier: 'Normative', verified: true },
                open('ra', 'Groove surface finish Ra', NaN, 'ISO 3601-2 surface-roughness table not available here — specify per seal maker'),
            ],
        });
    }

    const metadata = buildEngineMetadata({
        moduleName: 'cylinder-part-drawings',
        engineVersion: PART_DRAWINGS_VERSION,
        tier: 'Normative',
        standardReference: 'ISO 286-1/-2 (fits), ISO 2768-1 m (general tolerances), ISO 6020-2 via Atos B137-29/E (interchange dimensions, H8/f7 finish), ISO 15552 / ISO 6432, ISO 3601-2 (static O-ring gland), ISO 129-1 (dimensioning)',
        methodologyCitation: 'Part geometry from the cylinder design result; every functional diameter carries its ISO 286 class, everything else ISO 2768-m; unsourced values are listed as not verified',
        assumptions: ['Part lengths come from the design engine (not from a catalogue)', 'Seal housings to ISO 5597 / ISO 7425 / ISO 10766 are not drawn (tables not available)'],
        input,
        result: { parts: sheets.map((p) => p.id), features: sheets.reduce((n, p) => n + p.features.length, 0) },
        warnings: sheets.flatMap((p) => p.features.filter((f) => !f.verified).map((f) => `${p.name}: ${f.label} — not verified`)),
    });
    return { sheets, metadata };
}
