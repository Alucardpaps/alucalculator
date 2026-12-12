/**
 * Welded sheet box base: top and bottom plate, four walls and an inner grid of
 * slotted ribs (egg-crate), the way machine beds and bases are made from plate only.
 *
 * Layout rules (heuristic tier, shop practice):
 *  - Long ribs are slotted from the top, cross ribs from the bottom, each to half
 *    the inner height, so the grid slides together without overlap.
 *  - Every rib corner is sniped so the plate-to-wall fillet welds run through.
 *  - Ribs carry a lightening / weld access hole in every field.
 *  - The top plate is joined to the ribs by slot welds (EN ISO 2553 slot weld)
 *    through oblong holes above each rib field.
 *  - The faces to be machined after welding are thicker by the machining allowance.
 *  - Tab and slot (tabs = 1): every plate wall carries tabs on its top and bottom edge
 *    that pass through laser-cut slots in the top and bottom plate, so the box locates
 *    itself to cutting accuracy before welding (no measuring, no jig).
 *  - Profile walls (wallForm 1–3): the height is made by a UPN / IPE (EN 10365) or a
 *    rectangular hollow section (EN 10219) ring instead of wall plates. The rolled size is
 *    the largest one that fits the asked height; the finished height follows the profile.
 * Strength: the box as a simply supported beam over its length, elastic stresses
 * (EN 1993-1-1 6.2.5), load factors 1.35 G + 1.5 Q (EN 1990). Deflection limit
 * L/1000 is a machine-base practice value. No local plate buckling or fatigue check
 * beyond the panel slenderness c/t.
 */

import type { DesignPart } from '../../designStore';
import type { BeamCheckResult, FrameResult, FrameSolid, PlateListLine, V3 } from './frameKernel';
import { buildFrame, eulerFromAxes, FRAME_MATERIALS, sectionLabel, type HollowSection, type MemberSpec } from './frameKernel';
import { IPE_PROFILES, UPN_PROFILES } from '@/data/steelProfileStandards';
import type { P2, SheetBlank } from './sheetParts';

export interface SheetBoxInput {
  length: number;
  width: number;
  /** Finished height after machining. */
  height: number;
  topT: number;
  bottomT: number;
  wallT: number;
  ribT: number;
  /** Cross ribs (along the width) and long ribs (along the length). */
  crossRibs: number;
  longRibs: number;
  /** Lightening holes in the ribs (0/1). */
  holes: number;
  /** Machining allowance of the top face after welding; the bottom face too when machineBottom = 1. */
  machining: number;
  machineBottom: number;
  payload: number;
  /** Tab-and-slot walls (0/1). */
  tabs?: number;
  /** Walls from: 0 plate, 1 UPN, 2 IPE, 3 rectangular hollow section. */
  wallForm?: number;
}

/** Wall ring section for profile walls: the largest catalogue size whose depth fits `hMax`. */
export function wallSection(form: number, hMax: number): HollowSection | null {
  if (form === 1 || form === 2) {
    const list = form === 1 ? UPN_PROFILES : IPE_PROFILES;
    const fit = [...list].reverse().find((p) => p.h <= hMax) ?? list[0];
    return { h: fit.h, b: fit.b, t: fit.tw, tf: fit.tf, r: fit.r, form: form === 1 ? 'upn' : 'ipe' };
  }
  if (form === 3) {
    const h = Math.max(40, Math.floor(hMax / 10) * 10);
    const b = Math.max(40, Math.min(200, Math.round(h / 20) * 10));
    const t = Math.min(12.5, Math.max(3, Math.round(h / 40)));
    return { h, b, t, form: 'tube' };
  }
  return null;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const spread = (n: number, from: number, to: number) => Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 1)) / (n + 1));
const rect = (x0: number, y0: number, x1: number, y1: number): P2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const circle = (cx: number, cy: number, d: number, n = 32): P2[] =>
  Array.from({ length: n }, (_, i) => ({ x: r1(cx + (d / 2) * Math.cos((2 * Math.PI * i) / n)), y: r1(cy + (d / 2) * Math.sin((2 * Math.PI * i) / n)) }));
/** Rounded slot as a polygon, length along x. */
const slot = (cx: number, cy: number, l: number, w: number): P2[] => {
  const r = w / 2;
  const arc = (x: number, a0: number) => Array.from({ length: 9 }, (_, i) => ({ x: r1(x + r * Math.cos(a0 + (Math.PI * i) / 8)), y: r1(cy + r * Math.sin(a0 + (Math.PI * i) / 8)) }));
  return [...arc(cx + l / 2 - r, -Math.PI / 2), ...arc(cx - l / 2 + r, Math.PI / 2)];
};
const area = (p: P2[]) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0) / 2);

/**
 * Rib outline in its own plane, x along the rib from 0 to L, y from 0 to h.
 * `slots` are x positions; `fromTop` says from which edge they are cut.
 */
function ribOutline(L: number, h: number, snipe: number, slots: number[], width: number, fromTop: boolean): P2[] {
  const depth = h / 2;
  const top: P2[] = [{ x: L - snipe, y: h }];
  const bottom: P2[] = [{ x: snipe, y: 0 }];
  const notch = (x: number, y0: number, y1: number): P2[] => [{ x: x - width / 2, y: y0 }, { x: x - width / 2, y: y1 }, { x: x + width / 2, y: y1 }, { x: x + width / 2, y: y0 }];
  // Bottom edge runs left to right, top edge right to left
  if (!fromTop) for (const x of [...slots].sort((a, b) => a - b)) bottom.push(...notch(x, 0, depth));
  bottom.push({ x: L - snipe, y: 0 }, { x: L, y: snipe }, { x: L, y: h - snipe });
  if (fromTop) for (const x of [...slots].sort((a, b) => b - a)) top.push(...notch(x, h, h - depth).reverse());
  top.push({ x: snipe, y: h }, { x: 0, y: h - snipe }, { x: 0, y: snipe });
  return [...bottom, ...top].map((q) => ({ x: r1(q.x), y: r1(q.y) }));
}

export interface SheetBox extends FrameResult {
  check: BeamCheckResult & { spanMm: number };
  /** Height as welded, before machining. */
  weldedHeight: number;
}

export function buildSheetBox(q: SheetBoxInput, materialId = 'steel-s235', idPrefix = 'frame'): SheetBox {
  const mat = FRAME_MATERIALS[materialId] ?? FRAME_MATERIALS['steel-s235'];
  const { length: L, width: W, height: H, wallT: tw, ribT: tr } = q;
  const mT = Math.max(0, q.machining);
  const mB = q.machineBottom ? mT : 0;
  const tT = q.topT + mT;
  const tB = q.bottomT + mB;
  const issues: string[] = [];
  // Profile walls: the rolled depth sets the inner height
  const ring = wallSection(q.wallForm ?? 0, H + mT + mB - tT - tB);
  const Hw = ring ? ring.h + tT + tB : H + mT + mB;
  const hi = Hw - tT - tB; // inner height between the plates
  if (ring && Math.abs(Hw - mT - mB - H) > 0.5) {
    issues.push(`Height follows the wall profile ${sectionLabel(ring)}: ${r1(Hw - mT - mB)} mm instead of ${H} mm`);
  }
  const useTabs = !ring && (q.tabs ?? 0) > 0;
  /** Tabbed walls stand this far in from the plate edge, so their slots stay closed holes. */
  const ov = useTabs ? 10 : 0;
  /** Inside face of the walls from the plate edge: plate wall or profile width. */
  const wd = ov + (ring ? ring.b : tw);
  if (hi < 60) issues.push(`Inner height ${r1(hi)} mm is too small for ribs`);
  const snipe = Math.min(25, Math.max(10, Math.round(hi / 8)));
  const fit = tr + 1; // slot width, 0.5 mm play each side

  const xs = spread(q.crossRibs, -L / 2 + wd, L / 2 - wd); // cross ribs
  const zs = spread(q.longRibs, -W / 2 + wd, W / 2 - wd); // long ribs
  const parts: DesignPart[] = [];
  const solids: FrameSolid[] = [];
  const blanks = new Map<string, SheetBlank>();
  const base = { visible: true, locked: false, parentId: null, scale: { x: 1, y: 1, z: 1 }, materialId: mat.id };
  let massKg = 0;

  /**
   * Flat part with its outline in a plane; axes: u = outline x, w = outline y, d = thickness.
   * The outline is given from its lower left corner; `at` is the world point of that corner on the mid plane.
   */
  /** `pieces` split a slotted rib into boxes that stay clear of the crossing rib: [x0, x1, y0, y1] in outline coordinates. */
  const plate = (key: string, name: string, outline: P2[], inner: P2[][], t: number, at: V3, u: V3, w: V3, d: V3, holes: SheetBlank['holes'] = [], note?: string, pieces?: number[][]) => {
    const bx = [Math.min(...outline.map((p) => p.x)), Math.max(...outline.map((p) => p.x))];
    const by = [Math.min(...outline.map((p) => p.y)), Math.max(...outline.map((p) => p.y))];
    const c = { x: (bx[0] + bx[1]) / 2, y: (by[0] + by[1]) / 2 };
    const local = (p: P2) => ({ x: r1(p.x - c.x), y: r1(p.y - c.y) });
    const centre: V3 = [0, 1, 2].map((k) => at[k] + u[k] * c.x + w[k] * c.y) as V3;
    const holeLoops = holes.map((h) => circle(h.x, h.y, h.d));
    parts.push({
      ...base, id: `${idPrefix}-${key}`, kind: 'profile', name, color: mat.color,
      position: { x: r1(centre[0]), y: r1(centre[1]), z: r1(centre[2]) }, rotation: eulerFromAxes(u, d, w),
      params: { width: r1(bx[1] - bx[0]), height: r1(by[1] - by[0]), wall: t, extrudeDepth: t, length: t },
      outer: outline.map(local), inner: [...inner, ...holeLoops].length ? [...inner, ...holeLoops].map((l) => l.map(local)) : undefined, solidOp: 'extrude',
      designStandard: 'EN 10029 plate',
    } as DesignPart);
    (pieces ?? [[bx[0], bx[1], by[0], by[1]]]).forEach(([x0, x1, y0, y1], n, all) => {
      const corners: V3[] = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
        const [a, b, e] = [i & 1 ? x1 : x0, i & 2 ? y1 : y0, (i & 4 ? 0.5 : -0.5) * t];
        return [0, 1, 2].map((k) => at[k] + u[k] * a + w[k] * b + d[k] * e) as V3;
      });
      solids.push({ id: all.length > 1 ? `${idPrefix}-${key}~${n}` : `${idPrefix}-${key}`, type: 'plate', corners });
    });
    const kg = ((area(outline) - [...inner, ...holeLoops].reduce((s, l) => s + area(l), 0)) * t * mat.densityGCm3) / 1e6;
    massKg += kg;
    const shift = (p: P2) => ({ x: r1(p.x - bx[0]), y: r1(p.y - by[0]) });
    const label = `${name} ${r1(bx[1] - bx[0])}x${r1(by[1] - by[0])}x${t}`;
    const hit = blanks.get(label);
    if (hit) { hit.qty += 1; hit.massKg += kg; return; }
    blanks.set(label, {
      kind: 'plate', label, names: [name], material: undefined, tMm: t, widthMm: r1(bx[1] - bx[0]), lengthMm: r1(by[1] - by[0]), bends: 0, qty: 1, massKg: kg,
      outline: outline.map(shift), bendLines: [], holes: holes.map((h) => ({ ...shift(h), d: h.d })), openings: inner.map((l) => l.map(shift)), note, brakeTon: 0,
    });
  };

  const X: V3 = [1, 0, 0], Y: V3 = [0, 1, 0], Z: V3 = [0, 0, 1], mZ: V3 = [0, 0, -1];

  // Top plate with slot welds over the ribs, bottom plate with anchor holes
  const slots: P2[][] = [];
  const fieldsX = [-L / 2 + wd, ...xs, L / 2 - wd];
  const fieldsZ = [-W / 2 + wd, ...zs, W / 2 - wd];
  for (const z of zs) for (let i = 0; i + 1 < fieldsX.length; i++) {
    const [a, b] = [fieldsX[i], fieldsX[i + 1]];
    if (b - a > 160) slots.push(slot((a + b) / 2 + L / 2, z + W / 2, Math.min(80, (b - a) * 0.4), Math.max(16, tr + 4)));
  }
  for (const x of xs) for (let i = 0; i + 1 < fieldsZ.length; i++) {
    const [a, b] = [fieldsZ[i], fieldsZ[i + 1]];
    if (b - a > 160) slots.push(slot(x + L / 2, (a + b) / 2 + W / 2, Math.min(80, (b - a) * 0.4), Math.max(16, tr + 4)).map((p) => ({ x: r1(x + L / 2 + (p.y - ((a + b) / 2 + W / 2))), y: r1((a + b) / 2 + W / 2 + (p.x - (x + L / 2))) })));
  }
  // Tab-and-slot: tab positions along each wall, slots for them in the top and bottom plate
  const tabT = Math.max(2, tT - mT - 1); // stays 1 mm under the machined top face
  const tabB = tB - mB; // flush with the finished bottom face
  const tabsAlong = (Lw: number) => {
    const n = Math.max(2, Math.floor(Lw / 250));
    const w = Math.round(Math.min(60, Math.max(25, Lw / (n * 4))));
    return { w, at: spread(n, 0, Lw) };
  };
  const plateSlots: P2[][] = [];
  const slotRect = (cx: number, cy: number, along: number, across: number, alongX: boolean) =>
    alongX ? rect(r1(cx - along / 2), r1(cy - across / 2), r1(cx + along / 2), r1(cy + across / 2)) : rect(r1(cx - across / 2), r1(cy - along / 2), r1(cx + across / 2), r1(cy + along / 2));
  if (useTabs) {
    const play = 0.3;
    for (const k of [-1, 1]) {
      const side = tabsAlong(L - 2 * ov);
      for (const x of side.at) plateSlots.push(slotRect(ov + x, W / 2 + k * (W / 2 - ov - tw / 2), side.w + 2 * play, tw + 2 * play, true));
      const end = tabsAlong(W - 2 * ov - 2 * tw);
      for (const x of end.at) plateSlots.push(slotRect(L / 2 + k * (L / 2 - ov - tw / 2), ov + tw + x, end.w + 2 * play, tw + 2 * play, false));
    }
  }
  /** Collision boxes of a slotted plate: everything but the band the tabs pass through. */
  const slottedPieces = useTabs
    ? [
      [ov + tw, L - ov - tw, ov + tw, W - ov - tw],
      [0, L, 0, ov], [0, L, W - ov, W], [0, ov, ov, W - ov], [L - ov, L, ov, W - ov],
    ]
    : undefined;
  /** Collision boxes of a tabbed wall: its body plus every tab. */
  const wallPieces = (Lw: number) => {
    const body = [[0, Lw, 0, hi]];
    if (!useTabs) return body;
    const { w, at } = tabsAlong(Lw);
    return [...body, ...at.flatMap((x) => [[x - w / 2, x + w / 2, -tabB, 0], [x - w / 2, x + w / 2, hi, hi + tabT]])];
  };
  /** Wall outline with tabs down into the bottom plate and up into the top plate. */
  const wallOutline = (Lw: number): P2[] => {
    if (!useTabs) return rect(0, 0, Lw, hi);
    const { w, at } = tabsAlong(Lw);
    const out: P2[] = [{ x: 0, y: 0 }];
    for (const x of at) out.push({ x: x - w / 2, y: 0 }, { x: x - w / 2, y: -tabB }, { x: x + w / 2, y: -tabB }, { x: x + w / 2, y: 0 });
    out.push({ x: Lw, y: 0 }, { x: Lw, y: hi });
    for (const x of [...at].reverse()) out.push({ x: x + w / 2, y: hi }, { x: x + w / 2, y: hi + tabT }, { x: x - w / 2, y: hi + tabT }, { x: x - w / 2, y: hi });
    out.push({ x: 0, y: hi });
    return out.map((p) => ({ x: r1(p.x), y: r1(p.y) }));
  };
  const topNote = mT ? `Üst yüzey kaynak ve gerilim gidermeden sonra ${mT} mm işlenir (${tT} → ${q.topT} mm). Oluklar iç federlere kaynatılır.` : 'Oluklar iç federlere kaynatılır.';
  plate('top', 'Üst sac', rect(0, 0, L, W), [...slots, ...plateSlots], tT, [-L / 2, Hw - tT / 2, -W / 2], X, Z, [0, -1, 0], [], topNote, slottedPieces);
  const inset = 60;
  const anchors = [-1, 1].flatMap((a) => [-1, 1].map((b) => ({ x: r1(L / 2 + a * (L / 2 - inset)), y: r1(W / 2 + b * (W / 2 - inset)), d: 22 })));
  plate('bottom', 'Alt sac', rect(0, 0, L, W), plateSlots, tB, [-L / 2, tB / 2, -W / 2], X, Z, [0, -1, 0], anchors, mB ? `Alt yüzey kaynaktan sonra ${mB} mm işlenir (${tB} → ${q.bottomT} mm).` : undefined, slottedPieces);

  // Walls: the long ones run the full length, the end walls fit between them
  const tabNote = useTabs ? 'Tırnaklar alt ve üst sacdaki yuvalara geçer; kutu kaynaktan önce kendi ölçüsünü tutar.' : undefined;
  let ringFrame: FrameResult | null = null;
  if (ring) {
    // Web outside, flanges inward: walking the ring this way turns each member's open side in
    const [ax, az] = [L / 2 - ring.b / 2, W / 2 - ring.b / 2];
    const y = tB + hi / 2;
    const c: V3[] = [[-ax, y, -az], [ax, y, -az], [ax, y, az], [-ax, y, az]];
    const names = ['Ön duvar profili', 'Sağ duvar profili', 'Arka duvar profili', 'Sol duvar profili'];
    const members: MemberSpec[] = c.map((p, i) => ({ key: `wall-${i + 1}`, name: `${names[i]} ${sectionLabel(ring)}`, from: p, to: c[(i + 1) % 4], section: ring }));
    ringFrame = buildFrame({ members, materialId: mat.id, idPrefix });
    parts.push(...ringFrame.parts);
    solids.push(...ringFrame.solids);
    massKg += ringFrame.massKg;
  } else {
    for (const k of [-1, 1]) {
      const [sideL, endL] = [L - 2 * ov, W - 2 * ov - 2 * tw];
      plate(`side-${k > 0 ? 'r' : 'l'}`, 'Yan duvar', wallOutline(sideL), [], tw, [-L / 2 + ov, tB, k * (W / 2 - ov - tw / 2)], X, Y, mZ, [], tabNote, wallPieces(sideL));
      plate(`end-${k > 0 ? 'r' : 'l'}`, 'Alın duvarı', wallOutline(endL), [], tw, [k * (L / 2 - ov - tw / 2), tB, -(W / 2 - ov - tw)], Z, Y, X, [], tabNote, wallPieces(endL));
    }
  }

  // Ribs with slots, snipes and lightening holes in every field
  const lighten = (positions: number[], Lr: number) => {
    if (!q.holes) return [] as SheetBlank['holes'];
    const d = Math.round(Math.min(hi * 0.45, 160) / 5) * 5;
    const ends = [0, ...positions, Lr];
    const out: SheetBlank['holes'] = [];
    for (let i = 0; i + 1 < ends.length; i++) if (ends[i + 1] - ends[i] > 1.6 * d + fit) out.push({ x: r1((ends[i] + ends[i + 1]) / 2), y: r1(hi / 2), d });
    return out;
  };
  /** Full half on the uncut side, segments between the slots on the slotted side. */
  const ribPieces = (Lr: number, at: number[], fromTop: boolean) => {
    const ends = [0, ...at.flatMap((x) => [x - fit / 2, x + fit / 2]), Lr];
    const seg: number[][] = [];
    for (let i = 0; i < ends.length; i += 2) seg.push([ends[i], ends[i + 1]]);
    return fromTop
      ? [[0, Lr, 0, hi / 2], ...seg.map(([a, b]) => [a, b, hi / 2, hi])]
      : [[0, Lr, hi / 2, hi], ...seg.map(([a, b]) => [a, b, 0, hi / 2])];
  };
  const longL = L - 2 * wd;
  const crossL = W - 2 * wd;
  zs.forEach((z, i) => {
    const at = xs.map((x) => x - (-L / 2 + wd));
    plate(`long-${i + 1}`, 'Boyuna feder', ribOutline(longL, hi, snipe, at, fit, true), [], tr, [-L / 2 + wd, tB, z], X, Y, mZ, lighten(at, longL), 'Oluklar üstten; çapraz federlere geçer', ribPieces(longL, at, true));
  });
  xs.forEach((x, i) => {
    const at = zs.map((z) => z - (-W / 2 + wd));
    plate(`cross-${i + 1}`, 'Çapraz feder', ribOutline(crossL, hi, snipe, at, fit, false), [], tr, [x, tB, -W / 2 + wd], Z, Y, X, lighten(at, crossL), 'Oluklar alttan; boyuna federlere geçer', ribPieces(crossL, at, false));
  });

  // ── Check: the box as a beam over its length ──
  // Vertical web of one long wall: plate, rolled web, or both sides of a hollow section
  const wallWeb = ring ? (ring.form === 'tube' ? 2 * ring.t : ring.t) : tw;
  const yc = (() => {
    const parts2: [number, number][] = [[W * tT, Hw - tT / 2], [W * tB, tB / 2], [(2 * wallWeb + zs.length * tr) * hi, tB + hi / 2]];
    const A = parts2.reduce((s, [a]) => s + a, 0);
    return parts2.reduce((s, [a, y]) => s + a * y, 0) / A;
  })();
  const web = (2 * wallWeb + zs.length * tr);
  const I = (W * tT ** 3) / 12 + W * tT * (Hw - tT / 2 - yc) ** 2 + (W * tB ** 3) / 12 + W * tB * (tB / 2 - yc) ** 2 + (web * hi ** 3) / 12 + web * hi * (tB + hi / 2 - yc) ** 2;
  const g = 9.81;
  const M = ((1.35 * massKg * g + 1.5 * q.payload * g) * L) / 8;
  const stress = (M * Math.max(yc, Hw - yc)) / I;
  const defl = (5 * (massKg + q.payload) * g * L ** 3) / (384 * mat.E * I);
  const panel = Math.max(...fieldsZ.slice(1).map((z, i) => z - fieldsZ[i])) / q.topT;
  const slender = panel > mat.slender[0] * 1.5; // top plate field, internal element in compression
  if (slender) issues.push(`Top plate field width / thickness ${r1(panel)} is large: add long ribs or use a thicker top plate`);
  const check = {
    stressMPa: r1(stress), limitMPa: mat.fdWelded, utilisation: Math.round((stress / mat.fdWelded) * 1000) / 1000,
    deflectionMm: Math.round(defl * 100) / 100, deflectionLimitMm: r1(L / 1000), slender,
    ok: !slender && stress <= mat.fdWelded && defl <= L / 1000, spanMm: L,
  };

  const sheets = [...blanks.values()].map((b) => ({ ...b, massKg: Number(b.massKg.toFixed(2)) }));
  const plateList: PlateListLine[] = sheets.map((b) => ({ name: b.names[0], sizeMm: `${b.widthMm}x${b.lengthMm}x${b.tMm}`, qty: b.qty, massKg: b.massKg }));
  // Fillet welds: walls to plates both sides, ribs to bottom plate and walls; slot welds count by their length
  const weldLengthMm = Math.round((ringFrame?.weldLengthMm ?? 0) + 4 * (L + W) + 2 * 2 * hi + zs.length * 2 * longL + xs.length * 2 * crossL + 2 * (zs.length + xs.length) * hi + slots.length * 2 * 80);
  return {
    parts, beads: ringFrame?.beads ?? [], cutList: ringFrame?.cutList ?? [], plateList, sheets, closed: ringFrame?.closed ?? [], stock: ringFrame?.stock ?? [], solids, massKg: Math.round(massKg * 10) / 10, weldLengthMm,
    size: [L, Hw, W], issues, check, weldedHeight: Hw,
  };
}
