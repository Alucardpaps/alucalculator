/**
 * AI design guide — content for the "AI CAD Training & System Guide" modal.
 *
 * Two kinds of text live here:
 *  - Human-facing prose is created with `T(en, tr)`; the modal renders it through `t12`, so every
 *    string needs a row in src/locales/t12table.json (src/tests/aiTrainingGuide.test.ts checks this).
 *  - Schema / prompt text meant to be pasted into an AI stays English (field tables, JSON examples).
 *
 * Everything documented here was checked against the code that consumes it:
 *  - 2D: `generate2DCadWithAI` in src/engines/cad/Aegis2DCadEngine.ts + CadEntity types in src/cad/kernel/types.ts
 *  - Flow: NODE_REGISTRY (src/flow/nodes/Registry.ts) + ExecutionEngine port checks (src/flow/core/ports.ts)
 *  - 3D: `generateSolidWithAI` in src/engines/cad/AegisGenerativeEngine.ts
 * The examples are executed in src/tests/aiTrainingGuide.test.ts (Flow graphs are run through the real engine).
 * This file only reads the 3D prompt constants; it never changes them.
 */

import {
  MASTER_AI_CAD_TRAINING_PROMPT,
  CAD_COORDINATE_AXIOMS,
  IMAGE_VISUAL_DECOMPOSITION_PROTOCOL,
  FEW_SHOT_CAD_TRAINING_EXAMPLES,
} from '@/engines/cad/training/AegisCadTrainingKnowledge';
import { MASTER_2D_CAD_TRAINING_PROMPT } from '@/engines/cad/Aegis2DCadEngine';
import { MASTER_FLOW_AI_TRAINING_PROMPT } from '@/flow/engine/AegisFlowEngine';

export type GuideTabId = '3d' | '2d' | 'flow' | 'axioms' | 'examples';

export interface GuideText {
  en: string;
  tr: string;
}

/** Every human string, so the test can check the 12-language table covers all of them. */
export const GUIDE_STRINGS: GuideText[] = [];
export const T = (en: string, tr: string): GuideText => {
  const s = { en, tr };
  GUIDE_STRINGS.push(s);
  return s;
};

export interface FieldRow {
  field: string;
  type: string;
  meaning: string;
}
export interface MistakeRow {
  wrong: string;
  right: string;
  why: GuideText;
}
export interface GuideExample {
  title: GuideText;
  /** 1 = simple, 2 = medium, 3 = complex */
  level: 1 | 2 | 3;
  prompt: string;
  output: unknown;
}
export interface TabGuide {
  purpose: GuideText;
  fields: FieldRow[];
  conventions: GuideText[];
  limits: GuideText[];
  mistakes: MistakeRow[];
  examples: GuideExample[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared human sections (top of the modal)
// ─────────────────────────────────────────────────────────────────────────────

export const UI = {
  threeSteps: T('How to use AI design in 3 steps', 'AI ile tasarım 3 adımda'),
  step1Title: T('1. Connect an AI', '1. Bir AI bağlayın'),
  step1Body: T(
    'Open AI Connect and pick a provider (Puter is free). Without a connection only the built-in presets work.',
    'AI Bağlantısı sayfasını açıp bir sağlayıcı seçin (Puter ücretsizdir). Bağlantı yoksa yalnızca yerleşik şablonlar çalışır.',
  ),
  step2Title: T('2. Describe the part', '2. Parçayı tarif edin'),
  step2Body: T(
    'Type the part in the AI box, or upload an image / PDF drawing. Give dimensions, material and hole patterns.',
    'Parçayı AI kutusuna yazın veya görsel / PDF teknik resim yükleyin. Ölçüleri, malzemeyi ve delik düzenini verin.',
  ),
  step3Title: T('3. Check and refine', '3. Kontrol edin ve iyileştirin'),
  step3Body: T(
    'Check the dimensions in the part editor, then refine with a follow-up prompt. AI output is a starting point, not a certified design.',
    'Ölçüleri parça editöründe kontrol edin, sonra yeni bir prompt ile iyileştirin. AI çıktısı bir başlangıç noktasıdır, onaylı bir tasarım değildir.',
  ),
  goodPrompt: T('How to write a good prompt', 'İyi bir prompt nasıl yazılır'),
  check1: T(
    'Give every dimension with a unit (mm): "Ø160 x 20 plate", not "a big plate".',
    'Her ölçüyü birimiyle verin (mm): "Ø160 x 20 plaka", "büyük bir plaka" değil.',
  ),
  check2: T(
    'Name the material: "Al 6061-T6", "S235", "4140 steel".',
    'Malzemeyi söyleyin: "Al 6061-T6", "S235", "4140 çelik".',
  ),
  check3: T(
    'Say where the datum is: "sits on the floor (Y=0)", "bore centred on the origin".',
    'Referansı belirtin: "zemine oturur (Y=0)", "delik orijinde ortalı".',
  ),
  check4: T(
    'Describe hole patterns exactly: count, size and pitch circle or spacing, e.g. "4x M8 on a Ø100 pitch circle".',
    'Delik düzenini tam tarif edin: adet, ölçü ve delik dairesi veya aralık, ör. "Ø100 delik dairesinde 4x M8".',
  ),
  check5: T(
    'One part (or one clearly named assembly) per prompt. Split big machines into steps.',
    'Her prompt için tek parça (veya net adlandırılmış tek montaj). Büyük makineleri adımlara bölün.',
  ),
  check6: T(
    'Avoid vague words, brand names without dimensions, and organic free-form shapes.',
    'Belirsiz kelimelerden, ölçüsüz marka adlarından ve organik serbest formlardan kaçının.',
  ),
  whatFor: T('What it is for', 'Ne işe yarar'),
  outputFormat: T('Output format (every field)', 'Çıktı biçimi (tüm alanlar)'),
  fieldCol: T('Field', 'Alan'),
  typeCol: T('Type', 'Tür'),
  meaningCol: T('Meaning', 'Anlamı'),
  conventions: T('Units and conventions', 'Birimler ve kurallar'),
  limits: T('Limits', 'Sınırlar'),
  mistakes: T('Common mistakes', 'Sık yapılan hatalar'),
  wrong: T('Wrong', 'Yanlış'),
  right: T('Right', 'Doğru'),
  examples: T('Worked examples', 'Çözümlü örnekler'),
  promptLabel: T('Prompt', 'Prompt'),
  expectedOutput: T('Expected output', 'Beklenen çıktı'),
  levelSimple: T('simple', 'basit'),
  levelMedium: T('medium', 'orta'),
  levelComplex: T('complex', 'karmaşık'),
  systemPrompt: T('System prompt sent to the AI (English)', 'AI\'a gönderilen sistem promptu (İngilizce)'),
  errata: T('Corrections that override the prompt above', 'Yukarıdaki promptu geçersiz kılan düzeltmeler'),
  copyHint: T(
    'Copy Prompt copies this tab\'s AI prompt; Download saves the whole tab as Markdown.',
    'Promptu Kopyala bu sekmenin AI promptunu kopyalar; İndir tüm sekmeyi Markdown olarak kaydeder.',
  ),
  builtinExemplars: T('Built-in exemplars shipped inside the 3D prompt', '3B promptun içindeki yerleşik örnekler'),
  tab3dExamplesNote: T(
    'Six mechanical 3D examples are on the Examples tab.',
    'Altı mekanik 3B örnek Örnekler sekmesindedir.',
  ),
  tab3dPurpose: T(
    'Turns a text prompt, sketch or drawing into a 3D part or assembly. The master prompt below is sent to the AI with every request.',
    'Metin, eskiz veya teknik resmi 3B parçaya ya da montaja çevirir. Aşağıdaki ana prompt her istekle AI\'a gönderilir.',
  ),
  tab2dPurpose: T(
    'Turns a text prompt, sketch or drawing into 2D CAD entities (lines, circles, arcs, polylines, dimensions) loaded into the 2D editor.',
    'Metin, eskiz veya teknik resmi 2B CAD varlıklarına (çizgi, daire, yay, polyline, ölçü) çevirir ve 2B editöre yükler.',
  ),
  tabFlowPurpose: T(
    'Turns a calculation task into a wired graph of deterministic engineering nodes (ISO/DIN solvers) that runs immediately.',
    'Bir hesap görevini, hemen çalışan ve birbirine bağlı deterministik mühendislik düğümleri (ISO/DIN çözücüler) grafiğine çevirir.',
  ),
  tabAxiomsPurpose: T(
    'The coordinate rules and the image-to-CAD routine the 3D AI follows. Read this to understand why parts sit where they do.',
    '3B AI\'ın izlediği koordinat kuralları ve görselden CAD\'e rutini. Parçaların neden orada durduğunu anlamak için okuyun.',
  ),
  tabExamplesPurpose: T(
    'Six mechanical 3D examples from simple to complex: the prompt you type and the JSON the AI should return.',
    'Basitten karmaşığa altı mekanik 3B örnek: yazacağınız prompt ve AI\'ın döndürmesi gereken JSON.',
  ),
};

// ─────────────────────────────────────────────────────────────────────────────
// 2D
// ─────────────────────────────────────────────────────────────────────────────

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const pt = (x: number, y: number) => ({ x: r3(x), y: r3(y) });
const COLOR = { '0': '#00e5ff', CENTER: '#ef4444', DIMENSIONS: '#f59e0b' } as const;
type L2 = keyof typeof COLOR;
let eid = 0;
const e2 = (layer: L2, geometry: Record<string, unknown>) => ({ id: `e${++eid}`, layerId: layer, color: COLOR[layer], geometry });
const line = (layer: L2, x1: number, y1: number, x2: number, y2: number) => e2(layer, { type: 'LINE', start: pt(x1, y1), end: pt(x2, y2) });
const circ = (layer: L2, x: number, y: number, rad: number) => e2(layer, { type: 'CIRCLE', center: pt(x, y), radius: r3(rad) });
const arc = (x: number, y: number, rad: number, a0: number, a1: number) => e2('0', { type: 'ARC', center: pt(x, y), radius: rad, startAngle: r3(a0), endAngle: r3(a1) });
const rect = (x: number, y: number, w: number, h: number) => e2('0', { type: 'RECTANGLE', center: pt(x, y), width: w, height: h });
const poly = (pts: Array<[number, number]>, closed = true) => e2('0', { type: 'POLYLINE', vertices: pts.map(([x, y]) => pt(x, y)), closed });
const dim = (x1: number, y1: number, x2: number, y2: number, tx: number, ty: number, value: number, text?: string) =>
  e2('DIMENSIONS', { type: 'DIMENSION', start: pt(x1, y1), end: pt(x2, y2), textPoint: pt(tx, ty), value, ...(text ? { text } : {}) });

function drawing(name: string, build: () => ReturnType<typeof e2>[], standards: string[], tr: string, en: string, features: string[]) {
  eid = 0;
  return { name, entities: build(), standards, explanation: { tr, en }, features };
}

const deg = Math.PI / 180;

function ex2dPlate() {
  return drawing(
    'Mounting plate 100x60 with 4 holes',
    () => [
      rect(0, 0, 100, 60),
      ...[[-35, -15], [35, -15], [35, 15], [-35, 15]].map(([x, y]) => circ('0', x, y, 4.5)),
      line('CENTER', -58, 0, 58, 0),
      line('CENTER', 0, -38, 0, 38),
      dim(-50, -30, 50, -30, 0, -42, 100),
      dim(50, -30, 50, 30, 62, 0, 60),
      dim(-35, 15, 35, 15, 0, 22, 70),
    ],
    ['ISO 128', 'ISO 2768-mK'],
    '100x60 mm montaj plakası, kenarlardan 15 mm içeride 4 adet Ø9 delik.',
    '100x60 mm mounting plate with four Ø9 holes 15 mm from each edge.',
    ['100x60 plaka', '4x Ø9 delik', 'Eksen çizgileri'],
  );
}

function ex2dLBracket() {
  return drawing(
    'L-bracket section 80x80x10',
    () => [
      poly([[0, 0], [80, 0], [80, 10], [10, 10], [10, 80], [0, 80]]),
      line('CENTER', -6, 5, 86, 5),
      dim(0, 0, 80, 0, 40, -10, 80),
      dim(0, 0, 0, 80, -10, 40, 80),
      dim(80, 0, 80, 10, 90, 5, 10),
    ],
    ['ISO 128', 'ISO 2768-mK'],
    '80x80 mm L braket kesiti, et kalınlığı 10 mm.',
    'L-bracket cross-section 80x80 mm with 10 mm wall.',
    ['L profil', '10 mm et kalınlığı', 'Ölçülendirilmiş'],
  );
}

function ex2dFlange() {
  return drawing(
    'DN50 PN16 pipe flange',
    () => [
      circ('0', 0, 0, 82.5),
      circ('0', 0, 0, 30.15),
      circ('CENTER', 0, 0, 62.5),
      ...[[0, 62.5], [62.5, 0], [0, -62.5], [-62.5, 0]].map(([x, y]) => circ('0', x, y, 9)),
      line('CENTER', -95, 0, 95, 0),
      line('CENTER', 0, -95, 0, 95),
      dim(-82.5, -92, 82.5, -92, 0, -100, 165, 'Ø165'),
      dim(-30.15, 0, 30.15, 0, 0, 8, 60.3, 'Ø60.3'),
      dim(-62.5, 0, 62.5, 0, 0, -14, 125, 'PCD 125'),
    ],
    ['ISO 128', 'EN 1092-1', 'ISO 2768-mK'],
    'DN50 PN16 boru flanşı: Ø165 dış çap, Ø60.3 delik, Ø125 delik dairesi üzerinde 4x Ø18.',
    'DN50 PN16 flange: Ø165 outer, Ø60.3 bore, 4x Ø18 holes on a Ø125 pitch circle.',
    ['DN50 PN16', 'Ø125 delik dairesi', '4x Ø18 delik'],
  );
}

function ex2dBoltCircle() {
  return drawing(
    'Hub disc with 6 holes on PCD 100',
    () => {
      const holes = Array.from({ length: 6 }, (_, k) => {
        const a = (90 + k * 60) * deg;
        return circ('0', 50 * Math.cos(a), 50 * Math.sin(a), 5.5);
      });
      return [
        circ('0', 0, 0, 70),
        circ('0', 0, 0, 15),
        circ('CENTER', 0, 0, 50),
        ...holes,
        line('CENTER', -80, 0, 80, 0),
        line('CENTER', 0, -80, 0, 80),
        dim(-70, -76, 70, -76, 0, -84, 140, 'Ø140'),
        dim(-50, 0, 50, 0, 0, -8, 100, 'PCD 100'),
      ];
    },
    ['ISO 128', 'ISO 273 (medium)'],
    'Ø140 mm göbek diski, Ø30 merkez delik, Ø100 delik dairesinde 6x Ø11 (M10 geçiş) delik, 60° aralıklı.',
    'Ø140 hub disc, Ø30 bore, six Ø11 (M10 clearance) holes at 60 degree spacing on a Ø100 pitch circle.',
    ['6x Ø11 delik', 'Ø100 delik dairesi', 'Ø30 merkez delik'],
  );
}

function ex2dShaft() {
  return drawing(
    'Stepped shaft Ø20/Ø30/Ø25 x 150',
    () => [
      poly([[0, 10], [40, 10], [40, 15], [100, 15], [100, 12.5], [150, 12.5], [150, -12.5], [100, -12.5], [100, -15], [40, -15], [40, -10], [0, -10]]),
      line('CENTER', -10, 0, 160, 0),
      dim(0, -20, 150, -20, 75, -28, 150),
      dim(0, 10, 0, -10, -10, 0, 20, 'Ø20'),
      dim(70, 15, 70, -15, 70, 22, 30, 'Ø30'),
      dim(150, 12.5, 150, -12.5, 160, 0, 25, 'Ø25'),
    ],
    ['ISO 128', 'ISO 2768-mK', 'DIN 6885-1 (key seat not drawn)'],
    'Kademeli mil, yandan görünüş: Ø20x40, Ø30x60, Ø25x50, toplam boy 150 mm.',
    'Stepped shaft side view: Ø20x40, Ø30x60, Ø25x50, 150 mm overall.',
    ['Kademeli mil', 'Ø20 / Ø30 / Ø25', '150 mm boy'],
  );
}

function ex2dCoverPlate() {
  const d = 35 * Math.cos(45 * deg);
  return drawing(
    'Gearbox cover plate 180x120 with bearing bore',
    () => [
      rect(0, 0, 180, 120),
      circ('0', 0, 0, 26),
      circ('0', 0, 0, 30),
      ...[[d, d], [-d, d], [-d, -d], [d, -d]].map(([x, y]) => circ('0', x, y, 3.4)),
      ...[[-80, -50], [80, -50], [80, 50], [-80, 50]].map(([x, y]) => circ('0', x, y, 4.5)),
      line('CENTER', -100, 0, 100, 0),
      line('CENTER', 0, -70, 0, 70),
      circ('CENTER', 0, 0, 35),
      dim(-90, -60, 90, -60, 0, -74, 180),
      dim(90, -60, 90, 60, 104, 0, 120),
      dim(-26, 0, 26, 0, 0, 6, 52, 'Ø52 H7'),
    ],
    ['ISO 128', 'ISO 2768-mK', 'ISO 15 (bearing 6205 seat)'],
    '180x120 mm dişli kutusu kapağı: Ø52 H7 rulman yuvası, Ø70 delik dairesinde 4x Ø6.6, köşelerde 4x Ø9.',
    'Gearbox cover plate 180x120: Ø52 H7 bearing seat, 4x Ø6.6 on a Ø70 pitch circle, 4x Ø9 corner holes.',
    ['Rulman yuvası Ø52 H7', '4x Ø6.6 + 4x Ø9 delik', '180x120 kapak'],
  );
}

function ex2dSheetFlat() {
  const h = Math.PI / 2;
  return drawing(
    'Sheet-metal flat pattern 120x80, R5 corners',
    () => [
      line('0', -55, -40, 55, -40),
      arc(55, -35, 5, -h, 0),
      line('0', 60, -35, 60, 35),
      arc(55, 35, 5, 0, h),
      line('0', 55, 40, -55, 40),
      arc(-55, 35, 5, h, 2 * h),
      line('0', -60, 35, -60, -35),
      arc(-55, -35, 5, 2 * h, 3 * h),
      line('CENTER', -30, -40, -30, 40),
      line('CENTER', 30, -40, 30, 40),
      circ('0', 0, 0, 6),
      circ('0', -45, 0, 3.25),
      circ('0', 45, 0, 3.25),
      dim(-60, -48, 60, -48, 0, -56, 120),
      dim(66, -40, 66, 40, 76, 0, 80),
      dim(-30, 46, 30, 46, 0, 52, 60, 'bend to bend 60'),
    ],
    ['ISO 128', 'DIN 6935', 'ISO 2768-mK'],
    '120x80 mm sac açınımı, R5 köşeler, iki büküm çizgisi (60 mm aralık), Ø12 merkez delik ve iki Ø6.5 delik.',
    'Sheet-metal flat pattern 120x80 with R5 corners, two bend lines 60 mm apart, a Ø12 centre hole and two Ø6.5 holes.',
    ['120x80 açınım', 'R5 köşeler', '2 büküm çizgisi'],
  );
}

const FIELDS_2D: FieldRow[] = [
  { field: 'name', type: 'string', meaning: 'Drawing title shown in the editor.' },
  { field: 'entities[]', type: 'array', meaning: 'Every drawn object. Keep it under about 60 entities (see Limits).' },
  { field: 'entities[].id', type: 'string', meaning: 'Unique id ("e1", "e2", ...). Generated when missing.' },
  { field: 'entities[].layerId', type: 'string', meaning: '"0" contour, "CENTER" axes, "DIMENSIONS" dimensions. Unknown layer ids behave as an open layer, so the colour is what tells the layers apart.' },
  { field: 'entities[].color', type: 'string "#rrggbb"', meaning: '#00e5ff contour, #ef4444 centerlines, #f59e0b dimensions, #cbd5e1 text. Missing: #f59e0b for DIMENSION, otherwise #00e5ff.' },
  { field: 'entities[].geometry.type', type: 'string', meaning: 'LINE | CIRCLE | ARC | RECTANGLE | POLYLINE | DIMENSION | TEXT (the 7 types in the system prompt). The kernel also knows ELLIPSE, HEXAGON (regular polygon, "sides" 3..100), SPLINE, LEADER, HATCH, POINT; they are not in the prompt, so AIs seldom use them.' },
  { field: 'LINE: start, end', type: '{x,y} mm', meaning: 'End points.' },
  { field: 'CIRCLE: center, radius', type: '{x,y}, mm', meaning: 'Centre and RADIUS (not diameter).' },
  { field: 'ARC: center, radius, startAngle, endAngle', type: '{x,y}, mm, RADIANS', meaning: 'Counter-clockwise from startAngle to endAngle, angles in radians (90 degrees = 1.5708). Optional ccw flag.' },
  { field: 'RECTANGLE: center, width, height', type: '{x,y}, mm, mm', meaning: 'Centre-based, not corner-based. Optional rotation in radians.' },
  { field: 'POLYLINE: vertices[], closed', type: '[{x,y}], boolean', meaning: 'Connected straight segments. closed=true joins the last vertex to the first (do not repeat the first vertex).' },
  { field: 'DIMENSION: start, end, textPoint, value, text?', type: '{x,y}, {x,y}, {x,y}, mm, string', meaning: 'Measured between start and end; textPoint is where the label sits; value is the number shown; text overrides the label (e.g. "Ø52 H7"). Optional tolUpper / tolLower.' },
  { field: 'TEXT: position, content, fontSize?', type: '{x,y}, string, mm', meaning: 'Annotation. fontSize defaults to 14.' },
  { field: 'standards[]', type: 'string[]', meaning: 'Standards cited, e.g. "ISO 128", "ISO 2768-mK". Default when missing.' },
  { field: 'explanation.tr / explanation.en', type: 'string', meaning: 'Short engineering explanation in Turkish and English.' },
  { field: 'features[]', type: 'string[]', meaning: '3-5 short feature tags.' },
];

const MISTAKES_2D: MistakeRow[] = [
  {
    wrong: '{ "type": "ARC", "center": {"x":0,"y":0}, "radius": 20, "startAngle": 0, "endAngle": 90 }',
    right: '{ "type": "ARC", "center": {"x":0,"y":0}, "radius": 20, "startAngle": 0, "endAngle": 1.5708 }',
    why: T('Arc angles are radians, counter-clockwise. 90 would be about 14 turns.', 'Yay açıları radyandır ve saat yönünün tersinedir. 90 yaklaşık 14 tur eder.'),
  },
  {
    wrong: '{ "type": "RECTANGLE", "start": {"x":0,"y":0}, "width": 100, "height": 60 }',
    right: '{ "type": "RECTANGLE", "center": {"x":50,"y":30}, "width": 100, "height": 60 }',
    why: T('Rectangles are defined by their centre, not a corner.', 'Dikdörtgen köşeyle değil merkezle tanımlanır.'),
  },
  {
    wrong: '{ "type": "CIRCLE", "center": {"x":0,"y":0}, "radius": 18 }   // meant diameter 18',
    right: '{ "type": "CIRCLE", "center": {"x":0,"y":0}, "radius": 9 }',
    why: T('CIRCLE takes the radius. Write "radius 9 (diameter 18)" in the prompt to be safe.', 'CIRCLE yarıçap alır. Prompta "yarıçap 9 (çap 18)" yazmak güvenlidir.'),
  },
  {
    wrong: '"Draw the complete 12-view manufacturing drawing of the gearbox"',
    right: '"Draw the cover plate of the gearbox, front view only, with its holes and main dimensions"',
    why: T('The answer is cut at 3800 tokens. A cut-off JSON cannot be read and the built-in keyword fallback draws a generic part instead. One view per prompt.', 'Cevap 3800 token\'da kesilir. Yarım JSON okunamaz ve yerleşik anahtar kelime yedeği genel bir parça çizer. Her prompt için tek görünüş.'),
  },
];

export const GUIDE_2D: TabGuide = {
  purpose: UI.tab2dPurpose,
  fields: FIELDS_2D,
  conventions: [
    T('Units are millimetres. X points right, Y points up. Angles are radians, counter-clockwise.', 'Birim milimetredir. X sağa, Y yukarı bakar. Açılar radyandır, saat yönünün tersinedir.'),
    T('Put the origin (0,0) on the main axis or on the datum corner, and say so in the prompt.', 'Orijini (0,0) ana eksene veya referans köşeye koyun ve promptta belirtin.'),
    T('Centerlines extend 5-10 mm past holes and cylinders (layer CENTER, red). Dimensions go on layer DIMENSIONS (amber).', 'Eksen çizgileri delik ve silindirlerin 5-10 mm ötesine uzar (CENTER katmanı, kırmızı). Ölçüler DIMENSIONS katmanındadır (amber).'),
  ],
  limits: [
    T('Reply limit is 3800 tokens: about 60 entities. Larger drawings are cut off and replaced by a generic fallback.', 'Cevap sınırı 3800 token: yaklaşık 60 varlık. Daha büyük çizimler kesilir ve genel bir yedekle değiştirilir.'),
    T('Entities are loaded as given: the editor does not check dimensions, closure or overlaps. Verify the result.', 'Varlıklar verildiği gibi yüklenir: editör ölçüyü, kapalılığı veya çakışmayı denetlemez. Sonucu kontrol edin.'),
    T('Without a connected AI only a small keyword fallback runs (pipe flange, bracket).', 'Bağlı AI yoksa yalnızca küçük bir anahtar kelime yedeği çalışır (boru flanşı, braket).'),
  ],
  mistakes: MISTAKES_2D,
  examples: [
    { title: T('Mounting plate with 4 holes', '4 delikli montaj plakası'), level: 1, prompt: 'Rectangular mounting plate 100 x 60 mm with four Ø9 holes, 15 mm from each edge, centred on the origin. Add centerlines and the overall dimensions.', output: ex2dPlate() },
    { title: T('L-bracket section', 'L braket kesiti'), level: 1, prompt: 'L-bracket cross-section, 80 mm x 80 mm legs, 10 mm wall, corner at the origin, with the three main dimensions.', output: ex2dLBracket() },
    { title: T('Pipe flange DN50 PN16', 'DN50 PN16 boru flanşı'), level: 2, prompt: 'DN50 PN16 pipe flange, front view: Ø165 outer, Ø60.3 bore, 4x Ø18 holes on a Ø125 pitch circle, centerlines and diameter dimensions.', output: ex2dFlange() },
    { title: T('Hub disc, 6 holes on pitch circle', 'Delik dairesinde 6 delikli göbek diski'), level: 2, prompt: 'Hub disc Ø140 with Ø30 centre bore and 6x Ø11 holes equally spaced on a Ø100 pitch circle, first hole at 12 o\'clock. Centerlines and dimensions.', output: ex2dBoltCircle() },
    { title: T('Stepped shaft', 'Kademeli mil'), level: 2, prompt: 'Stepped shaft side view, axis along X from x=0: Ø20 x 40 long, Ø30 x 60 long, Ø25 x 50 long. Centerline and length and diameter dimensions.', output: ex2dShaft() },
    { title: T('Gearbox cover plate', 'Dişli kutusu kapağı'), level: 3, prompt: 'Gearbox cover plate 180 x 120 centred on the origin, Ø52 H7 bearing seat in the centre with a Ø60 shoulder ring, 4x Ø6.6 holes on a Ø70 pitch circle at 45 degrees, 4x Ø9 corner holes 10 mm from the edges. Centerlines, bore and overall dimensions.', output: ex2dCoverPlate() },
    { title: T('Sheet-metal flat pattern', 'Sac levha açınımı'), level: 3, prompt: 'Sheet-metal flat pattern 120 x 80, corner radius R5 built from lines and arcs, two bend lines 60 mm apart along Y, a Ø12 centre hole and two Ø6.5 holes at x=-45 and x=45. Dimensions.', output: ex2dSheetFlat() },
  ],
};

export const ERRATA_2D = `CORRECTIONS (authoritative; they override the system prompt above):
- Angles of ARC entities are RADIANS (counter-clockwise from startAngle to endAngle): 90 degrees = 1.5708. Never degrees.
- CIRCLE takes "radius", RECTANGLE takes "center" + "width" + "height" (not a corner).
- Keep the drawing under about 60 entities; one view per answer. Close polylines with "closed": true instead of repeating the first vertex.
- layerId values "0", "CENTER", "DIMENSIONS" are labels only; the colour carries the meaning.`;

// ─────────────────────────────────────────────────────────────────────────────
// Flow
// ─────────────────────────────────────────────────────────────────────────────

type FlowNodeJson = { id: string; type: 'engineering'; position: { x: number; y: number }; data: Record<string, unknown> };
type FlowEdgeJson = { id: string; source: string; sourceHandle: string; target: string; targetHandle: string; animated: boolean };
const fn = (id: string, schemaId: string, x: number, y: number, extra: Record<string, unknown> = {}): FlowNodeJson => ({
  id,
  type: 'engineering',
  position: { x, y },
  data: { type: 'engineering', schemaId, nodeVersion: '1.0.0', ...extra },
});
const fe = (source: string, sourceHandle: string, target: string, targetHandle: string): FlowEdgeJson => ({
  id: `e-${source}-${sourceHandle}-${target}-${targetHandle}`,
  source,
  sourceHandle,
  target,
  targetHandle,
  animated: true,
});

function flowDoc(
  title: string,
  tr: string,
  en: string,
  standards: string[],
  nodes: FlowNodeJson[],
  edges: FlowEdgeJson[],
  parts: Array<{ name: string; kind: string; dimensions: Record<string, number> }>,
  summary: { tr: string; en: string },
) {
  return {
    title,
    description: { tr, en },
    standards,
    nodes,
    edges,
    cadBridge: { type: 'BOTH', summaryTr: summary.tr, summaryEn: summary.en, suggestedParts: parts },
  };
}

const FLOW_EXAMPLES: GuideExample[] = [
  {
    title: T('Motor power to shaft torque', 'Motor gücünden mil torkuna'),
    level: 1,
    prompt: 'A 11 kW motor runs at 1450 rpm. What torque does it deliver?',
    output: flowDoc(
      'Motor torque from power and speed',
      '11 kW, 1450 dev/dk motorun verdiği tork (IEC 60034).',
      'Torque of an 11 kW motor at 1450 rpm (IEC 60034).',
      ['IEC 60034'],
      [fn('kw', 'input-constant-power', 60, 60, { value: 11 }), fn('n', 'input-constant-rpm', 60, 190, { value: 1450 }), fn('pt', 'mech-power-torque', 420, 100)],
      [fe('kw', 'value', 'pt', 'power_kw'), fe('n', 'value', 'pt', 'rpm')],
      [],
      { tr: 'Aktarılacak geometri yok.', en: 'No geometry to transfer.' },
    ),
  },
  {
    title: T('Bolt preload chain', 'Cıvata ön yükleme zinciri'),
    level: 2,
    prompt: 'M10x1.5 bolt, grade 8.8, tightened with 45 N·m. Compute the bolt stress and the safety factor against proof strength, and export the drawing.',
    output: flowDoc(
      'M10 bolt preload check',
      'M10x1.5, 8.8 sınıfı cıvata, 45 N·m sıkma torku ile gerilme ve emniyet katsayısı.',
      'M10x1.5 grade 8.8 bolt tightened to 45 N·m: stress and safety factor against proof strength.',
      ['VDI 2230', 'ISO 898-1'],
      [
        fn('d', 'input-constant-length', 60, 60, { value: 10 }),
        fn('p', 'input-constant-length', 60, 190, { value: 1.5 }),
        fn('g', 'input-constant', 60, 320, { value: 8.8 }),
        fn('t', 'input-constant-torque', 60, 450, { value: 45 }),
        fn('bolt', 'mech-bolt-stress', 420, 200),
        fn('sf', 'val-safety-factor', 800, 200),
        fn('dxf', 'export-dxf', 1180, 200),
      ],
      [
        fe('d', 'value', 'bolt', 'diameter'),
        fe('p', 'value', 'bolt', 'pitch'),
        fe('g', 'value', 'bolt', 'grade'),
        fe('t', 'value', 'bolt', 'torque'),
        fe('bolt', 'stress', 'sf', 'stress_mpa'),
        fe('bolt', 'proofStrength', 'sf', 'yield_strength_mpa'),
        fe('bolt', 'geometry', 'dxf', 'geometry'),
      ],
      [{ name: 'M10 bolt', kind: 'cylinder', dimensions: { diameter: 10, length: 40 } }],
      { tr: 'M10 cıvata CAD\'e aktarılabilir.', en: 'The M10 bolt can be transferred to CAD.' },
    ),
  },
  {
    title: T('Shaft sizing chain', 'Mil boyutlandırma zinciri'),
    level: 2,
    prompt: 'Drive shaft Ø25 x 250 mm, AISI 1045, transmits 11 kW at 1450 rpm. Compute the torque, the torsional shear stress and the safety factor against yield.',
    output: flowDoc(
      'Drive shaft torsion check',
      '11 kW, 1450 dev/dk iletim yapan Ø25x250 AISI 1045 mil için burulma gerilmesi ve emniyet katsayısı.',
      'Torsion stress and safety factor of an Ø25x250 AISI 1045 shaft transmitting 11 kW at 1450 rpm.',
      ['DIN 743', 'IEC 60034'],
      [
        fn('kw', 'input-constant-power', 60, 60, { value: 11 }),
        fn('n', 'input-constant-rpm', 60, 190, { value: 1450 }),
        fn('d', 'input-constant-diameter', 60, 320, { value: 25 }),
        fn('mat', 'mech-material', 60, 450, { materialName: 'AISI 1045 (Carbon)' }),
        fn('pt', 'mech-power-torque', 420, 100),
        fn('tor', 'mech-torsion', 800, 150, { L: 250 }),
        fn('sf', 'val-safety-factor', 1180, 150),
      ],
      [
        fe('kw', 'value', 'pt', 'power_kw'),
        fe('n', 'value', 'pt', 'rpm'),
        fe('pt', 'torque_nm', 'tor', 'torque'),
        fe('d', 'value', 'tor', 'd'),
        fe('tor', 'stress', 'sf', 'stress_mpa'),
        fe('mat', 'Sy', 'sf', 'yield_strength_mpa'),
      ],
      [{ name: 'Drive shaft', kind: 'shaft', dimensions: { diameter: 25, length: 250 } }],
      { tr: 'Ø25x250 mil CAD\'e aktarılabilir.', en: 'The Ø25x250 shaft can be transferred to CAD.' },
    ),
  },
  {
    title: T('Bearing life chain', 'Rulman ömrü zinciri'),
    level: 2,
    prompt: 'Spur gear pair m=3, z=18/54, 20 degree pressure angle, face width 30, driven by 7.5 kW at 1450 rpm. Use the tangential and axial gear forces and the output speed to compute the L10h life of a bearing with C=42000 N and C0=25000 N.',
    output: flowDoc(
      'Gear force to bearing life',
      '7.5 kW, 1450 dev/dk alın dişli çiftinden gelen kuvvetlerle rulman L10h ömrü.',
      'Bearing L10h life from the forces of a 7.5 kW spur gear pair at 1450 rpm.',
      ['DIN 3960', 'ISO 281'],
      [
        fn('kw', 'input-constant-power', 40, 60, { value: 7.5 }),
        fn('n', 'input-constant-rpm', 40, 190, { value: 1450 }),
        fn('m', 'input-constant-module', 40, 320, { value: 3 }),
        fn('z1', 'input-constant-teeth', 40, 450, { value: 18 }),
        fn('z2', 'input-constant-teeth', 40, 580, { value: 54 }),
        fn('pt', 'mech-power-torque', 400, 100),
        fn('gear', 'mech-gear-spur', 760, 220, { pressure_angle_deg: 20, face_width_mm: 30 }),
        fn('brg', 'mech-bearing-life', 1160, 300, { C: 42000, C0: 25000, type: 0 }),
      ],
      [
        fe('kw', 'value', 'pt', 'power_kw'),
        fe('n', 'value', 'pt', 'rpm'),
        fe('pt', 'torque_nm', 'gear', 'torque_nm'),
        fe('n', 'value', 'gear', 'rpm'),
        fe('m', 'value', 'gear', 'module_mm'),
        fe('z1', 'value', 'gear', 'pinion_teeth'),
        fe('z2', 'value', 'gear', 'gear_teeth'),
        fe('gear', 'Ft', 'brg', 'Fr'),
        fe('gear', 'Fa', 'brg', 'Fa'),
        fe('gear', 'output_rpm', 'brg', 'rpm'),
      ],
      [{ name: 'Pinion', kind: 'gear', dimensions: { module: 3, teeth: 18, face_width: 30 } }],
      { tr: 'Pinyon dişli CAD\'e aktarılabilir.', en: 'The pinion can be transferred to CAD.' },
    ),
  },
  {
    title: T('Beam deflection and stress', 'Kiriş sehimi ve gerilmesi'),
    level: 2,
    prompt: 'IPE-type I-beam h=200, b=100, tw=5.6, tf=8.5, span 4000 mm, centre point load 15 kN, S235 steel. Compute the deflection, bending stress and the safety factor.',
    output: flowDoc(
      'I-beam deflection check',
      '4000 mm açıklıkta orta noktadan 15 kN yük taşıyan I kiriş için sehim, gerilme ve emniyet katsayısı.',
      'Deflection, stress and safety factor of an I-beam with a 15 kN centre load over a 4000 mm span.',
      ['EN 10034', 'Eurocode 3'],
      [
        fn('L', 'input-constant-length', 60, 60, { value: 4000 }),
        fn('P', 'input-constant-force', 60, 190, { value: 15000 }),
        fn('mat', 'mech-material', 60, 320, { materialName: 'S235JR (St37)' }),
        fn('prof', 'geom-i-beam', 420, 80, { h: 200, b: 100, tw: 5.6, tf: 8.5 }),
        fn('def', 'mech-beam-deflection', 800, 150),
        fn('sf', 'val-safety-factor', 1180, 150),
      ],
      [
        fe('L', 'value', 'def', 'L'),
        fe('P', 'value', 'def', 'P'),
        fe('prof', 'ix', 'def', 'I'),
        fe('prof', 'wx', 'def', 'Z'),
        fe('def', 'stress', 'sf', 'stress_mpa'),
        fe('mat', 'Sy', 'sf', 'yield_strength_mpa'),
      ],
      [{ name: 'I-beam 200x100', kind: 'beam', dimensions: { height: 200, width: 100, tw: 5.6, tf: 8.5, length: 4000 } }],
      { tr: 'I kiriş CAD\'e aktarılabilir.', en: 'The I-beam can be transferred to CAD.' },
    ),
  },
  {
    title: T('Pressure vessel wall thickness', 'Basınçlı kap et kalınlığı'),
    level: 3,
    prompt: 'Cylindrical pressure vessel, inner radius 250 mm, design pressure 1.6 MPa, joint efficiency 0.85, 2 mm corrosion allowance, S235 steel. Compute the required wall thickness and the hoop stress.',
    output: flowDoc(
      'Pressure vessel wall thickness',
      '1.6 MPa iç basınçlı, 250 mm yarıçaplı silindirik kap için gerekli et kalınlığı.',
      'Required wall thickness of a 250 mm radius vessel at 1.6 MPa design pressure.',
      ['ASME VIII Div 1', 'EN 13445'],
      [
        fn('P', 'input-constant-pressure', 60, 60, { value: 1.6 }),
        fn('R', 'input-constant-length', 60, 190, { value: 250 }),
        fn('mat', 'mech-material', 60, 320, { materialName: 'S235JR (St37)' }),
        fn('pv', 'mech-pressure-vessel-code', 420, 150, { E: 0.85, CA: 2 }),
        fn('dxf', 'export-dxf', 800, 150),
      ],
      [fe('P', 'value', 'pv', 'P'), fe('R', 'value', 'pv', 'R'), fe('mat', 'Su', 'pv', 'S'), fe('pv', 'geometry', 'dxf', 'geometry')],
      [{ name: 'Vessel shell', kind: 'cylinder', dimensions: { diameter: 500, length: 1000 } }],
      { tr: 'Kap gövdesi CAD\'e aktarılabilir.', en: 'The vessel shell can be transferred to CAD.' },
    ),
  },
];

const FIELDS_FLOW: FieldRow[] = [
  { field: 'title', type: 'string', meaning: 'Pipeline title.' },
  { field: 'description.tr / description.en', type: 'string', meaning: 'Calculation steps and the standards used.' },
  { field: 'standards[]', type: 'string[]', meaning: 'Standards cited (DIN 3960, DIN 743, ISO 281, VDI 2230, ...).' },
  { field: 'nodes[].id', type: 'string', meaning: 'Unique node id; edges refer to it.' },
  { field: 'nodes[].type', type: '"engineering"', meaning: 'Always "engineering" for AI graphs.' },
  { field: 'nodes[].position', type: '{x,y} px', meaning: 'Canvas position. Inputs column x=60, calculation x=420-760, downstream x=1140, exporters x=1540; rows 130 px apart.' },
  { field: 'nodes[].data.type', type: '"engineering"', meaning: 'Repeat of the node type.' },
  { field: 'nodes[].data.schemaId', type: 'string', meaning: 'Solver id from the catalog below. An id that is not registered produces an error node.' },
  { field: 'nodes[].data.nodeVersion', type: '"1.0.0"', meaning: 'Set automatically; keep "1.0.0".' },
  { field: 'nodes[].data.<portId>', type: 'number | string', meaning: 'Value of an UNCONNECTED input port, using the port id as key (e.g. "L": 250, "pressure_angle_deg": 20). Constant nodes use "value". Connected ports ignore it.' },
  { field: 'edges[].id', type: 'string', meaning: 'Unique edge id.' },
  { field: 'edges[].source / sourceHandle', type: 'string', meaning: 'Node id and OUTPUT port id the value comes from.' },
  { field: 'edges[].target / targetHandle', type: 'string', meaning: 'Node id and INPUT port id that receives it. One edge per input.' },
  { field: 'edges[].animated, edges[].style', type: 'boolean, object', meaning: 'Cosmetic. Both optional.' },
  { field: 'cadBridge.type', type: '"2D" | "3D" | "BOTH"', meaning: 'Where the sized parts may be sent after the run.' },
  { field: 'cadBridge.summaryTr / summaryEn', type: 'string', meaning: 'One-sentence description of the transferable parts.' },
  { field: 'cadBridge.suggestedParts[]', type: '{name, kind, dimensions}', meaning: 'kind: gear (module, teeth, face_width) | beam (height, width, tw, tf, length) | shaft, bearing, cylinder, flange, bracket (diameter, length). Missing numbers fall back to defaults.' },
];

const CATALOG_FLOW = `VERIFIED NODE CATALOG (schemaId: inputs -> outputs; type in brackets where it matters)
INPUT CONSTANTS (input: value -> output: value, same type):
  input-constant-power [power_kw]   input-constant-rpm [rpm]   input-constant-torque [torque_nm]
  input-constant-force [force_n]    input-constant-pressure [pressure_mpa, MPa]   input-constant-length [length_mm]
  input-constant-diameter [diameter_mm]   input-constant-module [module_mm]   input-constant-teeth [tooth_count]
  input-constant-angle [pressure_angle_deg]   input-constant-helix [helix_angle_deg]   input-constant-ratio [ratio]
  input-constant [plain number]
  mech-material: materialName (string) -> E, Sy [yield_strength_mpa], Sy_min, Su [stress_mpa], G, v
POWER TRANSMISSION:
  mech-power-torque: power_kw, rpm -> torque_nm
  mech-gear-spur (DIN 3960): module_mm, pinion_teeth, gear_teeth, pressure_angle_deg, face_width_mm, torque_nm, rpm, profile_shift
      -> pitch_diameter_mm, center_distance_mm, Ft, Fr, Fa [force_n], sigma_F, sigma_H, SF, SH, output_torque_nm, output_rpm, geometry [dxf_file], report_payload
  mech-gear-helical (DIN 3960 / ISO 6336): as spur plus helix_angle_deg -> tip_diameter_mm, root_diameter_mm, Ft, Fr, Fa, SF, SH, output_torque_nm, output_rpm, geometry
  mech-belt-drive: d1, d2, C, power_kw, rpm, mu, Ks -> n2, belt_length_mm, T1, T2, Fs, geometry
  mech-chain-drive: z1, z2, C, power_kw, rpm, Ks -> n2, links, F, utilization, geometry
SHAFTS, BEARINGS, FASTENERS:
  mech-torsion: torque [torque_nm], d [diameter_mm], L [length_mm], G -> stress [stress_mpa], shearStress, twistDeg, geometry
  mech-shaft-design: Ma, Mm, Ta, Tm [torque_nm], Sut, Sy, Se [stress_mpa], n, theory -> dReq [length_mm], sigmaA, sigmaM
  mech-bearing-life (ISO 281): Fr, Fa, C, C0 [force_n], rpm, type (0 ball, 1 roller) -> Pe, L10, L10h [life_hours], s0, geometry
  mech-bolt-stress (VDI 2230): diameter, pitch [length_mm], grade (number, e.g. 8.8), torque [torque_nm] or load -> stress [stress_mpa], tensileStress, proofStrength [yield_strength_mpa], safetyFactor, geometry
  mech-spring-design: F, d, D, Na, G -> tau, delta, k, geometry
  mech-hydraulic-cylinder: F [force_n], P [pressure_mpa], stroke, K, E, fy -> bore_std, rod_std, F_push, F_pull, Pcr, safety_factor, geometry
  mech-pressure-vessel-code: P [pressure_mpa], R [length_mm], S [stress_mpa], E [ratio], CA -> t_req_mm, t_asme_mm, t_en_mm, hoop_stress_mpa, geometry
BEAMS AND PROFILES:
  mech-beam-deflection: L [length_mm], P [force_n], E, I [moment_of_inertia_mm4], Z [section_modulus_mm3], beamType, loadType -> deflection [length_mm], stress [stress_mpa], moment, geometry
  geom-i-beam (EN 10034): h, b, tw, tf, r -> area, ix, iy, wx, wy, perimeter, svg
  geom-rhs-tube (EN 10219): b, h, t -> area, ix, iy, wx, wy
  geom-chs-pipe (EN 10210): d_ext, t -> area, ix, wx
  mech-column-buckling: L, I, A, E, fy, K, P -> Pcr, Nb_rd, lambda, safety_factor
  mech-weld-joint: F, L, z, fu, fy -> a_throat, tau, Fw_rd, safety_factor
VALIDATION AND EXPORT:
  val-safety-factor: stress_mpa [stress_mpa], yield_strength_mpa [yield_strength_mpa] -> safety_factor
  export-dxf: geometry [dxf_file] -> dxf_file
  export-pdf-report: validation_report, report_payload, dxf_file, title, standard -> pdf_file
PORT RULES: a port type must match EXACTLY (stress_mpa -> stress_mpa). One mismatch or a cycle stops the whole run.`;

export const GUIDE_FLOW: TabGuide = {
  purpose: UI.tabFlowPurpose,
  fields: FIELDS_FLOW,
  conventions: [
    T('Every port has a unit-typed port type (force_n, torque_nm, stress_mpa, length_mm, rpm...). Values are mm, N, N·m, MPa, kW and rpm; there is no implicit conversion.', 'Her portun birimli bir port türü vardır (force_n, torque_nm, stress_mpa, length_mm, rpm...). Değerler mm, N, N·m, MPa, kW ve rpm\'dir; örtük dönüşüm yoktur.'),
    T('Pressure is MPa (1 bar = 0.1 MPa). Angles in the nodes are degrees.', 'Basınç MPa\'dır (1 bar = 0,1 MPa). Düğümlerdeki açılar derecedir.'),
    T('An unconnected input is filled from the node data using the port id as key; otherwise the node default is used.', 'Bağlı olmayan giriş, port kimliği anahtar olarak düğüm verisinden doldurulur; yoksa düğüm varsayılanı kullanılır.'),
    T('Nodes are deterministic: the same inputs always give the same result. Check the standard of each node before using the result.', 'Düğümler deterministiktir: aynı girdi her zaman aynı sonucu verir. Sonucu kullanmadan önce her düğümün standardını kontrol edin.'),
  ],
  limits: [
    T('Reply limit is 8000 tokens: keep graphs under about 25 nodes. A graph with unknown ids, wrong port types or a cycle is sent back to the AI once; if it still fails nothing is loaded.', 'Cevap sınırı 8000 token: grafikleri yaklaşık 25 düğümün altında tutun. Bilinmeyen kimlik, yanlış port türü veya döngü içeren grafik bir kez AI\'ya geri gönderilir; yine başarısız olursa hiçbir şey yüklenmez.'),
    T('One wrong port id, one type mismatch or one cycle stops the whole run with an error list.', 'Tek bir yanlış port kimliği, tek bir tür uyuşmazlığı veya bir döngü tüm çalıştırmayı hata listesiyle durdurur.'),
    T('Without a connected AI only two built-in templates exist (power train or I-beam); they are labelled as templates, not AI results.', 'Bağlı AI yoksa yalnızca iki yerleşik şablon vardır (güç aktarımı veya I kiriş); bunlar AI sonucu değil, şablon olarak etiketlenir.'),
    T('Only registered solvers exist; the AI must not invent schemaIds.', 'Yalnızca kayıtlı çözücüler vardır; AI schemaId uydurmamalıdır.'),
  ],
  mistakes: [
    {
      wrong: '"schemaId": "beam-deflection"   /   "geom-rhs"   /   "geom-chs"',
      right: '"schemaId": "mech-beam-deflection"   /   "geom-rhs-tube"   /   "geom-chs-pipe"',
      why: T('Use the exact registered id; the catalog in the prompt is generated from the node registry.', 'Kayıtlı kimliği aynen kullanın; prompttaki katalog düğüm kayıt defterinden üretilir.'),
    },
    {
      wrong: '"sourceHandle": "d_pitch_pinion"  |  "P" (bearing)  |  "rad_s"  |  "preload_n"  |  "angle_deg"',
      right: '"pitch_diameter_mm"  |  "Pe"  |  (does not exist)  |  "tensileStress" / "stress"  |  "twistDeg"',
      why: T('Port ids must exist on the node; check them in the catalog.', 'Port kimlikleri düğümde bulunmalıdır; katalogdan kontrol edin.'),
    },
    {
      wrong: '{ "source": "mat", "sourceHandle": "Sy", "target": "pv", "targetHandle": "S" }',
      right: '{ "source": "mat", "sourceHandle": "Su", "target": "pv", "targetHandle": "S" }',
      why: T('Sy is yield_strength_mpa but S needs stress_mpa. Types must match exactly or the graph does not run.', 'Sy yield_strength_mpa türündedir ama S stress_mpa ister. Türler tam eşleşmezse grafik çalışmaz.'),
    },
    {
      wrong: '"data": { "schemaId": "mech-torsion", "value": 25 }',
      right: '"data": { "schemaId": "mech-torsion", "d": 25, "L": 250 }',
      why: T('Only constant nodes use "value". A solver input is set with its own port id.', 'Yalnızca sabit düğümler "value" kullanır. Çözücü girişi kendi port kimliğiyle verilir.'),
    },
    {
      wrong: 'power -> mech-power-torque -> mech-gear-spur -> ... -> mech-power-torque (feedback)',
      right: 'Feed forward only: inputs -> solvers -> validation -> export',
      why: T('A loop is a cycle and stops the run. Flow graphs go one way.', 'Döngü bir çevrimdir ve çalıştırmayı durdurur. Flow grafikleri tek yöne akar.'),
    },
  ],
  examples: FLOW_EXAMPLES,
};

export const ERRATA_FLOW = `CORRECTIONS (authoritative; they override the system prompt above):
- Use these exact schemaIds: "mech-beam-deflection" (not "beam-deflection"), "geom-rhs-tube" (not "geom-rhs"), "geom-chs-pipe" (not "geom-chs"). Others in the list above are correct.
- mech-beam-deflection inputs are L, P (force), E, I, Z (not F); outputs are deflection, stress, moment, geometry.
- mech-gear-spur outputs: pitch_diameter_mm (not d_pitch_pinion), Ft, Fr, Fa, output_torque_nm, output_rpm, geometry.
- mech-bearing-life outputs: Pe (not P), L10, L10h, s0. mech-power-torque outputs only torque_nm.
- mech-torsion: inputs torque, d (or D), L, G; outputs stress, shearStress, twistDeg (not angle_deg).
- mech-bolt-stress: inputs diameter, pitch, grade (number), torque or load; outputs stress, tensileStress, proofStrength, safetyFactor (no preload_n).
- mech-pressure-vessel-code inputs: P (MPa), R (mm), S (stress_mpa; connect mech-material Su, not Sy), E, CA.
- mech-material outputs: E, Sy, Sy_min, Su, G, v (no density). input-constant-pressure is MPa.
- Port types must match exactly; connect only ports of the same type.

${CATALOG_FLOW}`;

// ─────────────────────────────────────────────────────────────────────────────
// 3D
// ─────────────────────────────────────────────────────────────────────────────

const ex3dPlate = {
  name: 'Mounting plate 120x80x10',
  kind: 'plate',
  params: { width: 120, height: 80, depth: 10 },
  holes: [
    { id: 'h1', size: 'M8', face: 'front', x: -45, y: -25, type: 'clearance' },
    { id: 'h2', size: 'M8', face: 'front', x: 45, y: -25, type: 'clearance' },
    { id: 'h3', size: 'M8', face: 'front', x: 45, y: 25, type: 'clearance' },
    { id: 'h4', size: 'M8', face: 'front', x: -45, y: 25, type: 'clearance' },
  ],
  materialId: 'al-6061-t6',
  standards: ['ISO 2768-mK'],
  explanation: { tr: '120x80x10 mm alüminyum plaka, 4x M8 geçiş deliği.', en: '120x80x10 mm aluminium plate with 4x M8 clearance holes.' },
  features: ['120x80x10 plaka', '4x M8 geçiş deliği', 'Al 6061-T6'],
};

const ex3dShaft = {
  name: 'Keyed drive shaft Ø25 x 120',
  kind: 'keyway-shaft',
  params: { diameter: 25, length: 120, keyWidth: 8, keyDepth: 4 },
  materialId: 'steel-4140',
  standards: ['DIN 6885-1', 'ISO 2768-mK'],
  explanation: { tr: 'Ø25x120 mm kamalı mil, 8x7 DIN 6885 kama yuvası.', en: 'Ø25x120 mm shaft with a DIN 6885 parallel key seat.' },
  features: ['Ø25x120 mil', 'DIN 6885 kama yuvası', '4140 çelik'],
};

const ex3dBracket = {
  name: 'L-bracket 60x60x40, t=5',
  kind: 'L-bracket',
  params: { width: 60, height: 60, length: 40, thickness: 5 },
  holes: [
    { id: 'h1', size: 'M6', face: 'bottom', x: -10, y: 0, type: 'clearance' },
    { id: 'h2', size: 'M6', face: 'bottom', x: 10, y: 0, type: 'clearance' },
  ],
  materialId: 'steel-s235',
  standards: ['ISO 2768-mK'],
  explanation: { tr: '60x60 mm, 40 mm genişlikte, 5 mm saclı L braket, 2x M6 delik.', en: 'L-bracket 60x60 mm, 40 mm wide, 5 mm sheet with 2x M6 holes.' },
  features: ['L braket 5 mm', '2x M6 delik', 'S235'],
};

const ex3dFlange = {
  name: 'Flange plate Ø160 with 4 holes on PCD 125',
  kind: 'plate',
  params: { width: 160, height: 160, depth: 18 },
  holes: [
    { id: 'h1', size: 'M16', face: 'front', x: 0, y: 62.5, type: 'clearance' },
    { id: 'h2', size: 'M16', face: 'front', x: 62.5, y: 0, type: 'clearance' },
    { id: 'h3', size: 'M16', face: 'front', x: 0, y: -62.5, type: 'clearance' },
    { id: 'h4', size: 'M16', face: 'front', x: -62.5, y: 0, type: 'clearance' },
  ],
  cuts: [{ id: 'c1', type: 'circle', face: 'front', x: 0, y: 0, diameter: 60.3, depth: 18, isThroughAll: true }],
  materialId: 'steel-304',
  standards: ['EN 1092-1', 'ISO 2768-mK'],
  explanation: { tr: 'Ø125 delik dairesinde 4x M16, Ø60.3 delikli flanş plakası.', en: 'Flange plate with 4x M16 on a Ø125 pitch circle and a Ø60.3 bore.' },
  features: ['PCD 125', '4x M16 delik', 'Ø60.3 delik'],
};

function ex3dGearboxPlate() {
  return {
    name: 'Gearbox side plate with bearing seats',
    kind: 'plate',
    params: { width: 200, height: 140, depth: 15 },
    holes: [
      { id: 'h1', size: 'M8', face: 'front', x: -90, y: -60, type: 'clearance' },
      { id: 'h2', size: 'M8', face: 'front', x: 90, y: -60, type: 'clearance' },
      { id: 'h3', size: 'M8', face: 'front', x: 90, y: 60, type: 'clearance' },
      { id: 'h4', size: 'M8', face: 'front', x: -90, y: 60, type: 'clearance' },
    ],
    cuts: [
      { id: 'c1', type: 'circle', face: 'front', x: -40, y: 0, diameter: 52, depth: 15, isThroughAll: true },
      { id: 'c2', type: 'circle', face: 'front', x: 40, y: 0, diameter: 62, depth: 15, isThroughAll: true },
    ],
    materialId: 'al-7075-t6',
    standards: ['ISO 2768-mK', 'ISO 15'],
    explanation: { tr: '200x140x15 mm yan plaka: Ø52 ve Ø62 rulman yuvaları (merkezler 80 mm), 4x M8.', en: '200x140x15 mm side plate with Ø52 and Ø62 bearing seats 80 mm apart and 4x M8.' },
    features: ['2 rulman yuvası', '80 mm eksen mesafesi', 'Al 7075-T6'],
  };
}

function ex3dFrame() {
  // Legs 40x40x680 on the floor (centre y = 340), top box 800x20x500 on top (centre y = 680 + 10), upright cylinder motor on the top surface (y = 700 + 100).
  const legs = [[-380, -210], [380, -210], [380, 210], [-380, 210]];
  return {
    name: "Machine frame with motor",
    isAssembly: true,
    parts: [
      ...legs.map(([x, z], i) => ({ name: `Leg ${i + 1}`, kind: "box", params: { width: 40, height: 680, depth: 40 }, position: { x, y: 340, z }, rotation: { x: 0, y: 0, z: 0 }, color: "#64748b" })),
      { name: "Top plate", kind: "box", params: { width: 800, height: 20, depth: 500 }, position: { x: 0, y: 690, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, color: "#94a3b8" },
      { name: "Motor Ø120 x 200", kind: "cylinder", params: { diameter: 120, length: 200 }, position: { x: 0, y: 800, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, color: "#0284c7" },
    ],
    standards: ["ISO 2768-mK"],
    explanation: { tr: "800x500 mm üst plakalı, 4 ayaklı makine şasesi ve üstünde dik Ø120x200 motor (hepsi zemin Y=0 üzerinden hesaplanmış).", en: "Machine frame with four 40x40 legs, an 800x500 top plate and an upright Ø120x200 motor, all positioned from the floor Y=0." },
    features: ["4 ayak 40x40", "800x500 üst plaka", "Motor üst yüzeyde"],
  };
}

const FIELDS_3D: FieldRow[] = [
  { field: 'name', type: 'string', meaning: 'Part or assembly name.' },
  { field: 'isAssembly + parts[]', type: 'boolean + array', meaning: 'FORMAT A. The list of parts must be called "parts" (other names are rejected and sent back for correction). Use for anything with more than one body.' },
  { field: 'kind', type: 'string', meaning: 'box, plate, cylinder, tube, L-bracket, U-channel, I-beam, gear-blank, pulley, bearing-race, keyway-shaft, hex-bolt, hex-nut, profile and others from the dictionary below. Unknown kinds are rejected; clear aliases (shaft, pipe, gear) are read as the matching kind with a warning.' },
  { field: 'params', type: 'object, mm', meaning: 'Size parameters of the kind: width, height, depth (plate thickness), diameter, innerDiameter, outerDiameter, length, module, teeth, bore, keyWidth, keyDepth, thickness, extrudeDepth. For hex-bolt and hex-nut give "size": "M10" or diameter 10, plus length. Missing or non-positive sizes are rejected.' },
  { field: 'position', type: '{x,y,z} mm', meaning: 'Centre of the part bounding box. Y is up, Y=0 is the floor.' },
  { field: 'rotation', type: '{x,y,z} degrees', meaning: 'Euler angles in degrees.' },
  { field: 'color', type: '"#rrggbb"', meaning: 'Display colour of the part.' },
  { field: 'holes[]', type: '{id,size,x,y,type}', meaning: 'Any part. size "M1".."M100" (anything else is rejected); face top | bottom | front | back | left | right (default front for plate, top otherwise); x,y in mm from the face centre; type clearance | tap | counterbore | countersink.' },
  { field: 'cuts[]', type: '{id,type,face,x,y,diameter|width+length,depth,isThroughAll}', meaning: 'type circle | slot | rect (others are rejected); face as for holes; x,y from face centre; depth in mm or isThroughAll true.' },
  { field: 'outer / inner / solidOp', type: '[{x,y}], [[{x,y}]], "extrude"|"revolve"', meaning: 'For kind "profile": outer polygon (counter-clockwise, 8-30 points), optional hole loops, and the operation (revolve uses x = radius, y = height).' },
  { field: 'materialId', type: 'string', meaning: 'al-6061-t6, al-7075-t6, steel-304, steel-s235, steel-4140, brass-c360, ti-6al-4v. Unknown values give a warning and the material is guessed from the prompt text.' },
  { field: 'standards[], explanation{tr,en}, features[]', type: 'string[], object, string[]', meaning: 'Documentation fields shown in the result card.' },
];

export const GUIDE_3D: TabGuide = {
  purpose: UI.tab3dPurpose,
  fields: FIELDS_3D,
  conventions: [
    T('Units are millimetres and degrees. Y is up, Y=0 is the floor, X is left-right, Z is front-back (front is +Z).', 'Birimler milimetre ve derecedir. Y yukarı, Y=0 zemin, X sağ-sol, Z ön-arkadır (ön +Z).'),
    T('A part position is the centre of its bounding box: a leg of height H on the floor has y = H/2; a plate of thickness t on a base of height H has y = H + t/2.', 'Parça konumu sınır kutusunun merkezidir: zeminde H yüksekliğindeki ayağın y değeri H/2\'dir; H yüksekliğindeki tabanın üstündeki t kalınlıklı plakanın y değeri H + t/2\'dir.'),
    T('Hole and cut coordinates are measured from the centre of the face, not from a corner.', 'Delik ve kesim koordinatları köşeden değil yüzün merkezinden ölçülür.'),
  ],
  limits: [
    T('Reply limit is 8000 tokens. A cut-off or invalid answer is sent back to the AI once with the exact errors; if it still fails you see the reason and nothing is added.', 'Cevap sınırı 8000 token. Kesilen veya geçersiz cevap, hataların tam listesiyle bir kez AI\'ya geri gönderilir; yine başarısız olursa nedenini görürsünüz ve hiçbir şey eklenmez.'),
    T('Only the listed part kinds and hole/cut types exist; there are no fillets, threads or sweeps in this JSON format.', 'Yalnızca listelenen parça türleri ve delik/kesim tipleri vardır; bu JSON biçiminde pah, diş veya süpürme yoktur.'),
    T('Parts are not mated automatically: the AI must compute every position so nothing floats or overlaps.', 'Parçalar otomatik eşleştirilmez: AI her konumu hesaplamalıdır ki hiçbir şey havada kalmasın veya çakışmasın.'),
  ],
  mistakes: [
    {
      wrong: '{ "name": "Leg", "kind": "box", "params": {"width":40,"height":720,"depth":40}, "position": {"x":0,"y":0,"z":0} }',
      right: '{ "name": "Leg", "kind": "box", "params": {"width":40,"height":720,"depth":40}, "position": {"x":0,"y":360,"z":0} }',
      why: T('Position is the centre. A leg standing on the floor needs y = height / 2.', 'Konum merkezdir. Zeminde duran ayağın y değeri yükseklik / 2 olmalıdır.'),
    },
    {
      wrong: '{ "name": "Shaft", "kind": "box", "params": {"width":25,"height":25,"depth":120} }',
      right: '{ "name": "Shaft", "kind": "cylinder", "params": {"diameter":25,"length":120} }',
      why: T('Round parts use round kinds (cylinder, tube, keyway-shaft). A box cannot be a shaft.', 'Yuvarlak parçalar yuvarlak türler kullanır (cylinder, tube, keyway-shaft). Kutu mil olamaz.'),
    },
    {
      wrong: '"holes": [{ "id": "h1", "size": "8 mm", "x": 5, "y": 5 }]   // from the corner',
      right: '"holes": [{ "id": "h1", "size": "M8", "x": -45, "y": -25, "type": "clearance" }]',
      why: T('Hole size must be an ISO size such as "M8" (anything else is rejected and sent back to the AI), and x,y are measured from the face centre.', 'Delik ölçüsü "M8" gibi bir ISO ölçüsü olmalıdır (başka her şey reddedilir ve AI\'ya geri gönderilir) ve x,y yüz merkezinden ölçülür.'),
    },
    {
      wrong: '{ "name": "Base plate", "kind": "plate", "params": {"width":200,"height":150,"depth":12}, "holes": [{"id":"h1","size":"M10","face":"top","x":85,"y":60}] }',
      right: '{ "name": "Base plate", "kind": "box", "params": {"width":200,"height":12,"depth":150}, "holes": [{"id":"h1","size":"M10","face":"top","x":85,"y":60}] }',
      why: T('A "plate" stands upright (thickness along Z, holes on face "front"). For a plate lying flat use "box" with height = thickness and holes on face "top".', '"plate" dik durur (kalınlık Z yönünde, delikler "front" yüzünde). Düz yatan plaka için yükseklik = kalınlık olan "box" kullanın ve delikleri "top" yüzüne koyun.'),
    },
    {
      wrong: '"cuts": [{ "id": "c1", "type": "pocket", "x": 0, "y": 0, "depth": 5 }]',
      right: '"cuts": [{ "id": "c1", "type": "rect", "face": "top", "x": 0, "y": 0, "width": 30, "length": 20, "depth": 5 }]',
      why: T('Cut types are circle, slot and rect; anything else is rejected and sent back to the AI for correction.', 'Kesim tipleri circle, slot ve rect\'tir; başka her şey reddedilir ve düzeltilmesi için AI\'ya geri gönderilir.'),
    },
  ],
  examples: [
    { title: T('Mounting plate, 4 holes', '4 delikli montaj plakası'), level: 1, prompt: 'Aluminium 6061-T6 mounting plate 120 x 80 x 10 mm with four M8 clearance holes, 45 mm and 25 mm from the centre in X and Y.', output: ex3dPlate },
    { title: T('Keyed drive shaft', 'Kamalı tahrik mili'), level: 1, prompt: 'Drive shaft Ø25 x 120 mm in 4140 steel with a DIN 6885 8x7 key seat.', output: ex3dShaft },
    { title: T('L-bracket with two holes', '2 delikli L braket'), level: 2, prompt: 'S235 L-bracket, legs 60 x 60 mm, 40 mm wide, 5 mm thick, two M6 clearance holes in the base leg 20 mm apart.', output: ex3dBracket },
    { title: T('Flange plate on pitch circle', 'Delik dairesinde flanş plakası'), level: 2, prompt: 'Stainless 304 flange plate 160 x 160 x 18 mm with a Ø60.3 through bore and 4x M16 clearance holes on a Ø125 pitch circle.', output: ex3dFlange },
    { title: T('Gearbox side plate', 'Dişli kutusu yan plakası'), level: 3, prompt: 'Gearbox side plate 200 x 140 x 15 mm in 7075-T6 with a Ø52 bearing seat and a Ø62 bearing seat, centres 80 mm apart on the horizontal axis, and four M8 holes 10 mm from the corners.', output: ex3dGearboxPlate() },
    { title: T('Machine frame with motor (assembly)', 'Motorlu makine şasesi (montaj)'), level: 3, prompt: 'Assembly: welded machine frame, four 40 x 40 x 680 legs at the corners of an 800 x 500 rectangle standing on the floor, an 800 x 20 x 500 top plate on the legs, and an upright Ø120 x 200 motor centred on the top plate.', output: ex3dFrame() },
  ],
};

// ─────────────────────────────────────────────────────────────────────────────
// Export text per tab (Copy Prompt / Download .md)
// ─────────────────────────────────────────────────────────────────────────────

const PROMPT_FOR: Record<'3d' | '2d' | 'flow', string> = {
  '3d': MASTER_AI_CAD_TRAINING_PROMPT,
  '2d': MASTER_2D_CAD_TRAINING_PROMPT,
  flow: MASTER_FLOW_AI_TRAINING_PROMPT,
};
// The Flow prompt's node catalog is now generated from the registry, so it needs no corrections block.
const ERRATA_FOR: Partial<Record<GuideTabId, string>> = { '2d': ERRATA_2D };
const TAB_TITLE: Record<GuideTabId, string> = {
  '3d': '3D CAD Training',
  '2d': '2D CAD Training',
  flow: 'Flow Calculation Training',
  axioms: 'Coordinate Rules',
  examples: '3D Worked Examples',
};
export const GUIDE_BY_TAB: Record<'3d' | '2d' | 'flow' | 'examples', TabGuide> = {
  '3d': GUIDE_3D,
  '2d': GUIDE_2D,
  flow: GUIDE_FLOW,
  examples: GUIDE_3D,
};

/** The text "Copy Prompt" puts on the clipboard: the prompt to paste into an external AI. */
export function getTabPromptText(tab: GuideTabId): string {
  if (tab === 'axioms') return `${CAD_COORDINATE_AXIOMS}\n${IMAGE_VISUAL_DECOMPOSITION_PROTOCOL}`;
  if (tab === 'examples') return examplesMarkdown(GUIDE_3D.examples);
  const errata = ERRATA_FOR[tab];
  return errata ? `${PROMPT_FOR[tab]}\n\n${errata}` : PROMPT_FOR[tab];
}

function fieldTable(rows: FieldRow[]): string {
  return ['| Field | Type | Meaning |', '|---|---|---|', ...rows.map((f) => `| \`${f.field}\` | ${f.type} | ${f.meaning} |`)].join('\n');
}

function examplesMarkdown(examples: GuideExample[]): string {
  return examples
    .map(
      (ex, i) =>
        `### Example ${i + 1}: ${ex.title.en} (${['simple', 'medium', 'complex'][ex.level - 1]})\n\nPrompt:\n\n> ${ex.prompt}\n\nExpected output:\n\n\`\`\`json\n${JSON.stringify(ex.output, null, 2)}\n\`\`\``,
    )
    .join('\n\n');
}

const GOOD_PROMPT_EN = [UI.check1, UI.check2, UI.check3, UI.check4, UI.check5, UI.check6].map((c) => `- ${c.en}`).join('\n');
const STEPS_EN = [UI.step1Title, UI.step2Title, UI.step3Title].map((s, i) => `${s.en}: ${[UI.step1Body, UI.step2Body, UI.step3Body][i].en}`).join('\n');

/** The whole tab as English Markdown (the "Download .md" file). */
export function getTabMarkdown(tab: GuideTabId): string {
  const head = `# AluCAD OS AI Guide: ${TAB_TITLE[tab]}\n\n## ${UI.threeSteps.en}\n\n${STEPS_EN}\n\n## ${UI.goodPrompt.en}\n\n${GOOD_PROMPT_EN}\n`;
  if (tab === 'axioms') {
    return `${head}\n## ${UI.tabAxiomsPurpose.en}\n\n\`\`\`\n${CAD_COORDINATE_AXIOMS}\n\`\`\`\n\n\`\`\`\n${IMAGE_VISUAL_DECOMPOSITION_PROTOCOL}\n\`\`\`\n`;
  }
  const g = tab === 'examples' ? GUIDE_3D : GUIDE_BY_TAB[tab];
  if (tab === 'examples') {
    return `${head}\n## ${UI.tabExamplesPurpose.en}\n\n${examplesMarkdown(g.examples)}\n`;
  }
  const list = (items: GuideText[]) => items.map((c) => `- ${c.en}`).join('\n');
  const mistakes = g.mistakes.map((m) => `- ${m.why.en}\n  - Wrong: \`${m.wrong}\`\n  - Right: \`${m.right}\``).join('\n');
  return [
    head,
    `## ${UI.whatFor.en}\n\n${g.purpose.en}`,
    `## ${UI.outputFormat.en}\n\n${fieldTable(g.fields)}`,
    `## ${UI.conventions.en}\n\n${list(g.conventions)}`,
    `## ${UI.limits.en}\n\n${list(g.limits)}`,
    `## ${UI.mistakes.en}\n\n${mistakes}`,
    tab === '3d' ? `## ${UI.tab3dExamplesNote.en}` : `## ${UI.examples.en}\n\n${examplesMarkdown(g.examples)}`,
    `## ${UI.systemPrompt.en}\n\n\`\`\`\n${getTabPromptText(tab)}\n\`\`\``,
  ].join('\n\n') + '\n';
}

export { MASTER_AI_CAD_TRAINING_PROMPT, MASTER_2D_CAD_TRAINING_PROMPT, MASTER_FLOW_AI_TRAINING_PROMPT, CAD_COORDINATE_AXIOMS, IMAGE_VISUAL_DECOMPOSITION_PROTOCOL, FEW_SHOT_CAD_TRAINING_EXAMPLES, ERRATA_2D as ERRATA_2D_TEXT, ERRATA_FLOW as ERRATA_FLOW_TEXT };
