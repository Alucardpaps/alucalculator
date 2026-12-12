/**
 * ⚡ ALUCAD OS — AEGIS GENERATIVE 2D CAD DRAFTING ENGINE
 * 
 * Translates natural language prompts, part photos/sketches, and 2D technical drawings
 * directly into mathematically exact 2D CAD entities (Lines, Arcs, Circles, Rectangles,
 * Polylines, Dimensions, Centerlines, Hatches, and Annotations) conforming to ISO 128 / DIN 2768.
 */

import type { CadEntity, Layer } from '@/cad/kernel/types';
import { useCadStore } from '@/cad/store/cadStore';
import { rememberArchSet } from '@/cad/archSets';
import {
  PROVIDERS,
  streamChat,
  type AIFileAttachment,
  type ChatMessage,
} from '@/lib/ai/providers';
import { getActiveConnection } from '@/lib/ai/aiSettingsStore';
import {
  BRIEF_SYSTEM_PROMPT,
  briefFromAi,
  archLayers,
  drawBuildingSet,
  drawEstateSet,
  estateBlockType,
  estateChecks,
  planEstate,
  zoneLayers,
  generateBuilding,
  parseBriefFromText,
  programLines,
  sheetLayers,
  TYPOLOGY_NAMES,
  validateAiBrief,
  parsePhotoReading,
  PHOTO_PROMPT,
  type BuildingProgram,
  type PhotoReading,
  type RoofType,
  type DrawingBrief,
  type PlanCheck,
  type SheetInfo,
} from './archPlan';
import { generatePartDrawing } from './parts/partGenerators';
import { traceImage, type TraceResult } from './trace/lineTracer';
import { traceToEntities, TRACE_LAYERS, type TraceLabel, type TraceScale } from './trace/traceToEntities';
import type { PdfVectorResult } from './trace/pdfVector';
import { generateSolidWithAI, robustParseAiJson, revisionRequest } from './AegisGenerativeEngine';
import { reviseLocally, type DesignSource } from './designRevision';
import { buildMachine, getMachine, machineInputsFromAi } from './machine/machineProject';
import type { MachineDesign } from './machine/machineTypes';
import { MACHINE_TRAINING } from './training/machineTraining';
import { drawChassisFromConfig, drawingFromSource, drawMachine, generateLocal2D, sanitize2DEntities } from './Aegis2DLocalGenerators';
import { LIBRARY_REQUESTS } from './training/partLibraryTraining';
import { checkRequestedDrawing } from './AegisRequirementCheck';
import { CHASSIS_TEMPLATES, chassisConfigFromAi, getChassisTemplate } from '@/design-studio/weldments/chassis/chassisTemplates';

export interface Generated2DCadDrawing {
  name: string;
  entities: CadEntity[];
  standards: string[];
  explanation: {
    tr: string;
    en: string;
  };
  features: string[];
  /** Defects or misfits found in the requested sizes */
  reviewIssues?: string[];
  /** The local generator knows no such part; there is nothing to insert */
  unrecognized?: boolean;
  /** Where the drawing came from; needed to revise it or to build it in 3D */
  source?: DesignSource;
  /** Calculation sheet and part list of a machine project */
  machine?: MachineDesign;
  aiSynthesized?: boolean;
  providerLabel?: string;
  /** layers the entities use (created on insert when missing) */
  layers?: Layer[];
  /** what the generator assumed (shown before / after drawing) */
  assumptions?: { tr: string; en: string }[];
  warnings?: { tr: string; en: string }[];
  /** pre-drawing checks of a building (pass / fail / info, with tier + source) */
  checks?: PlanCheck[];
  /** sheets of a building drawing set (plans, sections, elevations, schedules) */
  sheets?: SheetInfo[];
  /** methodology trace (AGENTS.md §6) */
  metadata?: { methodologyType: 'normative' | 'scientific' | 'heuristic'; standardReference: string; calculationHash?: string };
  /** building programme of a drawing set (rebuilds the same BuildingModel for "Send to 3D") */
  building?: BuildingProgram;
  /** entity id prefix of the set */
  idPrefix?: string;
}

const ENTITY_TYPES = new Set(['LINE', 'CIRCLE', 'ARC', 'RECTANGLE', 'POLYLINE', 'DIMENSION', 'TEXT']);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPt = (p: any) => p && isNum(p.x) && isNum(p.y);

/**
 * Checks an AI 2D answer against the kernel entity formats (exported for tests).
 * ARC angles above 2π are reported as "degrees instead of radians" (the renderer reads radians).
 */
export function validate2DEntities(parsed: unknown): string[] {
  const issues: string[] = [];
  const v = parsed as any;
  if (!v || typeof v !== 'object' || !Array.isArray(v.entities) || v.entities.length === 0) {
    return ['entities: must be a non-empty array'];
  }
  v.entities.forEach((e: any, i: number) => {
    const g = e?.geometry ?? e;
    const p = `entities[${i}].geometry`;
    const t = String(g?.type || '').toUpperCase();
    if (!ENTITY_TYPES.has(t)) {
      issues.push(`${p}.type: must be one of ${[...ENTITY_TYPES].join(', ')}, got ${JSON.stringify(g?.type)}`);
      return;
    }
    if ((t === 'LINE' || t === 'DIMENSION') && (!isPt(g.start) || !isPt(g.end))) issues.push(`${p}: needs numeric start and end points`);
    if ((t === 'CIRCLE' || t === 'ARC') && (!isPt(g.center) || !isNum(g.radius) || g.radius <= 0)) issues.push(`${p}: needs a center and a positive radius`);
    if (t === 'ARC') {
      if (!isNum(g.startAngle) || !isNum(g.endAngle)) issues.push(`${p}: needs numeric startAngle and endAngle (radians)`);
      else if (Math.abs(g.startAngle) > 2 * Math.PI + 0.01 || Math.abs(g.endAngle) > 2 * Math.PI + 0.01) {
        issues.push(`${p}: startAngle/endAngle (${g.startAngle}, ${g.endAngle}) look like degrees; the kernel reads RADIANS (multiply by π/180)`);
      }
    }
    if (t === 'RECTANGLE' && (!isPt(g.center) || !isNum(g.width) || !isNum(g.height) || g.width <= 0 || g.height <= 0)) issues.push(`${p}: needs a center and positive width and height`);
    if (t === 'POLYLINE' && (!Array.isArray(g.vertices) || g.vertices.length < 2 || !g.vertices.every(isPt))) issues.push(`${p}: needs at least 2 numeric vertices`);
    if (t === 'TEXT' && (!isPt(g.position) || typeof g.content !== 'string')) issues.push(`${p}: needs a position and a string content`);
  });
  return issues;
}

/** Thrown when an AI 2D answer is unusable after one repair round. */
export class Ai2DGenerationError extends Error {
  readonly issues: string[];
  readonly truncated: boolean;
  constructor(issues: string[], truncated: boolean) {
    super([
      truncated
        ? 'The AI answer was cut off before the JSON was complete, even after one automatic retry. Nothing was drawn.'
        : 'The AI drawing could not be used, even after one automatic repair round. Nothing was drawn. Problems:',
      ...issues.slice(0, 8).map((i) => `• ${i}`),
    ].join('\n'));
    this.name = 'Ai2DGenerationError';
    this.issues = issues;
    this.truncated = truncated;
  }
}

export const MASTER_2D_CAD_TRAINING_PROMPT = `You are AeGiS 2D CAD Drafter inside AluCAD OS (alucalculator.com).
You specialize in converting natural language prompts, sketches, and engineering drawings into mathematically exact 2D CAD drawings (ISO 128 / ISO 2768 / DIN standards).

2D CAD COORDINATE SYSTEM:
- Units: MILLIMETERS (mm). ARC startAngle / endAngle are RADIANS, counter-clockwise from +X (90° = 1.5708, 180° = 3.1416). Never degrees.
- X is horizontal (left to right), Y is vertical (bottom to top).
- Origin (0, 0) is usually the central axis or datum reference corner.
- Drawings must include:
  1. Main Contours (Visible geometry): lines, circles, arcs, rectangles, polylines.
  2. Centerlines (Axes): red lines extending 5-10mm past the boundaries of cylinders, holes, or symmetry planes.
  3. Dimensions: linear dimensions, diameter dimensions, and annotations.

ENTITY FORMATS:
1. LINE:
   { "type": "LINE", "start": { "x": number, "y": number }, "end": { "x": number, "y": number } }
2. CIRCLE:
   { "type": "CIRCLE", "center": { "x": number, "y": number }, "radius": number }
3. ARC:
   { "type": "ARC", "center": { "x": number, "y": number }, "radius": number, "startAngle": radians, "endAngle": radians }
4. RECTANGLE:
   { "type": "RECTANGLE", "center": { "x": number, "y": number }, "width": number, "height": number }
5. POLYLINE:
   { "type": "POLYLINE", "vertices": [{ "x": number, "y": number }, ...], "closed": boolean }
6. DIMENSION:
   { "type": "DIMENSION", "start": { "x": number, "y": number }, "end": { "x": number, "y": number }, "textPoint": { "x": number, "y": number }, "value": number, "text"?: string }
7. TEXT:
   { "type": "TEXT", "position": { "x": number, "y": number }, "content": string, "fontSize"?: number }

DRAFTING RULES:
- Choose the fewest views that fully define the part. First-angle layout: plan view below the front view, left side view to the right. Keep views aligned and at least 60 mm apart.
- Contours are closed: use one closed POLYLINE or RECTANGLE for an outline instead of loose lines.
- Give every hole a centre cross and every symmetric view a centreline.
- Dimension start and end points lie ON the geometry, and "value" equals the distance between them. Use "textPoint" to place the dimension line 15-25 mm outside the outline; stack further ones 10 mm apart.
- Dimension each feature once: overall sizes, hole positions from one datum edge, hole diameters, thickness. Add a TEXT note for repeated holes, e.g. "4x Ø9".
- Copy exact dimensions from the user's text.
- Flange bolt holes straddle the centrelines: no hole lies on the vertical or horizontal axis.
- Keyed shaft section: the groove depth is measured from the shaft surface (Ø40: key 12 wide, groove 5 deep, remaining height 35).
- A section view shows cut material as closed outlines; do not draw hidden lines in it.
- Standard sizes: clearance holes ISO 273 (M6 6.6, M8 9, M10 11, M12 13.5, M16 17.5); keyways DIN 6885-1; flanges EN 1092-1.

WELDED CHASSIS / MACHINE STAND / TRAILER / RACK DRAWINGS:
Do not draw tubes one by one. Return { "template": "<id>", "section": "HxBxT", "form": "tube|channel|box", "deck": { "type": "flat|tray", "t": 3 }, "params": { ... } } (form channel = bent-sheet U, box = closed bent sheet; leave deck out when no sheet is wanted) and the drafting kernel makes the three views, dimensions and cut list. Templates:
${CHASSIS_TEMPLATES.map((t) => `- "${t.id}" (${t.en}): ${t.params.map((p) => p.key).join(', ')}`).join('\n')}

STANDARD PART LIBRARY:
For a catalogue part or a plain plate, shaft, section, bracket, gear, pulley, bolt, nut, bearing, flange or enclosure, return { "library": "<part with sizes>", "explanation": { "tr": "...", "en": "..." } }. The kernel then draws the dimensioned views from exact tables; add the word "cross section" for the section view only.
${LIBRARY_REQUESTS}
Draw entities yourself only for shapes this list does not cover.

OUTPUT JSON SCHEMA:
Return ONLY valid JSON matching this schema:
{
  "name": "Descriptive Drawing Title (e.g. 'DN50 PN16 Boru Flanşı 2B İmalat Resmi')",
  "entities": [
    {
      "id": "e1",
      "layerId": "0" (or "CENTER" or "DIMENSIONS"),
      "color": "#00e5ff" (use #00e5ff for main contour, #ef4444 for centerlines, #f59e0b for dimensions, #cbd5e1 for text),
      "geometry": { ... one of the entity formats above ... }
    }
  ],
  "standards": ["ISO 128 (Teknik Çizim Standartları)", "ISO 2768-mK"],
  "explanation": {
    "tr": "Çizilen 2B parçanın görünüşü, ölçüleri ve detayları hakkında Türkçe mühendislik açıklaması.",
    "en": "Detailed engineering explanation of the 2D CAD drafting geometry."
  },
  "features": ["3-5 short feature tags in Turkish"]
}

FEW-SHOT EXAMPLES:
1. DN50 PN16 Flange 2D Technical Drawing:
   - Outer circle: center (0,0), radius 82.5 (OD 165mm).
   - Bore circle: center (0,0), radius 30.15 (ID 60.3mm).
   - Pitch circle (dashed/centerline): center (0,0), radius 62.5 (PCD 125mm).
   - 4x Bolt holes straddle the axes: center (44.19, 44.19), (-44.19, 44.19), (-44.19, -44.19), (44.19, -44.19), radius 9 (Ø18mm for M16).
   - Centerline cross: (-95, 0) to (95, 0) and (0, -95) to (0, 95).
   - Linear and radial dimensions.

2. L-Bracket 80x80x50mm with Fastener Holes:
   - Outer contour polyline: (0,0) -> (80,0) -> (80,10) -> (10,10) -> (10,80) -> (0,80) -> (0,0).
   - Mounting holes and centerlines.
   - Overall height (80mm) and base width (80mm) dimensions.

${MACHINE_TRAINING}

Return ONLY valid JSON.`;

/**
 * Deterministic local generator (no AI). Calculated machines, chassis and library parts come from
 * the part generators; everything else goes text → brief (Turkish / English keyword parser) →
 * architectural floor plan or parametric part drawing.
 */
export function generate2DCadFromPrompt(prompt: string, lang: 'tr' | 'en' = 'tr'): Generated2DCadDrawing {
  // Calculated machines and chassis first
  const local = generateLocal2D(prompt);
  if (local.source?.type === 'machine' || local.source?.type === 'chassis') return local;
  // Buildings and the part types the drafting generators know keep their sheet layout
  const brief = parseBriefFromText(prompt);
  if (brief.kind === 'building' || (brief.part && brief.part.type !== 'other' && brief.part.type !== 'plate')) return generateDrawingFromBrief(brief, { lang });
  if (brief.part?.type === 'plate') {
    // The library plate has its thickness and hole pattern dimensioned; the drafting generator
    // also reads holes given without a count ("120x80 plaka M8"). Keep the one that drew the holes.
    const drafted = generateDrawingFromBrief(brief, { lang });
    const circles = (d: Generated2DCadDrawing) => d.entities.filter((e) => e.geometry.type === 'CIRCLE').length;
    return local.source && !local.unrecognized && circles(local) >= circles(drafted) ? local : drafted;
  }
  // An unknown request says so instead of drawing a stand-in part
  return local;
}

/**
 * Synthesizes a 2D CAD technical drawing using the connected AI provider API.
 */
export async function generate2DCadWithAI(
  prompt: string,
  attachments: AIFileAttachment[] = [],
  signal?: AbortSignal,
  onDelta?: (chunk: string) => void,
  /** Turns the request into a revision of this design. */
  current?: DesignSource
): Promise<Generated2DCadDrawing> {
  const conn = getActiveConnection();
  const providerMeta = PROVIDERS[conn.provider];

  if (providerMeta.needsKey && !conn.apiKey) {
    throw new Error(
      `${providerMeta.name} için API anahtarı tanımlanmamış. Lütfen /ai-connect sayfasından API anahtarınızı bağlayın veya Puter (ücretsiz) seçin.`
    );
  }

  const attachmentSummary =
    attachments.length > 0
      ? `\nAttached files (${attachments.length}): ${attachments.map((a) => `${a.name} (${a.mimeType})`).join(', ')}`
      : '';

  const userMessageContent =
    (prompt.trim() ||
      'Yüklenen görsel / 2D PDF teknik resimdeki parçanın tüm konturlarını, deliklerini, eksenlerini ve ölçülerini analiz ederek tam 2B CAD teknik çizimini üret.') +
    attachmentSummary;

  const base: ChatMessage[] = [
    { role: 'system', content: MASTER_2D_CAD_TRAINING_PROMPT },
    { role: 'user', content: current ? revisionRequest(current, userMessageContent) : userMessageContent, attachments: attachments.length > 0 ? attachments : undefined },
  ];
  let lastStop: string | undefined;
  const ask = (messages: ChatMessage[]) =>
    streamChat({
      provider: conn.provider,
      model: conn.model,
      apiKey: conn.apiKey,
      baseUrl: conn.baseUrl,
      temperature: 0.15,
      maxTokens: 8000,
      signal,
      onDelta,
      onStop: (r) => {
        lastStop = r;
      },
      messages,
    });
  const label = { aiSynthesized: true, providerLabel: `${providerMeta.name} · ${conn.model}` };
  // Sizes of the original request are not checked on a revision: the change may replace them
  const asked = current ? '' : prompt;
  const log = current ? [...current.log, prompt.trim()] : [];
  const read = (raw: string) => {
    try {
      const parsed = robustParseAiJson(raw);
      const def = typeof parsed?.machine === 'string' ? getMachine(parsed.machine) : undefined;
      if (def) {
        const drawing = drawMachine(buildMachine(def, machineInputsFromAi(def, parsed.params), log));
        return { raw, parsed, entities: drawing.entities, issues: drawing.reviewIssues || [], drawing };
      }
      if (typeof parsed?.template === 'string' && getChassisTemplate(parsed.template)) {
        const config = chassisConfigFromAi(parsed);
        const drawing: Generated2DCadDrawing = { ...drawChassisFromConfig(config), source: { type: 'chassis', config, log } };
        return { raw, parsed, entities: drawing.entities, issues: [] as string[], drawing };
      }
      if (typeof parsed?.library === 'string' && !Array.isArray(parsed.entities)) {
        const drawing = generateLocal2D(parsed.library);
        const issues = drawing.unrecognized
          ? [`The part library does not know "${parsed.library}". Use one of the listed requests, or draw the entities yourself.`]
          : [...(drawing.reviewIssues || []), ...checkRequestedDrawing(asked, drawing.entities)];
        return { raw, parsed, entities: drawing.entities, issues, drawing: { ...drawing, source: drawing.source && { ...drawing.source, log } } };
      }
      const clean = sanitize2DEntities(Array.isArray(parsed?.entities) ? parsed.entities : []);
      return { raw, parsed, entities: clean.entities, issues: [...validate2DEntities(parsed), ...clean.issues, ...checkRequestedDrawing(asked, clean.entities)], drawing: null };
    } catch {
      return null;
    }
  };

  const rawText = await ask(base);
  let best = read(rawText);
  const issues = !best
    ? ['The answer was not one complete, valid JSON object.']
    : best.entities.length === 0
      ? ['The answer contains no drawable entities.', ...best.issues]
      : best.issues;

  // One repair round with the measured defects; keep the better result.
  // A failed machine check is a result of the calculation, not a defect of the answer.
  if (issues.length > 0 && !best?.drawing?.machine) {
    try {
      const fixed = read(
        await ask([
          ...base,
          { role: 'assistant', content: rawText },
          {
            role: 'user',
            content: `The drafting kernel checked your drawing and found:\n- ${issues.join('\n- ')}\nReturn the complete corrected JSON only.`,
          },
        ])
      );
      if (fixed && fixed.entities.length > 0 && (!best || best.entities.length === 0 || fixed.issues.length < best.issues.length)) best = fixed;
    } catch (err) {
      if (signal?.aborted || !best || best.entities.length === 0) throw err;
    }
  }
  if (!best || best.entities.length === 0) {
    if (current) throw new Error('AI cevabı okunamadı; mevcut çizim değişmedi. / The AI answer could not be read; the drawing is unchanged.');
    throw new Ai2DGenerationError(issues, !best && !!lastStop && ['length', 'max_tokens', 'MAX_TOKENS'].includes(lastStop));
  }
  const reviewIssues = best.issues.length ? best.issues : undefined;
  if (best.drawing) return { ...best.drawing, ...label, reviewIssues, source: best.drawing.source && { ...best.drawing.source, id: current?.id } };
  const { parsed, entities, raw } = best;

  return {
    name: String(parsed.name || `AI 2B CAD Çizimi (${entities.length} Varlık)`),
    entities,
    standards: Array.isArray(parsed.standards) ? parsed.standards.map(String) : [],
    explanation: {
      tr: String(parsed.explanation?.tr || `${providerMeta.name} (${conn.model}) ile ${entities.length} adet 2B CAD çizim varlığı üretildi.`),
      en: String(parsed.explanation?.en || `2D CAD technical drawing synthesized with ${entities.length} entities via ${providerMeta.name}.`),
    },
    features: Array.isArray(parsed.features) && parsed.features.length > 0 ? parsed.features.map(String) : ['AI 2B CAD Sentezi', 'ISO 128 Teknik Çizim'],
    reviewIssues,
    aiSynthesized: true,
    providerLabel: `${providerMeta.name} · ${conn.model}`,
    source: { type: 'ai', space: '2d', prompt, raw, log, id: current?.id },
  };
}

export interface RevisedDrawing { drawing: Generated2DCadDrawing | null; changes: { tr: string; en: string }[]; note?: { tr: string; en: string } }

/** Revision of the current drawing without an AI. */
export function reviseDrawing(src: DesignSource, text: string): RevisedDrawing {
  const r = reviseLocally(src, text);
  return { drawing: r.source ? drawingFromSource(r.source) : null, changes: r.changes, note: r.note };
}

/** Revision by the connected AI; a design made in 3D is changed there and drawn again. */
export async function reviseDrawingWithAI(src: DesignSource, text: string, signal?: AbortSignal, onDelta?: (chunk: string) => void): Promise<Generated2DCadDrawing> {
  if (src.type !== 'ai' || src.space === '2d') return generate2DCadWithAI(text, [], signal, onDelta, src);
  const solid = await generateSolidWithAI(text, [], signal, onDelta, { current: src });
  const drawing = solid.source && drawingFromSource(solid.source);
  if (!drawing) throw new Error('Revize edilen model çizilemedi. / The revised model could not be drawn.');
  return { ...drawing, aiSynthesized: true, providerLabel: solid.providerLabel };
}

const MAX_CANVAS_ENTITIES = 400;

/** The drawing on the canvas (e.g. an imported DXF) as something an AI can revise. */
export function sourceOfCanvas(entities: CadEntity[]): DesignSource | null {
  const list = entities.filter((e) => e.isVisible !== false).map((e) => {
    const g = e.geometry as any;
    return { layerId: e.layerId, ...g };
  });
  if (!list.length || list.length > MAX_CANVAS_ENTITIES) return null;
  const raw = JSON.stringify({ name: 'Canvas drawing', entities: list }, (_, v) => (typeof v === 'number' ? Number(v.toFixed(3)) : v));
  return { type: 'ai', space: '2d', prompt: '', raw, log: [] };
}

/**
 * Loads a synthesized 2D CAD drawing directly into AluCAD / cadStore and zooms to extents.
 */
export function addGenerated2DCadToStore(drawing: Generated2DCadDrawing) {
  const store = useCadStore.getState();
  if (drawing.layers?.length) {
    const have = new Set(store.layers.map((l) => l.id));
    const missing = drawing.layers.filter((l) => !have.has(l.id));
    if (missing.length) useCadStore.setState({ layers: [...store.layers, ...missing] });
  }
  if (drawing.entities && drawing.entities.length > 0) {
    useCadStore.getState().addEntities(drawing.entities);
    if (drawing.building && drawing.idPrefix) rememberArchSet(drawing.idPrefix, drawing.building, drawing.name);
    setTimeout(() => {
      useCadStore.getState().zoomExtents();
    }, 100);
    // write the drawing (and its building programme) to IndexedDB now, not after the debounce:
    // a reload right after drawing restores it
    void import('@/cad/persistence/autoSaveManager').then(({ autoSaveManager }) => {
      autoSaveManager.markCadTouched();
      autoSaveManager.triggerChange();
      return autoSaveManager.performAutoSave();
    }).catch(() => {});
  }
}

// ─── brief pipeline: intent → small JSON brief → deterministic geometry ─────────

export interface BriefExtraction {
  brief: DrawingBrief;
  /** true when the AI answer was used (merged with the text parser) */
  aiUsed: boolean;
  /** why the AI answer was not used, when it was asked */
  aiError?: string;
  providerLabel?: string;
}

/**
 * Extracts the drawing brief. With AI, the model only fills the small brief JSON (≈ 300
 * tokens, JSON mode on Ollama / OpenAI, one repair round); explicit numbers in the text
 * always win over the AI. Without AI, or when the AI answer is unusable, the Turkish /
 * English keyword parser gives the same brief.
 */
export async function extractDrawingBrief(
  prompt: string,
  opts: { useAI: boolean; signal?: AbortSignal; onDelta?: (chunk: string) => void } = { useAI: false },
): Promise<BriefExtraction> {
  const local = parseBriefFromText(prompt);
  if (!opts.useAI || !prompt.trim()) return { brief: local, aiUsed: false };
  const conn = getActiveConnection();
  const meta = PROVIDERS[conn.provider];
  const providerLabel = `${meta.name} · ${conn.model}`;
  if (meta.needsKey && !conn.apiKey) return { brief: local, aiUsed: false, aiError: `${meta.name}: no API key`, providerLabel };
  let messages: ChatMessage[] = [
    { role: 'system', content: BRIEF_SYSTEM_PROMPT },
    { role: 'user', content: prompt.trim().slice(0, 2000) },
  ];
  let lastIssue = '';
  for (let round = 0; round < 2; round++) {
    let raw = '';
    try {
      raw = await streamChat({
        provider: conn.provider, model: conn.model, apiKey: conn.apiKey, baseUrl: conn.baseUrl,
        temperature: 0, maxTokens: 700, jsonMode: true, signal: opts.signal, onDelta: opts.onDelta, messages,
      });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      return { brief: local, aiUsed: false, aiError: (e as Error)?.message || 'AI request failed or was cancelled', providerLabel };
    }
    try {
      const parsed = robustParseAiJson(raw);
      const issues = validateAiBrief(parsed);
      if (issues.length === 0) return { brief: briefFromAi(prompt, parsed), aiUsed: true, providerLabel };
      lastIssue = issues.join('; ');
    } catch (e) {
      lastIssue = (e as Error).message;
    }
    messages = [
      ...messages,
      { role: 'assistant', content: raw.slice(0, 4000) || '(empty)' },
      { role: 'user', content: `That answer is not usable (${lastIssue}). Return only the corrected JSON object.` },
    ];
  }
  return { brief: local, aiUsed: false, aiError: lastIssue, providerLabel };
}

const ROOF_NAMES: Record<RoofType, { tr: string; en: string }> = {
  flat: { tr: 'teras (düz) çatı', en: 'flat terrace roof' }, gable: { tr: 'beşik çatı', en: 'gable roof' }, hip: { tr: 'kırma çatı', en: 'hip roof' }, shed: { tr: 'tek eğimli çatı', en: 'mono-pitch roof' },
};

/** How a photo was turned into the programme (shown first in the assumptions list). */
function photoAssumptions(p: BuildingProgram): { tr: string; en: string }[] {
  const e = p.envelope;
  if (!e?.fromPhoto) return [];
  const out = [{ tr: 'Proje bir dış cephe fotoğrafından türetildi: kat sayısı, çatı, cephe genişliği ve pencere aksları fotoğraftan okunan / girilen değerlerdir; iç bölümler tipolojiye göre varsayılmıştır (rölöve değildir).', en: 'Project derived from an exterior photo: storeys, roof, facade width and window bays are the values read / entered; the interior is assumed from the typology (not a survey).' }];
  out.push({ tr: `Çatı: ${ROOF_NAMES[e.roof].tr}.`, en: `Roof: ${ROOF_NAMES[e.roof].en}.` });
  if (e.fit) out.push({
    tr: `Ön cephe ${e.fit.lengthM.toFixed(1)} m (fotoğraf: ${e.facadeWidthM} m), katta ${e.fit.windows} pencere (fotoğraf: ${e.bays}) — en yakın plan seçildi.`,
    en: `Front facade ${e.fit.lengthM.toFixed(1)} m (photo: ${e.facadeWidthM} m), ${e.fit.windows} windows per floor (photo: ${e.bays}) — closest plan chosen.`,
  });
  return out;
}

function photoWarnings(p: BuildingProgram): { tr: string; en: string }[] {
  const e = p.envelope;
  if (!e?.fromPhoto || !e.fit || !e.facadeWidthM || e.fit.widthOffM <= 0.2 * e.facadeWidthM) return [];
  return [{
    tr: `Fotoğraftaki cephe genişliği (${e.facadeWidthM} m) bu tipolojinin plan modülleriyle yakalanamadı; çizilen ön cephe ${e.fit.lengthM.toFixed(1)} m.`,
    en: `The photo's facade width (${e.facadeWidthM} m) could not be matched with this typology's plan modules; the drawn front is ${e.fit.lengthM.toFixed(1)} m.`,
  }];
}

/** Deterministic geometry for a brief (floor plan or part drawing). */
export function generateDrawingFromBrief(brief: DrawingBrief, opts: { lang?: 'tr' | 'en'; idPrefix?: string } = {}): Generated2DCadDrawing {
  const lang = opts.lang ?? 'tr';
  const idPrefix = opts.idPrefix ?? `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  if (brief.kind === 'building' && brief.building) {
    const estIn = brief.building.estate;
    // estate: one block type, placed as often as the zones and TAKS / KAKS allow (estate.ts)
    const bm = estIn ? estateBlockType(brief.building) : generateBuilding(brief.building);
    const est = estIn ? planEstate(brief.building, estIn, bm) : undefined;
    const set = est && estIn ? drawEstateSet(bm, est, estIn.zones, { lang, idPrefix }) : drawBuildingSet(bm, { lang, idPrefix });
    // in an estate the type block has no single-building site: drop its "no site defined" note,
    // placement and TAKS / KAKS are checked per estate by estateChecks
    const allChecks = est ? [...bm.checks.filter((c) => c.id !== 'site'), ...estateChecks(est)] : bm.checks;
    const estTr = est ? ` Site: ${est.blocks.length} blok, arsa ${est.parcelM2.toFixed(0)} m², TAKS ${est.taks.toFixed(2)} / ${est.taksMax.toFixed(2)}, KAKS ${est.kaks.toFixed(2)} / ${est.kaksMax.toFixed(2)}, bloklar arası ≥ ${(est.spacingMm / 1000).toFixed(2)} m; ${estIn!.zones.length} bölge.` : '';
    const estEn = est ? ` Estate: ${est.blocks.length} blocks, parcel ${est.parcelM2.toFixed(0)} m², TAKS ${est.taks.toFixed(2)} / ${est.taksMax.toFixed(2)}, KAKS ${est.kaks.toFixed(2)} / ${est.kaksMax.toFixed(2)}, blocks ≥ ${(est.spacingMm / 1000).toFixed(2)} m apart; ${estIn!.zones.length} zones.` : '';
    const p = bm.program;
    const typ = TYPOLOGY_NAMES[p.typology ?? 'residential'];
    const sheetList = set.sheets.map((s) => s.title).join(', ');
    const failed = allChecks.filter((c) => c.status === 'fail');
    const progTr = programLines(p, true).join('; ');
    const progEn = programLines(p, false).join('; ');
    // the programme was fitted to the parcel (siteFit.ts): the title must say what is drawn
    const fitted = !est && (p.unitsPerFloor !== brief.building.unitsPerFloor || p.unitAreaM2 !== brief.building.unitAreaM2);
    const name = fitted
      ? (lang === 'tr'
        ? `${p.floors} Katlı Konut — Kat Başına ${p.unitsPerFloor} Daire × ${p.unitAreaM2} m² (arsaya uyarlandı)`
        : `${p.floors}-Storey Housing — ${p.unitsPerFloor} Flat(s) × ${p.unitAreaM2} m² per Floor (fitted to the site)`)
      : brief.title;
    return {
      name,
      entities: set.entities,
      layers: [...archLayers(), ...sheetLayers(), ...(est ? zoneLayers() : [])],
      standards: bm.standards.map((s) => s.split(' — ')[0]),
      explanation: {
        tr: `${p.floors} katlı ${typ.tr.toLocaleLowerCase('tr')} yapısı (${p.basements} bodrum). ${progTr}. Paftalar: ${sheetList}. Duvarlar (dış / iç / betonarme), kolonlar, akslar, kapı-pencere kodları, ölçüler ve tablolar düzenlenebilir CAD nesneleridir.${estTr}`,
        en: `${p.floors}-storey ${typ.en.toLowerCase()} building (${p.basements} basement(s)). ${progEn}. Sheets: ${sheetList}. Walls (ext / int / RC), columns, grid, door / window codes, dimensions and schedules are editable CAD objects.${estEn}`,
      },
      features: [
        typ.tr, `${p.floors} kat`, ...(p.basements ? [`${p.basements} bodrum`] : []),
        ...(p.typology === 'residential' || p.typology === 'mixed' ? [`${p.unitsPerFloor} daire/kat`, `${p.unitAreaM2} m²`, `${p.bedrooms}+1`] : []),
        ...(p.lifts ? [`${p.lifts} asansör`] : []), ...(p.fireStairs ? [`${Math.min(2, p.fireStairs)} yangın merd.`] : []),
        ...(est ? [`${est.blocks.length} blok`, `TAKS ${est.taks.toFixed(2)}`, `KAKS ${est.kaks.toFixed(2)}`] : []),
        `${set.sheets.length} pafta`,
      ],
      assumptions: [...photoAssumptions(p), ...bm.assumptions],
      warnings: [...photoWarnings(p), ...failed.map((c) => ({ tr: `${c.title.tr}: ${c.detail.tr}`, en: `${c.title.en}: ${c.detail.en}` })), ...bm.warnings],
      checks: allChecks,
      sheets: set.sheets,
      metadata: { methodologyType: 'heuristic', standardReference: bm.metadata.standardReference, calculationHash: bm.metadata.calculationHash },
      building: brief.building,
      idPrefix,
    };
  }
  const part = generatePartDrawing(brief.part ?? { type: 'other', dims: {} }, idPrefix);
  return {
    name: part.name,
    entities: part.entities,
    standards: part.standards,
    explanation: part.explanation,
    features: part.features,
    assumptions: part.assumptions,
    metadata: { methodologyType: 'normative', standardReference: part.standards.join('; ') },
  };
}

// ─── image / PDF → CAD tracing ───────────────────────────────────────────────

/** Vision prompt: labels and dimension texts only (the geometry is traced, not guessed). */
export const TRACE_LABEL_PROMPT = `Read the text in this technical drawing. Return ONLY JSON:
{"labels":[{"text":"KITCHEN 15 m²","x":0.42,"y":0.18}],"overallWidth":{"text":"27.8 m","mm":27800}|null}
x and y are the label centre as fractions of the image width and height (0…1, y from the top).
"overallWidth" is the overall horizontal dimension of the drawing if one is written. At most 40 labels.`;

export interface TraceDrawingOptions {
  scale: TraceScale;
  labels?: TraceLabel[];
  name?: string;
}

export function traceResultToDrawing(trace: TraceResult, opts: TraceDrawingOptions): Generated2DCadDrawing {
  const idPrefix = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const entities = traceToEntities(trace, opts.scale, opts.labels ?? [], idPrefix);
  const assumptions: { tr: string; en: string }[] = [];
  if (opts.scale.mode === 'none') assumptions.push({ tr: 'Ölçek verilmedi: 1 piksel = 1 mm alındı.', en: 'No scale given: 1 px = 1 mm.' });
  if (Math.abs(trace.skewDeg) >= 0.1) assumptions.push({ tr: `Görüntü ${trace.skewDeg.toFixed(2)}° eğikti, düzeltildi.`, en: `The image was skewed by ${trace.skewDeg.toFixed(2)}° and was straightened.` });
  const nl = trace.lines.length, na = trace.arcs.length, nc = trace.circles.length;
  return {
    name: opts.name ?? 'İzlenen Çizim / Traced drawing',
    entities,
    layers: TRACE_LAYERS,
    standards: ['ISO 128'],
    explanation: {
      tr: `Görüntüden ${nl} çizgi, ${na} yay ve ${nc} daire izlendi (Otsu eşikleme, eğiklik düzeltme, ortogonal çizgi ve duvar yüzü çıkarımı, çember uydurma).${opts.labels?.length ? ` ${opts.labels.length} etiket eklendi.` : ''}`,
      en: `Traced ${nl} lines, ${na} arcs and ${nc} circles from the image (Otsu threshold, deskew, orthogonal line and wall-face extraction, circle fitting).${opts.labels?.length ? ` ${opts.labels.length} labels added.` : ''}`,
    },
    features: [`${nl} çizgi`, `${na} yay`, `${nc} daire`, ...(trace.skewDeg ? [`eğiklik ${trace.skewDeg}°`] : [])],
    assumptions,
    metadata: { methodologyType: 'scientific', standardReference: 'Otsu (1979) threshold; projection-profile deskew; Kåsa (1976) circle fit' },
  };
}

/**
 * Vector PDF segments (mm on paper) → drawing. `factor` scales paper mm to real mm
 * (100 for a 1:100 sheet); 'overallWidth' fits the segments' extent to a known width.
 */
export function pdfSegmentsToDrawing(res: PdfVectorResult, scale: { mode: 'factor'; factor: number } | { mode: 'overallWidth'; mm: number }, name = 'PDF vektör çizimi'): Generated2DCadDrawing {
  let x0 = Infinity, x1 = -Infinity;
  for (const s of res.segments) { x0 = Math.min(x0, s.x1, s.x2); x1 = Math.max(x1, s.x1, s.x2); }
  const k = scale.mode === 'factor' ? (scale.factor > 0 ? scale.factor : 1) : x1 > x0 && scale.mm > 0 ? scale.mm / (x1 - x0) : 1;
  const layer = TRACE_LAYERS[0];
  const idPrefix = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const r = (v: number) => Math.round(v * k * 100) / 100;
  const entities: CadEntity[] = res.segments.map((s, i) => ({
    id: `${idPrefix}-${i + 1}`, layerId: layer.id, color: layer.color, isVisible: true, isSelected: false,
    geometry: { type: 'LINE', start: { x: r(s.x1), y: r(s.y1) }, end: { x: r(s.x2), y: r(s.y2) } },
  }));
  return {
    name, entities, layers: TRACE_LAYERS, standards: ['ISO 32000-1 (PDF path operators)', 'ISO 128'],
    explanation: { tr: `PDF sayfasındaki ${entities.length} vektör yol parçası doğrudan CAD çizgisine dönüştürüldü (ölçek ×${k.toFixed(3)}).`, en: `${entities.length} vector path segments of the PDF page converted to CAD lines (scale ×${k.toFixed(3)}).` },
    features: [`${entities.length} çizgi`, 'Vektör PDF'],
    assumptions: [],
    metadata: { methodologyType: 'normative', standardReference: 'ISO 32000-1 §8.5 path construction operators' },
  };
}

/** Traces RGBA pixels (already decoded); kept separate so tests and workers can call it. */
export function traceRgba(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): TraceResult {
  return traceImage(rgba, width, height);
}

/** Asks the vision model for labels / overall dimension; never throws (labels are optional). */
export async function readDrawingLabels(att: AIFileAttachment, signal?: AbortSignal): Promise<{ labels: TraceLabel[]; overallWidthMm?: number; error?: string }> {
  try {
    const conn = getActiveConnection();
    const raw = await streamChat({
      provider: conn.provider, model: conn.model, apiKey: conn.apiKey, baseUrl: conn.baseUrl,
      temperature: 0, maxTokens: 1500, jsonMode: true, signal,
      messages: [{ role: 'user', content: TRACE_LABEL_PROMPT, attachments: [att] }],
    });
    const v = robustParseAiJson(raw);
    const labels: TraceLabel[] = (Array.isArray(v?.labels) ? v.labels : [])
      .map((l: any) => ({ text: String(l?.text ?? ''), fx: Number(l?.x), fy: Number(l?.y) }))
      .filter((l: TraceLabel) => l.text && l.fx >= 0 && l.fx <= 1 && l.fy >= 0 && l.fy <= 1)
      .slice(0, 40);
    const mm = Number(v?.overallWidth?.mm);
    return { labels, overallWidthMm: Number.isFinite(mm) && mm > 0 ? mm : undefined };
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    return { labels: [], error: (e as Error).message };
  }
}

/**
 * Exterior photo → typed reading (vision model). The model only fills PhotoReading; the
 * project is then generated deterministically (archPlan/photo.ts photoToBrief). `chat` can be
 * injected for tests; by default the active connection is used.
 */
export async function readBuildingPhoto(
  att: AIFileAttachment,
  signal?: AbortSignal,
  chat: (messages: ChatMessage[], signal?: AbortSignal) => Promise<string> = (messages, s) => {
    const conn = getActiveConnection();
    return streamChat({ provider: conn.provider, model: conn.model, apiKey: conn.apiKey, baseUrl: conn.baseUrl, temperature: 0, maxTokens: 900, jsonMode: true, signal: s, messages });
  },
): Promise<{ reading?: PhotoReading; error?: string }> {
  try {
    const raw = await chat([{ role: 'user', content: PHOTO_PROMPT, attachments: [att] }], signal);
    return { reading: parsePhotoReading(robustParseAiJson(raw)) };
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    return { error: (e as Error).message };
  }
}
