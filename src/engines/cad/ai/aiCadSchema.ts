/**
 * AeGiS 3D AI response contract: tolerant JSON extraction, strict schema validation,
 * geometric sanity checks and the compact scene description used for edits.
 *
 * Pure TypeScript (no React, no DOM, no Three.js) so every rule is unit-tested in
 * src/tests/aiCadSchema.test.ts.
 *
 * Methodology (AGENTS.md §6): Heuristic Tier. Local bounding boxes are derived from the
 * primitive builders in src/design-studio/geometryFactory.ts (read, not imported, to keep
 * this module free of Three.js); hole diameters come from ISO_METRIC_HOLES
 * (src/design-studio/holeStandards.ts). Checks use axis-aligned bounding boxes, so they
 * are approximations meant to catch gross mistakes (wrong units, floating parts, holes
 * off the part), not a replacement for a solid-model interference check.
 */

import { ISO_METRIC_HOLES } from '@/design-studio/holeStandards';
import { validateFeaturePart, type AiFeaturePart } from './aiFeaturePart';

// ─────────────────────────────────────────────────────────────────────────────
// Issues
// ─────────────────────────────────────────────────────────────────────────────

export type AiCadIssueSeverity = 'error' | 'warning';

export interface AiCadIssue {
  severity: AiCadIssueSeverity;
  /** Stable machine code (used for translation of the most common ones and in tests). */
  code: string;
  /** JSON path of the offending field, e.g. `parts[2].params.diameter`. */
  path: string;
  /** English, technical, specific. Sent back to the model in the repair round. */
  message: string;
}

const err = (code: string, path: string, message: string): AiCadIssue => ({ severity: 'error', code, path, message });
const warn = (code: string, path: string, message: string): AiCadIssue => ({ severity: 'warning', code, path, message });

export function formatIssue(i: AiCadIssue): string {
  return `${i.path ? `${i.path}: ` : ''}${i.message}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. Tolerant JSON extraction
// ─────────────────────────────────────────────────────────────────────────────

export type ExtractResult =
  | { ok: true; value: unknown; notes: string[] }
  | { ok: false; truncated: boolean; error: string };

/** Fenced blocks (```json … ```), including an unterminated last fence (truncated answer). */
function fencedBlocks(text: string): { body: string; closed: boolean }[] {
  const out: { body: string; closed: boolean }[] = [];
  const re = /```[a-zA-Z0-9_-]*[ \t]*\r?\n?/g;
  const marks: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) marks.push(m.index, re.lastIndex);
  for (let i = 0; i + 1 < marks.length; i += 4) {
    const start = marks[i + 1];
    const end = i + 2 < marks.length ? marks[i + 2] : -1;
    if (end >= 0) out.push({ body: text.slice(start, end), closed: true });
    else out.push({ body: text.slice(start), closed: false });
  }
  return out;
}

/**
 * Finds the first balanced JSON object/array in `text`, skipping strings and comments.
 * Returns `truncated: true` when an opening brace is never closed.
 */
function balancedSlice(text: string): { slice: string; truncated: boolean } | null {
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{' || text[i] === '[') {
      start = i;
      break;
    }
  }
  if (start < 0) return null;
  const stack: string[] = [];
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      inStr = true;
    } else if (c === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i);
      if (nl < 0) break;
      i = nl;
    } else if (c === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      if (close < 0) break;
      i = close + 1;
    } else if (c === '{' || c === '[') {
      stack.push(c === '{' ? '}' : ']');
    } else if (c === '}' || c === ']') {
      if (stack.pop() !== c) return { slice: text.slice(start, i + 1), truncated: false };
      if (stack.length === 0) return { slice: text.slice(start, i + 1), truncated: false };
    }
  }
  return { slice: text.slice(start), truncated: true };
}

/** Removes // and /* *\/ comments, then trailing commas, outside of strings. */
export function sanitizeJsonText(s: string): string {
  return stripCommentsAndCommas(stripCommentsAndCommas(s, false), true);
}

function stripCommentsAndCommas(s: string, commas: boolean): string {
  let out = '';
  let inStr = false;
  let esc = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      out += c;
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      inStr = true;
      out += c;
    } else if (c === '/' && s[i + 1] === '/') {
      const nl = s.indexOf('\n', i);
      i = nl < 0 ? s.length : nl - 1;
    } else if (c === '/' && s[i + 1] === '*') {
      const close = s.indexOf('*/', i + 2);
      i = close < 0 ? s.length : close + 1;
    } else if (c === ',' && commas) {
      // drop the comma when the next significant character closes an object/array
      let j = i + 1;
      while (j < s.length && /\s/.test(s[j])) j++;
      if (s[j] === '}' || s[j] === ']') continue;
      out += c;
    } else {
      out += c;
    }
  }
  return out;
}

const UNIT_STRING = /^\s*(-?\d+(?:[.,]\d+)?)\s*(mm|cm|m|in|inch|inches|"|deg|°)?\s*$/i;
const STRING_KEYS = new Set(['id', 'name', 'size', 'target', 'materialId', 'kind', 'type', 'face', 'solidOp', 'color', 'text', 'label', 'title', 'content', 'description', 'schemaId', 'unit', 'bearing', 'holeType', 'format', 'standard', 'code']);

/**
 * Converts numeric strings such as "120mm", "2.5 cm", "1 in" into numbers in mm (angles
 * unchanged). Keys that are legitimately strings (`size: "M8"`, ids, names) are left alone.
 */
function coerceUnitStrings(value: unknown, notes: string[], path = ''): unknown {
  if (Array.isArray(value)) return value.map((v, i) => coerceUnitStrings(v, notes, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const p = path ? `${path}.${k}` : k;
      if (typeof v === 'string' && !STRING_KEYS.has(k)) {
        const m = v.match(UNIT_STRING);
        if (m) {
          const n = parseFloat(m[1].replace(',', '.'));
          const unit = (m[2] || '').toLowerCase();
          const factor = unit === 'cm' ? 10 : unit === 'm' ? 1000 : unit === 'in' || unit === 'inch' || unit === 'inches' || unit === '"' ? 25.4 : 1;
          o[k] = n * factor;
          if (factor !== 1) notes.push(`${p}: "${v}" converted to ${n * factor} mm`);
          continue;
        }
      }
      o[k] = coerceUnitStrings(v, notes, p);
    }
    return o;
  }
  return value;
}

/**
 * Extracts the JSON document from a model answer: code fences, prose around the JSON,
 * comments, trailing commas and unit strings are tolerated. Unclosed braces are reported
 * as truncation (the model hit its output limit).
 */
export function extractJson(raw: string): ExtractResult {
  if (typeof raw !== 'string' || raw.trim() === '') return { ok: false, truncated: false, error: 'The answer was empty.' };
  const text = raw.replace(/^﻿/, '');
  const candidates: { text: string; closedFence: boolean }[] = [];
  for (const b of fencedBlocks(text)) candidates.push({ text: b.body, closedFence: b.closed });
  candidates.push({ text, closedFence: true });

  let truncated = false;
  let lastError = 'No JSON object found in the answer.';
  for (const c of candidates) {
    const found = balancedSlice(c.text);
    if (!found) continue;
    if (found.truncated || !c.closedFence) {
      truncated = truncated || found.truncated;
      if (found.truncated) {
        lastError = 'The JSON is incomplete (an object or array is never closed): the answer was cut off.';
        continue;
      }
    }
    const cleaned = sanitizeJsonText(found.slice);
    try {
      const notes: string[] = [];
      const value = coerceUnitStrings(JSON.parse(cleaned), notes);
      return { ok: true, value, notes };
    } catch (e) {
      lastError = `JSON syntax error: ${(e as Error).message}`;
    }
  }
  return { ok: false, truncated, error: lastError };
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Schema
// ─────────────────────────────────────────────────────────────────────────────

export const AI_CAD_KINDS = [
  'box', 'plate', 'cylinder', 'tube', 'washer', 'cone', 'sphere', 'torus', 'pyramid', 'wedge',
  'hex-prism', 'trapezoid', 'L-bracket', 'U-channel', 'I-beam', 'T-beam', 'gear-blank', 'pulley',
  'bearing-race', 'keyway-shaft', 'd-shaft', 'hex-bolt', 'hex-nut', 'slot-plate', 'star-prism',
  'cross-prism', 't-slot', 'profile',
] as const;
export type AiCadKind = (typeof AI_CAD_KINDS)[number];
const KIND_SET = new Set<string>(AI_CAD_KINDS);

export const AI_CAD_MATERIALS = ['al-6061-t6', 'al-7075-t6', 'steel-304', 'steel-s235', 'steel-4140', 'brass-c360', 'ti-6al-4v'];
export const HOLE_TYPES = ['clearance', 'tap', 'counterbore', 'countersink'] as const;
export const FACES = ['top', 'bottom', 'front', 'back', 'left', 'right'] as const;
export const CUT_TYPES = ['rect', 'circle', 'slot'] as const;
type Face = (typeof FACES)[number];

/** Canonical dimension name → accepted aliases, per kind. Every listed dimension is required. */
const REQUIRED: Record<string, [string, string[]][]> = {
  box: [['width', ['w']], ['height', ['h']], ['depth', ['length', 'thickness', 'd', 't']]],
  plate: [['width', ['w']], ['height', ['h']], ['depth', ['thickness', 't']]],
  wedge: [['width', []], ['height', []], ['depth', ['length']]],
  'slot-plate': [['width', []], ['height', []], ['depth', ['thickness']]],
  cylinder: [['diameter', ['dia', 'd']], ['length', ['height', 'h']]],
  cone: [['diameter', ['dia']], ['length', ['height']]],
  'hex-prism': [['diameter', ['dia']], ['length', ['height']]],
  sphere: [['diameter', ['dia']]],
  torus: [['diameter', []], ['tube', []]],
  pyramid: [['width', []], ['height', ['length']]],
  tube: [['diameter', ['outerDiameter', 'od']], ['innerDiameter', ['id', 'bore']], ['length', ['height', 'depth']]],
  washer: [['diameter', ['outerDiameter', 'od']], ['innerDiameter', ['id', 'bore']], ['length', ['thickness', 'depth', 'height']]],
  'gear-blank': [['module', ['m']], ['teeth', ['z']], ['depth', ['faceWidth', 'width']]],
  pulley: [['diameter', ['pitchDiameter']], ['depth', ['beltWidth', 'width']]],
  'bearing-race': [['innerDiameter', ['bore', 'id']], ['outerDiameter', ['diameter', 'od']], ['depth', ['width']]],
  'keyway-shaft': [['diameter', []], ['length', []]],
  'd-shaft': [['diameter', []], ['length', []]],
  'hex-bolt': [['diameter', ['nominalDiameter']], ['length', []]],
  'hex-nut': [['diameter', ['nominalDiameter']]],
  'L-bracket': [['width', []], ['height', []], ['length', ['depth']], ['thickness', ['t']]],
  'U-channel': [['width', []], ['height', []], ['length', ['depth']], ['thickness', ['t']]],
  'I-beam': [['width', []], ['height', []], ['length', []]],
  'T-beam': [['width', []], ['height', []], ['length', []]],
  trapezoid: [['widthTop', []], ['widthBottom', ['width']], ['height', []], ['depth', []]],
};

/** Parameters that are sizes: they must be finite and > 0 wherever they appear. */
const SIZE_KEYS = new Set([
  'width', 'height', 'depth', 'length', 'diameter', 'innerDiameter', 'outerDiameter', 'thickness',
  'module', 'teeth', 'bore', 'extrudeDepth', 'keyWidth', 'keyDepth', 'flangeT', 'webT', 'widthTop',
  'widthBottom', 'tube', 'faceWidth', 'headHeight', 'filletR',
]);

export interface AiHole {
  id: string;
  size: string;
  x: number;
  y: number;
  face: Face;
  type: (typeof HOLE_TYPES)[number];
  depth?: number;
  isThroughAll?: boolean;
}

export interface AiCut {
  id: string;
  type: (typeof CUT_TYPES)[number];
  face: Face;
  x: number;
  y: number;
  width?: number;
  length?: number;
  diameter?: number;
  depth: number;
  isThroughAll?: boolean;
}

export interface AiPart {
  name: string;
  kind: AiCadKind;
  /** Raw params with canonical dimension names filled in (aliases kept). */
  params: Record<string, any>;
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number };
  color?: string;
  materialId?: string;
  holes: AiHole[];
  cuts: AiCut[];
  outer?: { x: number; y: number }[];
  inner?: { x: number; y: number }[][];
  solidOp?: 'extrude' | 'revolve';
}

export interface AiPartEdit {
  /** Resolved scene part id. */
  targetId: string;
  name?: string;
  params?: Record<string, any>;
  position?: Partial<{ x: number; y: number; z: number }>;
  rotation?: Partial<{ x: number; y: number; z: number }>;
  color?: string;
  materialId?: string;
  addHoles: AiHole[];
  removeHoles?: string[] | 'all';
  addCuts: AiCut[];
  removeCuts?: string[] | 'all';
  /** Feature part: the complete modified FORMAT D document (rebuilt by the feature kernel). */
  featurePart?: AiFeaturePart;
}

interface DocMeta {
  name: string;
  standards: string[];
  features: string[];
  explanation: { tr?: string; en?: string };
}

export type AiCadDoc =
  | (DocMeta & { format: 'feature'; part: AiFeaturePart })
  | (DocMeta & { format: 'assembly'; parts: AiPart[] })
  | (DocMeta & { format: 'single'; part: AiPart })
  | (DocMeta & { format: 'edit'; edits: AiPartEdit[]; add: AiPart[]; remove: string[] });

/** Minimal scene part shape (a subset of DesignPart). */
export interface ScenePartLike {
  id: string;
  name: string;
  kind: string;
  params: Record<string, any>;
  position: { x: number; y: number; z: number };
  rotation?: { x: number; y: number; z: number };
  holes?: { id: string; size: string; x: number; y: number; face?: string; type: string }[];
  cuts?: { id: string; type: string; face?: string; x: number; y: number; width?: number; length?: number; diameter?: number; depth: number }[];
  outer?: { x: number; y: number }[];
  solidOp?: string;
  materialId?: string;
}

export interface ValidateOptions {
  /** Current scene, required to validate FORMAT C edit targets. */
  scene?: ScenePartLike[];
  /** Optional alias mapper for unknown kinds (e.g. "shaft" → cylinder). Return null when unsure. */
  mapKind?: (rawKind: string, rawName: string) => string | null;
}

export interface ValidateResult {
  doc: AiCadDoc | null;
  issues: AiCadIssue[];
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const show = (v: unknown) => {
  const s = JSON.stringify(v);
  return s === undefined ? 'nothing' : s.length > 40 ? `${s.slice(0, 40)}…` : s;
};

/** Parses "M10", "m10x1.5", 10 → nominal diameter in mm, or NaN. */
export function parseMetricSize(v: unknown): number {
  if (isNum(v)) return v;
  if (typeof v !== 'string') return NaN;
  const m = v.trim().match(/^M\s*(\d+(?:\.\d+)?)/i);
  return m ? parseFloat(m[1]) : NaN;
}

export function holeDiameterMm(size: string, type: string): number {
  const std = ISO_METRIC_HOLES.find((s) => s.size === size);
  if (!std) return NaN;
  // Same choice as applyCSGHolesAndCuts in geometryFactory.ts
  return type === 'tap' ? std.tapDrillDiameter : type === 'clearance' ? std.clearanceMedium : std.nominalDiameter;
}

/** Default face for holes/cuts when the model omits it: the large face of the part. */
export function defaultFaceFor(kind: string): Face {
  return kind === 'plate' || kind === 'slot-plate' || kind === 'wedge' ? 'front' : 'top';
}

function validatePoint(v: unknown, path: string, issues: AiCadIssue[]): { x: number; y: number } | null {
  if (!isObj(v) || !isNum(v.x) || !isNum(v.y)) {
    issues.push(err('point', path, `must be {"x": number, "y": number}, got ${show(v)}`));
    return null;
  }
  return { x: v.x, y: v.y };
}

function validateVec(v: unknown, path: string, issues: AiCadIssue[], required: boolean): { x: number; y: number; z: number } {
  if (v === undefined || v === null) {
    if (required) issues.push(err('vec-missing', path, 'is required: {"x": number, "y": number, "z": number} in mm (bounding-box centre)'));
    return { x: 0, y: 0, z: 0 };
  }
  if (!isObj(v)) {
    issues.push(err('vec', path, `must be an object {"x","y","z"}, got ${show(v)}`));
    return { x: 0, y: 0, z: 0 };
  }
  const out = { x: 0, y: 0, z: 0 };
  for (const k of ['x', 'y', 'z'] as const) {
    if (v[k] === undefined) {
      if (required) issues.push(err('vec-axis', `${path}.${k}`, 'is missing'));
    } else if (!isNum(v[k])) {
      issues.push(err('vec-axis', `${path}.${k}`, `must be a finite number, got ${show(v[k])}`));
    } else out[k] = v[k];
  }
  return out;
}

function validateHoles(raw: unknown, path: string, kind: string, issues: AiCadIssue[]): AiHole[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    issues.push(err('holes', path, `must be an array, got ${show(raw)}`));
    return [];
  }
  const out: AiHole[] = [];
  raw.forEach((h, i) => {
    const p = `${path}[${i}]`;
    if (!isObj(h)) {
      issues.push(err('hole', p, `must be an object, got ${show(h)}`));
      return;
    }
    let ok = true;
    const nominal = parseMetricSize(h.size);
    const size = Number.isFinite(nominal) ? `M${nominal}` : '';
    if (!size || !ISO_METRIC_HOLES.some((s) => s.size === size)) {
      issues.push(err('hole-size', `${p}.size`, `must be an ISO metric size such as "M6", "M8", "M10" (M1 to M100), got ${show(h.size)}. For a plain round bore use a "circle" cut instead.`));
      ok = false;
    }
    if (!isNum(h.x) || !isNum(h.y)) {
      issues.push(err('hole-xy', p, `needs numeric "x" and "y" (mm from the face centre), got x=${show(h.x)}, y=${show(h.y)}`));
      ok = false;
    }
    const type = h.type === undefined ? 'clearance' : h.type;
    if (!(HOLE_TYPES as readonly string[]).includes(type)) {
      issues.push(err('hole-type', `${p}.type`, `must be one of ${HOLE_TYPES.join(', ')}, got ${show(h.type)}`));
      ok = false;
    }
    const face = h.face === undefined ? defaultFaceFor(kind) : h.face;
    if (!(FACES as readonly string[]).includes(face)) {
      issues.push(err('hole-face', `${p}.face`, `must be one of ${FACES.join(', ')}, got ${show(h.face)}`));
      ok = false;
    }
    if (h.depth !== undefined && (!isNum(h.depth) || h.depth <= 0)) {
      issues.push(err('hole-depth', `${p}.depth`, `must be a positive number of mm, got ${show(h.depth)}`));
      ok = false;
    }
    if (ok) {
      out.push({
        id: typeof h.id === 'string' && h.id ? h.id : `h${i + 1}`,
        size,
        x: h.x,
        y: h.y,
        face,
        type,
        depth: isNum(h.depth) ? h.depth : undefined,
        isThroughAll: h.isThroughAll === false ? false : undefined,
      });
    }
  });
  return out;
}

function validateCuts(raw: unknown, path: string, kind: string, issues: AiCadIssue[]): AiCut[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    issues.push(err('cuts', path, `must be an array, got ${show(raw)}`));
    return [];
  }
  const out: AiCut[] = [];
  raw.forEach((c, i) => {
    const p = `${path}[${i}]`;
    if (!isObj(c)) {
      issues.push(err('cut', p, `must be an object, got ${show(c)}`));
      return;
    }
    let ok = true;
    if (!(CUT_TYPES as readonly string[]).includes(c.type)) {
      issues.push(err('cut-type', `${p}.type`, `must be one of ${CUT_TYPES.join(', ')} (rect = rectangular pocket, circle = round bore/pocket, slot = obround slot), got ${show(c.type)}`));
      ok = false;
    }
    const face = c.face === undefined ? defaultFaceFor(kind) : c.face;
    if (!(FACES as readonly string[]).includes(face)) {
      issues.push(err('cut-face', `${p}.face`, `must be one of ${FACES.join(', ')}, got ${show(c.face)}`));
      ok = false;
    }
    if (!isNum(c.x) || !isNum(c.y)) {
      issues.push(err('cut-xy', p, `needs numeric "x" and "y" (mm from the face centre), got x=${show(c.x)}, y=${show(c.y)}`));
      ok = false;
    }
    const through = c.isThroughAll === true;
    if (!through && (!isNum(c.depth) || c.depth <= 0)) {
      issues.push(err('cut-depth', `${p}.depth`, `must be a positive number of mm (or set "isThroughAll": true), got ${show(c.depth)}`));
      ok = false;
    }
    if (c.type === 'circle' && (!isNum(c.diameter) || c.diameter <= 0)) {
      issues.push(err('cut-dim', `${p}.diameter`, `a circle cut needs a positive "diameter", got ${show(c.diameter)}`));
      ok = false;
    }
    if ((c.type === 'rect' || c.type === 'slot') && (!isNum(c.width) || c.width <= 0 || !isNum(c.length) || c.length <= 0)) {
      issues.push(err('cut-dim', p, `a ${c.type} cut needs positive "width" and "length", got width=${show(c.width)}, length=${show(c.length)}`));
      ok = false;
    }
    if (ok) {
      out.push({
        id: typeof c.id === 'string' && c.id ? c.id : `c${i + 1}`,
        type: c.type,
        face,
        x: c.x,
        y: c.y,
        width: isNum(c.width) ? c.width : undefined,
        length: isNum(c.length) ? c.length : undefined,
        diameter: isNum(c.diameter) ? c.diameter : undefined,
        depth: isNum(c.depth) ? c.depth : 0,
        isThroughAll: through || undefined,
      });
    }
  });
  return out;
}

/**
 * Resolves canonical dimension names and checks they are present, finite and positive,
 * plus the relational rules (bore < outside diameter, key width < shaft diameter…).
 */
export function validateParams(kind: string, rawParams: unknown, path: string, issues: AiCadIssue[], requireAll = true): Record<string, any> {
  if (!isObj(rawParams)) {
    issues.push(err('params', path, `must be an object of mm values, got ${show(rawParams)}`));
    return {};
  }
  const p: Record<string, any> = { ...rawParams };
  if ((kind === 'hex-bolt' || kind === 'hex-nut') && p.diameter === undefined && p.nominalDiameter === undefined && p.size !== undefined) {
    const d = parseMetricSize(p.size);
    if (Number.isFinite(d)) p.diameter = d;
    else issues.push(err('param-size', `${path}.size`, `must be a metric size like "M10", got ${show(p.size)}`));
  }
  if (p.radius !== undefined && p.diameter === undefined && isNum(p.radius)) p.diameter = p.radius * 2;

  for (const [canon, aliases] of REQUIRED[kind] ?? []) {
    if (p[canon] === undefined) {
      const alias = aliases.find((a) => p[a] !== undefined);
      if (alias) p[canon] = p[alias];
    }
    if (p[canon] === undefined && requireAll) {
      issues.push(err('param-missing', `${path}.${canon}`, `is required for kind "${kind}" (mm)`));
    }
  }
  for (const [k, v] of Object.entries(p)) {
    if (!SIZE_KEYS.has(k) || v === undefined) continue;
    if (!isNum(v)) issues.push(err('param-nan', `${path}.${k}`, `must be a finite number of mm, got ${show(v)}`));
    else if (v <= 0 && !(k === 'filletR' && v === 0)) issues.push(err('param-nonpositive', `${path}.${k}`, `must be > 0, got ${v}`));
  }
  const pos = (k: string) => isNum(p[k]) && p[k] > 0;
  if ((kind === 'tube' || kind === 'washer') && pos('innerDiameter') && pos('diameter') && p.innerDiameter >= p.diameter) {
    issues.push(err('param-relation', `${path}.innerDiameter`, `(${p.innerDiameter}) must be smaller than diameter (${p.diameter})`));
  }
  if (kind === 'bearing-race' && pos('innerDiameter') && pos('outerDiameter') && p.innerDiameter >= p.outerDiameter) {
    issues.push(err('param-relation', `${path}.innerDiameter`, `(${p.innerDiameter}) must be smaller than outerDiameter (${p.outerDiameter})`));
  }
  if (kind === 'gear-blank' && pos('module') && pos('teeth')) {
    if (!Number.isInteger(p.teeth) || p.teeth < 6) issues.push(err('param-relation', `${path}.teeth`, `must be an integer ≥ 6, got ${p.teeth}`));
    const root = p.module * (p.teeth - 2.5);
    if (pos('bore') && p.bore >= root) issues.push(err('param-relation', `${path}.bore`, `(${p.bore}) must be smaller than the root diameter m·(z−2.5) = ${root.toFixed(1)}`));
  }
  if (kind === 'keyway-shaft' && pos('keyWidth') && pos('diameter') && p.keyWidth >= p.diameter * 0.6) {
    issues.push(err('param-relation', `${path}.keyWidth`, `(${p.keyWidth}) is too wide for a Ø${p.diameter} shaft`));
  }
  if ((kind === 'L-bracket' || kind === 'U-channel') && pos('thickness') && pos('width') && pos('height') && p.thickness >= Math.min(p.width, p.height) / 2) {
    issues.push(err('param-relation', `${path}.thickness`, `(${p.thickness}) must be less than half of min(width, height)`));
  }
  if (pos('height') && isNum(p.widthTop) && pos('widthBottom') && p.widthTop > p.widthBottom * 4) {
    issues.push(warn('param-relation', `${path}.widthTop`, 'is much larger than widthBottom'));
  }
  return p;
}

function resolveKind(raw: unknown, name: string, path: string, issues: AiCadIssue[], opts: ValidateOptions): AiCadKind | null {
  if (typeof raw === 'string' && KIND_SET.has(raw)) return raw as AiCadKind;
  if (typeof raw === 'string' && opts.mapKind) {
    const mapped = opts.mapKind(raw, name);
    if (mapped && KIND_SET.has(mapped) && mapped !== 'box') {
      issues.push(warn('kind-mapped', `${path}.kind`, `"${raw}" is not a kernel kind; read as "${mapped}". Use "${mapped}" directly.`));
      return mapped as AiCadKind;
    }
  }
  issues.push(err('kind', `${path}.kind`, `must be one of: ${AI_CAD_KINDS.join(', ')}; got ${show(raw)}`));
  return null;
}

function validatePart(raw: unknown, path: string, issues: AiCadIssue[], opts: ValidateOptions, inAssembly: boolean): AiPart | null {
  if (!isObj(raw)) {
    issues.push(err('part', path, `must be an object, got ${show(raw)}`));
    return null;
  }
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : '';
  if (!name) issues.push(warn('name', `${path}.name`, 'is missing; give every part a descriptive name'));
  const kind = resolveKind(raw.kind, name, path, issues, opts);
  if (!kind) return null;

  let outer: { x: number; y: number }[] | undefined;
  let inner: { x: number; y: number }[][] | undefined;
  let solidOp: 'extrude' | 'revolve' | undefined;
  const params = validateParams(kind, raw.params, `${path}.params`, issues, kind !== 'profile');
  if (kind === 'profile') {
    solidOp = raw.solidOp === 'revolve' ? 'revolve' : 'extrude';
    if (raw.solidOp !== undefined && raw.solidOp !== 'extrude' && raw.solidOp !== 'revolve') {
      issues.push(err('solidOp', `${path}.solidOp`, `must be "extrude" or "revolve", got ${show(raw.solidOp)}`));
    }
    if (!Array.isArray(raw.outer) || raw.outer.length < 3) {
      issues.push(err('outer', `${path}.outer`, 'a profile needs at least 3 points [{"x","y"}, …]'));
    } else {
      outer = raw.outer.map((pt: unknown, i: number) => validatePoint(pt, `${path}.outer[${i}]`, issues)).filter(Boolean) as { x: number; y: number }[];
      if (solidOp === 'revolve' && outer.some((pt) => pt.x < 0)) {
        issues.push(err('outer-revolve', `${path}.outer`, 'revolve profile x values are radii and must be ≥ 0'));
      }
    }
    if (Array.isArray(raw.inner)) {
      inner = raw.inner
        .map((loop: unknown, li: number) =>
          Array.isArray(loop) && loop.length >= 3
            ? (loop.map((pt, i) => validatePoint(pt, `${path}.inner[${li}][${i}]`, issues)).filter(Boolean) as { x: number; y: number }[])
            : (issues.push(err('inner', `${path}.inner[${li}]`, 'each inner loop needs at least 3 points')), null),
        )
        .filter(Boolean) as { x: number; y: number }[][];
    }
    if (solidOp === 'extrude') {
      const d = params.extrudeDepth ?? params.depth ?? params.length;
      if (!isNum(d) || d <= 0) issues.push(err('param-missing', `${path}.params.extrudeDepth`, 'is required for an extruded profile (mm, > 0)'));
      else params.extrudeDepth = d;
    }
  }
  const position = validateVec(raw.position, `${path}.position`, issues, inAssembly);
  const rotation = validateVec(raw.rotation, `${path}.rotation`, issues, false);
  if (raw.materialId !== undefined && !AI_CAD_MATERIALS.includes(raw.materialId)) {
    issues.push(warn('material', `${path}.materialId`, `unknown material ${show(raw.materialId)}; use one of ${AI_CAD_MATERIALS.join(', ')}`));
  }
  return {
    name: name || kind,
    kind,
    params,
    position,
    rotation,
    color: typeof raw.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(raw.color) ? raw.color : undefined,
    materialId: AI_CAD_MATERIALS.includes(raw.materialId) ? raw.materialId : undefined,
    holes: validateHoles(raw.holes, `${path}.holes`, kind, issues),
    cuts: validateCuts(raw.cuts, `${path}.cuts`, kind, issues),
    outer,
    inner,
    solidOp,
  };
}

function meta(v: Record<string, any>): DocMeta {
  return {
    name: typeof v.name === 'string' ? v.name : '',
    standards: Array.isArray(v.standards) ? v.standards.map(String) : [],
    features: Array.isArray(v.features) ? v.features.map(String) : [],
    explanation: isObj(v.explanation) ? { tr: v.explanation.tr ? String(v.explanation.tr) : undefined, en: v.explanation.en ? String(v.explanation.en) : undefined } : {},
  };
}

/** Finds a scene part by id, or by unique case-insensitive name. */
export function resolveTarget(target: unknown, scene: ScenePartLike[]): ScenePartLike | null {
  if (typeof target !== 'string' || !target.trim()) return null;
  const t = target.trim();
  const byId = scene.find((p) => p.id === t);
  if (byId) return byId;
  const byName = scene.filter((p) => p.name.trim().toLowerCase() === t.toLowerCase());
  return byName.length === 1 ? byName[0] : null;
}

function validateEditDoc(v: Record<string, any>, issues: AiCadIssue[], opts: ValidateOptions): AiCadDoc | null {
  const scene = opts.scene ?? [];
  if (scene.length === 0) {
    issues.push(err('edit-no-scene', 'edits', 'the scene is empty, so there is nothing to edit; return FORMAT A or B instead'));
    return null;
  }
  const edits: AiPartEdit[] = [];
  const rawEdits = v.edits === undefined ? [] : v.edits;
  if (!Array.isArray(rawEdits)) issues.push(err('edits', 'edits', `must be an array, got ${show(rawEdits)}`));
  else
    rawEdits.forEach((e: unknown, i: number) => {
      const p = `edits[${i}]`;
      if (!isObj(e)) {
        issues.push(err('edit', p, `must be an object, got ${show(e)}`));
        return;
      }
      const target = resolveTarget(e.target, scene);
      if (!target) {
        issues.push(err('edit-target', `${p}.target`, `${show(e.target)} does not match any scene part id (${scene.slice(0, 12).map((s) => s.id).join(', ')}${scene.length > 12 ? ', …' : ''})`));
        return;
      }
      const edit: AiPartEdit = { targetId: target.id, addHoles: [], addCuts: [] };
      const isFeaturePart = !!target.params?.aiFeatureSource;
      if (isFeaturePart) {
        if (!isObj(e.part)) {
          issues.push(err('edit-feature-part', `${p}.part`, `"${target.id}" is a feature part: return its complete modified FORMAT D document in "part" (start from the featurePart shown in the scene)`));
          return;
        }
        for (const key of ['params', 'addHoles', 'removeHoles', 'addCuts', 'removeCuts']) {
          if (e[key] !== undefined) issues.push(err('edit-feature-part', `${p}.${key}`, `not used for feature parts; put the change into "part"`));
        }
        const fr = validateFeaturePart(e.part);
        for (const i of fr.issues) issues.push({ ...i, path: `${p}.part${i.path ? `.${i.path}` : ''}` });
        if (fr.part) edit.featurePart = fr.part;
        // position / rotation / name may still be changed alongside "part"; otherwise done here
        if (e.position === undefined && e.rotation === undefined && e.name === undefined) {
          edits.push(edit);
          return;
        }
      } else if (e.part !== undefined) {
        issues.push(err('edit-feature-part', `${p}.part`, `"${target.id}" is a primitive part; edit it with params/addHoles/…`));
        return;
      }
      if (e.name !== undefined) edit.name = String(e.name);
      if (e.params !== undefined) edit.params = validateParams(target.kind, e.params, `${p}.params`, issues, false);
      for (const key of ['position', 'rotation'] as const) {
        if (e[key] === undefined) continue;
        if (!isObj(e[key])) {
          issues.push(err('vec', `${p}.${key}`, `must be an object with any of x, y, z, got ${show(e[key])}`));
          continue;
        }
        const vec: Partial<{ x: number; y: number; z: number }> = {};
        for (const ax of ['x', 'y', 'z'] as const) {
          if (e[key][ax] === undefined) continue;
          if (!isNum(e[key][ax])) issues.push(err('vec-axis', `${p}.${key}.${ax}`, `must be a finite number, got ${show(e[key][ax])}`));
          else vec[ax] = e[key][ax];
        }
        edit[key] = vec;
      }
      if (typeof e.color === 'string') edit.color = e.color;
      if (e.materialId !== undefined) {
        if (AI_CAD_MATERIALS.includes(e.materialId)) edit.materialId = e.materialId;
        else issues.push(warn('material', `${p}.materialId`, `unknown material ${show(e.materialId)}`));
      }
      edit.addHoles = validateHoles(e.addHoles, `${p}.addHoles`, target.kind, issues);
      edit.addCuts = validateCuts(e.addCuts, `${p}.addCuts`, target.kind, issues);
      for (const key of ['removeHoles', 'removeCuts'] as const) {
        const r = e[key];
        if (r === undefined) continue;
        if (r === 'all') edit[key] = 'all';
        else if (Array.isArray(r) && r.every((x) => typeof x === 'string')) edit[key] = r;
        else issues.push(err('edit-remove', `${p}.${key}`, `must be "all" or an array of ids, got ${show(r)}`));
      }
      edits.push(edit);
    });

  const add: AiPart[] = [];
  if (v.add !== undefined) {
    if (!Array.isArray(v.add)) issues.push(err('add', 'add', `must be an array of parts, got ${show(v.add)}`));
    else v.add.forEach((raw: unknown, i: number) => {
      const part = validatePart(raw, `add[${i}]`, issues, opts, true);
      if (part) add.push(part);
    });
  }
  const remove: string[] = [];
  if (v.remove !== undefined) {
    if (!Array.isArray(v.remove)) issues.push(err('remove', 'remove', `must be an array of part ids, got ${show(v.remove)}`));
    else v.remove.forEach((t: unknown, i: number) => {
      const target = resolveTarget(t, scene);
      if (!target) issues.push(err('edit-target', `remove[${i}]`, `${show(t)} does not match any scene part id`));
      else remove.push(target.id);
    });
  }
  if (edits.length === 0 && add.length === 0 && remove.length === 0 && !issues.some((i) => i.severity === 'error')) {
    issues.push(err('edit-empty', 'edits', 'the edit contains no changes'));
  }
  return { ...meta(v), format: 'edit', edits, add, remove };
}

/**
 * Strict validation of a parsed answer. Accepts FORMAT A (`parts`), FORMAT B (single
 * part at the top level) and FORMAT C (`edits` / `add` / `remove` against the scene).
 */
export function validateCadDocument(value: unknown, opts: ValidateOptions = {}): ValidateResult {
  const issues: AiCadIssue[] = [];
  let v = value;
  if (Array.isArray(v)) v = { parts: v };
  if (!isObj(v)) {
    issues.push(err('root', '', `the answer must be a JSON object, got ${show(value)}`));
    return { doc: null, issues };
  }
  if (v.format === 'part' || v.base !== undefined) {
    const r = validateFeaturePart(v);
    issues.push(...r.issues);
    return { doc: r.part && !issues.some((i) => i.severity === 'error') ? { ...meta(v), format: 'feature', part: r.part } : null, issues };
  }
  if (v.edits !== undefined || v.add !== undefined || v.remove !== undefined) {
    const doc = validateEditDoc(v, issues, opts);
    return { doc: issues.some((i) => i.severity === 'error') ? null : doc, issues };
  }
  for (const alias of ['assembly', 'components', 'assemblyParts', 'elements', 'items', 'solids', 'objects']) {
    if (Array.isArray(v[alias]) && v.parts === undefined) {
      issues.push(err('parts-alias', alias, `use the key "parts" for the list of parts (found "${alias}")`));
      return { doc: null, issues };
    }
  }
  if (v.parts !== undefined) {
    if (!Array.isArray(v.parts) || v.parts.length === 0) {
      issues.push(err('parts', 'parts', `must be a non-empty array, got ${show(v.parts)}`));
      return { doc: null, issues };
    }
    if (v.parts.length > 150) issues.push(warn('parts-count', 'parts', `${v.parts.length} parts is a lot; keep assemblies under ~80 parts`));
    const parts: AiPart[] = [];
    v.parts.forEach((raw: unknown, i: number) => {
      const part = validatePart(raw, `parts[${i}]`, issues, opts, true);
      if (part) parts.push(part);
    });
    const doc: AiCadDoc = { ...meta(v), format: 'assembly', parts };
    return { doc: issues.some((i) => i.severity === 'error') ? null : doc, issues };
  }
  if (v.kind === undefined) {
    issues.push(err('root', '', 'no "base", "parts", "kind" or "edits" found: return FORMAT D, A, B or C'));
    return { doc: null, issues };
  }
  const part = validatePart(v, '', issues, opts, false);
  const doc: AiCadDoc | null = part ? { ...meta(v), format: 'single', part } : null;
  return { doc: issues.some((i) => i.severity === 'error') ? null : doc, issues };
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Geometry: local and world bounding boxes (mm)
// ─────────────────────────────────────────────────────────────────────────────

export interface Range3 {
  min: [number, number, number];
  max: [number, number, number];
}

const num = (v: unknown, d = 0) => (isNum(v) ? v : d);
const centred = (x: number, y: number, z: number): Range3 => ({ min: [-x / 2, -y / 2, -z / 2], max: [x / 2, y / 2, z / 2] });

/** Axisymmetric kinds whose axis is the local Y axis (see geometryFactory.ts). */
const Y_AXIS_ROUND = new Set(['cylinder', 'cone', 'hex-prism', 'tube', 'washer', 'gear-blank', 'pulley', 'bearing-race', 'hex-bolt', 'hex-nut', 'sphere']);
const HOLLOW_ROUND = new Set(['tube', 'washer', 'bearing-race', 'gear-blank', 'pulley', 'hex-nut']);
const FASTENERS = new Set(['hex-bolt', 'hex-nut', 'washer']);
const SHAFT_LIKE = new Set(['cylinder', 'keyway-shaft', 'd-shaft', 'tube', 'profile']);

export function outerDiameterOf(kind: string, p: Record<string, any>): number {
  if (kind === 'gear-blank') return num(p.module) * (num(p.teeth) + 2);
  if (kind === 'bearing-race') return num(p.outerDiameter, num(p.diameter));
  if (kind === 'hex-bolt' || kind === 'hex-nut') return num(p.headSize, num(p.diameter) * 1.6) * (2 / Math.sqrt(3));
  return num(p.diameter);
}

export function innerDiameterOf(kind: string, p: Record<string, any>): number {
  if (kind === 'gear-blank' || kind === 'pulley') return num(p.bore);
  if (kind === 'hex-nut') return num(p.diameter);
  return num(p.innerDiameter);
}

/**
 * Local bounding box of a primitive in mm, matching createRawBaseShapeGeometry():
 * box/plate/wedge: width X, height Y, depth Z · round kinds: axis Y · keyway/d-shaft and
 * structural sections: length along Z · extruded profile: outline in X/Z (profile y → +Z),
 * thickness centred on Y · revolved profile: radius in X/Z, profile y kept on Y.
 * Returns null for kinds whose size is not derivable from params (t-slot, star/cross prism).
 */
export function localBounds(part: { kind: string; params: Record<string, any>; outer?: { x: number; y: number }[]; solidOp?: string }): Range3 | null {
  const p = part.params || {};
  const k = part.kind;
  switch (k) {
    case 'box':
    case 'plate':
    case 'wedge':
    case 'slot-plate':
      return centred(num(p.width), num(p.height), num(p.depth, num(p.length)));
    case 'trapezoid':
      return centred(Math.max(num(p.widthTop), num(p.widthBottom, num(p.width))), num(p.height), num(p.depth));
    case 'pyramid':
      return centred(num(p.width) * 1.414, num(p.height, num(p.length)), num(p.width) * 1.414);
    case 'L-bracket':
    case 'U-channel':
    case 'I-beam':
    case 'T-beam':
      return centred(num(p.width), num(p.height), num(p.length, num(p.depth)));
    case 'keyway-shaft':
    case 'd-shaft':
      return centred(num(p.diameter), num(p.diameter), num(p.length));
    case 'torus': {
      const o = num(p.diameter) + num(p.tube);
      return centred(o, o, num(p.tube));
    }
    case 'sphere':
      return centred(num(p.diameter), num(p.diameter), num(p.diameter));
    case 'hex-bolt': {
      // origin = underside of the head: head goes up (+Y), shank goes down (−Y) by `length`
      const head = outerDiameterOf(k, p);
      const headH = num(p.headHeight, num(p.diameter) * 0.65);
      return { min: [-head / 2, -num(p.length), -head / 2], max: [head / 2, headH, head / 2] };
    }
    case 'hex-nut': {
      const s = outerDiameterOf(k, p);
      return centred(s, num(p.depth, num(p.diameter) * 0.8), s);
    }
    case 'cylinder':
    case 'cone':
    case 'hex-prism':
    case 'tube':
    case 'washer':
      return centred(num(p.diameter), num(p.length, num(p.height)), num(p.diameter));
    case 'gear-blank':
    case 'pulley':
    case 'bearing-race': {
      const od = outerDiameterOf(k, p);
      return centred(od, num(p.depth, num(p.width)), od);
    }
    case 'profile': {
      const pts = part.outer;
      if (!pts || pts.length < 3) return null;
      const xs = pts.map((q) => q.x);
      const ys = pts.map((q) => q.y);
      if (part.solidOp === 'revolve') {
        const r = Math.max(...xs.map(Math.abs));
        return { min: [-r, Math.min(...ys), -r], max: [r, Math.max(...ys), r] };
      }
      const d = num(p.extrudeDepth, num(p.depth, num(p.length)));
      return { min: [Math.min(...xs), -d / 2, Math.min(...ys)], max: [Math.max(...xs), d / 2, Math.max(...ys)] };
    }
    default:
      return null;
  }
}

/** World axis-aligned bounds after Euler XYZ rotation (degrees, three.js order) and translation. */
export function worldBounds(local: Range3, position: { x: number; y: number; z: number }, rotation?: { x: number; y: number; z: number }): Range3 {
  const r = rotation ?? { x: 0, y: 0, z: 0 };
  const [a, b, c] = [r.x, r.y, r.z].map((d) => (d * Math.PI) / 180);
  const [ca, sa, cb, sb, cc, sc] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)];
  // Rotation matrix for Euler order XYZ: R = Rx · Ry · Rz
  const m = [
    [cb * cc, -cb * sc, sb],
    [ca * sc + sa * sb * cc, ca * cc - sa * sb * sc, -sa * cb],
    [sa * sc - ca * sb * cc, sa * cc + ca * sb * sc, ca * cb],
  ];
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 8; i++) {
    const v = [i & 1 ? local.max[0] : local.min[0], i & 2 ? local.max[1] : local.min[1], i & 4 ? local.max[2] : local.min[2]];
    const w = [0, 1, 2].map((row) => m[row][0] * v[0] + m[row][1] * v[1] + m[row][2] * v[2]);
    const t = [w[0] + position.x, w[1] + position.y, w[2] + position.z];
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], t[k]);
      max[k] = Math.max(max[k], t[k]);
    }
  }
  return { min, max };
}

const volume = (b: Range3) => Math.max(0, b.max[0] - b.min[0]) * Math.max(0, b.max[1] - b.min[1]) * Math.max(0, b.max[2] - b.min[2]);
function overlap(a: Range3, b: Range3): Range3 {
  return {
    min: [Math.max(a.min[0], b.min[0]), Math.max(a.min[1], b.min[1]), Math.max(a.min[2], b.min[2])],
    max: [Math.min(a.max[0], b.max[0]), Math.min(a.max[1], b.max[1]), Math.min(a.max[2], b.max[2])],
  };
}

/** Face extents in local coordinates: [u range, v range, thickness] as used by the CSG hole code. */
function faceFrame(b: Range3, face: string): { u: [number, number]; v: [number, number]; t: number } {
  if (face === 'top' || face === 'bottom') return { u: [b.min[0], b.max[0]], v: [b.min[2], b.max[2]], t: b.max[1] - b.min[1] };
  if (face === 'front' || face === 'back') return { u: [b.min[0], b.max[0]], v: [b.min[1], b.max[1]], t: b.max[2] - b.min[2] };
  return { u: [b.min[2], b.max[2]], v: [b.min[1], b.max[1]], t: b.max[0] - b.min[0] };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

// ─────────────────────────────────────────────────────────────────────────────
// 4. Geometric sanity checks
// ─────────────────────────────────────────────────────────────────────────────

export interface CheckPart {
  /** Path or id used in messages. */
  ref: string;
  name: string;
  kind: string;
  params: Record<string, any>;
  position: { x: number; y: number; z: number };
  rotation?: { x: number; y: number; z: number };
  holes?: { id: string; size: string; x: number; y: number; face?: string; type: string }[];
  cuts?: { id: string; type: string; face?: string; x: number; y: number; width?: number; length?: number; diameter?: number; depth: number; isThroughAll?: boolean }[];
  outer?: { x: number; y: number }[];
  solidOp?: string;
}

export interface GeometryCheckOptions {
  /** Treat as a multi-part assembly (floating / interpenetration checks). */
  assembly: boolean;
  /** Only report issues that involve at least one of these refs (used for edits). */
  focus?: Set<string>;
}

/** Hole and cut placement against the host part (pure, per part). */
export function checkFeaturesOnHost(part: CheckPart): AiCadIssue[] {
  const out: AiCadIssue[] = [];
  const b = localBounds(part);
  if (!b) return out;
  const roundTop = Y_AXIS_ROUND.has(part.kind);
  const R = outerDiameterOf(part.kind, part.params) / 2;
  const Ri = HOLLOW_ROUND.has(part.kind) ? innerDiameterOf(part.kind, part.params) / 2 : 0;
  const tol = 0.05;

  (part.holes ?? []).forEach((h, i) => {
    const path = `${part.ref}.holes[${i}]`;
    const face = h.face || defaultFaceFor(part.kind);
    const d = holeDiameterMm(h.size, h.type);
    if (!Number.isFinite(d)) return;
    const r = d / 2;
    const f = faceFrame(b, face);
    const faceMin = Math.min(f.u[1] - f.u[0], f.v[1] - f.v[0]);
    if (d >= faceMin) {
      out.push(warn('hole-too-large', path, `${h.size} ${h.type} hole (Ø${r1(d)}) is not smaller than the ${face} face of "${part.name}" (${r1(f.u[1] - f.u[0])} × ${r1(f.v[1] - f.v[0])} mm). Use the face with the larger area or a smaller size.`));
      return;
    }
    if (roundTop && (face === 'top' || face === 'bottom')) {
      const rho = Math.hypot(h.x, h.y);
      if (rho + r > R + tol) out.push(warn('hole-outside', path, `hole at (${h.x}, ${h.y}) with Ø${r1(d)} reaches radius ${r1(rho + r)} mm, outside "${part.name}" (R = ${r1(R)} mm)`));
      else if (Ri > 0 && rho - r < Ri - tol) out.push(warn('hole-in-bore', path, `hole at (${h.x}, ${h.y}) breaks into the bore of "${part.name}" (bore R = ${r1(Ri)} mm)`));
      return;
    }
    if (h.x - r < f.u[0] - tol || h.x + r > f.u[1] + tol || h.y - r < f.v[0] - tol || h.y + r > f.v[1] + tol) {
      out.push(warn('hole-outside', path, `hole at (${h.x}, ${h.y}) with Ø${r1(d)} lies outside the ${face} face of "${part.name}" (x ${r1(f.u[0])}…${r1(f.u[1])}, y ${r1(f.v[0])}…${r1(f.v[1])}). x,y are measured from the face centre.`));
      return;
    }
    if (h.type === 'counterbore') {
      const std = ISO_METRIC_HOLES.find((s) => s.size === h.size);
      if (std && std.counterboreDepth >= f.t) out.push(warn('counterbore-depth', path, `counterbore depth ${std.counterboreDepth} mm for ${h.size} is not less than the ${r1(f.t)} mm wall of "${part.name}"`));
    }
  });

  (part.cuts ?? []).forEach((c, i) => {
    const path = `${part.ref}.cuts[${i}]`;
    const face = c.face || defaultFaceFor(part.kind);
    const f = faceFrame(b, face);
    const hu = (f.u[1] - f.u[0]) / 2;
    const hv = (f.v[1] - f.v[0]) / 2;
    // cuts are positioned from the bounding-box centre of the host. Cutter orientation as in
    // applyCSGHolesAndCuts: rect width runs along u except on left/right (along v); slots are
    // extruded shapes whose length runs along X.
    const side = face === 'left' || face === 'right';
    let halfA: number;
    let halfB: number;
    if (c.type === 'circle') {
      halfA = halfB = num(c.diameter) / 2;
    } else if (c.type === 'slot') {
      halfA = num(c.length) / 2;
      halfB = num(c.width) / 2;
    } else {
      halfA = (side ? num(c.length) : num(c.width)) / 2;
      halfB = (side ? num(c.width) : num(c.length)) / 2;
    }
    if (halfA * 2 >= 2 * hu + tol && halfB * 2 >= 2 * hv + tol) {
      out.push(warn('cut-too-large', path, `${c.type} cut is larger than the ${face} face of "${part.name}" (${r1(2 * hu)} × ${r1(2 * hv)} mm): it would remove the whole part`));
    } else if (Math.abs(c.x) + halfA > hu + tol || Math.abs(c.y) + halfB > hv + tol) {
      out.push(warn('cut-outside', path, `${c.type} cut at (${c.x}, ${c.y}) runs past the edge of the ${face} face of "${part.name}" (±${r1(hu)} × ±${r1(hv)} mm from the face centre)`));
    }
    if (!c.isThroughAll && num(c.depth) > f.t + tol) {
      out.push(warn('cut-depth', path, `cut depth ${c.depth} mm exceeds the ${r1(f.t)} mm thickness behind the ${face} face; use "isThroughAll": true if a through cut is meant`));
    }
  });
  return out;
}

function dimensionValues(parts: CheckPart[]): number[] {
  const vals: number[] = [];
  for (const p of parts) for (const [k, v] of Object.entries(p.params || {})) if (SIZE_KEYS.has(k) && k !== 'teeth' && k !== 'module' && isNum(v) && v > 0) vals.push(v);
  return vals;
}

/** Unit sanity: an answer in metres or inches instead of mm. */
export function checkUnits(parts: CheckPart[]): AiCadIssue[] {
  const boxes = parts.map((p) => localBounds(p)).filter(Boolean) as Range3[];
  if (boxes.length === 0) return [];
  const extent = Math.max(...boxes.map((b) => Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2])));
  const vals = dimensionValues(parts);
  if (extent > 0 && extent <= 5) {
    return [warn('units-metres', '', `the largest part is only ${r1(extent)} mm across. All values must be millimetres; this looks like metres (multiply by 1000) or centimetres.`)];
  }
  const sixteenths = vals.filter((v) => {
    const frac = v - Math.floor(v);
    return frac > 1e-6 && Math.abs(frac - 0.5) > 1e-6 && Math.abs(v * 16 - Math.round(v * 16)) < 1e-6;
  });
  if (extent < 80 && vals.length >= 3 && sixteenths.length >= 2 && sixteenths.length / vals.length >= 0.4) {
    return [warn('units-inches', '', `dimensions such as ${sixteenths.slice(0, 3).join(', ')} with a ${r1(extent)} mm envelope look like inches. Convert to mm (× 25.4).`)];
  }
  if (extent > 50000) {
    return [warn('units-huge', '', `the largest part is ${r1(extent / 1000)} m across; check that values are mm, not µm or 1/10 mm`)];
  }
  return [];
}

/**
 * Geometric sanity checks after a successful schema validation. Every result is a
 * warning: it is shown to the user and fed into the automatic repair round.
 */
export function checkGeometry(parts: CheckPart[], opts: GeometryCheckOptions): AiCadIssue[] {
  const issues: AiCadIssue[] = [];
  const inFocus = (...refs: string[]) => !opts.focus || refs.some((r) => opts.focus!.has(r));

  issues.push(...(opts.focus ? checkUnits(parts.filter((p) => opts.focus!.has(p.ref))) : checkUnits(parts)));
  for (const p of parts) if (inFocus(p.ref)) issues.push(...checkFeaturesOnHost(p));
  if (!opts.assembly) return issues;

  const boxes = parts.map((p) => {
    const l = localBounds(p);
    return l ? worldBounds(l, p.position, p.rotation) : null;
  });
  const tol = 1;

  parts.forEach((p, i) => {
    const b = boxes[i];
    if (!b || !inFocus(p.ref)) return;
    if (b.min[1] < -tol) {
      issues.push(warn('below-floor', p.ref, `"${p.name}" reaches y = ${r1(b.min[1])} mm, below the floor (y = 0). Raise position.y by ${r1(-b.min[1])} mm.`));
      return;
    }
    if (b.min[1] <= tol || parts.length < 2) return;
    const supported = boxes.some((q, j) => {
      if (j === i || !q) return false;
      const touchesFromBelow = q.min[1] < b.min[1] - tol / 2 && q.max[1] >= b.min[1] - tol;
      const xz = q.min[0] <= b.max[0] + tol && q.max[0] >= b.min[0] - tol && q.min[2] <= b.max[2] + tol && q.max[2] >= b.min[2] - tol;
      return touchesFromBelow && xz;
    });
    if (!supported) {
      issues.push(warn('floating', p.ref, `"${p.name}" floats: its underside is at y = ${r1(b.min[1])} mm and no part supports it from below. Lower it onto its support (position.y = support top + half height) or add the missing support.`));
    }
  });

  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i];
      const c = parts[j];
      const ba = boxes[i];
      const bc = boxes[j];
      if (!ba || !bc || !inFocus(a.ref, c.ref)) continue;
      if (FASTENERS.has(a.kind) || FASTENERS.has(c.kind)) continue;
      // shaft through a bore (bearing, gear, pulley, tube) is a legitimate overlap of boxes
      if ((HOLLOW_ROUND.has(a.kind) && SHAFT_LIKE.has(c.kind)) || (HOLLOW_ROUND.has(c.kind) && SHAFT_LIKE.has(a.kind))) continue;
      const ov = volume(overlap(ba, bc));
      const smaller = Math.min(volume(ba), volume(bc));
      if (smaller > 0 && ov / smaller > 0.5) {
        issues.push(warn('interpenetration', `${a.ref} / ${c.ref}`, `"${a.name}" and "${c.name}" overlap by ${Math.round((ov / smaller) * 100)}% of the smaller part's bounding box. Parts must touch, not occupy the same space; check positions and the bounding-box-centre rule.`));
      }
    }
  }
  return issues;
}

/** Converts validated parts to the check shape with stable refs. */
export function partsForCheck(parts: AiPart[], prefix = 'parts'): CheckPart[] {
  return parts.map((p, i) => ({ ...p, ref: `${prefix}[${i}]` }));
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. Scene description (follow-up edits) and edit application
// ─────────────────────────────────────────────────────────────────────────────

const KEEP_PARAMS = ['width', 'height', 'depth', 'length', 'diameter', 'innerDiameter', 'outerDiameter', 'thickness', 'module', 'teeth', 'bore', 'keyWidth', 'keyDepth', 'extrudeDepth', 'size'];

/**
 * Compact JSON description of the current scene for follow-up prompts (≤ maxParts parts).
 * Only the canonical size parameters are kept so the model edits the right fields.
 */
export function describeSceneForAi(scene: ScenePartLike[], maxParts = 60): string {
  const rows = scene.slice(0, maxParts).map((p) => {
    if (p.params?.aiFeatureSource) {
      const row: Record<string, unknown> = {
        id: p.id,
        name: p.name,
        kind: 'feature-part',
        featurePart: p.params.aiFeatureSource,
        position: { x: r1(p.position.x), y: r1(p.position.y), z: r1(p.position.z) },
      };
      const rot = p.rotation;
      if (rot && (rot.x || rot.y || rot.z)) row.rotation = { x: r1(rot.x), y: r1(rot.y), z: r1(rot.z) };
      return row;
    }
    const params: Record<string, number | string> = {};
    for (const k of KEEP_PARAMS) {
      const v = p.params?.[k];
      if (isNum(v)) params[k] = r1(v);
      else if (k === 'size' && typeof v === 'string') params[k] = v;
    }
    const row: Record<string, unknown> = {
      id: p.id,
      name: p.name,
      kind: p.kind,
      params,
      position: { x: r1(p.position.x), y: r1(p.position.y), z: r1(p.position.z) },
    };
    const rot = p.rotation;
    if (rot && (rot.x || rot.y || rot.z)) row.rotation = { x: r1(rot.x), y: r1(rot.y), z: r1(rot.z) };
    if (p.holes && p.holes.length) row.holes = p.holes.map((h) => ({ id: h.id, size: h.size, x: r1(h.x), y: r1(h.y), face: h.face || defaultFaceFor(p.kind), type: h.type }));
    if (p.cuts && p.cuts.length) row.cuts = p.cuts.map((c) => ({ id: c.id, type: c.type, face: c.face, x: r1(c.x), y: r1(c.y), ...(c.diameter ? { diameter: c.diameter } : {}), ...(c.width ? { width: c.width, length: c.length } : {}) }));
    if (p.materialId) row.materialId = p.materialId;
    return row;
  });
  const more = scene.length > maxParts ? `\n(${scene.length - maxParts} more parts not listed)` : '';
  return JSON.stringify(rows) + more;
}

export interface EditApplication<T extends ScenePartLike> {
  parts: T[];
  changedIds: string[];
  removedIds: string[];
}

/**
 * Applies FORMAT C edits to a copy of the scene. `normalize(kind, params)` lets the caller
 * re-derive kernel aliases after the change (e.g. normalizePartParams).
 */
export function applyEditsToScene<T extends ScenePartLike>(
  scene: T[],
  doc: Extract<AiCadDoc, { format: 'edit' }>,
  normalize: (kind: string, params: Record<string, any>) => Record<string, any> = (_k, p) => p,
): EditApplication<T> {
  const removed = new Set(doc.remove);
  const changedIds: string[] = [];
  const parts = scene
    .filter((p) => !removed.has(p.id))
    .map((p) => {
      const edits = doc.edits.filter((e) => e.targetId === p.id);
      if (edits.length === 0) return p;
      let next: T = { ...p, params: { ...p.params }, position: { ...p.position }, rotation: { ...(p.rotation ?? { x: 0, y: 0, z: 0 }) } };
      for (const e of edits) {
        if (e.name) next.name = e.name;
        if (e.params) {
          const merged: Record<string, any> = { ...next.params, ...e.params };
          // a new size on a bolt/nut must win over the old nominal diameter
          if ((p.kind === 'hex-bolt' || p.kind === 'hex-nut') && e.params.diameter !== undefined) {
            merged.nominalDiameter = e.params.diameter;
            merged.threadDiameter = e.params.diameter;
            merged.innerDiameter = p.kind === 'hex-nut' ? e.params.diameter : merged.innerDiameter;
            delete merged.headSize;
            delete merged.headHeight;
            delete merged.headDiameter;
          }
          next.params = normalize(p.kind, merged);
        }
        if (e.position) next.position = { ...next.position, ...e.position };
        if (e.rotation) next.rotation = { ...(next.rotation as { x: number; y: number; z: number }), ...e.rotation };
        if (e.color) next = { ...next, color: e.color } as T;
        if (e.materialId) next.materialId = e.materialId;
        let holes = [...(next.holes ?? [])];
        if (e.removeHoles === 'all') holes = [];
        else if (e.removeHoles) holes = holes.filter((h) => !(e.removeHoles as string[]).includes(h.id));
        const taken = new Set(holes.map((h) => h.id));
        for (const h of e.addHoles) {
          let id = h.id;
          let n = 1;
          while (taken.has(id)) id = `${h.id}-${n++}`;
          taken.add(id);
          holes.push({ ...h, id });
        }
        let cuts = [...(next.cuts ?? [])];
        if (e.removeCuts === 'all') cuts = [];
        else if (e.removeCuts) cuts = cuts.filter((c) => !(e.removeCuts as string[]).includes(c.id));
        const takenC = new Set(cuts.map((c) => c.id));
        for (const c of e.addCuts) {
          let id = c.id;
          let n = 1;
          while (takenC.has(id)) id = `${c.id}-${n++}`;
          takenC.add(id);
          cuts.push({ ...c, id });
        }
        next.holes = holes;
        next.cuts = cuts;
      }
      changedIds.push(p.id);
      return next;
    });
  return { parts, changedIds, removedIds: [...removed] };
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. Repair prompt
// ─────────────────────────────────────────────────────────────────────────────

export function buildRepairMessage(issues: AiCadIssue[], opts: { truncated?: boolean; parseError?: string } = {}): string {
  const lines: string[] = [];
  if (opts.truncated) {
    lines.push('Your previous answer was cut off before the JSON was complete (output limit). Return the complete JSON again, more compactly: no comments, no "explanation"/"features" text, round numbers, and combine repeated parts where possible.');
  } else if (opts.parseError) {
    lines.push(`Your previous answer could not be parsed as JSON (${opts.parseError}). Return one valid JSON object only, without prose or markdown.`);
  }
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  if (errors.length) {
    lines.push('Schema errors (must be fixed):');
    for (const e of errors.slice(0, 40)) lines.push(`- ${formatIssue(e)}`);
  }
  if (warnings.length) {
    lines.push('Geometry problems found by the kernel checks (fix them unless the design really intends it):');
    for (const w of warnings.slice(0, 40)) lines.push(`- ${formatIssue(w)}`);
  }
  lines.push('Return the full corrected JSON document only (same format), with every fix applied. Keep everything that was already correct.');
  return lines.join('\n');
}
