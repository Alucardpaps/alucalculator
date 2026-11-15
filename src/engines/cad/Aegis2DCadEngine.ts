/**
 * ⚡ ALUCAD OS — AEGIS GENERATIVE 2D CAD DRAFTING ENGINE
 * 
 * Translates natural language prompts, part photos/sketches, and 2D technical drawings
 * directly into mathematically exact 2D CAD entities (Lines, Arcs, Circles, Rectangles,
 * Polylines, Dimensions, Centerlines, Hatches, and Annotations) conforming to ISO 128 / DIN 2768.
 */

import { CadEntity, Point } from '@/cad/kernel/types';
import { useCadStore } from '@/cad/store/cadStore';
import {
  PROVIDERS,
  streamChat,
  type AIFileAttachment,
  type ChatMessage,
} from '@/lib/ai/providers';
import { getActiveConnection } from '@/lib/ai/aiSettingsStore';
import { robustParseAiJson, type AiJsonParseError } from './AegisGenerativeEngine';

export interface Generated2DCadDrawing {
  name: string;
  entities: CadEntity[];
  standards: string[];
  explanation: {
    tr: string;
    en: string;
  };
  features: string[];
  aiSynthesized?: boolean;
  providerLabel?: string;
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
   - 4x Bolt holes: center (0, 62.5), (0, -62.5), (62.5, 0), (-62.5, 0), radius 9 (Ø18mm for M16).
   - Centerline cross: (-95, 0) to (95, 0) and (0, -95) to (0, 95).
   - Linear and radial dimensions.

2. L-Bracket 80x80x50mm with Fastener Holes:
   - Outer contour polyline: (0,0) -> (80,0) -> (80,10) -> (10,10) -> (10,80) -> (0,80) -> (0,0).
   - Mounting holes and centerlines.
   - Overall height (80mm) and base width (80mm) dimensions.

Return ONLY valid JSON.`;

/**
 * Deterministic local fallback generator for 2D CAD drawing prompts when no AI API is connected.
 */
export function generate2DCadFromPrompt(prompt: string): Generated2DCadDrawing {
  const lower = prompt.toLowerCase();
  const entities: CadEntity[] = [];
  const uid = (prefix: string) => `cad-2d-${prefix}-${Math.random().toString(36).slice(2, 7)}`;

  if (lower.includes('flanş') || lower.includes('flange') || lower.includes('boru')) {
    // DN50 PN16 Pipe Flange (Ø165mm OD, Ø60.3mm ID, 4x Ø18mm holes on PCD 125)
    // 1. Outer circle
    entities.push({
      id: uid('outer'),
      layerId: '0',
      color: '#00e5ff',
      geometry: { type: 'CIRCLE', center: { x: 0, y: 0 }, radius: 82.5 },
      isVisible: true,
      isSelected: false,
    });
    // 2. Bore circle
    entities.push({
      id: uid('bore'),
      layerId: '0',
      color: '#00e5ff',
      geometry: { type: 'CIRCLE', center: { x: 0, y: 0 }, radius: 30.15 },
      isVisible: true,
      isSelected: false,
    });
    // 3. PCD Center Circle
    entities.push({
      id: uid('pcd'),
      layerId: 'CENTER',
      color: '#ef4444',
      geometry: { type: 'CIRCLE', center: { x: 0, y: 0 }, radius: 62.5 },
      isVisible: true,
      isSelected: false,
    });
    // 4. Centerline cross
    entities.push(
      {
        id: uid('cl-x'),
        layerId: 'CENTER',
        color: '#ef4444',
        geometry: { type: 'LINE', start: { x: -95, y: 0 }, end: { x: 95, y: 0 } },
        isVisible: true,
        isSelected: false,
      },
      {
        id: uid('cl-y'),
        layerId: 'CENTER',
        color: '#ef4444',
        geometry: { type: 'LINE', start: { x: 0, y: -95 }, end: { x: 0, y: 95 } },
        isVisible: true,
        isSelected: false,
      }
    );
    // 5. 4x M16 Bolt holes (Ø18mm)
    const holeOffsets = [
      { x: 0, y: 62.5 },
      { x: 0, y: -62.5 },
      { x: 62.5, y: 0 },
      { x: -62.5, y: 0 },
    ];
    holeOffsets.forEach((pos, i) => {
      entities.push({
        id: uid(`hole-${i}`),
        layerId: '0',
        color: '#00e5ff',
        geometry: { type: 'CIRCLE', center: pos, radius: 9 },
        isVisible: true,
        isSelected: false,
      });
    });

    // 6. Dimension
    entities.push({
      id: uid('dim-od'),
      layerId: 'DIMENSIONS',
      color: '#f59e0b',
      geometry: {
        type: 'DIMENSION',
        start: { x: -82.5, y: 0 },
        end: { x: 82.5, y: 0 },
        textPoint: { x: 0, y: 105 },
        value: 165,
        text: 'Ø165 (EN 1092-1 / ISO 7005)',
      },
      isVisible: true,
      isSelected: false,
    });

    return {
      name: 'DN50 PN16 Flanş 2B İmalat Resmi (ISO 7005)',
      entities,
      standards: ['EN 1092-1', 'ISO 7005-1', 'ISO 128'],
      explanation: {
        tr: 'DN50 PN16 standart boru flanşı: Ø165mm dış çap, Ø60.3mm iç boru deliği, PCD 125mm üzerinde 4 adet Ø18mm cıvata deliği ve merkezleme eksen çizgileri çizildi.',
        en: 'DN50 PN16 standard pipe flange: Ø165mm outer diameter, Ø60.3mm bore, 4x Ø18mm holes on 125mm PCD, and centerlines.',
      },
      features: ['ISO 7005 Standart Flanş', 'PCD 125mm 4x M16 Delik', 'Merkez Eksen Çizgileri', '2B Teknik Resim'],
    };
  }

  if (lower.includes('braket') || lower.includes('bracket') || lower.includes('köşebent')) {
    // 80x80x8mm L-Bracket section with holes
    const w = 80;
    const h = 80;
    const t = 10;
    const polyVertices: Point[] = [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: t },
      { x: t, y: t },
      { x: t, y: h },
      { x: 0, y: h },
    ];

    entities.push({
      id: uid('l-profile'),
      layerId: '0',
      color: '#00e5ff',
      geometry: { type: 'POLYLINE', vertices: polyVertices, closed: true },
      isVisible: true,
      isSelected: false,
    });

    // Holes
    entities.push(
      {
        id: uid('h1'),
        layerId: '0',
        color: '#00e5ff',
        geometry: { type: 'CIRCLE', center: { x: w * 0.6, y: t / 2 }, radius: 4.5 }, // M8
        isVisible: true,
        isSelected: false,
      },
      {
        id: uid('h2'),
        layerId: '0',
        color: '#00e5ff',
        geometry: { type: 'CIRCLE', center: { x: t / 2, y: h * 0.6 }, radius: 4.5 },
        isVisible: true,
        isSelected: false,
      }
    );

    // Dimensions
    entities.push(
      {
        id: uid('dim-w'),
        layerId: 'DIMENSIONS',
        color: '#f59e0b',
        geometry: { type: 'DIMENSION', start: { x: 0, y: -5 }, end: { x: w, y: -5 }, textPoint: { x: w / 2, y: -20 }, value: w, text: `${w} mm` },
        isVisible: true,
        isSelected: false,
      },
      {
        id: uid('dim-h'),
        layerId: 'DIMENSIONS',
        color: '#f59e0b',
        geometry: { type: 'DIMENSION', start: { x: -5, y: 0 }, end: { x: -5, y: h }, textPoint: { x: -25, y: h / 2 }, value: h, text: `${h} mm` },
        isVisible: true,
        isSelected: false,
      }
    );

    return {
      name: `L-Braket Montaj Ayağı 2B Kesit Resmi (${w}x${h}x${t}mm)`,
      entities,
      standards: ['DIN 1028', 'ISO 128'],
      explanation: {
        tr: `${w}x${h}mm dış ölçülerinde ve ${t}mm et kalınlığında, M8 bağlantı delikli L-braket 2B profili ve ölçülendirmesi oluşturuldu.`,
        en: `L-bracket 2D profile section with ${w}x${h}mm dimensions, ${t}mm wall thickness, and M8 mounting holes.`,
      },
      features: ['DIN 1028 L-Profil Kesiti', 'M8 Bağlantı Delikleri', 'Hassas 2B Ölçülendirme'],
    };
  }

  // Default: Precision Rectangular Fixture Baseplate 120x80mm with 4x M8 holes
  const bw = 120;
  const bh = 80;
  entities.push({
    id: uid('base-rect'),
    layerId: '0',
    color: '#00e5ff',
    geometry: { type: 'RECTANGLE', center: { x: 0, y: 0 }, width: bw, height: bh },
    isVisible: true,
    isSelected: false,
  });

  // 4 corner holes
  const hx = bw / 2 - 15;
  const hy = bh / 2 - 15;
  [
    { x: -hx, y: -hy },
    { x: hx, y: -hy },
    { x: hx, y: hy },
    { x: -hx, y: hy },
  ].forEach((pos, idx) => {
    entities.push({
      id: uid(`h-${idx}`),
      layerId: '0',
      color: '#00e5ff',
      geometry: { type: 'CIRCLE', center: pos, radius: 4.5 }, // M8 clearance hole
      isVisible: true,
      isSelected: false,
    });
  });

  // Centerlines
  entities.push(
    {
      id: uid('cl-x'),
      layerId: 'CENTER',
      color: '#ef4444',
      geometry: { type: 'LINE', start: { x: -bw / 2 - 10, y: 0 }, end: { x: bw / 2 + 10, y: 0 } },
      isVisible: true,
      isSelected: false,
    },
    {
      id: uid('cl-y'),
      layerId: 'CENTER',
      color: '#ef4444',
      geometry: { type: 'LINE', start: { x: 0, y: -bh / 2 - 10 }, end: { x: 0, y: bh / 2 + 10 } },
      isVisible: true,
      isSelected: false,
    }
  );

  // Dimensions
  entities.push(
    {
      id: uid('dim-w'),
      layerId: 'DIMENSIONS',
      color: '#f59e0b',
      geometry: { type: 'DIMENSION', start: { x: -bw / 2, y: bh / 2 + 5 }, end: { x: bw / 2, y: bh / 2 + 5 }, textPoint: { x: 0, y: bh / 2 + 20 }, value: bw, text: `${bw} mm` },
      isVisible: true,
      isSelected: false,
    },
    {
      id: uid('dim-h'),
      layerId: 'DIMENSIONS',
      color: '#f59e0b',
      geometry: { type: 'DIMENSION', start: { x: bw / 2 + 5, y: -bh / 2 }, end: { x: bw / 2 + 5, y: bh / 2 }, textPoint: { x: bw / 2 + 25, y: 0 }, value: bh, text: `${bh} mm` },
      isVisible: true,
      isSelected: false,
    }
  );

  return {
    name: `CNC İmalat Plakası 2B Resmi (${bw}x${bh}mm)`,
    entities,
    standards: ['ISO 128', 'ISO 2768-mK'],
    explanation: {
      tr: `${bw}x${bh}mm dış ebatlarında, 4 köşesinde M8 cıvata delikleri ve merkezleme eksenleri bulunan 2B talaşlı imalat teknik resmi çizildi.`,
      en: `Precision 2D technical drawing of ${bw}x${bh}mm machining plate with 4x M8 mounting holes, centerlines, and linear dimensions.`,
    },
    features: ['CNC Freze 2B Çizimi', '4x M8 Delik Deseni', 'Merkez Eksen Çizgileri', 'Tam Ölçülendirme'],
  };
}

/**
 * Synthesizes a 2D CAD technical drawing using the connected AI provider API.
 */
export async function generate2DCadWithAI(
  prompt: string,
  attachments: AIFileAttachment[] = [],
  signal?: AbortSignal,
  onDelta?: (chunk: string) => void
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

  let messages: ChatMessage[] = [
    { role: 'system', content: MASTER_2D_CAD_TRAINING_PROMPT },
    { role: 'user', content: userMessageContent, attachments: attachments.length > 0 ? attachments : undefined },
  ];
  let parsed: any = null;
  let issues: string[] = [];
  let truncated = false;
  for (let round = 0; round < 2; round++) {
    let stopReason: string | undefined;
    const rawText = await streamChat({
      provider: conn.provider,
      model: conn.model,
      apiKey: conn.apiKey,
      baseUrl: conn.baseUrl,
      temperature: 0.15,
      maxTokens: 8000,
      signal,
      onDelta,
      onStop: (r) => {
        stopReason = r;
      },
      messages,
    });
    try {
      const candidate = robustParseAiJson(rawText);
      issues = validate2DEntities(candidate);
      truncated = false;
      if (issues.length === 0) {
        parsed = candidate;
        break;
      }
    } catch (e) {
      truncated = (e as AiJsonParseError).truncated === true || stopReason === 'length' || stopReason === 'max_tokens' || stopReason === 'MAX_TOKENS';
      issues = [(e as Error).message];
    }
    messages = [
      ...messages,
      { role: 'assistant', content: rawText.slice(0, 16000) || '(empty)' },
      {
        role: 'user',
        content: truncated
          ? 'Your previous answer was cut off before the JSON was complete. Return the complete JSON again with fewer entities and short texts.'
          : `Your previous answer cannot be drawn. Fix these problems and return the full corrected JSON only:\n${issues.map((i) => `- ${i}`).join('\n')}`,
      },
    ];
  }
  if (!parsed) throw new Ai2DGenerationError(issues, truncated);

  const rawEntities = Array.isArray(parsed.entities) ? parsed.entities : [];
  const entities: CadEntity[] = rawEntities.map((e: any, idx: number) => {
    const geom = e.geometry || e;
    const geomType = String(geom.type || 'LINE').toUpperCase();

    return {
      id: String(e.id || `ai-ent-${Date.now().toString(36)}-${idx}`),
      layerId: String(e.layerId || '0'),
      color: String(e.color || (geomType === 'DIMENSION' ? '#f59e0b' : geomType === 'CENTER' ? '#ef4444' : '#00e5ff')),
      geometry: geom,
      isVisible: true,
      isSelected: false,
    };
  });

  return {
    name: String(parsed.name || `AI 2B CAD Çizimi (${entities.length} Varlık)`),
    entities,
    standards: Array.isArray(parsed.standards) ? parsed.standards.map(String) : [],
    explanation: {
      tr: String(parsed.explanation?.tr || `${providerMeta.name} (${conn.model}) ile ${entities.length} adet 2B CAD çizim varlığı üretildi.`),
      en: String(parsed.explanation?.en || `2D CAD technical drawing synthesized with ${entities.length} entities via ${providerMeta.name}.`),
    },
    features: Array.isArray(parsed.features) ? parsed.features.map(String) : [],
    aiSynthesized: true,
    providerLabel: `${providerMeta.name} · ${conn.model}`,
  };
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
