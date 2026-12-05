/**
 * AluCAD — pre-drawing checks of a building model (pure, integer mm).
 *
 * Run on every level before the sheets are drawn; failures are shown as warnings in the
 * drafter and marked on the plans. Each check carries its methodology tier and source
 * (AGENTS.md §6):
 *  · wall-overlap      duplicate / overlapping parallel walls            (heuristic, geometry)
 *  · opening-overlap   openings overlapping on one wall, door leaves sweeping into each other
 *  · column-door       a column inside a door / window opening            (heuristic, structure.ts)
 *  · corridor-width    clear corridor width per typology                  (BYKHY Md. 33 / 49, MEB)
 *  · reachability      every room reaches an escape stair / exit          (BYKHY Md. 31)
 *  · travel-distance   longest travel to a protected stair / exit door    (BYKHY Ek-5/B, Md. 48(2))
 *  · fire-lobby        lobby 3…6 m², ≥ 1.80 m in the escape direction     (BYKHY Md. 34)
 *  · stair-geometry    riser ≤ 175 mm, going ≥ 250 mm on escape stairs     (BYKHY Md. 41(7))
 *  · stair-count       escape stairs for the building height              (BYKHY Md. 48(5))
 *  · door-width        escape / fire doors ≥ 800 mm clear                  (BYKHY Md. 47)
 *
 * Travel distance is measured rectilinearly (Manhattan) from the farthest corner of each
 * room through door mid-points to the nearest escape-stair door (or exterior door on the
 * ground floor) — a conservative stand-in for the walked path.
 */
import type { BuildingModel } from './building';
import { overlapArea, rect, type Rect } from './geometry';
import type { PlanCheck, PlanModel, PlanOpening, PlanRoom } from './model';
import { clearRect } from './planKit';
import { ARCH_SOURCES_EXT, CORRIDOR_MIN, FIRE_LOBBY, FLAT_TRAVEL_M, HEIGHT_THRESHOLDS, TRAVEL_LIMITS, type Occupancy } from './rules';
import { openingRect } from './structure';

type T = { tr: string; en: string };
interface Hit { level: string; detail: T; at?: { x: number; y: number } }
interface CheckDef { id: string; title: T; tier: PlanCheck['tier']; source: string }

const DEFS: Record<string, CheckDef> = {
  'wall-overlap': { id: 'wall-overlap', title: { tr: 'Duvar çakışması', en: 'Overlapping walls' }, tier: 'heuristic', source: 'AluCAD geometry check (rectilinear wall union)' },
  'opening-overlap': { id: 'opening-overlap', title: { tr: 'Kapı / pencere çakışması', en: 'Overlapping openings / door swings' }, tier: 'heuristic', source: 'AluCAD geometry check (opening spans and 90° leaf sweep)' },
  'column-door': { id: 'column-door', title: { tr: 'Kolon – kapı/pencere çakışması', en: 'Column – opening clash' }, tier: 'heuristic', source: `AluCAD structure.ts (columns slid out of openings); ${ARCH_SOURCES_EXT.ts500}` },
  'corridor-width': { id: 'corridor-width', title: { tr: 'Koridor genişliği', en: 'Corridor width' }, tier: 'normative', source: `${ARCH_SOURCES_EXT.bykhy33}; ${ARCH_SOURCES_EXT.bykhy49}; ${ARCH_SOURCES_EXT.meb}` },
  reachability: { id: 'reachability', title: { tr: 'Kaçışa erişim', en: 'Access to an exit' }, tier: 'normative', source: 'BYKHY Md. 31 — her mekândan bir kaçış yoluna erişim' },
  'travel-distance': { id: 'travel-distance', title: { tr: 'Kaçış uzaklığı', en: 'Travel distance' }, tier: 'normative', source: `${ARCH_SOURCES_EXT.bykhyEk5b}; ${ARCH_SOURCES_EXT.bykhy48}` },
  'fire-lobby': { id: 'fire-lobby', title: { tr: 'Yangın güvenlik holü', en: 'Fire-safety lobby' }, tier: 'normative', source: ARCH_SOURCES_EXT.bykhy34 },
  'stair-geometry': { id: 'stair-geometry', title: { tr: 'Kaçış merdiveni rıht / basamak', en: 'Escape stair riser / going' }, tier: 'normative', source: ARCH_SOURCES_EXT.bykhy41 },
  'stair-count': { id: 'stair-count', title: { tr: 'Kaçış merdiveni sayısı', en: 'Number of escape stairs' }, tier: 'normative', source: ARCH_SOURCES_EXT.bykhy48 },
  'door-width': { id: 'door-width', title: { tr: 'Kaçış kapısı genişliği', en: 'Escape door width' }, tier: 'normative', source: ARCH_SOURCES_EXT.bykhy47 },
};

const occupancyOf = (bm: BuildingModel): Occupancy => (bm.program.typology === 'mixed' || !bm.program.typology ? 'residential' : bm.program.typology);
const mid = (o: PlanOpening) => (o.axis === 'v' ? { x: o.at, y: (o.from + o.to) / 2 } : { x: (o.from + o.to) / 2, y: o.at });
const man = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const f1 = (mm: number) => (mm / 1000).toFixed(2);
const name = (r: PlanRoom): T => r.label;

/** Rect swept by a door leaf (opening span × leaf width into the swing side). */
function sweep(o: PlanOpening, m: PlanModel): Rect | null {
  if (!o.swingInto || o.kind === 'window' || o.kind === 'opening' || o.kind === 'liftDoor') return null;
  const outward = o.swingInto === 'outside';
  const ref = m.rooms.find((r) => r.id === (outward ? o.rooms.find((x) => x !== 'outside') : o.swingInto));
  if (!ref) return null;
  const c = { x: (ref.rect.x0 + ref.rect.x1) / 2, y: (ref.rect.y0 + ref.rect.y1) / 2 };
  let s = o.axis === 'v' ? (c.x > o.at ? 1 : -1) : (c.y > o.at ? 1 : -1);
  if (outward) s = -s;
  const w = o.to - o.from;
  const leaf = w >= 1600 ? w / 2 : w;
  const t = o.thickness / 2;
  return o.axis === 'v'
    ? rect(Math.min(o.at + s * t, o.at + s * (t + leaf)), o.from, Math.max(o.at + s * t, o.at + s * (t + leaf)), o.to)
    : rect(o.from, Math.min(o.at + s * t, o.at + s * (t + leaf)), o.to, Math.max(o.at + s * t, o.at + s * (t + leaf)));
}

interface Travel {
  /** room id → worst travel (mm) to an exit, Infinity when unreachable */
  room: Map<string, { d: number; at: { x: number; y: number } }>;
  /** room id → worst travel inside its flat to the flat door (mm) */
  inFlat: Map<string, number>;
  exits: number;
}

/** Rectilinear travel from every room to the nearest escape-stair door / exterior exit. */
function travel(m: PlanModel): Travel {
  // spaces: rooms joined without a wall (same spaceId, openTo)
  const parent = new Map(m.rooms.map((r) => [r.id, r.id]));
  const find = (x: string): string => { let p = parent.get(x)!; while (p !== parent.get(p)) p = parent.get(p)!; parent.set(x, p); return p; };
  const join = (a: string, b: string) => { if (parent.has(a) && parent.has(b)) parent.set(find(a), find(b)); };
  const bySpace = new Map<string, string>();
  for (const r of m.rooms) { const s = bySpace.get(r.spaceId); if (s) join(s, r.id); else bySpace.set(r.spaceId, r.id); for (const o of r.openTo ?? []) join(r.id, o); }
  const roomById = new Map(m.rooms.map((r) => [r.id, r]));
  const fire = m.rooms.filter((r) => r.kind === 'fireStair');
  const escape = new Set((fire.length ? fire : m.rooms.filter((r) => r.kind === 'stair')).map((r) => r.id));
  const groundish = m.level === 'ground' || m.level === 'commercial';
  // nodes: door mid-points (+ a pseudo node for stairs open to a corridor)
  interface Node { id: string; p: { x: number; y: number }; groups: string[]; exit: boolean }
  const nodes: Node[] = [];
  for (const o of m.openings) {
    if (o.kind === 'window' || o.kind === 'liftDoor') continue;
    const inner = o.rooms.filter((x) => x !== 'outside' && roomById.has(x));
    const toStair = o.rooms.some((x) => escape.has(x));
    const toOutside = o.rooms.includes('outside');
    nodes.push({ id: o.id, p: mid(o), groups: [...new Set(inner.map(find))], exit: toStair || (toOutside && groundish) });
  }
  for (const id of escape) {
    const r = roomById.get(id)!;
    if (r.openTo?.length) nodes.push({ id: `stair:${id}`, p: { x: (r.rect.x0 + r.rect.x1) / 2, y: (r.rect.y0 + r.rect.y1) / 2 }, groups: [find(id)], exit: true });
  }
  // stair groups are the destination, not part of the walked graph
  const stairGroups = new Set([...escape].map(find));
  const pieces = new Map<string, number>();
  for (const r of m.rooms) pieces.set(find(r.id), (pieces.get(find(r.id)) ?? 0) + 1);
  // straight walking inside a rectangular space, rectilinear (conservative) through multi-piece spaces
  const dWalk = (g: string, a: { x: number; y: number }, b: { x: number; y: number }) => (pieces.get(g) === 1 ? Math.hypot(a.x - b.x, a.y - b.y) : man(a, b));
  const byGroup = new Map<string, number[]>();
  nodes.forEach((n, i) => { for (const g of n.groups) { if (!byGroup.has(g)) byGroup.set(g, []); byGroup.get(g)!.push(i); } });
  // Dijkstra (n is small: O(n²) is fine)
  const dist = nodes.map((n) => (n.exit ? 0 : Infinity));
  const done = new Array(nodes.length).fill(false);
  for (;;) {
    let u = -1;
    for (let i = 0; i < nodes.length; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
    if (u < 0) break;
    done[u] = true;
    for (const g of nodes[u].groups) {
      if (stairGroups.has(g)) continue;
      for (const v of byGroup.get(g) ?? []) {
        const d = dist[u] + dWalk(g, nodes[u].p, nodes[v].p);
        if (d < dist[v]) dist[v] = d;
      }
    }
  }
  const unitRooms = new Set(m.units.flatMap((u) => u.roomIds));
  const room = new Map<string, { d: number; at: { x: number; y: number } }>();
  const inFlat = new Map<string, number>();
  // flat door distance per unit (its doors to non-unit rooms)
  const flatDoor = new Map<string, number>();
  for (const u of m.units) {
    const ids = new Set(u.roomIds);
    let best = Infinity;
    nodes.forEach((n, i) => {
      const o = m.openings.find((x) => x.id === n.id);
      if (o && o.rooms.some((x) => ids.has(x)) && o.rooms.some((x) => !ids.has(x) && x !== 'outside')) best = Math.min(best, dist[i]);
    });
    for (const id of u.roomIds) flatDoor.set(id, best);
  }
  for (const r of m.rooms) {
    if (escape.has(r.id) || r.kind === 'lift' || r.kind === 'shaft' || r.kind === 'fireLobby' || r.kind === 'stair' || r.kind === 'fireStair') continue;
    const g = find(r.id);
    const cr = clearRect(m.walls, r.rect);
    const corners = [{ x: cr.x0, y: cr.y0 }, { x: cr.x1, y: cr.y0 }, { x: cr.x0, y: cr.y1 }, { x: cr.x1, y: cr.y1 }];
    let worst = 0, at = corners[0];
    for (const c of corners) {
      let best = Infinity;
      for (const i of byGroup.get(g) ?? []) best = Math.min(best, dist[i] + dWalk(g, c, nodes[i].p));
      if (best > worst) { worst = best; at = c; }
    }
    room.set(r.id, { d: worst, at });
    if (unitRooms.has(r.id) && Number.isFinite(flatDoor.get(r.id)!)) inFlat.set(r.id, worst - flatDoor.get(r.id)!);
  }
  return { room, inFlat, exits: escape.size + (groundish && m.openings.some((o) => o.rooms.includes('outside') && o.kind !== 'window') ? 1 : 0) };
}

/**
 * Clear width of a corridor piece: the extent of its corridor space (same-space pieces, minus
 * slab voids) across the piece's long axis at its middle, less half the wall at each end.
 */
function corridorClear(m: PlanModel, r: PlanRoom): number {
  const horiz = r.rect.x1 - r.rect.x0 >= r.rect.y1 - r.rect.y0;
  const at = horiz ? (r.rect.x0 + r.rect.x1) / 2 : (r.rect.y0 + r.rect.y1) / 2;
  const spans: Array<[number, number]> = [];
  for (const q of m.rooms) {
    if (q.spaceId !== r.spaceId) continue;
    const [a0, a1, b0, b1] = horiz ? [q.rect.x0, q.rect.x1, q.rect.y0, q.rect.y1] : [q.rect.y0, q.rect.y1, q.rect.x0, q.rect.x1];
    if (at <= a0 || at >= a1) continue;
    let parts: Array<[number, number]> = [[b0, b1]];
    for (const v of m.voids) {
      const [v0, v1, w0, w1] = horiz ? [v.x0, v.x1, v.y0, v.y1] : [v.y0, v.y1, v.x0, v.x1];
      if (at <= v0 || at >= v1) continue;
      parts = parts.flatMap(([p0, p1]) => [[p0, Math.min(p1, w0)], [Math.max(p0, w1), p1]] as Array<[number, number]>).filter(([p0, p1]) => p1 - p0 > 1);
    }
    spans.push(...parts);
  }
  spans.sort((a, b) => a[0] - b[0]);
  const c0 = horiz ? (r.rect.y0 + r.rect.y1) / 2 : (r.rect.x0 + r.rect.x1) / 2;
  let lo = c0, hi = c0;
  for (const [a, b] of spans) if (a <= c0 && b >= c0) { lo = a; hi = b; }
  for (let grew = true; grew;) { grew = false; for (const [a, b] of spans) { if (a < lo && b >= lo) { lo = a; grew = true; } if (b > hi && a <= hi) { hi = b; grew = true; } } }
  const tAt = (v: number) => {
    const p = horiz ? { x: at, y: v } : { x: v, y: at };
    const w = m.walls.filter((x) => p.x >= x.rect.x0 - 1 && p.x <= x.rect.x1 + 1 && p.y >= x.rect.y0 - 1 && p.y <= x.rect.y1 + 1);
    return w.length ? Math.max(...w.map((x) => x.thickness)) : 0;
  };
  return hi - lo - tAt(lo) / 2 - tAt(hi) / 2;
}

export function runChecks(bm: BuildingModel): PlanCheck[] {
  const hits = new Map<string, Hit[]>();
  const passNote = new Map<string, T>();
  const fail = (id: string, h: Hit) => { if (!hits.has(id)) hits.set(id, []); hits.get(id)!.push(h); };
  const occ = occupancyOf(bm);
  const spr = bm.program.sprinklers ? 1 : 0;
  const lim = TRAVEL_LIMITS[occ];
  const highRise = bm.heightM > HEIGHT_THRESHOLDS.twoStairsM;
  const corrMin = Math.max(CORRIDOR_MIN[occ].m, occ === 'residential' && highRise ? 1.2 : 0) * 1000;
  let worstTravel = 0, worstFlat = 0, minCorr = Infinity;

  for (const l of bm.levels) {
    const m = l.model;
    const lv = `${l.title.tr}`;
    // walls: parallel walls overlapping more than a junction
    for (let i = 0; i < m.walls.length; i++) for (let j = i + 1; j < m.walls.length; j++) {
      const a = m.walls[i], b = m.walls[j];
      const ha = a.rect.x1 - a.rect.x0 > a.rect.y1 - a.rect.y0, hb = b.rect.x1 - b.rect.x0 > b.rect.y1 - b.rect.y0;
      if (ha !== hb) continue;
      const ov = overlapArea(a.rect, b.rect);
      if (ov > Math.max(a.thickness, b.thickness) ** 2 * 1.01) fail('wall-overlap', { level: lv, detail: { tr: `${(ov / 1e6).toFixed(2)} m² üst üste duvar`, en: `${(ov / 1e6).toFixed(2)} m² of stacked walls` }, at: { x: (Math.max(a.rect.x0, b.rect.x0) + Math.min(a.rect.x1, b.rect.x1)) / 2, y: (Math.max(a.rect.y0, b.rect.y0) + Math.min(a.rect.y1, b.rect.y1)) / 2 } });
    }
    // openings on one wall line overlapping; door leaves sweeping into each other
    const ops = m.openings;
    for (let i = 0; i < ops.length; i++) for (let j = i + 1; j < ops.length; j++) {
      const a = ops[i], b = ops[j];
      if (a.axis === b.axis && Math.abs(a.at - b.at) < 1 && a.from < b.to && b.from < a.to) {
        fail('opening-overlap', { level: lv, detail: { tr: `${a.code ?? a.kind} ile ${b.code ?? b.kind} aynı duvarda üst üste`, en: `${a.code ?? a.kind} and ${b.code ?? b.kind} overlap on one wall` }, at: mid(a) });
        continue;
      }
      const sa = sweep(a, m), sb = sweep(b, m);
      if (sa && sb && overlapArea(sa, sb) > 0) fail('opening-overlap', { level: lv, detail: { tr: `${a.code ?? 'kapı'} ve ${b.code ?? 'kapı'} kanatları çarpışıyor`, en: `${a.code ?? 'door'} and ${b.code ?? 'door'} leaves collide` }, at: mid(a) });
    }
    // columns in openings
    for (const o of ops) for (const c of m.columns) if (overlapArea(c, openingRect(o)) > 0) fail('column-door', { level: lv, detail: { tr: `${o.code ?? o.kind} açıklığında kolon`, en: `column inside opening ${o.code ?? o.kind}` }, at: mid(o) });
    // escape / fire door width
    for (const o of ops) if ((o.kind === 'fireDoor' || o.kind === 'entrance') && o.to - o.from < 800) fail('door-width', { level: lv, detail: { tr: `${o.code}: ${o.to - o.from} mm < 800 mm`, en: `${o.code}: ${o.to - o.from} mm < 800 mm` }, at: mid(o) });
    // corridor clear width
    for (const r of m.rooms) {
      if (r.kind !== 'corridor' && r.kind !== 'hall') continue;
      if (r.unitId && m.units.some((u) => u.roomIds.includes(r.id))) continue; // corridor inside a flat
      const c = clearRect(m.walls, r.rect);
      const len = Math.max(c.x1 - c.x0, c.y1 - c.y0);
      if (len < 2500) continue;
      const w = corridorClear(m, r);
      minCorr = Math.min(minCorr, w);
      if (w < corrMin - 1) fail('corridor-width', { level: lv, detail: { tr: `${name(r).tr}: ${f1(w)} m < ${f1(corrMin)} m`, en: `${name(r).en}: ${f1(w)} m < ${f1(corrMin)} m` }, at: { x: (c.x0 + c.x1) / 2, y: (c.y0 + c.y1) / 2 } });
    }
    // fire lobbies
    for (const r of m.rooms) {
      if (r.kind !== 'fireLobby') continue;
      const c = clearRect(m.walls, r.rect);
      const depth = Math.min(c.x1 - c.x0, c.y1 - c.y0);
      if (r.netAreaM2 < FIRE_LOBBY.minAreaM2 - 0.01 || r.netAreaM2 > FIRE_LOBBY.maxAreaM2 + 0.01 || depth < FIRE_LOBBY.minDepthM * 1000 - 1) {
        fail('fire-lobby', { level: lv, detail: { tr: `${r.netAreaM2.toFixed(2)} m², derinlik ${f1(depth)} m (3…6 m², ≥ 1.80 m)`, en: `${r.netAreaM2.toFixed(2)} m², depth ${f1(depth)} m (3…6 m², ≥ 1.80 m)` }, at: { x: (c.x0 + c.x1) / 2, y: (c.y0 + c.y1) / 2 } });
      }
    }
    // escape stairs
    for (const s of m.stairs) {
      if (s.kind !== 'fire' && m.stairs.some((x) => x.kind === 'fire')) continue;
      if (s.riserMm > 175 + 0.01 || s.goingMm < 250) fail('stair-geometry', { level: lv, detail: { tr: `rıht ${s.riserMm.toFixed(1)} mm, basamak ${s.goingMm} mm`, en: `riser ${s.riserMm.toFixed(1)} mm, going ${s.goingMm} mm` } });
    }
    // reachability + travel distance
    const t = travel(m);
    const limit = (t.exits >= 2 ? lim.twoWay : lim.oneWay)[spr] * 1000;
    for (const r of m.rooms) {
      const v = t.room.get(r.id);
      if (!v) continue;
      if (occ === 'residential' && (r.kind === 'hall' || r.kind === 'corridor') && !t.inFlat.has(r.id) && Number.isFinite(v.d)) continue;
      if (!Number.isFinite(v.d)) { fail('reachability', { level: lv, detail: { tr: `${name(r).tr} kaçış merdivenine bağlı değil`, en: `${name(r).en} has no route to an escape stair` }, at: v.at }); continue; }
      const inFlat = t.inFlat.get(r.id);
      if (inFlat !== undefined) {
        worstFlat = Math.max(worstFlat, inFlat);
        if (inFlat > FLAT_TRAVEL_M[spr] * 1000) fail('travel-distance', { level: lv, detail: { tr: `daire içi ${name(r).tr}: ${f1(inFlat)} m > ${FLAT_TRAVEL_M[spr]} m`, en: `in-flat ${name(r).en}: ${f1(inFlat)} m > ${FLAT_TRAVEL_M[spr]} m` }, at: v.at });
        const toExit = v.d - inFlat;
        worstTravel = Math.max(worstTravel, toExit);
        if (toExit > limit) fail('travel-distance', { level: lv, detail: { tr: `daire kapısından kaçışa ${f1(toExit)} m > ${limit / 1000} m`, en: `flat door to exit ${f1(toExit)} m > ${limit / 1000} m` }, at: v.at });
        continue;
      }
      worstTravel = Math.max(worstTravel, v.d);
      if (v.d > limit) fail('travel-distance', { level: lv, detail: { tr: `${name(r).tr}: ${f1(v.d)} m > ${limit / 1000} m (${t.exits >= 2 ? 'iki yönlü' : 'tek yönlü'}${spr ? ', yağmurlamalı' : ''})`, en: `${name(r).en}: ${f1(v.d)} m > ${limit / 1000} m (${t.exits >= 2 ? 'two-way' : 'one-way'}${spr ? ', sprinklered' : ''})` }, at: v.at });
    }
  }
  // escape stairs for the building height
  const nFire = Math.min(2, bm.program.fireStairs);
  const need = occ === 'residential' ? (highRise ? 2 : bm.program.floors > 2 ? 1 : 0) : bm.program.floors > 1 ? 2 : 1;
  if (nFire < need) fail('stair-count', { level: '', detail: { tr: `${nFire} yangın merdiveni < ${need} (yapı yüksekliği ${bm.heightM.toFixed(2)} m)`, en: `${nFire} fire stair(s) < ${need} (building height ${bm.heightM.toFixed(2)} m)` } });
  passNote.set('stair-count', { tr: `${nFire} yangın merdiveni (gerekli ${need}; yapı yüksekliği ${bm.heightM.toFixed(2)} m)`, en: `${nFire} fire stair(s) (required ${need}; building height ${bm.heightM.toFixed(2)} m)` });
  passNote.set('travel-distance', { tr: `en uzun kaçış ${f1(worstTravel)} m${worstFlat ? `, daire içi ${f1(worstFlat)} m` : ''}`, en: `longest travel ${f1(worstTravel)} m${worstFlat ? `, in-flat ${f1(worstFlat)} m` : ''}` });
  if (Number.isFinite(minCorr)) passNote.set('corridor-width', { tr: `en dar koridor ${f1(minCorr)} m ≥ ${f1(corrMin)} m`, en: `narrowest corridor ${f1(minCorr)} m ≥ ${f1(corrMin)} m` });

  const out: PlanCheck[] = [];
  for (const def of Object.values(DEFS)) {
    const hs = hits.get(def.id) ?? [];
    if (!hs.length) {
      out.push({ id: def.id, status: 'pass', title: def.title, detail: passNote.get(def.id) ?? { tr: 'uygun', en: 'ok' }, tier: def.tier, source: def.source });
      continue;
    }
    // one entry per level, first few hits listed
    const byLevel = new Map<string, Hit[]>();
    for (const h of hs) { if (!byLevel.has(h.level)) byLevel.set(h.level, []); byLevel.get(h.level)!.push(h); }
    for (const [lv, list] of byLevel) {
      const more = list.length > 3 ? ` (+${list.length - 3})` : '';
      out.push({
        id: def.id,
        status: 'fail',
        title: def.title,
        detail: { tr: list.slice(0, 3).map((h) => h.detail.tr).join('; ') + more, en: list.slice(0, 3).map((h) => h.detail.en).join('; ') + more },
        tier: def.tier,
        source: def.source,
        at: list[0].at,
        level: lv || undefined,
      });
    }
  }
  return out;
}
