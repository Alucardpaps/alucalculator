/**
 * Chassis in the 3D scene. Every part of a chassis carries the description it was
 * built from (DesignPart.chassis), so the scene itself is the source of truth:
 * undo, saving and loading keep the chassis editable.
 *
 * Changes made directly in the scene (a part dragged or deleted) are read back
 * into the description by absorbSceneChanges().
 */

import { useDesignStore, type DesignPart } from '../../designStore';
import type { WeldBead } from '../weldmentTypes';
import { partsExtents } from '@/engines/cad/AegisAssemblyReview';
import { buildChassis, type ChassisConfig, type ChassisDesign, type ChassisItem } from './chassisTemplates';
import { moveItem, removeItem, setSection, updateAdded } from './chassisEdit';

export interface ChassisTag {
  /** Also the prefix of all part and weld ids. */
  id: string;
  config: ChassisConfig;
  /** Where the user placed the chassis, mm. */
  origin: { x: number; y: number; z: number };
}

type XYZ = { x: number; y: number; z: number };
const shift = (p: XYZ, d: XYZ): XYZ => ({ x: p.x + d.x, y: p.y + d.y, z: p.z + d.z });
const ZERO: XYZ = { x: 0, y: 0, z: 0 };

const newId = () => `chassis-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

function realize(tag: ChassisTag): { design: ChassisDesign; parts: DesignPart[]; beads: WeldBead[] } {
  const design = buildChassis({ ...tag.config, idPrefix: tag.id });
  return {
    design,
    parts: design.parts.map((p) => ({ ...p, position: shift(p.position, tag.origin), chassis: tag })),
    beads: design.beads.map((b) => ({ ...b, position: shift(b.position, tag.origin) })),
  };
}

export const partKey = (p: DesignPart) => (p.chassis ? p.id.slice(p.chassis.id.length + 1) : '');

/** Chassis of the selected part, otherwise the last one in the scene. */
export function activeChassis(parts: DesignPart[], selectedId: string | null): ChassisTag | null {
  const selected = selectedId ? parts.find((p) => p.id === selectedId)?.chassis : undefined;
  if (selected) return selected;
  for (let i = parts.length - 1; i >= 0; i--) if (parts[i].chassis) return parts[i].chassis!;
  return null;
}

export const chassisTag = (id: string) => useDesignStore.getState().parts.find((p) => p.chassis?.id === id)?.chassis ?? null;

const isBeadOf = (id: string) => (b: WeldBead) => b.id.startsWith(`${id}-w`);

/** Swaps the parts of a chassis in place and keeps what the user set on single parts. */
function swap(tag: ChassisTag, reference?: DesignPart[]) {
  const s = useDesignStore.getState();
  const old = new Map(s.parts.filter((p) => p.chassis?.id === tag.id).map((p) => [p.id, p]));
  const ref = new Map((reference ?? []).map((p) => [p.id, p]));
  const next = realize(tag);
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
  const parts = next.parts.map((p) => {
    const was = old.get(p.id);
    if (!was) return p;
    const before = ref.get(p.id);
    return {
      ...p,
      visible: was.visible, locked: was.locked,
      ...(before && was.color !== before.color && { color: was.color }),
      // Holes and cuts the user made on a part stay on it
      ...(before && !same(was.holes, before.holes) && { holes: was.holes }),
      ...(was.cuts?.length && { cuts: was.cuts }),
    };
  });
  const at = s.parts.findIndex((p) => p.chassis?.id === tag.id);
  const rest = s.parts.filter((p) => p.chassis?.id !== tag.id);
  const index = at < 0 ? rest.length : at;
  const selectedId = s.selectedId && old.has(s.selectedId) && !parts.some((p) => p.id === s.selectedId) ? null : s.selectedId;
  useDesignStore.setState({
    parts: [...rest.slice(0, index), ...parts, ...rest.slice(index)],
    weldBeads: [...s.weldBeads.filter((b) => !isBeadOf(tag.id)(b)), ...next.beads],
    selectedId,
    selectedWeldId: next.beads.some((b) => b.id === s.selectedWeldId) || !s.selectedWeldId?.startsWith(tag.id) ? s.selectedWeldId : null,
  });
  return { parts, beads: next.beads, design: next.design };
}

/** Puts a new chassis beside what is in the scene, or replaces the one with this id. */
export function placeChassis(config: ChassisConfig, id = newId()): { id: string; parts: DesignPart[]; beads: WeldBead[]; replaced: boolean } {
  const s = useDesignStore.getState();
  const { idPrefix: _prefix, ...clean } = config;
  const old = chassisTag(id);
  let origin = old?.origin ?? ZERO;
  if (!old) {
    const scene = partsExtents(s.parts);
    const own = partsExtents(buildChassis(clean).parts);
    const overlaps = scene && own && (['x', 'y', 'z'] as const).every((k) => own.min[k] < scene.max[k] && own.max[k] > scene.min[k]);
    if (overlaps) origin = { x: 0, y: 0, z: Math.ceil((scene.max.z - own.min.z + 200) / 10) * 10 };
  }
  s.pushHistory();
  lastStep = null;
  const r = swap({ id, config: clean, origin }, old ? realize(old).parts : undefined);
  s.setSelectedMaterialId(r.design.materialId);
  return { id, parts: r.parts, beads: r.beads, replaced: Boolean(old) };
}

let lastStep: { name: string; time: number } | null = null;

/**
 * Applies an edited description. Repeated changes of one field (a dragged slider)
 * become one undo step when they carry the same `step` name.
 */
export function applyChassis(id: string, config: ChassisConfig, step?: string) {
  const old = chassisTag(id);
  if (!old) return;
  const name = step && `${id}:${step}`;
  const now = Date.now();
  if (!name || lastStep?.name !== name || now - lastStep.time > 1000) useDesignStore.getState().pushHistory();
  lastStep = name ? { name, time: now } : null;
  swap({ ...old, config }, realize(old).parts);
}

export function removeChassis(id: string) {
  useDesignStore.getState().pushHistory();
  useDesignStore.setState((s) => ({
    parts: s.parts.filter((p) => p.chassis?.id !== id), weldBeads: s.weldBeads.filter((b) => !isBeadOf(id)(b)), selectedId: null, selectedWeldId: null,
  }));
}

export interface AbsorbResult {
  /** Moved, or given another section. */
  moved: ChassisItem[];
  removed: ChassisItem[];
  /** Dragged, but their place follows from the main sizes: put back. */
  fixed: ChassisItem[];
}

/**
 * Reads parts that were dragged or deleted in the scene back into the description
 * and rebuilds the frame around them. Null when the scene matches already.
 */
export function absorbSceneChanges(id: string): AbsorbResult | null {
  const tag = chassisTag(id);
  if (!tag) return null;
  const ref = realize(tag);
  const present = new Map(useDesignStore.getState().parts.filter((p) => p.chassis?.id === id).map((p) => [p.id, p]));
  const diffs = ref.parts.flatMap((r) => {
    const p = present.get(r.id);
    return p ? [{ r, p, d: { x: p.position.x - r.position.x, y: p.position.y - r.position.y, z: p.position.z - r.position.z } }] : [];
  });
  // The shift most parts share is a move of the whole chassis
  const votes = new Map<string, { n: number; d: XYZ }>();
  for (const { d } of diffs) {
    const key = [d.x, d.y, d.z].map((v) => Math.round(v)).join();
    votes.set(key, { n: (votes.get(key)?.n ?? 0) + 1, d });
  }
  const top = [...votes.values()].sort((a, b) => b.n - a.n)[0];
  const common = top && top.n > diffs.length / 2 ? top.d : ZERO;
  const turned = (a: XYZ, b: XYZ) => (['x', 'y', 'z'] as const).some((k) => Math.abs(a[k] - b[k]) > 0.6);
  /** Width, height or wall typed in the general part editor. */
  const resized = (r: DesignPart, p: DesignPart) => r.params.wall != null && (['width', 'height', 'wall'] as const).some((k) => Math.abs(Number(p.params[k]) - Number(r.params[k])) > 0.01);
  const longer = (r: DesignPart, p: DesignPart) => (['length', 'extrudeDepth'] as const).some((k) => Math.abs(Number(p.params[k] ?? 0) - Number(r.params[k] ?? 0)) > 0.01);
  const off = diffs.filter(({ r, p, d }) => resized(r, p) || longer(r, p) || turned(d, common) || turned(p.rotation, r.rotation) || turned(p.scale, r.scale));
  const item = (pid: string) => ref.design.items.find((q) => `${id}-${q.key}` === pid);
  const gone = ref.parts.filter((r) => !present.has(r.id)).map((r) => item(r.id)).filter((q): q is ChassisItem => Boolean(q));
  const shifted = turned(common, ZERO);
  if (!off.length && !gone.length && !shifted) return null;

  const out: AbsorbResult = { moved: [], removed: gone, fixed: [] };
  let config = tag.config;
  for (const q of gone) {
    const partOfPair = q.added && ref.design.items.some((k) => k.added === q.added && !gone.includes(k));
    config = partOfPair ? { ...config, edits: { ...config.edits, removed: [...(config.edits?.removed ?? []), q.key] } } : removeItem(config, q);
  }
  for (const { r, p, d } of off) {
    const q = item(p.id);
    if (!q) continue;
    const before = config;
    if (q.section && resized(r, p)) config = setSection(config, q, { ...q.section, h: Number(p.params.height), b: Number(p.params.width), t: Number(p.params.wall) }, 'one');
    const add = config.edits?.added?.find((k) => k.id === q.added);
    const by = q.station ? d[q.station.axis] - common[q.station.axis] : 0;
    const dz = d.z - common.z;
    if (add?.kind === 'plate' && Math.abs(dz) > 0.6) config = updateAdded(config, add.id, { z: Math.round((add.z ?? 0) + dz) });
    if (q.station && Math.abs(by) > 0.6) config = moveItem(config, q, q.station.value + by);
    if (config !== before) out.moved.push(q);
    else out.fixed.push(q);
  }
  if (off.length && !gone.length) {
    // Dragging stores no undo step of its own: keep the state before it
    const moved = useDesignStore.getState().parts;
    const before = new Map(ref.parts.map((p) => [p.id, p]));
    useDesignStore.setState({ parts: moved.map((p) => (before.has(p.id) ? { ...p, position: before.get(p.id)!.position, rotation: before.get(p.id)!.rotation, scale: before.get(p.id)!.scale, params: before.get(p.id)!.params } : p)) });
    useDesignStore.getState().pushHistory();
  }
  lastStep = null;
  swap({ ...tag, config, origin: shift(tag.origin, common) }, ref.parts);
  return out;
}

// Undo and redo bring back parts only; the welds of a chassis follow its parts.
useDesignStore.subscribe((s, prev) => {
  if (s.parts === prev.parts || s.historyFuture === prev.historyFuture) return;
  const tags = new Map([...prev.parts, ...s.parts].filter((p) => p.chassis).map((p) => [p.chassis!.id, p.chassis!]));
  if (!tags.size) return;
  const here = new Map(s.parts.filter((p) => p.chassis).map((p) => [p.chassis!.id, p.chassis!]));
  const beads = s.weldBeads.filter((b) => ![...tags.keys()].some((id) => isBeadOf(id)(b)));
  for (const tag of here.values()) beads.push(...realize(tag).beads);
  useDesignStore.setState({ weldBeads: beads });
});
