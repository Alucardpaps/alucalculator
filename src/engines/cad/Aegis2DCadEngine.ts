/**
 * ⚡ ALUCAD OS — AEGIS GENERATIVE 2D CAD DRAFTING ENGINE
 * 
 * Translates natural language prompts, part photos/sketches, and 2D technical drawings
 * directly into mathematically exact 2D CAD entities (Lines, Arcs, Circles, Rectangles,
 * Polylines, Dimensions, Centerlines, Hatches, and Annotations) conforming to ISO 128 / DIN 2768.
 */

import { CadEntity } from '@/cad/kernel/types';
import { useCadStore } from '@/cad/store/cadStore';
import {
  PROVIDERS,
  streamChat,
  type AIFileAttachment,
  type ChatMessage,
} from '@/lib/ai/providers';
import { getActiveConnection } from '@/lib/ai/aiSettingsStore';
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
}

export const MASTER_2D_CAD_TRAINING_PROMPT = `You are AeGiS 2D CAD Drafter inside AluCAD OS (alucalculator.com).
You specialize in converting natural language prompts, sketches, and engineering drawings into mathematically exact 2D CAD drawings (ISO 128 / ISO 2768 / DIN standards).

2D CAD COORDINATE SYSTEM:
- Units: MILLIMETERS (mm), drawn 1:1. Angles: always DEGREES, counter-clockwise from +X.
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
   { "type": "ARC", "center": { "x": number, "y": number }, "radius": number, "startAngle": number, "endAngle": number }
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
 * Deterministic local generator for 2D CAD drawing prompts when no AI API is connected.
 */
export function generate2DCadFromPrompt(prompt: string): Generated2DCadDrawing {
  return generateLocal2D(prompt);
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
      return { raw, parsed, entities: clean.entities, issues: [...clean.issues, ...checkRequestedDrawing(asked, clean.entities)], drawing: null };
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
  // Local generator instead of an empty canvas; not labelled as an AI result.
  if (!best || best.entities.length === 0) {
    if (current) throw new Error('AI cevabı okunamadı; mevcut çizim değişmedi. / The AI answer could not be read; the drawing is unchanged.');
    const local = generate2DCadFromPrompt(prompt);
    return {
      ...local,
      aiSynthesized: false,
      explanation: {
        tr: `AI cevabı okunamadı, yerel üretici kullanıldı. ${local.explanation.tr}`,
        en: `The AI answer could not be read; the local generator was used. ${local.explanation.en}`,
      },
    };
  }
  const reviewIssues = best.issues.length ? best.issues : undefined;
  if (best.drawing) return { ...best.drawing, ...label, reviewIssues, source: best.drawing.source && { ...best.drawing.source, id: current?.id } };
  const { parsed, entities, raw } = best;

  return {
    name: String(parsed.name || `AI 2B CAD Çizimi (${entities.length} Varlık)`),
    entities,
    standards: Array.isArray(parsed.standards) && parsed.standards.length > 0 ? parsed.standards.map(String) : ['ISO 128', 'ISO 2768-mK'],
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
  const solid = await generateSolidWithAI(text, [], signal, onDelta, src);
  const drawing = solid.source && drawingFromSource(solid.source);
  if (!drawing) throw new Error('Revize edilen model çizilemedi. / The revised model could not be drawn.');
  return { ...drawing, aiSynthesized: true, providerLabel: solid.providerLabel };
}

const MAX_CANVAS_ENTITIES = 400;

/** The drawing on the canvas (e.g. an imported DXF) as something an AI can revise. */
export function sourceOfCanvas(entities: CadEntity[]): DesignSource | null {
  const deg = (a: number) => Number(((a * 180) / Math.PI).toFixed(3));
  const list = entities.filter((e) => e.isVisible !== false).map((e) => {
    const g = e.geometry as any;
    return { layerId: e.layerId, ...(g.type === 'ARC' ? { ...g, startAngle: deg(g.startAngle), endAngle: deg(g.endAngle) } : g) };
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
  if (drawing.entities && drawing.entities.length > 0) {
    store.addEntities(drawing.entities);
    setTimeout(() => {
      store.zoomExtents();
    }, 100);
  }
}
