/**
 * ISO 129-1 dimensions of a body of revolution measured on its mesh (drawing/meshRevolve.ts):
 *  - every distinct full cylinder once as a diameter (Ø) — outer steps and bores — on the view in
 *    which the axis lies in the drawing plane; discs (rings, washers, gears) carry them outside the
 *    view as in the owner's sketch, shafts on the segment itself;
 *  - axial sizes: overall length / thickness, and for shafts the shoulder positions as parallel
 *    (baseline) dimensions from the left end face (ISO 129-1 §6.2.2, dimensioned once);
 *  - edge breaks as "n× R…" / "n× a × 45°" (ISO 13715 style edge notes) on the side view;
 *  - holes parallel to the axis referenced to the part centre: "n× Ø… THRU ⌴ Ø… ↧…" and
 *    "EQS on PCD Ø…" (ISO 129-1 equally spaced features), radial distance when not equally spaced;
 *  - gears: tip Ø, face width, bore Ø H7 (default class, editable), gear data table per ISO 1328 /
 *    DIN 3966-1 practice (module, teeth, pressure angle, pitch Ø …) — values from the part name when
 *    present, otherwise from the mesh (flagged). Conventional representation per ISO 2203.
 * No Cartesian ordinates from the bounding-box corner: the datum of a revolved part is its axis.
 * Heuristic Tier, regression-tested in src/tests/drawing-revolved-mesh.test.ts.
 */
import type { MfgDim, MfgCallout, MfgOrdinate, V3 } from '../drawingManufacturingDims';
import type { RevolvedInfo } from './meshRevolve';
import { fitLimitsMm } from './modelDims';
import { t12, t12f } from '@/locales/t12';
import { keywayFor } from '@/cad/part/sketchHelpers';

const fmt = (v: number) => String(Math.round(v * 100) / 100);
const sgn = (v: number) => (Math.abs(v) < 1e-9 ? '0' : `${v > 0 ? '+' : '−'}${Math.round(Math.abs(v) * 1000) / 1000}`);
const AXES: V3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export interface RevolvedSpec {
  archetype: 'shaft' | 'gear' | 'general';
  dims: MfgDim[];
  callouts: MfgCallout[];
  /** shafts: shoulder positions as running dimensions from the left end face */
  ordinates: MfgOrdinate[];
  notes: string[];
  table?: { title: string; rows: Array<[string, string, string]> };
}

export function revolvedSpec(info: RevolvedInfo, lang: string): RevolvedSpec {
  const L = (en: string, tr: string) => t12(lang, en, tr);
  const a = info.axis, o = info.origin;
  // radial frame: axis-aligned directions perpendicular to the axis (they map to sheet axes)
  const radial = AXES.filter((u) => Math.abs(dot(u, a)) < 0.01);
  const hRef = radial[0] ?? info.ref;
  const vRef = radial[1] ?? info.ref2;
  const P = (t: number, u: V3, r: number): V3 => [o[0] + a[0] * t + u[0] * r, o[1] + a[1] * t + u[1] * r, o[2] + a[2] * t + u[2] * r];
  const neg = (v: V3): V3 => [-v[0], -v[1], -v[2]];
  const disc = info.slenderness < 1.2;
  const dims: MfgDim[] = [];
  const callouts: MfgCallout[] = [];
  const notes: string[] = [];
  const ordinates: MfgOrdinate[] = [];
  const gear = info.gear;

  // ── diameters (each size once) ──
  const full = info.cylinders.filter((c) => c.coverageDeg >= 300);
  const seen = new Set<string>();
  const diaDim = (id: string, r: number, t0: number, t1: number, feature: string, label?: string, tol?: string) => {
    const tm = (t0 + t1) / 2;
    const variants = radial.flatMap((u) => disc
      ? [
        { a: P(info.tMin, u, -r), b: P(info.tMin, u, r), side: neg(a) },
        { a: P(info.tMax, u, -r), b: P(info.tMax, u, r), side: a },
      ]
      : [{ a: P(tm, u, -r), b: P(tm, u, r), side: a }]);
    dims.push({ id, label: label ?? `Ø${fmt(2 * r)}`, tol, value: 2 * r, feature, standard: 'ISO 129-1', hint: a, variants, inside: !disc });
  };
  if (gear) {
    diaDim('rev-gear-da', gear.tipR, gear.t0, gear.t1, L('Tip diameter da', 'Diş üstü çapı da'));
    seen.add(fmt(gear.tipR));
  }
  for (const c of full.filter((x) => x.outer).sort((x, y) => y.r - x.r)) {
    const k = fmt(c.r);
    if (seen.has(k)) continue;
    // gear root band and tooth tips are given in the gear table, not as cylinders
    if (gear && c.r <= gear.rootR + 0.5 && c.t0 >= gear.t0 - 0.5 && c.t1 <= gear.t1 + 0.5) continue;
    seen.add(k);
    diaDim(`rev-od-${k}`, c.r, c.t0, c.t1, L('Diameter', 'Çap'));
  }
  // bores: discs on the side view (owner's convention), shaft end bores as callouts in the end view
  const bores = full.filter((x) => !x.outer).sort((x, y) => x.r - y.r);
  const boreSeen = new Set<string>();
  for (const [i, c] of bores.entries()) {
    const k = fmt(c.r);
    if (boreSeen.has(k)) continue;
    boreSeen.add(k);
    const isMainBore = i === 0 && !!gear;
    let label = `Ø${fmt(2 * c.r)}`, tol: string | undefined;
    if (isMainBore) {
      // ISO 286-2 H7 is the usual gear-bore class (default, editable on the sheet)
      const lim = fitLimitsMm(2 * c.r, 'H7');
      label += ' H7';
      if (lim) tol = `${sgn(lim.upper)}/${sgn(lim.lower)}`;
    }
    if (disc) diaDim(`rev-id-${k}`, c.r, c.t0, c.t1, L('Bore', 'Delik'), label, tol);
    else {
      const atEnd = Math.abs(c.t1 - info.tMax) < Math.abs(c.t0 - info.tMin) ? info.tMax : info.tMin;
      const depth = Math.abs(atEnd === info.tMax ? info.tMax - c.t0 : c.t1 - info.tMin);
      const through = c.t1 - c.t0 >= info.tMax - info.tMin - 0.3;
      callouts.push({
        id: `rev-bore-${k}`, feature: L('Bore', 'Delik'), normal: atEnd === info.tMax ? a : neg(a), at: [P(atEnd, hRef, 0)], r: c.r,
        lines: [`${label}${tol ? ` ${tol}` : ''} ${through ? L('THRU', 'BOYDAN BOYA') : `↧ ${fmt(depth)}`}`],
      });
    }
  }

  // ── axial sizes ──
  const len = info.tMax - info.tMin;
  if (disc) dims.push({
    id: 'rev-length', label: fmt(len), value: len, feature: disc ? L('Width', 'Genişlik') : L('Overall length', 'Toplam boy'), standard: 'ISO 129-1',
    variants: radial.map((u) => ({ a: P(info.tMin, u, info.rMax), b: P(info.tMax, u, info.rMax), side: u })),
  });
  if (gear && Math.abs(gear.faceWidth - len) > 0.3) {
    dims.push({
      id: 'rev-gear-b', label: fmt(gear.faceWidth), value: gear.faceWidth, feature: L('Face width b', 'Diş genişliği b'), standard: 'ISO 21771',
      variants: radial.map((u) => ({ a: P(gear.t0, u, gear.tipR), b: P(gear.t1, u, gear.tipR), side: u })),
    });
  }
  if (!disc) {
    // shoulder positions on the outer profile, baseline from the left end face
    const outerR = full.filter((c) => c.outer).map((c) => c.r);
    const pos = [...new Set(info.shoulders
      .filter((s) => outerR.some((r) => Math.abs(s.r1 - r) < 2.5) && s.t > info.tMin + 0.3 && s.t < info.tMax - 0.3)
      .map((s) => Math.round((s.t - info.tMin) * 10) / 10))].sort((x, y) => x - y);
    // drop positions closer than 1.5 mm to the previous one (edge-break ends)
    const kept: number[] = [];
    for (const p of pos) if (!kept.length || p - kept[kept.length - 1] > 1.5) kept.push(p);
    // ISO 129-1 superimposed running dimensions: one line, datum = left end face, last value = overall length
    ordinates.push({
      id: 'rev-shoulders', feature: L('Shoulder positions', 'Omuz konumları'), datum: P(info.tMin, hRef, info.rMax), dir: a, side: hRef, normal: vRef,
      points: [...kept, Math.round(len * 100) / 100].map((p) => ({ p: P(info.tMin + p, hRef, info.rMax) })),
    });
  }

  // ── edge breaks (grouped) on the side view ──
  const groups = new Map<string, typeof info.breaks>();
  for (const b of info.breaks) {
    const k = b.kind === 'chamfer' ? `c${fmt(b.dt)}x${fmt(b.dr)}` : `r${fmt(b.size)}`;
    groups.set(k, [...(groups.get(k) || []), b]);
  }
  for (const [k, list] of groups) {
    const b = list[0];
    const n = list.length;
    const txt = b.kind === 'chamfer'
      ? (Math.abs(b.dt - b.dr) < 0.05 ? `${fmt(b.dt)} × 45°` : `${fmt(b.dt)} × ${fmt(b.dr)}`)
      : `R${fmt(b.size)}`;
    callouts.push({
      id: `rev-break-${k}`, feature: b.kind === 'chamfer' ? L('Chamfer', 'Pah') : L('Edge radius', 'Kenar radyusu'),
      normal: hRef, at: [P(b.t, vRef, b.r)], r: 0, lines: [`${n > 1 ? `${n}× ` : ''}${txt}`],
    });
  }

  // ── holes parallel to the axis, referenced to the centre ──
  for (const [i, h] of info.holes.entries()) {
    const depthTxt = h.through ? L('THRU', 'BOYDAN BOYA') : `↧ ${fmt(h.t1 - h.t0)}`;
    const lines = [`${h.count > 1 ? `${h.count}× ` : ''}Ø${fmt(2 * h.r)} ${depthTxt}`];
    if (h.cbore) lines.push(`⌴ Ø${fmt(2 * h.cbore.r)} ↧ ${fmt(h.cbore.depth)}`);
    if (h.count > 1 && h.equalSpacing) lines.push(t12f(lang, 'EQS on PCD Ø{d}', 'Ø{d} bölüm dairesinde EŞİT ARALIK', { d: fmt(2 * h.pcdR) }));
    else if (h.pcdR > 0) lines.push(t12f(lang, 'at R{r} from the centre', 'merkezden R{r}', { r: fmt(h.pcdR) }));
    // angle of the first hole from the horizontal axis of the end view
    const c0: V3 = [h.centres[0][0] - o[0], h.centres[0][1] - o[1], h.centres[0][2] - o[2]];
    const ang = ((Math.atan2(dot(c0, cross(a, hRef)), dot(c0, hRef)) * 180) / Math.PI + 360) % (h.count > 1 ? 360 / h.count : 360);
    const angR = Math.round(ang * 10) / 10;
    // no angle note when some hole of the pattern already sits on a main (horizontal / vertical) axis
    const pitchDeg = h.count > 1 ? 360 / h.count : 360;
    const onMainAxis = Array.from({ length: Math.max(1, h.count) }, (_, k) => (angR + k * pitchDeg) % 90).some((m) => m < 0.3 || m > 89.7);
    if (!onMainAxis) {
      lines.push(t12f(lang, 'first hole at {a}° from horizontal', 'ilk delik yataydan {a}°', { a: fmt(angR) }));
    }
    const face = h.cbore ? (Math.abs(h.t0 - info.tMin) < Math.abs(info.tMax - h.t1) ? h.t0 : h.t1) : h.t1;
    callouts.push({
      id: `rev-holes-${i}`, feature: L('Hole pattern', 'Delik dizisi'), normal: a,
      at: h.centres.map((c) => [c[0] + a[0] * face, c[1] + a[1] * face, c[2] + a[2] * face] as V3), r: h.r, lines,
    });
  }

  // ── gear data table (ISO 1328-1 / DIN 3966-1 practice) ──
  let table: RevolvedSpec['table'];
  if (gear) {
    const d = gear.module * gear.z;
    const est = gear.moduleSource === 'estimated' ? ` (${L('estimated from da', 'da üzerinden tahmini')})` : '';
    table = {
      title: L('SPUR GEAR DATA', 'DÜZ DİŞLİ VERİLERİ'),
      rows: [
        [L('Module', 'Modül'), 'm', `${fmt(gear.module)}${est}`],
        [L('Number of teeth', 'Diş sayısı'), 'z', String(gear.z)],
        [L('Pressure angle', 'Kavrama açısı'), 'α', gear.pressureAngle ? `${fmt(gear.pressureAngle)}°` : L('20° (assumed)', '20° (varsayılan)')],
        [L('Pitch diameter', 'Bölüm dairesi çapı'), 'd', `Ø${fmt(d)}`],
        [L('Tip diameter', 'Diş üstü çapı'), 'da', `Ø${fmt(2 * gear.tipR)}`],
        [L('Root diameter', 'Diş dibi çapı'), 'df', `Ø${fmt(2 * gear.rootR)}`],
        [L('Face width', 'Diş genişliği'), 'b', fmt(gear.faceWidth)],
        [L('Profile shift', 'Profil kaydırma'), 'x', Math.abs(2 * gear.tipR - gear.module * (gear.z + 2)) < 0.3 ? '0' : L('see da', 'bkz. da')],
        [L('Quality (ISO 1328-1)', 'Kalite (ISO 1328-1)'), 'Q', L('to be specified', 'belirtilecek')],
      ],
    };
    notes.push(L('Gear teeth drawn conventionally per ISO 2203 (tip circle continuous, pitch circle chain line, root circle thin).',
      'Dişler ISO 2203 basitleştirilmiş gösterimle çizildi (diş üstü sürekli, bölüm dairesi noktalı çizgi, diş dibi ince).'));
  }

  // ── hub keyway (DIN 6885-1) ──
  if (info.keyway) {
    const kw = info.keyway;
    const din = keywayFor(2 * kw.boreR);
    const dinOk = !!din && Math.abs(din.b - kw.b) < 0.1;
    if (!dinOk) notes.push(t12f(lang, 'Hub keyway b = {b} measured; DIN 6885-1 gives b = {d} for Ø{bore} — verify the key standard.',
      'Göbek kama kanalı b = {b} ölçüldü; DIN 6885-1 Ø{bore} için b = {d} verir — kama standardını doğrulayın.', { b: fmt(kw.b), d: din ? String(din.b) : '—', bore: fmt(2 * kw.boreR) }));
    const js9 = dinOk ? fitLimitsMm(kw.b, 'JS9') : null;
    // keyway frame: U = towards the keyway (its angle in the radial plane), W = across it
    const ka = (kw.angleDeg * Math.PI) / 180;
    const U: V3 = [info.ref[0] * Math.cos(ka) + info.ref2[0] * Math.sin(ka), info.ref[1] * Math.cos(ka) + info.ref2[1] * Math.sin(ka), info.ref[2] * Math.cos(ka) + info.ref2[2] * Math.sin(ka)];
    const W = cross(a, U);
    const K = (rr: number, w: number): V3 => [o[0] + a[0] * info.tMax + U[0] * rr + W[0] * w, o[1] + a[1] * info.tMax + U[1] * rr + W[1] * w, o[2] + a[2] * info.tMax + U[2] * rr + W[2] * w];
    dims.push({
      id: 'rev-kw-b', label: `${(kw.count ?? 1) > 1 ? `${kw.count}× ` : ''}${fmt(kw.b)}${dinOk ? ' JS9' : ''}`, tol: js9 ? `±${Math.round(js9.upper * 1000) / 1000}` : undefined, value: kw.b,
      feature: L('Hub keyway width', 'Göbek kama kanalı genişliği'), standard: 'DIN 6885-1 / ISO 286-2',
      variants: [{ a: K(kw.boreR + kw.depth, -kw.b / 2), b: K(kw.boreR + kw.depth, kw.b / 2), side: U }],
    });
    dims.push({
      id: 'rev-kw-t2', label: fmt(2 * kw.boreR + kw.depth), tol: dinOk ? '+0.2/0' : undefined, value: 2 * kw.boreR + kw.depth,
      feature: t12f(lang, 'Hub keyway d + t2 (t2 = {t})', 'Göbek kama kanalı d + t2 (t2 = {t})', { t: fmt(kw.depth) }), standard: 'DIN 6885-1',
      variants: [{ a: K(-kw.boreR, 0), b: K(kw.boreR + kw.depth, 0), side: W }, { a: K(-kw.boreR, 0), b: K(kw.boreR + kw.depth, 0), side: [-W[0], -W[1], -W[2]] }],
    });
  }

  // ── shaft keyways (DIN 6885-1): partial outer band inside a full outer cylinder of larger radius ──
  for (const [i, c] of info.cylinders.entries()) {
    if (!c.outer || c.coverageDeg >= 120 || c.chord === undefined || c.rMin === undefined || c.midAngleDeg === undefined) continue;
    // host = the full outer cylinder the slot is cut into (the slot may run out into a fillet)
    const overlap = (h: typeof c) => Math.max(0, Math.min(h.t1, c.t1) - Math.max(h.t0, c.t0));
    const host = full.filter((h) => h.outer && h.r > c.r + 0.5 && overlap(h) >= 0.7 * (c.t1 - c.t0)).sort((x, y) => overlap(y) - overlap(x))[0];
    if (!host) continue;
    const R = host.r, b = c.chord, t1 = Math.round((R - c.rMin) * 100) / 100;
    const ang = (c.midAngleDeg * Math.PI) / 180;
    const U: V3 = [info.ref[0] * Math.cos(ang) + info.ref2[0] * Math.sin(ang), info.ref[1] * Math.cos(ang) + info.ref2[1] * Math.sin(ang), info.ref[2] * Math.cos(ang) + info.ref2[2] * Math.sin(ang)];
    const W = cross(a, U);
    const Q = (t: number, rr: number, w: number): V3 => [o[0] + a[0] * t + U[0] * rr + W[0] * w, o[1] + a[1] * t + U[1] * rr + W[1] * w, o[2] + a[2] * t + U[2] * rr + W[2] * w];
    const din = keywayFor(2 * R);
    const dinOk = !!din && Math.abs(din.b - b) < 0.15 && Math.abs(din.t1 - t1) < 0.15;
    const n9 = dinOk ? fitLimitsMm(b, 'N9') : null;
    dims.push({
      id: `rev-skw-${i}-b`, label: `${fmt(b)}${dinOk ? ' N9' : ''}`, tol: n9 ? `${sgn(n9.upper)}/${sgn(n9.lower)}` : undefined, value: b,
      feature: L('Keyway width (shaft)', 'Kama kanalı genişliği (mil)'), standard: 'DIN 6885-1',
      variants: [{ a: Q(c.t0, R, -b / 2), b: Q(c.t0, R, b / 2), side: neg(a) }, { a: Q(c.t1, R, -b / 2), b: Q(c.t1, R, b / 2), side: a }],
    });
    dims.push({
      id: `rev-skw-${i}-t`, label: fmt(2 * R - t1), tol: dinOk ? `0/−${b <= 8 ? 0.1 : 0.2}` : undefined, value: 2 * R - t1,
      feature: t12f(lang, 'Keyway depth t1 = {t}', 'Kama kanalı derinliği t1 = {t}', { t: fmt(t1) }), standard: 'DIN 6885-1',
      variants: [{ a: Q(c.t0, -R, 0), b: Q(c.t0, c.rMin, 0), side: neg(a) }, { a: Q(c.t1, -R, 0), b: Q(c.t1, c.rMin, 0), side: a }],
    });
    dims.push({
      id: `rev-skw-${i}-l`, label: fmt(c.t1 - c.t0), value: c.t1 - c.t0, feature: L('Keyway length', 'Kama kanalı boyu'), standard: 'ISO 129-1',
      variants: [{ a: Q(c.t0, R, b / 2), b: Q(c.t1, R, b / 2), side: W }, { a: Q(c.t0, R, 0), b: Q(c.t1, R, 0), side: U }],
    });
    dims.push({
      id: `rev-skw-${i}-pos`, label: fmt(c.t0 - info.tMin), value: c.t0 - info.tMin, feature: L('Keyway position', 'Kama kanalı konumu'), standard: 'ISO 129-1',
      variants: [{ a: Q(info.tMin, R, -b / 2), b: Q(c.t0, R, -b / 2), side: neg(W) }],
    });
    if (!dinOk) notes.push(t12f(lang, 'Shaft keyway {b} × t1 {t} measured; not the DIN 6885-1 row for Ø{d} — verify.', 'Mil kama kanalı {b} × t1 {t} ölçüldü; Ø{d} için DIN 6885-1 satırı değil — doğrulayın.', { b: fmt(b), t: fmt(t1), d: fmt(2 * R) }));
  }

  return { archetype: gear ? 'gear' : disc ? 'general' : 'shaft', dims, callouts, ordinates, notes, table };
}
