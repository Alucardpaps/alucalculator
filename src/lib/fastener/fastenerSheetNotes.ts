/**
 * Fastener / taper-thread annotations for the technical drawing sheet.
 *
 * Everything here is TEXT built from a snapshot that was stored when the part was sent to the
 * drawing (the VDI 2230 result at that moment); the drawing never recomputes a formula.
 * The output is a list of FreeNote records, so the existing sheet machinery applies unchanged:
 * the notes can be dragged, edited and hidden like any other note ("note:<id>" override).
 * Pure module (no React / DOM). Tiers: designations / ISO 6410 representation Normative;
 * the calculation values are quoted from the stored result with its standard.
 */
import { taperThreadSpec, type TaperStd } from './taperThreadSpec';
import { taperAngleLabels, decimal } from './taperAngle';
import { t12 } from '@/locales/t12';

export interface FreeNoteLike { id: string; x: number; y: number; text: string }

/** Snapshot of the calculator result stored at the moment of sending (no formulas inside). */
export interface StoredBoltCalc {
  /** e.g. "M12×1.75-6g × 50 ISO 4762-10.9" */
  designation: string;
  /** tightening torque MA, N·m */
  torqueNm: number;
  /** assembly preload FM,max, kN */
  preloadMaxKn: number;
  /** minimum preload FM,min = FM,max / αA, kN */
  preloadMinKn?: number;
  /** tightening factor αA */
  alphaA?: number;
  muThread: number;
  muHead: number;
  grade?: string;
  /** yield utilisation of the bolt at assembly, % */
  utilisationPct?: number;
  /** named safety factors as computed by the calculator (e.g. S_F, S_G, S_D) */
  safetyFactors?: Array<{ label: string; value: number }>;
  /** standard cited for the values */
  standard: string;
  /** ISO timestamp of the moment the snapshot was taken (passed in by the caller) */
  storedAt: string;
  /** calculator inputs at the moment of sending (read-only copy) */
  inputs?: Readonly<Record<string, number | string>>;
  /** methodology tier + source of the stored values (EngineMetadata fields at send time) */
  engine?: { tier: 'normative' | 'empirical' | 'numerical' | 'heuristic'; source: string; engineVersion: string; calculationHash?: string };
}

export type SheetFastener =
  | { kind: 'taper'; std: TaperStd; size: string; turnsPastHandTight?: number }
  | { kind: 'bolt'; designation: string; threadMajor: number; pitch: number; threadLength?: number };

export interface FastenerSheetInput {
  fastener: SheetFastener;
  calc?: StoredBoltCalc;
}

/** Marks the notes this module owns, so a re-send replaces them and nothing else. */
export const FASTENER_NOTE_PREFIX = 'fastener-';

/** ISO 6410-1 thread representation text for a bolt / stud / hole. */
export function threadRepresentationLine(lang: string, taper: boolean): string {
  return taper
    ? t12(lang, 'Thread representation ISO 6410-1: crest line thick, root line thin, taper 1:16 on Ø drawn as a cone', 'Diş gösterimi ISO 6410-1: tepe çizgisi kalın, kök çizgisi ince, 1:16 koniklik koni olarak çizilir')
    : t12(lang, 'Thread representation ISO 6410-1: crest line thick, root line thin (¾ circle in the end view)', 'Diş gösterimi ISO 6410-1: tepe çizgisi kalın, kök çizgisi ince (uç görünüşte ¾ daire)');
}

/** Callout + taper angle + gauge-plane dimensions of a taper thread (agreed angle form). */
export function taperSheetLines(std: TaperStd, size: string, lang: string, turns?: number): string[] | null {
  const s = taperThreadSpec(std, size);
  if (!s) return null;
  const ang = taperAngleLabels(1 / 16, lang);
  const mm = (v: number) => decimal(v, lang, 2);
  const lines = [
    `${s.designation} · ${s.standardRef}`,
    ang.chip,
    ...s.planes.map((p) => `${p.id}: Ød₂ ${mm(p.pitchDia)} @ ${mm(p.u)} ${t12(lang, 'from the small end', 'küçük uçtan')}`),
    `L₄/l₁ = ${mm(s.Lt)} · P = ${mm(s.pitch)} (${s.tpi} TPI)`,
  ];
  if (turns !== undefined) lines.push(`${t12(lang, 'make-up past hand-tight', 'el sıkılığından sonra sıkma')}: ${decimal(turns, lang, 2)} ${t12(lang, 'turns', 'tur')}`);
  lines.push(threadRepresentationLine(lang, true));
  return lines;
}

/** Shown instead of inventing values when no calculation was stored for the part. */
export const noCalcLine = (lang: string) => t12(lang, 'Bolt calculation: none stored for this part (open the calculator and send again)', 'Cıvata hesabı: bu parça için kayıtlı hesap yok (hesap makinesini açıp yeniden gönderin)');

/** Rows of the calculation block, quoted from the stored snapshot. */
export function calcBlockLines(c: StoredBoltCalc, lang: string): string[] {
  const n = (v: number, d = 2) => decimal(v, lang, d);
  const lines = [
    `${t12(lang, 'Bolt calculation', 'Cıvata hesabı')} — ${c.standard}`,
    `${c.designation}${c.grade ? ` · ${c.grade}` : ''}`,
    `${t12(lang, 'Tightening torque', 'Sıkma torku')} MA = ${n(c.torqueNm, 1)} N·m`,
    `${t12(lang, 'Preload', 'Ön yükleme')} FM,max = ${n(c.preloadMaxKn, 1)} kN${c.preloadMinKn !== undefined ? ` · FM,min = ${n(c.preloadMinKn, 1)} kN` : ''}${c.alphaA !== undefined ? ` · αA = ${n(c.alphaA)}` : ''}`,
    `${t12(lang, 'Friction', 'Sürtünme')}: μ_G = ${n(c.muThread, 3)} · μ_K = ${n(c.muHead, 3)}`,
  ];
  if (c.utilisationPct !== undefined) lines.push(`${t12(lang, 'Yield utilisation', 'Akma kullanım oranı')} = ${n(c.utilisationPct, 1)} %`);
  for (const sf of c.safetyFactors ?? []) lines.push(`${sf.label} = ${n(sf.value)}`);
  if (c.engine) lines.push(`${t12(lang, 'Method', 'Yöntem')}: ${c.engine.tier} · ${c.engine.source}`);
  lines.push(`${t12(lang, 'values stored at','değerler kaydedildi')}: ${c.storedAt.slice(0, 16).replace('T', ' ')}`);
  return lines;
}

/** FreeNote records (≤ 6 lines each — the sheet renders 6) for the sheet; positions are sheet units. */
export function fastenerSheetNotes(inp: FastenerSheetInput, lang: string, origin: { x: number; y: number }, lineH = 10): FreeNoteLike[] {
  const notes: FreeNoteLike[] = [];
  const chunks = (id: string, lines: string[], x: number, y: number) => {
    for (let i = 0; i * 6 < lines.length; i++) notes.push({ id: `${FASTENER_NOTE_PREFIX}${id}-${i + 1}`, x, y: y + i * 6 * lineH + (i ? 4 : 0), text: lines.slice(i * 6, i * 6 + 6).join('\n') });
  };
  let y = origin.y;
  if (inp.fastener.kind === 'taper') {
    const lines = taperSheetLines(inp.fastener.std, inp.fastener.size, lang, inp.fastener.turnsPastHandTight) ?? [];
    chunks('taper', lines, origin.x, y);
    y += Math.ceil(lines.length / 6) * 6 * lineH + 8;
  } else {
    const f = inp.fastener;
    const lines = [f.designation, `Ø${decimal(f.threadMajor, lang, 2)} × P ${decimal(f.pitch, lang, 2)}${f.threadLength ? ` · b = ${decimal(f.threadLength, lang, 1)}` : ''}`, threadRepresentationLine(lang, false)];
    chunks('callout', lines, origin.x, y);
    y += Math.ceil(lines.length / 6) * 6 * lineH + 8;
  }
  if (inp.calc) chunks('calc', calcBlockLines(inp.calc, lang), origin.x, y);
  else notes.push({ id: `${FASTENER_NOTE_PREFIX}nocalc`, x: origin.x, y, text: noCalcLine(lang) });
  return notes;
}

/** Replace the fastener notes in a notes list (a second send never duplicates them). */
export function mergeFastenerNotes<T extends FreeNoteLike>(existing: T[], fresh: FreeNoteLike[]): Array<T | FreeNoteLike> {
  return [...existing.filter((n) => !n.id.startsWith(FASTENER_NOTE_PREFIX)), ...fresh];
}

/** Snapshot builder: reads the calculator result object as it is — no recomputation. */
export function snapshotFromBoltResults(r: Record<string, any>, inputs: { designation: string; muThread: number; muHead: number; alphaA?: number; grade?: string; standard?: string; now: Date }): StoredBoltCalc {
  const safety: Array<{ label: string; value: number }> = [];
  for (const [k, label] of [['SF', 'S_F'], ['SG', 'S_G'], ['SD', 'S_D'], ['safetyFactor', 'S']] as const) {
    if (typeof r[k] === 'number' && Number.isFinite(r[k])) safety.push({ label, value: r[k] });
  }
  const util = typeof r.yieldUtilization === 'number' ? r.yieldUtilization : typeof r.utilisation === 'number' ? r.utilisation : undefined;
  return {
    designation: inputs.designation,
    torqueNm: Number(r.MA ?? 0),
    preloadMaxKn: Number(r.Fm_max ?? 0),
    preloadMinKn: typeof r.FM_min_kN === 'number' ? r.FM_min_kN : undefined,
    alphaA: inputs.alphaA,
    muThread: inputs.muThread,
    muHead: inputs.muHead,
    grade: inputs.grade,
    utilisationPct: util,
    safetyFactors: safety.length ? safety : undefined,
    standard: inputs.standard ?? 'VDI 2230 Blatt 1:2015 / ISO 898-1',
    storedAt: inputs.now.toISOString(),
  };
}
