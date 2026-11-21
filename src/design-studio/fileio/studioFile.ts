/**
 * AluCAD 3D Studio file format — project (.aluproj), assembly (.aluasm) and part (.alupart).
 *
 * Pure data layer: no React, no store, no DOM. It turns a studio scene snapshot into a
 * versioned, self-contained JSON document (custom mesh geometry embedded as base64 typed
 * arrays) and back, and plans how a file is inserted into an existing scene (fresh ids,
 * mates / welds / Part Studio links re-pointed at the new part ids).
 *
 * Methodology: Heuristic Tier — documented file-format spec in this header, modelled on the
 * SolidWorks / Inventor document split (.sldprt/.sldasm, .ipt/.iam/.ipj): a part file holds one
 * body and its feature history, an assembly file holds components plus the mates between them,
 * a project holds the whole workspace. Verified by round-trip regression tests in
 * `src/tests/studio-file-roundtrip.test.ts`.
 *
 * Format (version 1):
 *   { format: 'alucad-studio-3d', version: 1, kind, name, savedAt, generator, ...payload,
 *     geometries: { [partId]: EncodedGeometry } }
 *   project  → scene { projectName, parts, subAssemblies, mates, weldBeads, settings }
 *   assembly → root { name, color }, parts, subAssemblies, mates, weldBeads
 *              (parts / sub-assemblies directly under the saved assembly have a null parent)
 *   part     → part
 */

import type * as THREE from 'three';
import type { DesignPart, SubAssembly } from '../designStore';
import type { MateConstraint } from '../assembly/mateTypes';
import type { WeldBead } from '../weldments/weldmentTypes';
import { serializeGeometry, reconstructGeometry } from '../cadGeometryStorage';
import { sanitizeAppearance } from '../rendering/materials/renderMaterialLibrary';

export const STUDIO_FILE_FORMAT = 'alucad-studio-3d';
export const STUDIO_FILE_VERSION = 1;
export const STUDIO_FILE_GENERATOR = 'AluCAD OS 3D Studio';

export type StudioFileKind = 'project' | 'assembly' | 'part';

export const STUDIO_FILE_EXTENSIONS: Record<StudioFileKind, string> = {
  project: '.aluproj',
  assembly: '.aluasm',
  part: '.alupart',
};

export function isStudioFileName(name: string): boolean {
  return /\.(aluproj|aluasm|alupart)$/i.test(name);
}

/** Mesh buffers as little-endian base64 strings. */
export interface EncodedGeometry {
  positions: string;
  normals?: string;
  indices?: string;
  indexType?: 'u16' | 'u32';
  groups?: Array<{ start: number; count: number; materialIndex?: number }>;
}

interface StudioFileHeader {
  format: typeof STUDIO_FILE_FORMAT;
  version: number;
  kind: StudioFileKind;
  name: string;
  savedAt: string;
  generator: string;
  geometries: Record<string, EncodedGeometry>;
}

export interface StudioSceneSettings {
  selectedMaterialId?: string;
  backgroundPreset?: string;
}

export interface StudioProjectFile extends StudioFileHeader {
  kind: 'project';
  scene: {
    projectName: string;
    parts: DesignPart[];
    subAssemblies: SubAssembly[];
    mates: MateConstraint[];
    weldBeads: WeldBead[];
    settings?: StudioSceneSettings;
  };
}

export interface StudioAssemblyFile extends StudioFileHeader {
  kind: 'assembly';
  root: { name: string; color?: string };
  parts: DesignPart[];
  subAssemblies: SubAssembly[];
  mates: MateConstraint[];
  weldBeads: WeldBead[];
}

export interface StudioPartFile extends StudioFileHeader {
  kind: 'part';
  part: DesignPart;
}

export type StudioFile = StudioProjectFile | StudioAssemblyFile | StudioPartFile;

/** What the serializer needs from the studio store. */
export interface StudioSceneSnapshot {
  projectName: string;
  parts: DesignPart[];
  subAssemblies: SubAssembly[];
  mates: MateConstraint[];
  weldBeads: WeldBead[];
  settings?: StudioSceneSettings;
}

/** Returns the custom mesh of a part, or null when the part is built from its parameters. */
export type GeometryLookup = (part: DesignPart) => THREE.BufferGeometry | null | undefined;

export type StudioFileErrorCode = 'not-json' | 'wrong-format' | 'newer-version' | 'corrupt' | 'not-found';

export class StudioFileError extends Error {
  constructor(public code: StudioFileErrorCode, message: string) {
    super(message);
    this.name = 'StudioFileError';
  }
}

// ─── base64 helpers (browser + Node) ─────────────────────────────────────────

function bytesToBase64(bytes: Uint8Array): string {
  const B = (globalThis as { Buffer?: { from(b: Uint8Array): { toString(enc: string): string } } }).Buffer;
  if (B) return B.from(bytes).toString('base64');
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)));
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const B = (globalThis as { Buffer?: { from(s: string, enc: string): Uint8Array } }).Buffer;
  if (B) {
    const buf = B.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function typedToBase64(arr: Float32Array | Uint16Array | Uint32Array): string {
  return bytesToBase64(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength));
}

/** Copies into a fresh, aligned buffer so the typed-array view is always valid. */
function base64ToTyped<T extends Float32Array | Uint16Array | Uint32Array>(
  b64: string,
  Ctor: { new (buffer: ArrayBuffer): T; BYTES_PER_ELEMENT: number }
): T {
  const bytes = base64ToBytes(b64);
  if (bytes.byteLength % Ctor.BYTES_PER_ELEMENT !== 0) {
    throw new StudioFileError('corrupt', 'Geometry buffer length is not a multiple of its element size.');
  }
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return new Ctor(copy);
}

export function encodeGeometry(geom: THREE.BufferGeometry): EncodedGeometry | null {
  const rec = serializeGeometry('', geom);
  if (!rec) return null;
  const out: EncodedGeometry = { positions: typedToBase64(rec.positions) };
  if (rec.normals) out.normals = typedToBase64(rec.normals);
  if (rec.indices) {
    out.indices = typedToBase64(rec.indices);
    out.indexType = rec.indices instanceof Uint32Array ? 'u32' : 'u16';
  }
  if (rec.groups) out.groups = rec.groups.map((g) => ({ ...g }));
  return out;
}

export function decodeGeometry(enc: EncodedGeometry): THREE.BufferGeometry {
  return reconstructGeometry({
    partId: '',
    positions: base64ToTyped(enc.positions, Float32Array),
    normals: enc.normals ? base64ToTyped(enc.normals, Float32Array) : undefined,
    indices: enc.indices
      ? enc.indexType === 'u32'
        ? base64ToTyped(enc.indices, Uint32Array)
        : base64ToTyped(enc.indices, Uint16Array)
      : undefined,
    groups: enc.groups,
    updatedAt: 0,
  });
}

// ─── serialisation ───────────────────────────────────────────────────────────

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Plain-JSON copy of a part without its live BufferGeometry. */
export function cleanPart(part: DesignPart): DesignPart {
  const { customGeometry: _drop, ...rest } = part;
  return clone(rest) as DesignPart;
}

function collectGeometries(parts: DesignPart[], lookup: GeometryLookup): Record<string, EncodedGeometry> {
  const out: Record<string, EncodedGeometry> = {};
  for (const p of parts) {
    const g = lookup(p);
    if (!g || !(g as THREE.BufferGeometry).isBufferGeometry) continue;
    const enc = encodeGeometry(g);
    if (enc) out[p.id] = enc;
  }
  return out;
}

function header(kind: StudioFileKind, name: string, geometries: Record<string, EncodedGeometry>) {
  return {
    format: STUDIO_FILE_FORMAT,
    version: STUDIO_FILE_VERSION,
    kind,
    name,
    savedAt: new Date().toISOString(),
    generator: STUDIO_FILE_GENERATOR,
    geometries,
  } as const;
}

export function buildProjectFile(scene: StudioSceneSnapshot, lookup: GeometryLookup): StudioProjectFile {
  const name = scene.projectName || 'Untitled Project';
  return {
    ...header('project', name, collectGeometries(scene.parts, lookup)),
    kind: 'project',
    scene: {
      projectName: scene.projectName,
      parts: scene.parts.map(cleanPart),
      subAssemblies: clone(scene.subAssemblies),
      mates: clone(scene.mates),
      weldBeads: clone(scene.weldBeads),
      ...(scene.settings ? { settings: clone(scene.settings) } : {}),
    },
  };
}

/** The sub-assembly and every sub-assembly nested under it. */
export function subAssemblyClosure(subAssemblies: SubAssembly[], rootId: string): Set<string> {
  const ids = new Set<string>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const sa of subAssemblies) {
      if (sa.parentId && ids.has(sa.parentId) && !ids.has(sa.id)) {
        ids.add(sa.id);
        grew = true;
      }
    }
  }
  return ids;
}

export interface AssemblyBuildResult {
  file: StudioAssemblyFile;
  /** Mates / welds that tie a component inside the assembly to one outside it (not saved). */
  omittedMates: number;
  omittedWelds: number;
}

/**
 * Builds an assembly file from the root assembly (subAssemblyId = null) or one sub-assembly.
 * Only mates and welds whose two parts are both inside the assembly are kept.
 */
export function buildAssemblyFile(
  scene: StudioSceneSnapshot,
  subAssemblyId: string | null,
  lookup: GeometryLookup
): AssemblyBuildResult {
  let parts: DesignPart[];
  let subs: SubAssembly[];
  let root: { name: string; color?: string };

  if (!subAssemblyId) {
    parts = scene.parts.map(cleanPart);
    subs = clone(scene.subAssemblies);
    root = { name: scene.projectName || 'Assembly' };
  } else {
    const target = scene.subAssemblies.find((sa) => sa.id === subAssemblyId);
    if (!target) throw new StudioFileError('not-found', `Sub-assembly ${subAssemblyId} does not exist.`);
    const closure = subAssemblyClosure(scene.subAssemblies, subAssemblyId);
    subs = scene.subAssemblies
      .filter((sa) => sa.id !== subAssemblyId && closure.has(sa.id))
      .map((sa) => ({ ...clone(sa), parentId: sa.parentId === subAssemblyId ? null : sa.parentId ?? null }));
    parts = scene.parts
      .filter((p) => p.subAssemblyId && closure.has(p.subAssemblyId))
      .map((p) => {
        const c = cleanPart(p);
        if (c.subAssemblyId === subAssemblyId) c.subAssemblyId = null;
        return c;
      });
    root = { name: target.name, ...(target.color ? { color: target.color } : {}) };
  }

  const inside = new Set(parts.map((p) => p.id));
  const mates = scene.mates.filter((m) => inside.has(m.partAId) && inside.has(m.partBId));
  const welds = scene.weldBeads.filter((w) => inside.has(w.partAId) && inside.has(w.partBId));
  const liveParts = scene.parts.filter((p) => inside.has(p.id));

  return {
    file: {
      ...header('assembly', root.name, collectGeometries(liveParts, lookup)),
      kind: 'assembly',
      root,
      parts,
      subAssemblies: subs,
      mates: clone(mates),
      weldBeads: clone(welds),
    },
    omittedMates: scene.mates.filter((m) => inside.has(m.partAId) !== inside.has(m.partBId)).length,
    omittedWelds: scene.weldBeads.filter((w) => inside.has(w.partAId) !== inside.has(w.partBId)).length,
  };
}

export function buildPartFile(part: DesignPart, lookup: GeometryLookup): StudioPartFile {
  const c = cleanPart(part);
  c.subAssemblyId = null;
  c.parentId = null;
  return {
    ...header('part', part.name || 'Part', collectGeometries([part], lookup)),
    kind: 'part',
    part: c,
  };
}

export function stringifyStudioFile(file: StudioFile): string {
  return JSON.stringify(file);
}

// ─── parsing / validation ────────────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function checkParts(parts: unknown, where: string): asserts parts is DesignPart[] {
  if (!Array.isArray(parts)) throw new StudioFileError('corrupt', `${where}: parts must be an array.`);
  const seen = new Set<string>();
  for (const p of parts) {
    if (!isObj(p) || typeof p.id !== 'string' || typeof p.kind !== 'string' || !isObj(p.position)) {
      throw new StudioFileError('corrupt', `${where}: invalid part entry.`);
    }
    if (seen.has(p.id)) throw new StudioFileError('corrupt', `${where}: duplicate part id ${p.id}.`);
    seen.add(p.id);
    // render appearance is optional; a malformed one is dropped instead of failing the file
    if ('appearance' in p) {
      const a = sanitizeAppearance(p.appearance);
      if (a) p.appearance = a;
      else delete p.appearance;
    }
  }
}

function checkArray(v: unknown, what: string): asserts v is unknown[] {
  if (!Array.isArray(v)) throw new StudioFileError('corrupt', `${what} must be an array.`);
}

/** Keeps only the mates / welds whose two parts exist (a hand-edited file must not crash the solver). */
function dropDangling<T extends { partAId: string; partBId: string }>(list: T[], parts: DesignPart[]): T[] {
  const ids = new Set(parts.map((p) => p.id));
  return list.filter((x) => ids.has(x.partAId) && ids.has(x.partBId));
}

export function parseStudioFile(text: string): StudioFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new StudioFileError('not-json', 'The file is not valid JSON.');
  }
  if (!isObj(raw) || raw.format !== STUDIO_FILE_FORMAT) {
    throw new StudioFileError('wrong-format', 'Not an AluCAD 3D Studio file.');
  }
  if (typeof raw.version !== 'number' || raw.version < 1) {
    throw new StudioFileError('corrupt', 'Missing file version.');
  }
  if (raw.version > STUDIO_FILE_VERSION) {
    throw new StudioFileError(
      'newer-version',
      `File version ${raw.version} is newer than this studio supports (${STUDIO_FILE_VERSION}).`
    );
  }
  const geometries = isObj(raw.geometries) ? (raw.geometries as Record<string, EncodedGeometry>) : {};
  for (const [id, g] of Object.entries(geometries)) {
    if (!isObj(g) || typeof g.positions !== 'string') {
      throw new StudioFileError('corrupt', `Invalid geometry for part ${id}.`);
    }
  }
  const base = { ...raw, geometries } as Record<string, unknown>;

  switch (raw.kind) {
    case 'project': {
      const scene = raw.scene;
      if (!isObj(scene)) throw new StudioFileError('corrupt', 'Project file has no scene.');
      checkParts(scene.parts, 'project');
      const subs = scene.subAssemblies ?? [];
      const mates = scene.mates ?? [];
      const welds = scene.weldBeads ?? [];
      checkArray(subs, 'subAssemblies');
      checkArray(mates, 'mates');
      checkArray(welds, 'weldBeads');
      return {
        ...base,
        kind: 'project',
        scene: {
          ...scene,
          projectName: typeof scene.projectName === 'string' ? scene.projectName : String(raw.name ?? ''),
          parts: scene.parts,
          subAssemblies: subs as SubAssembly[],
          mates: dropDangling(mates as MateConstraint[], scene.parts),
          weldBeads: dropDangling(welds as WeldBead[], scene.parts),
        },
      } as StudioProjectFile;
    }
    case 'assembly': {
      checkParts(raw.parts, 'assembly');
      const subs = raw.subAssemblies ?? [];
      const mates = raw.mates ?? [];
      const welds = raw.weldBeads ?? [];
      checkArray(subs, 'subAssemblies');
      checkArray(mates, 'mates');
      checkArray(welds, 'weldBeads');
      const root = isObj(raw.root) ? raw.root : {};
      return {
        ...base,
        kind: 'assembly',
        root: { ...root, name: typeof root.name === 'string' ? root.name : String(raw.name ?? 'Assembly') },
        parts: raw.parts,
        subAssemblies: subs as SubAssembly[],
        mates: dropDangling(mates as MateConstraint[], raw.parts),
        weldBeads: dropDangling(welds as WeldBead[], raw.parts),
      } as StudioAssemblyFile;
    }
    case 'part': {
      checkParts([raw.part], 'part');
      return { ...base, kind: 'part', part: raw.part } as StudioPartFile;
    }
    default:
      throw new StudioFileError('wrong-format', `Unknown file kind "${String(raw.kind)}".`);
  }
}

/** Decodes every embedded mesh of a file, keyed by the part id used in the file. */
export function decodeFileGeometries(file: StudioFile): Map<string, THREE.BufferGeometry> {
  const out = new Map<string, THREE.BufferGeometry>();
  for (const [id, enc] of Object.entries(file.geometries)) out.set(id, decodeGeometry(enc));
  return out;
}

// ─── insertion planning (fresh ids) ──────────────────────────────────────────

export type IdFactory = (prefix: string) => string;

let idSeq = 0;
export const defaultIdFactory: IdFactory = (prefix) =>
  `${prefix}-${Date.now().toString(36)}-${(++idSeq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Re-points a Part Studio document at a part's new id (linked part, imported-solid features). */
function remapPartDoc(doc: unknown, oldId: string, newId: string): unknown {
  if (!isObj(doc)) return doc;
  const next: Record<string, unknown> = { ...doc };
  if (next.linkedPartId === oldId) next.linkedPartId = newId;
  if (Array.isArray(next.features)) {
    next.features = next.features.map((f) => (isObj(f) && f.partId === oldId ? { ...f, partId: newId } : f));
  }
  return next;
}

export interface InsertPlan {
  /** New sub-assembly that wraps an inserted assembly (null for a part file). */
  wrapper: SubAssembly | null;
  parts: DesignPart[];
  subAssemblies: SubAssembly[];
  mates: MateConstraint[];
  weldBeads: WeldBead[];
  /** decoded meshes keyed by the NEW part id */
  geometries: Map<string, THREE.BufferGeometry>;
  /** old (file) part id → new part id */
  partIdMap: Map<string, string>;
}

function remapParts(
  parts: DesignPart[],
  makeId: IdFactory,
  mapSub: (id: string | null | undefined) => string | null
): { parts: DesignPart[]; partIdMap: Map<string, string> } {
  const partIdMap = new Map<string, string>();
  for (const p of parts) partIdMap.set(p.id, makeId(p.kind === 'imported-model' ? 'cad' : 'part'));
  const out = parts.map((p) => {
    const id = partIdMap.get(p.id)!;
    const c = cleanPart(p);
    c.id = id;
    c.subAssemblyId = mapSub(p.subAssemblyId);
    c.parentId = p.parentId && partIdMap.has(p.parentId) ? partIdMap.get(p.parentId)! : null;
    if (c.partDoc) c.partDoc = remapPartDoc(c.partDoc, p.id, id);
    return c;
  });
  return { parts: out, partIdMap };
}

function remapGeometries(file: StudioFile, partIdMap: Map<string, string>): Map<string, THREE.BufferGeometry> {
  const out = new Map<string, THREE.BufferGeometry>();
  for (const [oldId, geom] of decodeFileGeometries(file)) {
    const nid = partIdMap.get(oldId);
    if (nid) out.set(nid, geom);
  }
  return out;
}

/** Plans inserting an assembly file as a new sub-assembly (under `parentSubAssemblyId`). */
export function planAssemblyInsert(
  file: StudioAssemblyFile,
  opts: { parentSubAssemblyId?: string | null; makeId?: IdFactory } = {}
): InsertPlan {
  const makeId = opts.makeId ?? defaultIdFactory;
  const wrapper: SubAssembly = {
    id: makeId('subassy'),
    name: file.root.name || file.name || 'Assembly',
    ...(file.root.color ? { color: file.root.color } : {}),
    visible: true,
    locked: false,
    expanded: true,
    parentId: opts.parentSubAssemblyId ?? null,
  };
  const subIdMap = new Map<string, string>();
  for (const sa of file.subAssemblies) subIdMap.set(sa.id, makeId('subassy'));
  const mapSub = (id: string | null | undefined) => (id && subIdMap.has(id) ? subIdMap.get(id)! : wrapper.id);

  const subAssemblies = file.subAssemblies.map((sa) => ({ ...clone(sa), id: subIdMap.get(sa.id)!, parentId: mapSub(sa.parentId) }));
  const { parts, partIdMap } = remapParts(file.parts, makeId, mapSub);

  const mates = file.mates.map((m) => ({
    ...clone(m),
    id: makeId('mate'),
    partAId: partIdMap.get(m.partAId)!,
    partBId: partIdMap.get(m.partBId)!,
  }));
  const weldBeads = file.weldBeads.map((w) => ({
    ...clone(w),
    id: makeId('weld'),
    partAId: partIdMap.get(w.partAId)!,
    partBId: partIdMap.get(w.partBId)!,
  }));

  return { wrapper, parts, subAssemblies, mates, weldBeads, geometries: remapGeometries(file, partIdMap), partIdMap };
}

/** Plans inserting a part file into the root assembly or a sub-assembly. */
export function planPartInsert(
  file: StudioPartFile,
  opts: { subAssemblyId?: string | null; makeId?: IdFactory } = {}
): InsertPlan {
  const makeId = opts.makeId ?? defaultIdFactory;
  const { parts, partIdMap } = remapParts([file.part], makeId, () => opts.subAssemblyId ?? null);
  return {
    wrapper: null,
    parts,
    subAssemblies: [],
    mates: [],
    weldBeads: [],
    geometries: remapGeometries(file, partIdMap),
    partIdMap,
  };
}
