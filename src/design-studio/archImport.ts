/**
 * One-click "2D project → 3D": turns a BuildingModel into Design Studio parts.
 *
 * Geometry comes from archPlan/solids.ts (pure, mm). Every floor × class becomes one merged
 * 'imported-model' mesh ("2. Kat / Dış duvarlar"), floors become sub-assemblies so a level can
 * be hidden in the tree. Meshes go to IndexedDB (saveCADGeometry) before the studio opens, so a
 * full-page navigation to /design-studio/ rehydrates them. Earlier building imports are
 * replaced, other parts are kept. Load this module with `await import()` — it pulls in Three.js.
 */

import * as THREE from 'three';
import { buildingSolids, generateBuilding, groupBounds, groupMesh, type BuildingModel, type BuildingProgram, type SolidGroup } from '@/engines/cad/archPlan';
import { useDesignStore, customCADGeometries, type DesignPart, type SubAssembly } from '@/design-studio/designStore';
import { saveCADGeometry, deleteCADGeometry } from '@/design-studio/cadGeometryStorage';
import { commitDesignParts } from '@/system/crossModuleBridge';
import { useOSStore } from '@/store/osStore';

export interface ArchImportResult { parts: number; floors: number; triangles: number }

const isArch = (p: { params?: Record<string, unknown> }) => !!p.params?.archImport;

/** Scene geometry (mm/10) of a group, relative to its origin (studio mm). */
function sceneGeometry(g: SolidGroup, origin: { x: number; y: number; z: number }) {
  const m = groupMesh(g, origin);
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
  geom.scale(0.1, 0.1, 0.1);
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return { geom, triangles: m.triangles };
}

/**
 * Builds the parts and commits them to the studio. `tr` picks part names; `open` switches to
 * the studio window (desktop) or page afterwards.
 */
export async function sendBuildingTo3D(bm: BuildingModel, opts: { tr: boolean; title?: string; open?: boolean }): Promise<ArchImportResult> {
  const groups = buildingSolids(bm);
  // centre the building on the studio origin (plan x → X, plan y → −Z), ground floor at Y = 0
  const all = groups.map(groupBounds);
  const cx = (Math.min(...all.map((b) => b.x0)) + Math.max(...all.map((b) => b.x1))) / 2;
  const cy = (Math.min(...all.map((b) => b.y0)) + Math.max(...all.map((b) => b.y1))) / 2;
  const stamp = Date.now().toString(36);
  const lang = opts.tr ? 'tr' : 'en';
  const subs = new Map<number, SubAssembly>();
  const parts: DesignPart[] = [];
  const geoms = new Map<string, THREE.BufferGeometry>();
  let triangles = 0;

  for (const g of groups) {
    const b = groupBounds(g);
    // part origin: group centre in studio mm (X = x, Y = z, Z = −y)
    const origin = { x: Math.round((b.x0 + b.x1) / 2 - cx), y: Math.round(b.z0), z: Math.round(-((b.y0 + b.y1) / 2 - cy)) };
    const shifted: SolidGroup = {
      ...g,
      boxes: g.boxes.map((x) => ({ ...x, x0: x.x0 - cx, x1: x.x1 - cx, y0: x.y0 - cy, y1: x.y1 - cy })),
      tris: g.tris.map((t) => t.map((p) => [p[0] - cx, p[1] - cy, p[2]]) as typeof t),
    };
    const { geom, triangles: n } = sceneGeometry(shifted, origin);
    triangles += n;
    let sub = subs.get(g.floor);
    if (!sub) {
      sub = { id: `arch-${stamp}-lvl${g.floor}`, name: g.levelName[lang], visible: true, locked: false, expanded: false, parentId: null };
      subs.set(g.floor, sub);
    }
    const id = `arch-${stamp}-${g.key}`;
    geoms.set(id, geom);
    parts.push({
      id, kind: 'imported-model', name: g.name[lang], color: g.color, visible: true, locked: true, grounded: true,
      parentId: null, subAssemblyId: sub.id,
      position: origin, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
      params: { archImport: stamp, floor: g.floor, solidClass: g.cls, boxes: g.boxes.length },
      designStandard: 'AluCAD archPlan (Heuristic tier)',
      manufacturingNotes: [
        `${opts.title ?? 'Building'} — ${g.name.en}`,
        'Preliminary massing from the same building model as the drawing set; openings per OPENING_HEIGHTS, slab/parapet per STRUCT (Heuristic tier).',
      ],
    } as DesignPart);
  }

  // meshes to IndexedDB first: a page navigation rehydrates them from there
  await Promise.all([...geoms].map(([id, g]) => { customCADGeometries.set(id, g); return saveCADGeometry(id, g).catch(() => {}); }));

  const s = useDesignStore.getState();
  const old = s.parts.filter(isArch).map((p) => p.id);
  for (const id of old) { customCADGeometries.delete(id); deleteCADGeometry(id).catch(() => {}); }
  const oldSubs = new Set(s.parts.filter(isArch).map((p) => p.subAssemblyId).filter(Boolean));
  const keep = s.parts.filter((p) => !isArch(p));
  const subAssemblies = [...(s.subAssemblies ?? []).filter((x) => !oldSubs.has(x.id)), ...[...subs.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1])];
  // committed without meshes (they are JSON-serialised); meshes are attached in memory below
  commitDesignParts([...keep, ...parts], null, subAssemblies);
  useDesignStore.setState((st) => {
    const customGeometries = { ...st.customGeometries };
    for (const id of old) delete customGeometries[id];
    for (const [id, g] of geoms) customGeometries[id] = g;
    return {
      parts: st.parts.map((p) => (geoms.has(p.id) ? { ...p, customGeometry: geoms.get(p.id) } : p)),
      customGeometries,
      renderTrigger: (st.renderTrigger || 0) + 1,
    } as never;
  });

  // open in an isometric view fitted to the building (also after the page navigation below)
  if (typeof window !== 'undefined') {
    const { requestIsoFit } = await import('@/design-studio/cadCameraDispatcher');
    requestIsoFit();
  }
  if (opts.open !== false && typeof window !== 'undefined') {
    const home = window.location.pathname === '/' || window.location.pathname === '';
    const os = useOSStore.getState();
    if (home && typeof os.openWindow === 'function') os.openWindow('design-studio' as never);
    else if (!window.location.pathname.startsWith('/design-studio')) {
      // a full page load follows: write the 2D drawing (just inserted) to the auto-save first
      try {
        const { autoSaveManager } = await import('@/cad/persistence/autoSaveManager');
        autoSaveManager.triggerChange();
        await autoSaveManager.performAutoSave();
      } catch {
        /* best effort */
      }
      window.location.href = '/design-studio/';
    }
  }
  return { parts: parts.length, floors: subs.size, triangles };
}

/** Rebuilds the BuildingModel from its programme (deterministic) and sends it to the studio. */
export async function sendProgramTo3D(program: BuildingProgram, opts: { tr: boolean; title?: string; open?: boolean }): Promise<ArchImportResult> {
  return sendBuildingTo3D(generateBuilding(program), opts);
}

const isMerged = (p: { params?: Record<string, unknown> }) => !!p.params?.archMerged;

/** The visible building members in a scope (one level's sub-assembly, or the whole building). */
export function archMembers(parts: DesignPart[], subAssemblyId?: string | null): DesignPart[] {
  // a level already merged counts as one member of the whole building
  return parts.filter((p) => isArch(p) && p.visible !== false && (subAssemblyId ? !isMerged(p) && p.subAssemblyId === subAssemblyId : !isMerged(p) || !!p.subAssemblyId));
}
/** The merged solid of a scope, if any. */
export function archMergedPart(parts: DesignPart[], subAssemblyId?: string | null): DesignPart | undefined {
  return parts.find((p) => isMerged(p) && (subAssemblyId ? p.subAssemblyId === subAssemblyId : !p.subAssemblyId));
}

/**
 * "Tümünü birleştir": joins the members of a level (sub-assembly) or of the whole building into
 * one solid part. The members do not overlap (solids.ts), so joining their meshes is their
 * union; the members are hidden, not deleted, and the step is undoable (designStore history).
 */
export async function mergeArchParts(opts: { subAssemblyId?: string | null; tr: boolean; name?: string }): Promise<{ id: string; members: number } | null> {
  const { mergeGeometries } = await import('three/examples/jsm/utils/BufferGeometryUtils.js');
  const s = useDesignStore.getState();
  const members = archMembers(s.parts, opts.subAssemblyId);
  if (members.length < 2) return null;
  const pieces: THREE.BufferGeometry[] = [];
  for (const p of members) {
    const g = customCADGeometries.get(p.id) ?? (s.customGeometries as Record<string, THREE.BufferGeometry> | undefined)?.[p.id] ?? (p.customGeometry as THREE.BufferGeometry | undefined);
    if (!g) continue;
    let c = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(c.attributes)) if (k !== 'position' && k !== 'normal') c.deleteAttribute(k);
    if (!c.getAttribute('normal')) c.computeVertexNormals();
    c = c.translate(p.position.x / 10, p.position.y / 10, p.position.z / 10);
    pieces.push(c);
  }
  const merged = pieces.length ? mergeGeometries(pieces, false) : null;
  if (!merged) return null;
  merged.computeBoundingBox();
  const bb = merged.boundingBox!;
  const origin = { x: Math.round(((bb.min.x + bb.max.x) / 2) * 10), y: Math.round(bb.min.y * 10), z: Math.round(((bb.min.z + bb.max.z) / 2) * 10) };
  merged.translate(-origin.x / 10, -origin.y / 10, -origin.z / 10);
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  const stamp = String(members[0].params?.archImport ?? Date.now().toString(36));
  const id = `arch-${stamp}-merged-${opts.subAssemblyId ?? 'all'}-${Date.now().toString(36)}`;
  customCADGeometries.set(id, merged);
  await saveCADGeometry(id, merged).catch(() => {});
  const sa = opts.subAssemblyId ? s.subAssemblies?.find((x) => x.id === opts.subAssemblyId) : undefined;
  const name = opts.name ?? (sa ? (opts.tr ? `${sa.name} — birleşik katı` : `${sa.name} — merged solid`) : opts.tr ? 'Bina — birleşik katı' : 'Building — merged solid');
  const memberIds = new Set(members.map((p) => p.id));
  s.pushHistory();
  useDesignStore.setState((st) => ({
    parts: [
      ...st.parts.map((p) => (memberIds.has(p.id) ? { ...p, visible: false } : p)),
      {
        id, kind: 'imported-model', name, color: '#b9bfc6', visible: true, locked: true, grounded: true,
        parentId: null, subAssemblyId: opts.subAssemblyId ?? null,
        position: origin, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
        params: { archImport: stamp, archMerged: true, members: [...memberIds].join(',') },
        designStandard: 'AluCAD archPlan (Heuristic tier)',
        manufacturingNotes: [`${name}: ${members.length} members joined (members kept hidden; undo or "Ayır" restores them).`],
        customGeometry: merged,
      } as DesignPart,
    ],
    customGeometries: { ...st.customGeometries, [id]: merged },
    selectedId: id,
    renderTrigger: (st.renderTrigger || 0) + 1,
  }) as never);
  return { id, members: members.length };
}

/** Undoes a merge explicitly: removes the merged solid and shows its members again. */
export function splitArchMerged(id: string) {
  const s = useDesignStore.getState();
  const m = s.parts.find((p) => p.id === id && isMerged(p));
  if (!m) return;
  const ids = new Set(String(m.params?.members ?? '').split(',').filter(Boolean));
  s.pushHistory();
  customCADGeometries.delete(id);
  deleteCADGeometry(id).catch(() => {});
  useDesignStore.setState((st) => ({
    parts: st.parts.filter((p) => p.id !== id).map((p) => (ids.has(p.id) ? { ...p, visible: true } : p)),
    selectedId: null,
    renderTrigger: (st.renderTrigger || 0) + 1,
  }) as never);
}
