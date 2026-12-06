/**
 * Link between a plan diagram (installation drawing) and a generated architecture project.
 *
 * The project is the archPlan `BuildingProgram` remembered with the 2D drawing
 * (src/cad/archSets.ts). `generateBuilding` is deterministic, so the same programme always
 * gives the same levels, rooms, shafts and openings: the link stores the programme hash and a
 * room snapshot, and `linkStatus` reports what changed since the installation was generated.
 * archPlan is used read-only (public exports only).
 */

import { generateBuilding, type BuildingModel, type BuildingProgram } from '@/engines/cad/archPlan';
import type { DiagramDoc, I18nText, PlanUnderlay, ProjectLink } from '../schema';
import { tx } from '../schema';
import { sha256Hex } from '../sha256';
import { underlayFromPlanModel } from '../elecplan/plan';

/** A project as the 2D drawing remembers it (src/cad/archSets.ts ArchSetEntry). */
export interface ArchProjectRef {
  prefix: string;
  title: string;
  program: BuildingProgram;
  t?: number;
}

const stable = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
};

/** Project version: hash of the programme (key order independent). */
export function programHash(program: BuildingProgram): string {
  return sha256Hex(stable(program)).slice(0, 16);
}

const cache = new Map<string, BuildingModel>();
/** Building model of a programme (memoised per programme hash). */
export function buildingOf(program: BuildingProgram): BuildingModel {
  const h = programHash(program);
  let bm = cache.get(h);
  if (!bm) {
    bm = generateBuilding(program);
    if (cache.size > 8) cache.clear();
    cache.set(h, bm);
  }
  return bm;
}

export interface ProjectLevel {
  key: string;
  title: I18nText;
  floors: number[];
  units: { index: number; label: string; areaM2: number }[];
  rooms: number;
}

export function projectLevels(bm: BuildingModel): ProjectLevel[] {
  return bm.levels.map((l) => ({
    key: l.key,
    title: { en: l.title.en, tr: l.title.tr },
    floors: l.floors,
    units: l.model.units.map((u, i) => ({ index: i, label: u.label, areaM2: u.grossAreaM2 })),
    rooms: l.model.rooms.length,
  }));
}

/** Underlay of one level (whole level) or of one flat of it. */
export function projectUnderlay(bm: BuildingModel, levelKey: string, unitIndex: number | null): PlanUnderlay {
  const level = bm.levels.find((l) => l.key === levelKey) ?? bm.levels[0];
  const openingHeights = new Map(bm.openingTypes.map((t) => [t.code, t.heightMm]));
  const u = underlayFromPlanModel(level.model, { unitIndex: unitIndex ?? undefined, wholeLevel: unitIndex === null, openingHeights, storeyHeightM: bm.storeyMm / 1000 });
  return { ...u, source: `${u.source} · ${level.title.tr}` };
}

const sigOf = (poly: [number, number][]) => poly.map(([x, y]) => `${Math.round(x)},${Math.round(y)}`).join(' ');

export function roomSnapshot(u: PlanUnderlay): ProjectLink['rooms'] {
  return u.rooms.map((r) => ({ id: r.id, kind: r.kind, areaM2: Math.round(r.areaM2 * 100) / 100, sig: sigOf(r.poly) }));
}

export function makeLink(ref: ArchProjectRef, levelKey: string, unitIndex: number | null, now = Date.now()): { link: ProjectLink; underlay: PlanUnderlay } {
  const bm = buildingOf(ref.program);
  const level = bm.levels.find((l) => l.key === levelKey) ?? bm.levels[0];
  const underlay = projectUnderlay(bm, level.key, unitIndex);
  return {
    underlay,
    link: { projectId: ref.prefix, title: ref.title, programHash: programHash(ref.program), levelKey: level.key, unitIndex, rooms: roomSnapshot(underlay), linkedAt: now },
  };
}

/** Links a doc to a project level: underlay + link; the template's `prepare` then regenerates the points. */
export function linkDoc(doc: DiagramDoc, ref: ArchProjectRef, levelKey: string, unitIndex: number | null, now = Date.now()): DiagramDoc {
  const { link, underlay } = makeLink(ref, levelKey, unitIndex, now);
  // auto-placed points belong to the previous plan: regenerate them; manual points stay
  return { ...doc, link, underlay, nodes: doc.nodes.filter((n) => Number(n.params.auto ?? 0) !== 1), edges: doc.edges.filter((e) => Number(e.params?.auto ?? 0) !== 1) };
}

export interface LinkStatus {
  state: 'unlinked' | 'current' | 'stale' | 'missing';
  changes: I18nText[];
}

/**
 * Compares the link with the project as it is now. `ref` = the project with the same id from the
 * 2D drawing (undefined when it is no longer there).
 */
export function linkStatus(doc: DiagramDoc, ref: ArchProjectRef | undefined): LinkStatus {
  const link = doc.link;
  if (!link) return { state: 'unlinked', changes: [] };
  if (!ref) return { state: 'missing', changes: [tx(`Project "${link.title}" is not in the 2D drawing any more.`, `"${link.title}" projesi artık 2D çizimde yok.`)] };
  if (programHash(ref.program) === link.programHash) return { state: 'current', changes: [] };
  const bm = buildingOf(ref.program);
  const changes: I18nText[] = [];
  const level = bm.levels.find((l) => l.key === link.levelKey);
  if (!level) return { state: 'stale', changes: [tx(`Level ${link.levelKey} was removed from the project.`, `${link.levelKey} katı projeden kaldırıldı.`)] };
  if (link.unitIndex !== null && link.unitIndex >= level.model.units.length) return { state: 'stale', changes: [tx(`Flat ${link.unitIndex + 1} was removed from the level.`, `${link.unitIndex + 1}. daire kattan kaldırıldı.`)] };
  const now = roomSnapshot(projectUnderlay(bm, link.levelKey, link.unitIndex));
  const before = new Map(link.rooms.map((r) => [r.id, r]));
  const after = new Map(now.map((r) => [r.id, r]));
  for (const r of now) {
    const b = before.get(r.id);
    if (!b) changes.push(tx(`Room added: ${r.id} (${r.kind}, ${r.areaM2.toFixed(1)} m²)`, `Mahal eklendi: ${r.id} (${r.kind}, ${r.areaM2.toFixed(1)} m²)`));
    else if (b.kind !== r.kind) changes.push(tx(`Room ${r.id}: ${b.kind} → ${r.kind}`, `Mahal ${r.id}: ${b.kind} → ${r.kind}`));
    else if (b.sig !== r.sig || Math.abs(b.areaM2 - r.areaM2) > 0.01) changes.push(tx(`Room resized: ${r.id} ${b.areaM2.toFixed(1)} → ${r.areaM2.toFixed(1)} m²`, `Mahal boyutu değişti: ${r.id} ${b.areaM2.toFixed(1)} → ${r.areaM2.toFixed(1)} m²`));
  }
  for (const r of link.rooms) if (!after.has(r.id)) changes.push(tx(`Room removed: ${r.id} (${r.kind})`, `Mahal kaldırıldı: ${r.id} (${r.kind})`));
  if (!changes.length) changes.push(tx('Project programme changed (no room on this level moved): re-run to refresh the calculations.', 'Proje programı değişti (bu kattaki mahaller aynı): hesapları yenilemek için yeniden üretin.'));
  return { state: 'stale', changes };
}

/** Re-runs the link against the current project (same level / flat). */
export function relinkDoc(doc: DiagramDoc, ref: ArchProjectRef, now = Date.now()): DiagramDoc {
  if (!doc.link) return doc;
  const bm = buildingOf(ref.program);
  const level = bm.levels.find((l) => l.key === doc.link!.levelKey) ?? bm.levels[0];
  const unit = doc.link.unitIndex === null ? null : Math.min(doc.link.unitIndex, Math.max(0, level.model.units.length - 1));
  return linkDoc(doc, ref, level.key, unit, now);
}
