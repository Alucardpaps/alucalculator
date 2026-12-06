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
