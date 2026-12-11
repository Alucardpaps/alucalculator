/**
 * Edit operations on a chassis description. Every operation returns a new
 * configuration; buildChassis() turns it into parts, welds and lists again.
 * Pure functions, no React/DOM. Verified by src/tests/chassis-edit.test.ts.
 */

import {
  buildChassis, getChassisTemplate, type AdditionKind, type ChassisAddition, type ChassisConfig,
  type ChassisDesign, type ChassisEdits, type ChassisItem,
} from './chassisTemplates';
import { isValidSection, type HollowSection } from './frameKernel';

const CROSS_GROUPS = ['cross-member', 'top-cross-bar', 'shelf-mid-bar'];

/** A distance beyond every frame: the part stays at the right end when the length changes. */
const AT_END = 100000;

const withEdits = (cfg: ChassisConfig, patch: ChassisEdits): ChassisConfig => ({ ...cfg, edits: { ...cfg.edits, ...patch } });

const without = <T,>(o: Record<string, T> | undefined, drop: (key: string) => boolean): Record<string, T> =>
  Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => !drop(k)));

export const setParam = (cfg: ChassisConfig, key: string, value: number): ChassisConfig => ({ ...cfg, params: { ...cfg.params, [key]: value } });

/**
 * Section of one member, of its whole group, or of the main frame when the
 * member carries the checked load. `null` goes back to the template's section.
 */
export function setSection(cfg: ChassisConfig, item: ChassisItem, section: HollowSection | null, scope: 'one' | 'group'): ChassisConfig {
  if (section && !isValidSection(section)) return cfg;
  if (item.main) return { ...cfg, section: section ?? undefined, form: section?.form ?? cfg.form };
  if (item.added) return updateAdded(cfg, item.added, { section: section ?? undefined });
  const e = cfg.edits ?? {};
  if (scope === 'one') {
    const members = without(e.members, (k) => k === item.key);
    return withEdits(cfg, { members: section ? { ...members, [item.key]: section } : members });
  }
  const sections = without(e.sections, (k) => k === item.group);
  return withEdits(cfg, {
    sections: section ? { ...sections, [item.group]: section } : sections,
    members: without(e.members, (k) => k.replace(/-\d+$/, '') === item.group),
  });
}

/** Moves a part to a distance from the left end (station.value). */
export function moveItem(cfg: ChassisConfig, item: ChassisItem, value: number): ChassisConfig {
  if (!item.station || !Number.isFinite(value)) return cfg;
  const v = Math.round(Math.min(item.station.max, Math.max(item.station.min, value)) * 10) / 10;
  const stored = item.station.axis === 'x' && v >= item.station.max - 0.1 ? AT_END : v;
  const from = item.station.value;
  let next = item.added ? updateAdded(cfg, item.added, { at: stored }) : withEdits(cfg, { pos: { ...cfg.edits?.pos, [item.station.key]: stored } });
  // Plates lying on a cross-member go with it
  if (CROSS_GROUPS.includes(item.group) && item.station.axis === 'x') {
    next = withEdits(next, { added: next.edits?.added?.map((q) => (q.kind === 'plate' && Math.abs(q.at - from) < 30 ? { ...q, at: q.at + v - from } : q)) });
  }
  return next;
}

/** Puts a moved group back to equal spacing. */
export const resetPositions = (cfg: ChassisConfig, group: string): ChassisConfig =>
  withEdits(cfg, { pos: without(cfg.edits?.pos, (k) => k.split('@')[0] === group) });

export function removeItem(cfg: ChassisConfig, item: ChassisItem): ChassisConfig {
  if (item.added) return withEdits(cfg, { added: cfg.edits?.added?.filter((q) => q.id !== item.added) });
  return withEdits(cfg, { removed: [...new Set([...(cfg.edits?.removed ?? []), item.key])] });
}

export const restoreItem = (cfg: ChassisConfig, key: string): ChassisConfig =>
  withEdits(cfg, { removed: cfg.edits?.removed?.filter((k) => k !== key) });

export const updateAdded = (cfg: ChassisConfig, id: string, patch: Partial<ChassisAddition>): ChassisConfig =>
  withEdits(cfg, { added: cfg.edits?.added?.map((q) => (q.id === id ? { ...q, ...patch } : q)) });

function append(cfg: ChassisConfig, q: Omit<ChassisAddition, 'id'>): { config: ChassisConfig; id: string } {
  const list = cfg.edits?.added ?? [];
  const id = `add${1 + Math.max(0, ...list.map((k) => Number(k.id.replace(/\D/g, '')) || 0))}`;
  return { config: withEdits(cfg, { added: [...list, { ...q, id }] }), id };
}

/** Distances of the present cross-members from the left end, sorted. */
const crossesOf = (d: ChassisDesign) =>
  [...new Set(d.items.filter((q) => !q.removed && CROSS_GROUPS.includes(q.group) && q.station?.axis === 'x').map((q) => q.station!.value))].sort((a, b) => a - b);

/** Middle of the widest bay without a cross-member. */
function widestGap(d: ChassisDesign): number {
  const L = d.params.length;
  const at = crossesOf(d);
  if (!at.length) return d.template.id === 'storage-rack' ? L / 4 : L / 2;
  const marks = [0, ...at, L];
  let best = 0;
  marks.slice(1).forEach((v, i) => { if (v - marks[i] > marks[best + 1] - marks[best] + 0.5) best = i; });
  return Math.round((marks[best] + marks[best + 1]) / 2);
}

/** Adds a part at a sensible place; the user moves it from there. */
export function addPart(cfg: ChassisConfig, kind: AdditionKind, patch: Partial<ChassisAddition> = {}): { config: ChassisConfig; id: string } {
  const d = buildChassis(cfg);
  const { length: L, width: W } = d.params;
  if (kind === 'cross') return append(cfg, { kind, at: widestGap(d), ...patch });
  if (kind === 'long') {
    const used = (cfg.edits?.added ?? []).filter((q) => q.kind === 'long').map((q) => q.at);
    const free = [0, W / 4, -W / 4, W / 8, -W / 8].map(Math.round).find((v) => !used.some((u) => Math.abs(u - v) < 60)) ?? 0;
    return append(cfg, { kind, at: free, ...patch });
  }
  // Clear of the lifting lugs of a skid
  if (kind === 'post') return append(cfg, { kind, at: d.template.id === 'equipment-skid' ? L - 250 : AT_END, side: 'both', tie: true, height: 600, ...patch });
  // A plate needs a cross-member under it
  const at = crossesOf(d).sort((a, b) => Math.abs(a - L / 2) - Math.abs(b - L / 2))[0] ?? L / 2;
  return append(cfg, { kind, at, z: 0, size: [200, 200, 10], holes: 'M12', ...patch });
}

export const canDuplicate = (d: ChassisDesign, item: ChassisItem) =>
  Boolean(item.added) || (CROSS_GROUPS.includes(item.group) && d.addable.includes('cross'));

/** Copy of a cross-member or of an added part, beside the original. */
export function duplicateItem(cfg: ChassisConfig, item: ChassisItem): { config: ChassisConfig; id: string } {
  const src = cfg.edits?.added?.find((q) => q.id === item.added);
  if (src) {
    const room = item.station ? item.station.max - item.station.value : 0;
    return append(cfg, { ...src, at: (item.station?.value ?? src.at) + (room >= 150 ? 150 : -150) });
  }
  const d = buildChassis(cfg);
  const here = item.station?.value ?? d.params.length / 2;
  const next = crossesOf(d).find((v) => v > here + 0.5);
  const prev = crossesOf(d).reverse().find((v) => v < here - 0.5);
  const at = next != null ? (here + next) / 2 : prev != null ? (here + prev) / 2 : here + 200;
  return append(cfg, { kind: 'cross', at: Math.round(at), ...(cfg.edits?.members?.[item.key] && { section: cfg.edits.members[item.key] }) });
}

/** True when the user changed single parts. */
export const hasEdits = (cfg: ChassisConfig) =>
  Object.values(cfg.edits ?? {}).some((v) => (Array.isArray(v) ? v.length > 0 : v && Object.keys(v).length > 0));

export const clearEdits = (cfg: ChassisConfig): ChassisConfig => ({ ...cfg, edits: undefined });

export const templateName = (cfg: ChassisConfig, tr: boolean) => {
  const t = getChassisTemplate(cfg.templateId);
  return t ? (tr ? t.tr : t.en) : cfg.templateId;
};
