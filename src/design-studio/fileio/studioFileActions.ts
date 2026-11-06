'use client';

/**
 * Store + disk side of the 3D Studio file format (see ./studioFile.ts).
 *
 * - snapshot / build: read the live design store into a project, assembly or part file
 * - apply: replace the scene with a project, or insert an assembly / part with fresh ids
 * - disk: File System Access API when the browser has it, `<a download>` / `<input type=file>`
 *   otherwise. Everything stays in the browser (static export, no server).
 */

import type * as THREE from 'three';
import { useDesignStore, customCADGeometries, type DesignPart } from '../designStore';
import { saveCADGeometry, clearAllCADGeometries, loadCADGeometry } from '../cadGeometryStorage';
import {
  STUDIO_FILE_EXTENSIONS,
  StudioFileError,
  buildAssemblyFile,
  buildPartFile,
  buildProjectFile,
  decodeFileGeometries,
  parseStudioFile,
  planAssemblyInsert,
  planPartInsert,
  stringifyStudioFile,
  type GeometryLookup,
  type InsertPlan,
  type StudioFile,
  type StudioFileKind,
  type StudioProjectFile,
  type StudioSceneSnapshot,
} from './studioFile';

// ─── snapshot ────────────────────────────────────────────────────────────────

export function snapshotScene(): StudioSceneSnapshot {
  const s = useDesignStore.getState();
  return {
    projectName: s.projectName,
    parts: s.parts,
    subAssemblies: s.subAssemblies,
    mates: s.mates,
    weldBeads: s.weldBeads,
    settings: { selectedMaterialId: s.selectedMaterialId, backgroundPreset: s.backgroundPreset },
  };
}

const asGeometry = (g: unknown): THREE.BufferGeometry | null =>
  g && (g as THREE.BufferGeometry).isBufferGeometry ? (g as THREE.BufferGeometry) : null;

/** Live mesh of a part: module cache, the part itself, then the store's geometry record. */
export const liveGeometryLookup: GeometryLookup = (part) =>
  customCADGeometries.get(part.id) ??
  asGeometry(part.customGeometry) ??
  asGeometry(useDesignStore.getState().customGeometries?.[part.id]);

/**
 * Imported meshes that were never hydrated into memory still sit in IndexedDB: pull them
 * in before saving so the file is self-contained.
 */
async function ensureGeometriesLoaded(parts: DesignPart[]): Promise<void> {
  await Promise.all(
    parts
      .filter((p) => p.kind === 'imported-model' && !liveGeometryLookup(p))
      .map(async (p) => {
        const g = await loadCADGeometry(p.id).catch(() => null);
        if (g) customCADGeometries.set(p.id, g);
      })
  );
}

export async function buildProjectFromStore(): Promise<StudioProjectFile> {
  const scene = snapshotScene();
  await ensureGeometriesLoaded(scene.parts);
  return buildProjectFile(scene, liveGeometryLookup);
}

export async function buildAssemblyFromStore(subAssemblyId: string | null) {
  const scene = snapshotScene();
  await ensureGeometriesLoaded(scene.parts);
  return buildAssemblyFile(scene, subAssemblyId, liveGeometryLookup);
}

export async function buildPartFromStore(partId: string) {
  const part = useDesignStore.getState().parts.find((p) => p.id === partId);
  if (!part) throw new StudioFileError('not-found', `Part ${partId} does not exist.`);
  await ensureGeometriesLoaded([part]);
  return buildPartFile(part, liveGeometryLookup);
}

// ─── apply to the store ──────────────────────────────────────────────────────

function attachGeometries(parts: DesignPart[], geoms: Map<string, THREE.BufferGeometry>): DesignPart[] {
  return parts.map((p) => (geoms.has(p.id) ? { ...p, customGeometry: geoms.get(p.id) } : p));
}

function persistGeometries(geoms: Map<string, THREE.BufferGeometry>) {
  geoms.forEach((g, id) => {
    customCADGeometries.set(id, g);
    saveCADGeometry(id, g).catch(() => {});
  });
}

/** Replaces the whole scene with a project file (ids are kept as saved). */
export async function applyProjectFile(file: StudioProjectFile): Promise<void> {
  const geoms = decodeFileGeometries(file);
  customCADGeometries.clear();
  await clearAllCADGeometries().catch(() => {});
  persistGeometries(geoms);

  const { scene } = file;
  const s = useDesignStore.getState();
  const customGeometries: Record<string, unknown> = {};
  geoms.forEach((g, id) => (customGeometries[id] = g));

  useDesignStore.setState({
    projectName: scene.projectName,
    parts: attachGeometries(scene.parts, geoms),
    subAssemblies: scene.subAssemblies,
    mates: scene.mates,
    weldBeads: scene.weldBeads,
    customGeometries,
    ...(scene.settings?.selectedMaterialId ? { selectedMaterialId: scene.settings.selectedMaterialId } : {}),
    ...(scene.settings?.backgroundPreset ? { backgroundPreset: scene.settings.backgroundPreset } : {}),
    selectedId: null,
    selectedMateId: null,
    selectedWeldId: null,
    measurements: [],
    activeMeasureStart: null,
    isolatedPartId: null,
    holes: [],
    cuts: [],
    editingPartId: null,
    editingSubAssemblyId: null,
    historyPast: [],
    historyFuture: [],
    renderTrigger: (s.renderTrigger || 0) + 1,
  });
  // a multi-part scene is an assembly
  if (scene.parts.length > 1) useDesignStore.getState().setCadMode('assembly');
}

/** Adds an insert plan (assembly or part) to the current scene as one undo step. */
export function applyInsertPlan(plan: InsertPlan): void {
  const s = useDesignStore.getState();
  s.pushHistory();
  persistGeometries(plan.geometries);
  const extraGeoms: Record<string, unknown> = {};
  plan.geometries.forEach((g, id) => (extraGeoms[id] = g));
  useDesignStore.setState((st) => ({
    parts: [...st.parts, ...attachGeometries(plan.parts, plan.geometries)],
    subAssemblies: [...st.subAssemblies, ...(plan.wrapper ? [plan.wrapper] : []), ...plan.subAssemblies],
    mates: [...st.mates, ...plan.mates],
    weldBeads: [...st.weldBeads, ...plan.weldBeads],
    customGeometries: { ...st.customGeometries, ...extraGeoms },
    selectedId: plan.parts.length === 1 ? plan.parts[0].id : st.selectedId,
    renderTrigger: (st.renderTrigger || 0) + 1,
  }));
  if (useDesignStore.getState().parts.length > 1 && useDesignStore.getState().cadMode === 'part') {
    useDesignStore.getState().setCadMode('assembly');
  }
}

export interface OpenResult {
  status: 'opened' | 'cancelled';
  kind?: StudioFileKind;
  name?: string;
  parts?: number;
  mates?: number;
}

/**
 * Opens a parsed file: a project replaces the scene (after `confirmReplace`), an assembly is
 * inserted as a new sub-assembly, a part is inserted as a part. New components land in the
 * sub-assembly the user is focused on, if any.
 */
export async function openStudioFile(
  file: StudioFile,
  opts: { confirmReplace?: (name: string) => boolean } = {}
): Promise<OpenResult> {
  const target = useDesignStore.getState().editingSubAssemblyId ?? null;
  if (file.kind === 'project') {
    const hasScene = useDesignStore.getState().parts.length > 0;
    if (hasScene && opts.confirmReplace && !opts.confirmReplace(file.scene.projectName || file.name)) {
      return { status: 'cancelled' };
    }
    await applyProjectFile(file);
    return { status: 'opened', kind: 'project', name: file.scene.projectName, parts: file.scene.parts.length, mates: file.scene.mates.length };
  }
  if (file.kind === 'assembly') {
    const plan = planAssemblyInsert(file, { parentSubAssemblyId: target });
    applyInsertPlan(plan);
    return { status: 'opened', kind: 'assembly', name: plan.wrapper?.name, parts: plan.parts.length, mates: plan.mates.length };
  }
  const plan = planPartInsert(file, { subAssemblyId: target });
  applyInsertPlan(plan);
  return { status: 'opened', kind: 'part', name: plan.parts[0]?.name, parts: 1, mates: 0 };
}

export async function openStudioFileFromBlob(
  blob: Blob,
  opts: { confirmReplace?: (name: string) => boolean } = {}
): Promise<OpenResult> {
  return openStudioFile(parseStudioFile(await blob.text()), opts);
}

// ─── disk ────────────────────────────────────────────────────────────────────

const KIND_DESCRIPTIONS: Record<StudioFileKind, string> = {
  project: 'AluCAD 3D Project',
  assembly: 'AluCAD 3D Assembly',
  part: 'AluCAD 3D Part',
};

export function safeFileBase(name: string): string {
  const base = (name || 'untitled').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim();
  return base.slice(0, 120) || 'untitled';
}

type PickerWindow = Window & {
  showSaveFilePicker?: (opts: unknown) => Promise<{ createWritable(): Promise<{ write(d: Blob): Promise<void>; close(): Promise<void> }> }>;
  showOpenFilePicker?: (opts: unknown) => Promise<Array<{ getFile(): Promise<File> }>>;
};

const isAbort = (e: unknown) => (e as { name?: string })?.name === 'AbortError';

/** Writes a file to disk. Returns 'saved', 'downloaded' (fallback) or 'cancelled'. */
export async function saveStudioFileToDisk(file: StudioFile): Promise<'saved' | 'downloaded' | 'cancelled'> {
  const ext = STUDIO_FILE_EXTENSIONS[file.kind];
  const fileName = `${safeFileBase(file.name)}${ext}`;
  const blob = new Blob([stringifyStudioFile(file)], { type: 'application/json' });
  const w = window as PickerWindow;

  if (typeof w.showSaveFilePicker === 'function') {
    try {
      const handle = await w.showSaveFilePicker({
        suggestedName: fileName,
        types: [{ description: KIND_DESCRIPTIONS[file.kind], accept: { 'application/json': [ext] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return 'saved';
    } catch (e) {
      if (isAbort(e)) return 'cancelled';
      // permission / security errors (e.g. inside an iframe): fall back to a download
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}

const OPEN_ACCEPT = Object.values(STUDIO_FILE_EXTENSIONS);

/** Lets the user pick a .aluproj / .aluasm / .alupart file. Resolves null when cancelled. */
export async function pickStudioFileFromDisk(): Promise<File | null> {
  const w = window as PickerWindow;
  if (typeof w.showOpenFilePicker === 'function') {
    try {
      const [handle] = await w.showOpenFilePicker({
        multiple: false,
        types: [{ description: 'AluCAD 3D (*.aluproj, *.aluasm, *.alupart)', accept: { 'application/json': OPEN_ACCEPT } }],
      });
      return handle ? await handle.getFile() : null;
    } catch (e) {
      if (isAbort(e)) return null;
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = OPEN_ACCEPT.join(',');
    input.style.display = 'none';
    input.addEventListener('change', () => {
      resolve(input.files?.[0] ?? null);
      input.remove();
    });
    input.addEventListener('cancel', () => {
      resolve(null);
      input.remove();
    });
    document.body.appendChild(input);
    input.click();
  });
}

/** Turns any thrown error into a short bilingual message for the toast / alert. */
export function describeStudioFileError(e: unknown): { en: string; tr: string } {
  if (e instanceof StudioFileError) {
    switch (e.code) {
      case 'not-json':
        return { en: 'The file is not valid JSON.', tr: 'Dosya geçerli bir JSON değil.' };
      case 'wrong-format':
        return { en: 'Not an AluCAD 3D file.', tr: 'Bu bir AluCAD 3B dosyası değil.' };
      case 'newer-version':
        return { en: 'This file was saved by a newer AluCAD version.', tr: 'Dosya daha yeni bir AluCAD sürümüyle kaydedilmiş.' };
      case 'not-found':
        return { en: e.message, tr: 'Kaydedilecek öğe bulunamadı.' };
      default:
        return { en: `Damaged file: ${e.message}`, tr: `Dosya bozuk: ${e.message}` };
    }
  }
  const msg = e instanceof Error ? e.message : String(e);
  return { en: msg, tr: msg };
}
