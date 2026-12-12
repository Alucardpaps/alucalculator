/**
 * The current AI project: what was inserted last, where it came from and which
 * parts belong to it. A revision replaces those parts instead of adding a second
 * machine, and the 2D and 3D workspaces hand the same project to each other.
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { useDesignStore, type DesignPart } from '@/design-studio/designStore';
import { useCadStore } from '@/cad/store/cadStore';
import { CAD_IMPORT_KEY, commitDesignParts } from '@/system/crossModuleBridge';
import type { CadEntity } from '@/cad/kernel/types';
import { chassisTag, placeChassis, type ChassisTag } from '@/design-studio/weldments/chassis/chassisScene';
import { partsExtents } from './AegisAssemblyReview';
import type { DesignSource } from './designRevision';
import { solidFromSource, solidToParts, type GeneratedCadSolid } from './AegisGenerativeEngine';
import { addGenerated2DCadToStore, type Generated2DCadDrawing } from './Aegis2DCadEngine';
import { entitiesBounds } from './preview/entitiesToSvg';

interface DesignProjectState {
  name: string;
  source: DesignSource | null;
  partIds: string[];
  beadIds: string[];
  entityIds: string[];
  /** Where the first part was placed; tells how far the user has moved the design. */
  anchor: { x: number; y: number; z: number } | null;
}

export const useDesignProject = create<DesignProjectState>()(
  persist((): DesignProjectState => ({ name: '', source: null, partIds: [], beadIds: [], entityIds: [], anchor: null }), { name: 'alucalc-ai-project-v1' }),
);

const moved = (parts: DesignPart[], dx: number, dy: number, dz: number) =>
  parts.map((p) => ({ ...p, position: { x: p.position.x + dx, y: p.position.y + dy, z: p.position.z + dz } }));

const sameProject = (src?: DesignSource) => Boolean(src?.id && src.id === useDesignProject.getState().source?.id);
const withId = (src: DesignSource): DesignSource => ({ ...src, id: src.id ?? `prj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}` });

/**
 * Puts a generated design into the 3D scene. A revision takes the place of the
 * version that is in the scene, also when the user has moved it.
 */
export function insertSolid(g: GeneratedCadSolid): { parts: DesignPart[]; replaced: boolean } {
  if (g.source?.type === 'chassis') {
    const source = withId(g.source);
    const { parts, beads, replaced } = placeChassis(g.source.config, source.id);
    useDesignStore.getState().setCadMode('weldment');
    useDesignProject.setState({
      name: g.name, source, anchor: null, partIds: parts.map((p) => p.id), beadIds: beads.map((b) => b.id),
      entityIds: sameProject(g.source) ? useDesignProject.getState().entityIds : [],
    });
    return { parts, replaced };
  }
  let parts = solidToParts(g);
  const old = useDesignProject.getState();
  const swap = sameProject(g.source);
  const [oldParts, oldBeads] = [new Set(swap ? old.partIds : []), new Set(swap ? old.beadIds : [])];
  const store = useDesignStore.getState();
  const replaced = store.parts.some((p) => oldParts.has(p.id));
  store.pushHistory();
  const beads = g.weldBeads || [];
  const anchor = { ...parts[0].position };
  const was = swap && store.parts.find((p) => p.id === old.partIds[0]);
  if (was && old.anchor && !beads.length) {
    const [dx, dy, dz] = [was.position.x - old.anchor.x, was.position.y - old.anchor.y, was.position.z - old.anchor.z];
    if (dx || dy || dz) parts = moved(parts, dx, dy, dz);
  } else if (g.machine && !replaced) {
    // A second machine stands beside what is already there
    const [scene, own] = [partsExtents(store.parts), partsExtents(parts)];
    const overlaps = scene && own && (['x', 'y', 'z'] as const).every((k) => own.min[k] < scene.max[k] && own.max[k] > scene.min[k]);
    if (overlaps) parts = moved(parts, Math.ceil((scene.max.x + 500 - own.min.x) / 100) * 100, 0, 0);
  }
  useDesignStore.setState((s) => ({
    parts: [...s.parts.filter((p) => !oldParts.has(p.id)), ...parts],
    selectedId: parts[0]?.id || null,
    weldBeads: [...s.weldBeads.filter((b) => !oldBeads.has(b.id)), ...beads],
    ...(g.assemblyParts?.length ? {} : { holes: g.holes || [], cuts: g.cuts || [] }),
  }));
  if (beads.length) store.setCadMode('weldment');
  if (g.materialId) store.setSelectedMaterialId(g.materialId);
  if (g.source) {
    useDesignProject.setState({
      name: g.name, source: withId(g.source), anchor, partIds: parts.map((p) => p.id), beadIds: beads.map((b) => b.id),
      entityIds: swap ? old.entityIds : [],
    });
  }
  return { parts, replaced };
}

/** Puts a drawing on the 2D canvas; a revision replaces the drawing it came from. */
const POINT_KEYS = ['start', 'end', 'center', 'position', 'textPoint', 'origin', 'insertionPoint', 'point', 'basePoint', 'leaderPoint'];
const POINT_LISTS = ['vertices', 'boundaryVertices', 'points', 'controlPoints', 'fitPoints'];
type XY = { x: number; y: number };
const isXY = (v: unknown): v is XY => !!v && typeof v === 'object' && typeof (v as XY).x === 'number' && typeof (v as XY).y === 'number';

/** Copy of a generated entity moved by (dx, dy): every placed point of its geometry, never sizes or directions. */
export function shiftEntity<T extends { geometry: unknown }>(e: T, dx: number, dy: number): T {
  const g = { ...(e.geometry as Record<string, unknown>) };
  const mv = (p: XY): XY => ({ ...p, x: p.x + dx, y: p.y + dy });
  if (g.type === 'POINT' && typeof g.x === 'number' && typeof g.y === 'number') { g.x = (g.x as number) + dx; g.y = (g.y as number) + dy; }
  for (const k of POINT_KEYS) if (isXY(g[k])) g[k] = mv(g[k] as XY);
  for (const k of POINT_LISTS) if (Array.isArray(g[k])) g[k] = (g[k] as unknown[]).map((p) => (isXY(p) ? mv(p) : p));
  if (Array.isArray(g.holes)) g.holes = (g.holes as unknown[]).map((h) => (Array.isArray(h) ? h.map((p) => (isXY(p) ? mv(p) : p)) : h));
  return { ...e, geometry: g };
}

/**
 * A new (not revised) drawing must not land on top of what is already on the sheet: when its
 * extents overlap the existing ones it moves to the right of them with a gap of 10 % of its width.
 */
function placeBesideExisting(d: Generated2DCadDrawing, existing: CadEntity[]): Generated2DCadDrawing {
  if (!existing.length || !d.entities.length) return d;
  const a = entitiesBounds(existing), b = entitiesBounds(d.entities);
  const overlap = a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  if (!overlap) return d;
  const dx = a.x1 - b.x0 + Math.max(1000, (b.x1 - b.x0) * 0.1);
  const mvR = <R extends { x0: number; x1: number }>(r: R): R => ({ ...r, x0: r.x0 + dx, x1: r.x1 + dx });
  return {
    ...d,
    entities: d.entities.map((e) => shiftEntity(e, dx, 0)),
    sheets: d.sheets?.map((sh) => ({ ...sh, box: mvR(sh.box), content: mvR(sh.content) })),
  };
}

export function insertDrawing(d: Generated2DCadDrawing): { replaced: boolean } {
  const old = useDesignProject.getState();
  const swap = sameProject(d.source);
  const gone = new Set(swap ? old.entityIds : []);
  const store = useCadStore.getState();
  const replaced = store.entities.some((e) => gone.has(e.id));
  if (replaced) {
    store.pushHistory('Revise drawing');
    useCadStore.setState({ entities: store.entities.filter((e) => !gone.has(e.id)), selectedIds: [] });
  }
  // a brand-new drawing goes beside the existing content, a revision takes the old one's place
  if (!replaced) d = placeBesideExisting(d, useCadStore.getState().entities);
  // Layers, archive of building sets and auto-save come with the drawing
  addGenerated2DCadToStore(d);
  if (d.source) {
    useDesignProject.setState({
      name: d.name, source: withId(d.source), entityIds: d.entities.map((e) => e.id),
      partIds: swap ? old.partIds : [], beadIds: swap ? old.beadIds : [], anchor: swap ? old.anchor : null,
    });
  }
  return { replaced };
}

export const chassisSource = (tag: ChassisTag): DesignSource => ({ id: tag.id, type: 'chassis', config: tag.config, log: [] });

/** Makes a chassis from the scene the current project, so that text revisions and the 2D drawing use it. */
export function activateChassis(id: string, name: string) {
  const tag = chassisTag(id);
  if (!tag || useDesignProject.getState().source?.id === id) return;
  const { parts, weldBeads } = useDesignStore.getState();
  useDesignProject.setState({
    name, source: chassisSource(tag), anchor: null, entityIds: [],
    partIds: parts.filter((p) => p.chassis?.id === id).map((p) => p.id), beadIds: weldBeads.filter((b) => b.id.startsWith(`${id}-w`)).map((b) => b.id),
  });
}

// The project follows a chassis that is edited in the scene
useDesignStore.subscribe((s, prev) => {
  if (s.parts === prev.parts) return;
  const { source } = useDesignProject.getState();
  if (source?.type !== 'chassis') return;
  const own = s.parts.filter((p) => p.chassis?.id === source.id);
  if (!own.length || own[0].chassis!.config === source.config) return;
  useDesignProject.setState({ source: { ...source, config: own[0].chassis!.config }, partIds: own.map((p) => p.id) });
});

/** 2D -> 3D: builds the project as solids and leaves them for the 3D studio. */
export function sendSourceTo3D(src: DesignSource): boolean {
  const solid = solidFromSource(src);
  if (!solid || solid.unrecognized) return false;
  insertSolid(solid);
  const s = useDesignStore.getState();
  commitDesignParts(s.parts, s.selectedId);
  return true;
}

/** 3D -> 2D: leaves the drawing for the 2D editor, which picks it up when it opens. */
export function sendDrawingTo2D(d: Generated2DCadDrawing): boolean {
  if (d.unrecognized || !d.entities.length) return false;
  insertDrawing(d);
  const entities: CadEntity[] = useCadStore.getState().entities;
  try {
    const payload = JSON.stringify({ entities, title: d.name, t: Date.now() });
    sessionStorage.setItem(CAD_IMPORT_KEY, payload);
  } catch {
    return false; // storage full or blocked
  }
  return true;
}
