/**
 * Parametric welded chassis templates built on the frame kernel.
 * Each template maps a few overall dimensions to centre-lines, plates and
 * gussets; the kernel does trimming, welds and the cut list.
 *
 * Tier: heuristic layout rules (closed sections, direct load paths, square cuts
 * where possible, bolted feet). Strength is only pre-checked with checkBeam().
 */

import {
  buildFrame, checkBeam, rolledSection, findOverlaps, isValidSection, sectionProps, solidPartId, FRAME_MATERIALS,
  type BeamCheck, type BeamCheckResult, type FrameResult, type FrameSpec,
  type GussetSpec, type HollowSection, type MemberSpec, type PanelSpec, type PlateSpec, type V3,
} from './frameKernel';
import { isRolled, type CutSpec, type SectionForm } from './sheetParts';
import { buildSheetBox } from './sheetBox';

export type ChassisTemplateId =
  | 'machine-table' | 'ladder-chassis' | 'trailer-chassis' | 'equipment-skid'
  | 'storage-rack' | 'robot-pedestal' | 'gantry-portal' | 'sheet-box' | 'outline-frame';

export interface ChassisParamDef {
  key: string;
  tr: string;
  en: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  def: number;
  /** Shown as a drop-down instead of a number box. */
  choices?: { v: number; tr: string; en: string }[];
}

export interface ChassisTemplate {
  id: ChassisTemplateId;
  tr: string;
  en: string;
  descTr: string;
  descEn: string;
  /** Default main section, height x width x wall. */
  section: HollowSection;
  params: ChassisParamDef[];
  /** Where a sheet can go; absent = no sheet option. */
  deck?: 'top' | 'bottom' | 'shelves';
}

/** flat = plain sheet, tray = long edges bent over the frame. */
export interface ChassisDeck {
  type: 'flat' | 'tray';
  t: number;
}

export type AdditionKind = 'cross' | 'long' | 'post' | 'plate';
export const PLATE_HOLES = ['none', 'M8', 'M10', 'M12', 'M16', 'M20'] as const;

/** A part the user added. Positions follow the frame, so it survives a change of the main sizes. */
export interface ChassisAddition {
  id: string;
  kind: AdditionKind;
  /** cross, post, plate: distance from the left end. long: offset from the centre line. mm */
  at: number;
  /** plate: offset from the centre line, mm. */
  z?: number;
  side?: 'both' | 'front' | 'rear';
  /** post: height above the frame, mm. */
  height?: number;
  /** post on both sides: joined by a bar at the top. */
  tie?: boolean;
  /** plate: length x width x thickness, mm. */
  size?: [number, number, number];
  holes?: (typeof PLATE_HOLES)[number];
  /** rack: shelf level, 1 = lowest. */
  level?: number;
  section?: HollowSection;
}

/**
 * Changes to single parts of a template. Keys are `${group}-${n}` for parts and
 * `${group}@${n}` for positions; the group is the English part name in kebab-case.
 */
export interface ChassisEdits {
  /** Section of a whole group, e.g. lighter cross-members. */
  sections?: Record<string, HollowSection>;
  /** Section of one member. */
  members?: Record<string, HollowSection>;
  /** Moved parts: distance from the left end (shelves: from the floor to the shelf face), mm. */
  pos?: Record<string, number>;
  removed?: string[];
  added?: ChassisAddition[];
}

export interface ChassisStation {
  key: string;
  axis: 'x' | 'y' | 'z';
  value: number;
  min: number;
  max: number;
}

/** One part of the frame as the editor shows it. */
export interface ChassisItem {
  key: string;
  group: string;
  name: string;
  type: 'member' | 'plate' | 'gusset' | 'panel';
  section?: HollowSection;
  /** Follows the main section, which the strength check uses. */
  main?: boolean;
  station?: ChassisStation;
  /** Id of the addition it belongs to. */
  added?: string;
  removed?: boolean;
}

export interface ChassisConfig {
  templateId: ChassisTemplateId;
  params?: Record<string, number>;
  section?: HollowSection;
  /** Overrides section.form: tube, bent U (channel) or closed bent box. */
  form?: SectionForm;
  deck?: ChassisDeck | null;
  materialId?: string;
  idPrefix?: string;
  lang?: 'tr' | 'en';
  edits?: ChassisEdits;
  /** How the sheet parts are cut; plasma parts get an allowance and are machined to size. */
  cut?: CutSpec;
  /** outline-frame: plan outline in mm as drawn in 2D (x right, y up); closed, any simple polygon. */
  outline?: { x: number; y: number }[];
}

export interface ChassisDesign extends FrameResult {
  template: ChassisTemplate;
  params: Record<string, number>;
  section: HollowSection;
  materialId: string;
  form: SectionForm;
  deck: ChassisDeck | null;
  check: (BeamCheckResult & { spanMm: number }) | null;
  /** Every part that can be selected, including the removed ones. */
  items: ChassisItem[];
  /** Parts that can be added now. */
  addable: AdditionKind[];
  /** Number of levels additions can stand on (rack shelves). */
  levels: number;
}

/** Groups that carry the checked load and always use the main section. */
const MAIN_GROUPS: Record<ChassisTemplateId, string[]> = {
  'machine-table': ['top-rail'], 'ladder-chassis': ['main-rail'], 'trailer-chassis': ['front-beam', 'main-rail'],
  'equipment-skid': ['skid-runner'], 'storage-rack': ['shelf-rail'], 'robot-pedestal': ['box-column'], 'gantry-portal': ['top-beam'], 'sheet-box': [], 'outline-frame': ['top-rail'],
};

const ADDABLE: Record<ChassisTemplateId, AdditionKind[]> = {
  'machine-table': ['cross', 'long', 'post', 'plate'], 'ladder-chassis': ['cross', 'long', 'post', 'plate'],
  'trailer-chassis': ['cross', 'long', 'post', 'plate'], 'equipment-skid': ['cross', 'long', 'post', 'plate'],
  'storage-rack': ['cross', 'long', 'plate'], 'robot-pedestal': [], 'gantry-portal': [], 'sheet-box': [], 'outline-frame': [],
};

/** Groups whose members lie in the plane of the main frame. */
const IN_PLANE = ['cross-member', 'top-cross-bar', 'top-end-rail', 'shelf-end-rail', 'shelf-mid-bar', 'diagonal'];

const slug = (en: string) => en.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const clampTo = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Where additions attach: rail centre lines and the cross-members between them. */
interface Bay { x0: number; x1: number; z: number; ys: number[]; crosses: (level: number) => number[]; crossGroup: string }

const P = (key: string, tr: string, en: string, def: number, min: number, max: number, step = 10, unit = 'mm'): ChassisParamDef =>
  ({ key, tr, en, unit, min, max, step, def });

const PAYLOAD = (def: number) => P('payload', 'Taşınacak yük', 'Payload', def, 0, 20000, 10, 'kg');

export const CHASSIS_TEMPLATES: ChassisTemplate[] = [
  {
    id: 'machine-table', tr: 'Makine Sehpası / Kaynak Masası', en: 'Machine Table / Welding Bench',
    descTr: 'Üst çerçeve, ayaklar, alt kuşak ve cıvatalı taban plakaları.', descEn: 'Top frame, legs, lower stretchers and bolted foot plates.',
    section: { h: 60, b: 60, t: 4 }, deck: 'top',
    params: [
      P('length', 'Uzunluk', 'Length', 1500, 400, 6000), P('width', 'Genişlik', 'Width', 800, 300, 3000),
      P('height', 'Yükseklik', 'Height', 850, 200, 2500), P('legPairs', 'Ayak çifti', 'Leg pairs', 2, 2, 5, 1, ''),
      P('crossBars', 'Üst ara kayıt', 'Top cross bars', 2, 0, 12, 1, ''), P('gusset', 'Köşe takviyesi (0 = yok)', 'Gusset size (0 = none)', 100, 0, 250),
      PAYLOAD(500),
    ],
  },
  {
    id: 'ladder-chassis', tr: 'Merdiven Tipi Araç Şasisi', en: 'Ladder Vehicle Chassis',
    descTr: 'İki ana taşıyıcı, traversler ve isteğe bağlı çapraz gergi.', descEn: 'Two main rails, cross-members and optional diagonal bracing.',
    section: { h: 100, b: 50, t: 4 }, deck: 'top',
    params: [
      P('length', 'Uzunluk', 'Length', 3000, 600, 12000), P('width', 'Dış genişlik', 'Overall width', 900, 300, 2600),
      P('wheelbase', 'Dingil mesafesi', 'Wheelbase', 2000, 300, 9000), P('crossBars', 'Travers sayısı', 'Cross-members', 5, 2, 20, 1, ''),
      P('bracing', 'Çapraz (0/1)', 'Diagonal bracing (0/1)', 1, 0, 1, 1, ''), PAYLOAD(800),
    ],
  },
  {
    id: 'trailer-chassis', tr: 'Römork Şasisi (Oklu)', en: 'Trailer Chassis with Drawbar',
    descTr: 'Merdiven şasi, A tipi çeki oku ve aks bağlantı plakaları.', descEn: 'Ladder frame, A-frame drawbar and axle mounting plates.',
    section: { h: 80, b: 40, t: 4 }, deck: 'top',
    params: [
      P('length', 'Kasa uzunluğu', 'Bed length', 2000, 800, 6000), P('width', 'Dış genişlik', 'Overall width', 1200, 600, 2400),
      P('drawbar', 'Ok uzunluğu', 'Drawbar length', 1200, 500, 2500), P('crossBars', 'Travers sayısı', 'Cross-members', 5, 3, 14, 1, ''),
      PAYLOAD(500),
    ],
  },
  {
    id: 'equipment-skid', tr: 'Ekipman Kızağı (Pompa / Motor)', en: 'Equipment Skid (Pump / Motor)',
    descTr: 'Kızak taşıyıcılar, işlenecek montaj pabuçları ve kaldırma mapaları.', descEn: 'Runners, machinable mounting pads and lifting lugs.',
    section: { h: 120, b: 80, t: 5 }, deck: 'bottom',
    params: [
      P('length', 'Uzunluk', 'Length', 2000, 600, 8000), P('width', 'Genişlik', 'Width', 900, 400, 2500),
      P('crossBars', 'Travers sayısı', 'Cross-members', 4, 2, 14, 1, ''), P('padSpacing', 'Pabuç aralığı', 'Pad spacing', 400, 150, 1800),
      PAYLOAD(1500),
    ],
  },
  {
    id: 'storage-rack', tr: 'Raf / Kafes Çerçeve', en: 'Rack / Cage Frame',
    descTr: 'Dört dikme, raf katları ve arka yüzde çapraz.', descEn: 'Four posts, shelf levels and diagonal bracing on the back.',
    section: { h: 50, b: 50, t: 3 }, deck: 'shelves',
    params: [
      P('length', 'Uzunluk', 'Length', 1800, 500, 4000), P('width', 'Derinlik', 'Depth', 600, 300, 1500),
      P('height', 'Yükseklik', 'Height', 1900, 500, 4000), P('levels', 'Raf katı', 'Shelf levels', 3, 1, 8, 1, ''),
      P('bracing', 'Çapraz (0/1)', 'Diagonal bracing (0/1)', 1, 0, 1, 1, ''), P('payload', 'Raf başına yük', 'Load per shelf', 200, 0, 5000, 10, 'kg'),
    ],
  },
  {
    id: 'robot-pedestal', tr: 'Robot / Makine Kaidesi', en: 'Robot / Machine Pedestal',
    descTr: 'Kutu kolon, ankraj plakası, bağlantı flanşı ve dört bayrak.', descEn: 'Box column, anchor plate, mounting flange and four gussets.',
    section: { h: 150, b: 150, t: 8 },
    params: [
      P('height', 'Yükseklik', 'Height', 600, 200, 2000), P('base', 'Taban plakası', 'Base plate', 450, 250, 1200),
      P('top', 'Üst flanş', 'Top plate', 280, 160, 800), P('plateT', 'Plaka kalınlığı', 'Plate thickness', 20, 8, 50, 1),
      P('gusset', 'Bayrak boyu', 'Gusset size', 120, 0, 400),
    ],
  },
  {
    id: 'gantry-portal', tr: 'Portal Vinç Çerçevesi', en: 'Gantry Portal Frame',
    descTr: 'Üst kiriş, A tipi eğik ayaklar ve teker plakaları.', descEn: 'Top beam, inclined A-legs and castor plates.',
    section: { h: 120, b: 80, t: 5 },
    params: [
      P('length', 'Açıklık', 'Span', 3000, 1000, 7000), P('height', 'Yükseklik', 'Height', 2600, 1000, 5000),
      P('width', 'Ayak açıklığı', 'Leg spread', 1400, 600, 3000), P('payload', 'Kaldırma yükü (orta nokta)', 'Lift load (mid-span)', 500, 0, 5000, 10, 'kg'),
    ],
  },
  {
    id: 'outline-frame', tr: 'Çizimden Şase (Serbest Kontur)', en: 'Frame from a Drawn Outline',
    descTr: '2D çizimdeki kapalı konturu verilen yükseklikte şaseye çevirir: alt ve üst çevre kayıtları, köşe ve ara dikmeler, üst ara kayıtlar.',
    descEn: 'Turns a closed 2D outline into a frame of the given height: lower and upper perimeter rails, corner and intermediate posts, top cross bars.',
    section: { h: 60, b: 60, t: 4 },
    params: [
      P('height', 'Yükseklik', 'Height', 800, 300, 4000), P('postSpacing', 'En büyük dikme aralığı', 'Max. post spacing', 1200, 300, 4000),
      P('crossBars', 'Üst ara kayıt', 'Top cross bars', 2, 0, 20, 1, ''),
      { ...P('midRail', 'Orta kuşak', 'Mid-height rail', 0, 0, 1, 1, ''), choices: [{ v: 0, tr: 'Yok', en: 'No' }, { v: 1, tr: 'Var', en: 'Yes' }] },
      PAYLOAD(500),
    ],
  },
  {
    id: 'sheet-box', tr: 'Sac Kutu Kaide (İçi Izgaralı)', en: 'Sheet Box Base (Ribbed Grid)',
    descTr: 'Yalnız sacdan: üst ve alt sac, dört duvar, içte geçmeli feder ızgarası. Kaynaktan sonra işlenecek yüzeyler paylı.',
    descEn: 'Plate only: top and bottom plate, four walls, slotted rib grid inside. Faces machined after welding carry an allowance.',
    section: { h: 300, b: 12, t: 12 },
    params: [
      P('length', 'Uzunluk', 'Length', 1200, 300, 6000), P('width', 'Genişlik', 'Width', 800, 200, 3000),
      P('height', 'Yükseklik (işlenmiş)', 'Height (machined)', 300, 80, 1500),
      P('topT', 'Üst sac', 'Top plate', 25, 6, 80, 1), P('bottomT', 'Alt sac', 'Bottom plate', 15, 5, 60, 1),
      P('wallT', 'Duvar sacı', 'Wall plate', 12, 4, 40, 1), P('ribT', 'Feder sacı', 'Rib plate', 10, 4, 40, 1),
      P('crossRibs', 'Çapraz feder', 'Cross ribs', 3, 0, 20, 1, ''), P('longRibs', 'Boyuna feder', 'Long ribs', 1, 0, 10, 1, ''),
      P('holes', 'Hafifletme deliği (0/1)', 'Lightening holes (0/1)', 1, 0, 1, 1, ''),
      P('machining', 'Kaynak sonrası işleme payı', 'Machining allowance after welding', 5, 0, 15, 0.5),
      P('machineBottom', 'Alt yüzey de işlenir (0/1)', 'Machine the bottom too (0/1)', 0, 0, 1, 1, ''),
      {
        ...P('wallForm', 'Yükseklik / duvar', 'Height / walls from', 0, 0, 3, 1, ''),
        choices: [
          { v: 0, tr: 'Sac duvar', en: 'Plate walls' },
          { v: 1, tr: 'U profil (UPN)', en: 'U channel (UPN)' },
          { v: 2, tr: 'I profil (IPE)', en: 'I beam (IPE)' },
          { v: 3, tr: 'Kutu profil', en: 'Box section' },
        ],
      },
      {
        ...P('tabs', 'Tırnak-yuva geçme', 'Tab and slot', 1, 0, 1, 1, ''),
        choices: [{ v: 1, tr: 'Var (ölçü tutar)', en: 'Yes (self-locating)' }, { v: 0, tr: 'Yok', en: 'No' }],
      },
      PAYLOAD(2000),
    ],
  },
];

export const getChassisTemplate = (id: string) => CHASSIS_TEMPLATES.find((t) => t.id === id);

export function resolveChassisParams(t: ChassisTemplate, given: Record<string, number> = {}): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of t.params) {
    const raw = Number(given[p.key]);
    const v = given[p.key] != null && Number.isFinite(raw) ? raw : p.def;
    const clamped = Math.min(p.max, Math.max(p.min, v));
    out[p.key] = p.unit === '' ? Math.round(clamped) : clamped;
  }
  return out;
}

const spread = (n: number, from: number, to: number) =>
  n <= 1 ? [(from + to) / 2] : Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));

/** Smaller square tube for bracing. */
const braceOf = (s: HollowSection): HollowSection => {
  const side = Math.max(25, Math.min(60, Math.round((Math.min(s.b, s.h) * 0.7) / 5) * 5));
  return { b: side, h: side, t: Math.min(s.t, 3), form: s.form };
};

type Built = FrameSpec & { check?: Omit<BeamCheck, 'selfKg' | 'section'> & { railLengthMm: number } };

/** L-shaped default outline (mm) used until a drawing is given. */
export const DEFAULT_OUTLINE: { x: number; y: number }[] = [
  { x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 800 }, { x: 800, y: 800 }, { x: 800, y: 1600 }, { x: 0, y: 1600 },
];

/**
 * Clean plan outline: drops the repeated closing point, near-duplicate and collinear points,
 * turns it counter-clockwise and centres it on its bounding box. Returns null below 3 corners.
 */
export function cleanOutline(raw?: { x: number; y: number }[]): { x: number; y: number }[] | null {
  if (!raw) return null;
  let p = raw.filter((q) => Number.isFinite(q?.x) && Number.isFinite(q?.y)).map((q) => ({ x: q.x, y: q.y }));
  p = p.filter((q, i) => { const n = p[(i + 1) % p.length]; return Math.hypot(n.x - q.x, n.y - q.y) > 1; });
  for (let changed = true; changed && p.length > 3;) {
    changed = false;
    for (let i = 0; i < p.length; i++) {
      const [a, b, c] = [p[(i - 1 + p.length) % p.length], p[i], p[(i + 1) % p.length]];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (Math.abs(cross) < 1e-6 * Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(c.x - b.x, c.y - b.y) + 1e-9) { p.splice(i, 1); changed = true; break; }
    }
  }
  if (p.length < 3) return null;
  const area = p.reduce((s2, a, i) => { const b = p[(i + 1) % p.length]; return s2 + a.x * b.y - b.x * a.y; }, 0) / 2;
  if (Math.abs(area) < 1) return null;
  if (area < 0) p.reverse();
  const xs = p.map((q) => q.x);
  const ys = p.map((q) => q.y);
  const [cx, cy] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  return p.map((q) => ({ x: Math.round((q.x - cx) * 10) / 10, y: Math.round((q.y - cy) * 10) / 10 }));
}

/** Moves every edge of a counter-clockwise loop inwards by d, mitred corners. */
function insetLoop(p: { x: number; y: number }[], d: number): { x: number; y: number }[] {
  const nrm = (a: { x: number; y: number }, b: { x: number; y: number }) => { const l = Math.hypot(b.x - a.x, b.y - a.y); return { x: -(b.y - a.y) / l, y: (b.x - a.x) / l }; };
  return p.map((q, i) => {
    const [a, b] = [p[(i - 1 + p.length) % p.length], p[(i + 1) % p.length]];
    const [n1, n2] = [nrm(a, q), nrm(q, b)];
    const f = d / Math.max(0.25, 1 + n1.x * n2.x + n1.y * n2.y);
    return { x: q.x + (n1.x + n2.x) * f, y: q.y + (n1.y + n2.y) * f };
  });
}

export function buildChassis(cfg: ChassisConfig): ChassisDesign {
  const template = getChassisTemplate(cfg.templateId) || CHASSIS_TEMPLATES[0];
  const p = resolveChassisParams(template, cfg.params);
  const materialId = cfg.materialId && FRAME_MATERIALS[cfg.materialId] ? cfg.materialId : 'steel-s235';
  if (template.id === 'sheet-box') {
    const box = buildSheetBox(p as unknown as Parameters<typeof buildSheetBox>[0], materialId, cfg.idPrefix || 'frame');
    const items: ChassisItem[] = box.parts.map((q) => ({ key: q.id.slice((cfg.idPrefix || 'frame').length + 1), group: slug(q.name), name: q.name, type: 'plate' as const }));
    return { ...box, template, params: p, section: template.section, materialId, form: 'tube', deck: null, items, addable: [], levels: 0 };
  }
  const { bendFactor } = FRAME_MATERIALS[materialId];
  const form: SectionForm = cfg.form || cfg.section?.form || 'tube';
  // Rolled forms take the catalogue size at least as stiff as the given tube
  const shaped = (q: HollowSection): HollowSection =>
    form === 'tube' ? { h: q.h, b: q.b, t: q.t } : isRolled(form) ? rolledSection(form as 'upn', { h: q.h, b: q.b, t: q.t }) : { h: q.h, b: q.b, t: q.t, form, r: bendFactor * q.t };
  const base = cfg.section && isValidSection(shaped(cfg.section)) ? cfg.section : template.section;
  const s = shaped(base);
  /** Square section for legs and posts: b x b, or for rolled forms the catalogue size at least as stiff as a b x b tube. */
  const squareOf = (q: HollowSection): HollowSection => (isRolled(form) ? shaped({ h: base.b, b: base.b, t: base.t }) : { ...q, h: q.b });
  const deckT = Math.min(10, Math.max(1, Number(cfg.deck?.t) || 3));
  const deck: ChassisDeck | null = cfg.deck && template.deck ? { type: cfg.deck.type === 'tray' ? 'tray' : 'flat', t: deckT } : null;
  const dk = deck ? deck.t : 0;
  // Bent edge: deep enough for the press brake, and clear of the lower frame edge
  const edge = deck?.type === 'tray' ? Math.max(Math.ceil(Math.max(7, bendFactor + 2) * dk), Math.min(60, Math.round(s.h * 0.5))) : 0;
  // Bent sections may carry a sharp cover edge, so the tray corner radius needs room
  const gap = form === 'tube' ? 1 : Math.max(1, bendFactor * dk);
  /** Width the bent edges add on each side; the frame shrinks by it to keep the overall size. */
  const side = edge ? dk + gap : 0;
  const deckIssues = edge > s.h - 5 ? [`Tray edge ${edge} mm is deeper than the ${s.h} mm frame: use a thinner sheet or a flat one`] : [];
  const tr = cfg.lang !== 'en';
  const groups = new Map<string, string>();
  const n = (a: string, b: string) => {
    const label = tr ? a : b;
    groups.set(label, slug(b));
    return label;
  };
  const members: MemberSpec[] = [];
  const plates: PlateSpec[] = [];
  const gussets: GussetSpec[] = [];
  const panels: PanelSpec[] = [];
  const edits = cfg.edits ?? {};
  const added = (edits.added ?? []).filter((q) => ADDABLE[template.id].includes(q.kind));
  const gone = new Set(edits.removed);
  const items: ChassisItem[] = [];
  const stations = new Map<string, ChassisStation>();
  const layoutIssues: string[] = [];
  const frameBay: { current?: Bay } = {};
  const counts: Record<string, number> = {};
  const nextKey = (group: string) => `${group}-${(counts[group] = (counts[group] ?? 0) + 1)}`;
  const own = (q?: HollowSection) => (q && isValidSection(q) ? (q.form && q.form !== 'tube' ? { ...q, r: bendFactor * q.t } : q) : undefined);
  /** Section of a group after the user's change. */
  const sec = (group: string, base: HollowSection) => own(edits.sections?.[group]) ?? base;
  /** Positions of a group; moved ones are kept inside lo..hi. */
  const at = (group: string, values: number[], lo: number, hi: number, axis: 'x' | 'y', origin: number) =>
    values.map((v, i) => {
      const key = `${group}@${i + 1}`;
      const moved = edits.pos?.[key];
      const value = moved != null && Number.isFinite(moved) ? clampTo(origin + moved, lo, hi) : v;
      stations.set(key, { key, axis, value: value - origin, min: lo - origin, max: hi - origin });
      return { key, v: value, on: !gone.has(`${group}-${i + 1}`) };
    });
  const addedCross = (x0: number, x1: number) =>
    added.filter((q) => q.kind === 'cross').map((q) => clampTo(-p.length / 2 + q.at, x0, x1));
  const panel = (name: string, x: number, z: number, y: number, dir: 1 | -1 = 1, freeEnds = false, cx = 0) => {
    if (!deck || deckIssues.length) return;
    const group = groups.get(name) ?? slug(name);
    const key = nextKey(group);
    const removed = gone.has(key);
    items.push({ key, group, name, type: 'panel', removed });
    if (!removed) panels.push({ key, name, x: [cx - x, cx + x], z: [-z, z], y, dir, t: dk, flange: edge, gap, freeEnds });
  };
  const deckMass = () => panels.slice(0, 1).reduce((k, q) => k + ((q.x[1] - q.x[0]) * (q.z[1] - q.z[0] + 2 * q.flange) * q.t * FRAME_MATERIALS[materialId].densityGCm3) / 1e6, 0);
  interface MemberExtra { cutTo?: V3; station?: string; flush?: 'bottom'; addition?: ChassisAddition; group?: string }
  /**
   * Adds a member. `section` is the template's choice; the user's group or single
   * section replaces it, with the upper faces kept level (flush: the lower ones).
   */
  const m = (name: string, from: V3, to: V3, section = s, extra: MemberExtra = {}): string => {
    const { station, flush, addition, cutTo } = extra;
    const group = extra.group ?? groups.get(name) ?? slug(name);
    const key = nextKey(addition ? addition.id : group);
    const main = !addition && MAIN_GROUPS[template.id].includes(group);
    const q = main ? section : own(addition ? addition.section : edits.members?.[key]) ?? sec(group, section);
    const dy = Math.abs(from[1] - to[1]) < 1e-6 ? ((section.h - q.h) / 2) * (flush ? -1 : 1) : 0;
    const removed = gone.has(key);
    items.push({ key, group, name, type: 'member', section: q, main, station: station ? stations.get(station) : undefined, added: addition?.id, removed });
    if (!removed) members.push({ key, name, from: [from[0], from[1] + dy, from[2]], to: [to[0], to[1] + dy, to[2]], section: q, ...(cutTo && { cutTo }) });
    return key;
  };
  interface PlateExtra { /** The member it belongs to; it goes when that member goes. */ on?: string; station?: string; addition?: ChassisAddition }
  const plate = (spec: PlateSpec, { on, station, addition }: PlateExtra = {}) => {
    const group = groups.get(spec.name) ?? slug(spec.name);
    const key = nextKey(addition ? addition.id : group);
    const removed = gone.has(key);
    items.push({ key, group, name: spec.name, type: 'plate', added: addition?.id, station: station ? stations.get(station) : undefined, removed });
    if (!removed && !(on && gone.has(on))) plates.push({ ...spec, key });
  };
  const gusset = (spec: GussetSpec, on?: string) => {
    const group = groups.get(spec.name) ?? slug(spec.name);
    const key = nextKey(group);
    const removed = gone.has(key);
    items.push({ key, group, name: spec.name, type: 'gusset', removed });
    if (!removed && !(on && gone.has(on))) gussets.push({ ...spec, key });
  };

  const corners4 = (dx: number, dz: number): [number, number][] => [[-dx, -dz], [dx, -dz], [dx, dz], [-dx, dz]];

  const footPlate = (x: number, z: number, side: number, t: number, on: string) =>
    plate({
      name: n('Taban plakası', 'Foot plate'), center: [x, t / 2, z], size: [side, t, side],
      holes: { size: 'M12', type: 'clearance', at: corners4(side / 2 - 18, side / 2 - 18) },
    }, { on });

  const builders: Record<ChassisTemplateId, () => Built['check']> = {
    'sheet-box': () => undefined, // built by buildSheetBox above
    'outline-frame': () => {
      // Plan: 2D x → X, 2D y → -Z (seen from above the drawing reads the same way)
      const plan = cleanOutline(cfg.outline) ?? cleanOutline(DEFAULT_OUTLINE)!;
      const c = insetLoop(plan, s.b / 2).map((q) => ({ x: q.x, z: -q.y }));
      const post = squareOf(s);
      // The two rings and a post stub between them need room
      const H = Math.max(p.height, 2 * s.h + 2 * post.b + (p.midRail ? s.h + 2 * post.b : 0));
      const yB = s.h / 2;
      const yT = H - s.h / 2;
      const ring = (y: number, name: string) => c.forEach((q, i) => {
        const e = c[(i + 1) % c.length];
        m(name, [q.x, y, q.z], [e.x, y, e.z]);
      });
      ring(yB, n('Alt çevre kaydı', 'Bottom rail'));
      ring(yT, n('Üst çevre kaydı', 'Top rail'));
      // Corner posts, plus intermediate posts on long edges (posts listed in order round the loop)
      const postAt: [number, number][] = [];
      c.forEach((q, i) => {
        const e = c[(i + 1) % c.length];
        const len = Math.hypot(e.x - q.x, e.z - q.z);
        const k = Math.max(1, Math.ceil(len / p.postSpacing));
        for (let j = 0; j < k; j++) postAt.push([q.x + ((e.x - q.x) * j) / k, q.z + ((e.z - q.z) * j) / k]);
      });
      for (const [x, z] of postAt) m(n('Dikme', 'Post'), [x, yB, z], [x, yT, z], post);
      // Mid-height rail runs post to post, so it never passes through an intermediate post
      if (p.midRail) {
        postAt.forEach(([x, z], i) => {
          const [x2, z2] = postAt[(i + 1) % postAt.length];
          m(n('Orta kuşak', 'Mid rail'), [x, H / 2, z], [x2, H / 2, z2]);
        });
      }
      // Top cross bars along Z, cut to the inside of the outline
      const xs = c.map((q) => q.x);
      const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
      // Keep bars clear of edges that run along Z at a corner's x
      const bars = spread(p.crossBars + 2, x0, x1).slice(1, -1).filter((x) => xs.every((vx) => Math.abs(x - vx) > 1.5 * s.b));
      let longest = 0;
      for (const x of bars) {
        const hits: number[] = [];
        c.forEach((q, i) => {
          const e = c[(i + 1) % c.length];
          if ((q.x - x) * (e.x - x) < 0) hits.push(q.z + ((x - q.x) / (e.x - q.x)) * (e.z - q.z));
        });
        hits.sort((a, b) => a - b);
        for (let i = 0; i + 1 < hits.length; i += 2) {
          if (hits[i + 1] - hits[i] < 3 * s.b) continue;
          longest = Math.max(longest, hits[i + 1] - hits[i]);
          m(n('Üst ara kayıt', 'Top cross bar'), [x, yT, hits[i]], [x, yT, hits[i + 1]]);
        }
      }
      const edges = c.map((q, i) => Math.hypot(c[(i + 1) % c.length].x - q.x, c[(i + 1) % c.length].z - q.z));
      const spanMm = Math.min(p.postSpacing, Math.max(...edges));
      return { spanMm, beams: 2, payloadKg: p.payload / Math.max(1, postAt.length / 2), load: 'uniform', railLengthMm: spanMm };
    },
    'machine-table': () => {
      const L = p.length;
      const W = p.width - 2 * side;
      const H = p.height - dk;
      const x = L / 2 - s.b / 2;
      const z = W / 2 - s.b / 2;
      panel(n('Üst tabla sacı', 'Top sheet'), L / 2, W / 2, H);
      const yT = H - s.h / 2;
      const ft = 10;
      for (const sz of [1, -1]) m(n('Üst boy kayıt', 'Top rail'), [-x, yT, sz * z], [x, yT, sz * z]);
      for (const sx of [-1, 1]) m(n('Üst en kayıt', 'Top end rail'), [sx * x, yT, -z], [sx * x, yT, z]);
      const leg = sec('leg', squareOf(s));
      const legs = at('leg', spread(p.legPairs, -x, x), -x, x, 'x', -L / 2);
      const legKeys = new Map<number, string[]>();
      for (const q of legs) {
        legKeys.set(q.v, [1, -1].map((sz) => {
          const key = m(n('Ayak', 'Leg'), [q.v, yT, sz * z], [q.v, ft, sz * z], squareOf(s), { station: q.key });
          footPlate(q.v, sz * z, Math.max(100, leg.b + 60), ft, key);
          return key;
        }));
      }
      const legX = legs.map((q) => q.v).sort((a, b) => a - b);
      const yS = Math.max(ft + 60 + s.h / 2, Math.min(180, H * 0.22));
      if (H > 400) {
        for (const lx of [legX[0], legX[legX.length - 1]]) m(n('Alt en kuşak', 'End stretcher'), [lx, yS, -z], [lx, yS, z]);
        // Operator side (+Z) stays open
        for (let i = 0; i < legX.length - 1; i++) m(n('Alt boy kuşak', 'Rear stretcher'), [legX[i], yS, -z], [legX[i + 1], yS, -z]);
      }
      const bars = at('top-cross-bar', spread(p.crossBars + 2, -x, x).slice(1, -1), -x + s.b, x - s.b, 'x', -L / 2);
      for (const q of bars) m(n('Üst ara kayıt', 'Top cross bar'), [q.v, yT, -z], [q.v, yT, z], s, { station: q.key });
      const crosses = [-x, ...bars.filter((q) => q.on).map((q) => q.v), x];
      frameBay.current = { x0: -x + s.b, x1: x - s.b, z, ys: [yT], crosses: () => crosses, crossGroup: 'top-cross-bar' };
      const gaps = legX.slice(1).map((v, i) => v - legX[i]);
      const g = Math.min(p.gusset, (Math.min(...gaps) - leg.b) / 3, H / 4);
      if (g >= 30) {
        legX.forEach((lx, i) => {
          for (const dir of [1, -1]) {
            const outside = (i === 0 && dir < 0) || (i === legX.length - 1 && dir > 0);
            if (outside && L / 2 - dir * lx - leg.b / 2 < g + 10) continue;
            [1, -1].forEach((sz, k) => {
              gusset({ name: n('Köşe bayrağı', 'Corner gusset'), at: [lx + (dir * leg.b) / 2, H - s.h, sz * z], a: [dir, 0, 0], b: [0, -1, 0], legMm: Math.round(g), thicknessMm: 6 }, legKeys.get(lx)?.[k]);
            });
          }
        });
      }
      // An overhang a has the moment of a simple span 2a: q a²/2 = q (2a)²/8
      const moved = legs.some((q) => edits.pos?.[q.key] != null);
      const spanMm = moved ? Math.max(...gaps.map((v) => v + s.b), 2 * (L / 2 + legX[0]), 2 * (L / 2 - legX[legX.length - 1])) : L / (p.legPairs - 1);
      return { spanMm, beams: 2, payloadKg: (p.payload * spanMm) / L, load: 'uniform', railLengthMm: spanMm };
    },

    'ladder-chassis': () => {
      const L = p.length;
      const W = p.width - 2 * side;
      const z = W / 2 - s.b / 2;
      const y = s.h / 2;
      panel(n('Platform sacı', 'Deck sheet'), L / 2, W / 2, s.h);
      for (const sz of [1, -1]) m(n('Ana taşıyıcı', 'Main rail'), [-L / 2, y, sz * z], [L / 2, y, sz * z]);
      const [lo, hi] = [-L / 2 + s.b / 2, L / 2 - s.b / 2];
      const bars = at('cross-member', spread(p.crossBars, lo, hi), lo, hi, 'x', -L / 2);
      for (const q of bars) m(n('Travers', 'Cross-member'), [q.v, y, -z], [q.v, y, z], s, { station: q.key });
      const crosses = bars.filter((q) => q.on).map((q) => q.v);
      frameBay.current = { x0: lo, x1: hi, z, ys: [y], crosses: () => crosses, crossGroup: 'cross-member' };
      const xs = [...crosses, ...addedCross(lo, hi)].sort((a, b) => a - b);
      if (p.bracing) {
        const br = sec('diagonal', braceOf(s));
        const wide = Math.max(s.b, sec('cross-member', s).b);
        xs.slice(0, -1).forEach((x0, i) => {
          const clear = wide / 2 + br.b + 10;
          const a = x0 + clear;
          const b = xs[i + 1] - clear;
          if (b - a < 80) return;
          const dir = i % 2 ? -1 : 1;
          m(n('Çapraz', 'Diagonal'), [a, y, -dir * z], [b, y, dir * z], braceOf(s));
        });
      }
      const span = Math.min(p.wheelbase, L);
      return { spanMm: span, beams: 2, payloadKg: p.payload, load: 'uniform', railLengthMm: L };
    },

    'trailer-chassis': () => {
      const { length: L, drawbar: D } = p;
      const W = p.width - 2 * side;
      const pt = 10;
      panel(n('Kasa taban sacı', 'Bed floor sheet'), L / 2, W / 2, pt + s.h);
      const y = pt + s.h / 2;
      const z = W / 2 - s.b / 2;
      const xf = L / 2 - s.b / 2;
      // Front beam runs through so the drawbar lands on one clean face
      m(n('Ön travers', 'Front beam'), [xf, y, -W / 2], [xf, y, W / 2]);
      for (const sz of [1, -1]) m(n('Ana taşıyıcı', 'Main rail'), [-L / 2, y, sz * z], [xf, y, sz * z]);
      const [lo, hi] = [-L / 2 + s.b / 2, xf - s.b];
      const bars = at('cross-member', spread(p.crossBars, lo, xf).slice(0, -1), lo, hi, 'x', -L / 2);
      for (const q of bars) m(n('Travers', 'Cross-member'), [q.v, y, -z], [q.v, y, z], s, { station: q.key });
      const crosses = [...bars.filter((q) => q.on).map((q) => q.v), xf];
      frameBay.current = { x0: lo, x1: hi, z, ys: [y], crosses: () => crosses, crossGroup: 'cross-member' };
      const bar = sec('drawbar', s);
      const xn = L / 2 + D;
      const z0 = Math.min(W / 2 - bar.b * 1.5, D * 0.6);
      // Both legs meet at the nose plate without overlapping
      let off = bar.b / 2;
      for (let i = 0; i < 8; i++) off = (bar.b / 2) / Math.cos(Math.atan2(z0 - off, xn - xf));
      for (const sz of [1, -1]) {
        m(n('Çeki oku', 'Drawbar'), [xf, y, sz * z0], [xn, y, sz * off], s, { cutTo: [1, 0, 0] });
      }
      plate({ name: n('Kaplin plakası', 'Coupler plate'), center: [xn + pt / 2, y, 0], size: [pt, s.h + 2 * pt, Math.round(4 * off + 30)] });
      const xa = -L * 0.05;
      for (const sz of [1, -1]) {
        plate({
          name: n('Aks plakası', 'Axle plate'), center: [xa, pt / 2, sz * z], size: [200, pt, Math.max(100, s.b + 60)],
          holes: { size: 'M12', type: 'clearance', at: corners4(80, Math.max(100, s.b + 60) / 2 - 14) },
        });
      }
      // Central axle: both halves cantilever, M = q(L/2)²/2 = qL²/8, same as a simple span L
      return { spanMm: L, beams: 2, payloadKg: p.payload, load: 'uniform', railLengthMm: L };
    },

    'equipment-skid': () => {
      const L = p.length;
      const W = p.width - 2 * side;
      const z = W / 2 - s.b / 2;
      const y = dk + s.h / 2;
      panel(n('Alt sac (damlama tavası)', 'Bottom sheet (drip pan)'), L / 2, W / 2, dk, -1);
      for (const sz of [1, -1]) m(n('Kızak taşıyıcı', 'Skid runner'), [-L / 2, y, sz * z], [L / 2, y, sz * z]);
      const [lo, hi] = [-L / 2 + s.b / 2, L / 2 - s.b / 2];
      const bars = at('cross-member', spread(p.crossBars, -L / 2 + s.b * 1.5, L / 2 - s.b * 1.5), lo, hi, 'x', -L / 2)
        .map((q) => ({ ...q, member: m(n('Travers', 'Cross-member'), [q.v, y, -z], [q.v, y, z], s, { station: q.key }) }));
      const crosses = bars.filter((q) => q.on).map((q) => q.v);
      frameBay.current = { x0: lo, x1: hi, z, ys: [y], crosses: () => crosses, crossGroup: 'cross-member' };
      const pad = 120;
      const pz = Math.min(p.padSpacing / 2, z - s.b / 2 - pad / 2 - 10);
      if (pz > pad / 2) {
        for (const q of bars) for (const sz of [1, -1]) {
          plate({
            name: n('Montaj pabucu (kaynak sonrası işlenir)', 'Mounting pad (machine after welding)'),
            center: [q.v, dk + s.h + 10, sz * pz], size: [Math.max(120, s.b + 40), 20, pad],
            holes: { size: 'M16', type: 'tap', at: [[0, 0]] },
          }, { on: q.member });
        }
      }
      for (const sx of [-1, 1]) for (const sz of [1, -1]) {
        plate({ name: n('Kaldırma mapası', 'Lifting lug'), center: [sx * (L / 2 - 60), dk + s.h + 45, sz * z], size: [80, 90, 15], boreZ: 26 });
      }
      return { spanMm: L, beams: 2, payloadKg: p.payload, load: 'uniform', railLengthMm: L };
    },

    'storage-rack': () => {
      const L = p.length;
      const W = p.width - 2 * side;
      const H = p.height - dk;
      const x = L / 2 - s.b / 2;
      const z = W / 2 - s.b / 2;
      const ft = 8;
      // Rolled posts are not square and can be wider than the rails: keep them inside the outline
      const postW = Math.max(s.b, ...(['h', 'b'] as const).map((k) => sec('post', squareOf(s))[k]));
      const [px, pz] = [L / 2 - postW / 2, W / 2 - postW / 2];
      for (const sx of [-1, 1]) for (const sz of [1, -1]) {
        const key = m(n('Dikme', 'Post'), [sx * px, ft, sz * pz], [sx * px, H, sz * pz], squareOf(s));
        footPlate(sx * px, sz * pz, Math.max(90, postW + 50), ft, key);
      }
      const top = H - s.h / 2;
      // The top shelf closes the frame and follows the height
      const lower = at('shelf', p.levels === 1 ? [] : spread(p.levels, 150 + s.h / 2, top).slice(0, -1), ft + s.h, top - s.h - 60, 'y', -s.h / 2);
      const shelves = [...lower, { key: '', v: top }].sort((a, b) => a.v - b.v);
      const ys = shelves.map((q) => q.v);
      // End rails sit against the inner face of the posts, so a wide rolled post leaves no gap at the sheet
      const xe = postW > s.b ? L / 2 - postW - s.b / 2 : x;
      const crosses = (level: number) => [-xe, ...(gone.has(`shelf-mid-bar-${level + 1}`) ? [] : [0]), xe];
      frameBay.current = { x0: -xe + s.b, x1: xe - s.b, z, ys, crosses, crossGroup: 'shelf-mid-bar' };
      // The top sheet covers the posts, the others fit between the end rails
      ys.forEach((y, i) => panel(n('Raf sacı', 'Shelf sheet'), i === ys.length - 1 ? L / 2 : xe - s.b / 2, W / 2, y + s.h / 2, 1, i < ys.length - 1));
      for (const { key, v: y } of shelves) {
        const on = key ? { station: key } : {};
        for (const sz of [1, -1]) m(n('Raf boy kaydı', 'Shelf rail'), [-x, y, sz * z], [x, y, sz * z], s, on);
        for (const sx of [-1, 1]) m(n('Raf en kaydı', 'Shelf end rail'), [sx * xe, y, -z], [sx * xe, y, z], s, on);
        m(n('Raf orta kaydı', 'Shelf mid bar'), [0, y, -z], [0, y, z], s, on);
      }
      if (p.bracing) {
        const br = sec('back-diagonal', braceOf(s));
        ys.slice(0, -1).forEach((y0, i) => {
          const clear = s.h / 2 + br.b * 1.5 + 10;
          const a = y0 + clear;
          const b = ys[i + 1] - clear;
          if (b - a < 80) return;
          const dir = i % 2 ? -1 : 1;
          m(n('Arka çapraz', 'Back diagonal'), [-dir * x, a, -z], [dir * x, b, -z], braceOf(s));
        });
      }
      return { spanMm: L - s.b, beams: 2, payloadKg: p.payload, load: 'uniform', railLengthMm: L };
    },

    'robot-pedestal': () => {
      const { height: H, base, top, plateT: t } = p;
      const col: HollowSection = squareOf(s);
      const B = Math.max(base, s.b + 100);
      const T = Math.max(top, s.b + 20);
      m(n('Kutu kolon', 'Box column'), [0, t, 0], [0, H - t, 0], col);
      plate({ name: n('Ankraj plakası', 'Anchor plate'), center: [0, t / 2, 0], size: [B, t, B], holes: { size: 'M16', type: 'clearance', at: corners4(B / 2 - 35, B / 2 - 35) } });
      plate({ name: n('Bağlantı flanşı', 'Mounting flange'), center: [0, H - t / 2, 0], size: [T, t, T], holes: { size: 'M12', type: 'tap', at: corners4(T / 2 - 22, T / 2 - 22) } });
      const g = Math.min(p.gusset, (B - s.b) / 2 - 5, (H - 2 * t) * 0.7);
      if (g >= 30) {
        for (const d of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]] as V3[]) {
          gusset({ name: n('Kolon bayrağı', 'Column gusset'), at: [d[0] * (s.b / 2), t, d[2] * (s.b / 2)], a: d, b: [0, 1, 0], legMm: Math.round(g), thicknessMm: 10 });
        }
      }
      return undefined;
    },

    'gantry-portal': () => {
      const { length: L, height: H, width: W } = p;
      const square: HollowSection = squareOf(s);
      const leg = sec('inclined-leg', square);
      const pt = 12;
      const yB = pt + square.h / 2;
      const yU = H - s.h - pt;
      const xl = L / 2;
      m(n('Üst kiriş', 'Top beam'), [-xl - s.b / 2 - 60, H - s.h / 2, 0], [xl + s.b / 2 + 60, H - s.h / 2, 0]);
      for (const sx of [-1, 1]) m(n('Alt travers', 'Base beam'), [sx * xl, yB, -W / 2], [sx * xl, yB, W / 2], square, { flush: 'bottom' });
      const zb = W / 2 - leg.b * 1.5;
      // Rolled legs are not square: keep the larger side clear of the other leg
      const legW = Math.max(leg.b, leg.h);
      let off = legW / 2 + 5;
      for (let i = 0; i < 8; i++) off = legW / 2 / Math.cos(Math.atan2(zb - off, yU - yB)) + 5;
      for (const sx of [-1, 1]) {
        for (const sz of [1, -1]) {
          m(n('Eğik ayak', 'Inclined leg'), [sx * xl, yB, sz * zb], [sx * xl, yU, sz * off], square, { cutTo: [0, 1, 0] });
          plate({
            name: n('Teker plakası', 'Castor plate'), center: [sx * xl, pt / 2, sz * (W / 2 - 60)], size: [Math.max(120, leg.b + 50), pt, 120],
            holes: { size: 'M12', type: 'clearance', at: corners4(Math.max(120, leg.b + 50) / 2 - 15, 42) },
          });
        }
        plate({ name: n('Kiriş başlık plakası', 'Beam head plate'), center: [sx * xl, yU + pt / 2, 0], size: [leg.b + 40, pt, Math.round(4 * off + 20)] });
      }
      return { spanMm: L, beams: 1, payloadKg: p.payload, load: 'point', railLengthMm: L };
    },
  };

  /** Parts the user added, on the frame the template just laid out. */
  const addParts = (b: Bay) => {
    const origin = -p.length / 2;
    const topSheet = deck && template.deck !== 'bottom';
    const square = squareOf(s);
    const levelOf = (q: ChassisAddition) => clampTo(Math.round(q.level ?? b.ys.length), 1, b.ys.length) - 1;
    // Cross-members first: longitudinal bars are cut between them
    for (const kind of ['cross', 'long', 'post', 'plate'] as AdditionKind[]) for (const q of added.filter((k) => k.kind === kind)) {
      const level = levelOf(q);
      const y = b.ys[level];
      const station = `${q.id}@`;
      const put = (lo: number, hi: number, axis: 'x' | 'z', from: number) => {
        const v = clampTo(from + (Number(q.at) || 0), lo, hi);
        stations.set(station, { key: station, axis, value: v - from, min: lo - from, max: hi - from });
        return v;
      };
      if (kind === 'cross') {
        const x = put(b.x0, b.x1, 'x', origin);
        m(n('Ek travers', 'Added cross-member'), [x, y, -b.z], [x, y, b.z], s, { addition: q, group: b.crossGroup, station });
      } else if (kind === 'long') {
        const lim = Math.max(0, b.z - s.b / 2 - (own(q.section) ?? sec(b.crossGroup, s)).b / 2 - 10);
        const z = put(-lim, lim, 'z', 0);
        const more = added.filter((c) => c.kind === 'cross' && levelOf(c) === level).map((c) => clampTo(origin + c.at, b.x0, b.x1));
        const xs = [...new Set([...b.crosses(level), ...more])].sort((u, v) => u - v);
        if (xs.length < 2) layoutIssues.push(n('Ek boy kayıt için en az iki travers gerekir', 'An added rail needs two cross-members'));
        xs.slice(0, -1).forEach((x, i) => m(n('Ek boy kayıt', 'Added rail'), [x, y, z], [xs[i + 1], y, z], s, { addition: q, group: b.crossGroup, station }));
      } else if (topSheet) {
        layoutIssues.push(n('Ek dikme ve plaka üst sacla birlikte kullanılamaz; sacı kaldırın', 'Added posts and plates do not work with a top sheet; remove the sheet'));
      } else if (kind === 'post') {
        const post = own(q.section) ?? square;
        const half = p.length / 2 - post.b / 2;
        const x = put(-half, half, 'x', origin);
        const sides = q.side === 'front' ? [1] : q.side === 'rear' ? [-1] : [1, -1];
        const yEnd = y + s.h / 2 + clampTo(Number(q.height) || 500, 50, 3000);
        const tie = q.tie && sides.length === 2;
        const yTie = yEnd - post.h / 2;
        if (tie) m(n('Dikme üst bağı', 'Post tie bar'), [x, yTie, -b.z], [x, yTie, b.z], square, { addition: q, flush: undefined, station });
        for (const sz of sides) m(n('Ek dikme', 'Added post'), [x, y, sz * b.z], [x, tie ? yTie : yEnd, sz * b.z], square, { addition: q, station });
      } else {
        const [a, w, t] = (q.size ?? [200, 200, 10]).map((v, i) => clampTo(Number(v) || 0, i < 2 ? 40 : 3, i < 2 ? 3000 : 60));
        const edge = Math.min(a / 2, p.length / 2);
        const x = put(origin + edge, -origin - edge, 'x', origin);
        const size = q.holes === 'none' ? null : q.holes ?? 'M12';
        const inset = size ? Math.max(15, Number(size.slice(1)) * 1.5) : 0;
        plate({
          name: n('Ek plaka', 'Added plate'), center: [x, y + s.h / 2 + t / 2, clampTo(Number(q.z) || 0, -b.z, b.z)], size: [a, t, w],
          ...(size && { holes: { size, type: 'clearance' as const, at: corners4(a / 2 - inset, w / 2 - inset) } }),
        }, { addition: q, station });
      }
    }
  };

  const check = builders[template.id]();
  if (frameBay.current) addParts(frameBay.current);
  for (const name of new Set(items.filter((q) => !q.removed && q.section && !q.main && IN_PLANE.includes(q.group) && q.section.h > s.h + 0.01).map((q) => q.name))) {
    layoutIssues.push(n(`${name}: profili ana profilden yüksek, alttan taşar`, `${name}: deeper than the main section, it sticks out below`));
  }
  const frame = buildFrame({ members, plates, gussets, panels, materialId, idPrefix: cfg.idPrefix });
  // Parts that are not welded to the rest, and parts that run through each other
  const nameOf = new Map(frame.parts.map((q) => [q.id, q.name]));
  const link = new Map<string, string[]>();
  for (const w of frame.beads) if (w.partAId !== w.partBId) {
    link.set(w.partAId, [...(link.get(w.partAId) ?? []), w.partBId]);
    link.set(w.partBId, [...(link.get(w.partBId) ?? []), w.partAId]);
  }
  const bodies = new Set(frame.solids.filter((q) => q.type === 'member' || q.type === 'plate').map((q) => solidPartId(q.id)));
  const islands: string[][] = [];
  for (const start of bodies) {
    bodies.delete(start);
    const isle = [start];
    for (const id of isle) for (const k of link.get(id) ?? []) if (bodies.delete(k)) isle.push(k);
    islands.push(isle);
  }
  islands.sort((u, v) => v.length - u.length);
  const loose = [...new Set(islands.slice(1).flat().map((id) => nameOf.get(id)))];
  if (loose.length) layoutIssues.push(n(`Gövdeye bağlı değil: ${loose.join(', ')}`, `Not joined to the frame: ${loose.join(', ')}`));
  for (const [u, v] of findOverlaps(frame.solids)) {
    layoutIssues.push(n(`İç içe geçiyor: ${nameOf.get(u)} ve ${nameOf.get(v)}`, `Run through each other: ${nameOf.get(u)} and ${nameOf.get(v)}`));
  }
  let beam: ChassisDesign['check'] = null;
  // Without every main member the beam check no longer describes the frame
  if (check && !items.some((q) => q.main && q.removed)) {
    const { railLengthMm, ...c } = check;
    const selfKg = (sectionProps(s).areaMm2 * railLengthMm * c.beams * FRAME_MATERIALS[materialId].densityGCm3) / 1e6 + deckMass();
    beam = { ...checkBeam({ ...c, section: s, selfKg }, materialId), spanMm: c.spanMm };
  }
  return { ...frame, issues: [...deckIssues, ...new Set(layoutIssues), ...frame.issues], items, levels: frameBay.current?.ys.length ?? 0,
    addable: ADDABLE[template.id].filter((k) => !deck || template.deck === 'bottom' || (k !== 'post' && k !== 'plate')), template, params: p, section: s, materialId, form, deck: deckIssues.length ? null : deck, check: beam };
}

// ─── Free wireframe (used by the AI) ────────────────────────────────────────

export interface AiFrameInput {
  section?: unknown;
  materialId?: string;
  nodes?: Record<string, unknown>;
  members?: unknown[];
}

/** "60x40x3" (height x width x wall), "U 60x40x3" for a bent channel, or {h,b,t,form}. */
export function parseSection(v: unknown): HollowSection | null {
  if (typeof v === 'string') {
    const q = v.replace(/,/g, '.').match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)/i);
    if (!q) return null;
    const form: SectionForm | undefined = /^\s*U\s*\+/i.test(v) ? 'box' : /^\s*[UC]\s*\d/i.test(v) ? 'channel' : undefined;
    const s: HollowSection = { h: +q[1], b: +q[2], t: +q[3], ...(form && { form }) };
    return isValidSection(s) ? s : null;
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const s: HollowSection = { h: Number(o.h ?? o.height), b: Number(o.b ?? o.width), t: Number(o.t ?? o.wall ?? o.thickness), ...parseForm(o.form) };
    return isValidSection(s) ? s : null;
  }
  return null;
}

const parseForm = (v: unknown): { form?: SectionForm } =>
  v === 'channel' || v === 'box' || v === 'tube' ? { form: v } : {};

/** Edits of an AI answer; anything that is not usable is left out. */
function readEdits(o: any): ChassisEdits {
  const entries = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v as Record<string, unknown>) : []);
  const sections = (v: unknown) => Object.fromEntries(entries(v).map(([k, q]) => [k, parseSection(q)]).filter(([, q]) => q)) as Record<string, HollowSection>;
  const num = (v: unknown) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);
  const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
  return {
    sections: sections(o.sections),
    members: sections(o.members),
    pos: Object.fromEntries(entries(o.pos).map(([k, v]) => [k, num(v)]).filter(([, v]) => v != null)) as Record<string, number>,
    removed: list(o.removed).filter((k) => typeof k === 'string'),
    added: list(o.added).filter((q) => ['cross', 'long', 'post', 'plate'].includes(q?.kind)).slice(0, 40).map((q, i) => ({
      id: `add${i + 1}`, kind: q.kind, at: num(q.at) ?? 0, z: num(q.z), height: num(q.height), level: num(q.level), tie: q.tie === true,
      side: ['front', 'rear'].includes(q.side) ? q.side : 'both',
      size: Array.isArray(q.size) && q.size.length === 3 && q.size.every((v: unknown) => num(v)) ? (q.size.map(Number) as [number, number, number]) : undefined,
      holes: PLATE_HOLES.includes(q.holes) ? q.holes : undefined,
      section: parseSection(q.section) ?? undefined,
    })),
  };
}

/** Chassis fields of an AI answer; unknown values fall back to the template defaults. */
export function chassisConfigFromAi(o: any): ChassisConfig {
  const deck = o?.deck && typeof o.deck === 'object' && Number(o.deck.t) > 0 ? { type: o.deck.type === 'tray' ? 'tray' as const : 'flat' as const, t: Number(o.deck.t) } : null;
  return {
    templateId: o.template,
    params: o.params && typeof o.params === 'object' ? o.params : {},
    section: parseSection(o.section) || undefined,
    ...parseForm(o.form),
    deck,
    materialId: o.materialId,
    ...(o?.edits && typeof o.edits === 'object' && { edits: readEdits(o.edits) }),
    ...(Array.isArray(o?.outline) && cleanOutline(o.outline.map((q: any) => ({ x: Number(q?.x ?? q?.[0]), y: Number(q?.y ?? q?.[1]) }))) && {
      outline: o.outline.map((q: any) => ({ x: Number(q?.x ?? q?.[0]), y: Number(q?.y ?? q?.[1]) })),
    }),
  };
}

export function buildFrameFromAi(input: AiFrameInput, idPrefix = 'ai-frame'): FrameResult {
  const base = parseSection(input.section) || { h: 50, b: 50, t: 3 };
  const nodes: Record<string, V3> = {};
  for (const [k, v] of Object.entries(input.nodes || {})) {
    const a = Array.isArray(v) ? v : v && typeof v === 'object' ? [(v as any).x, (v as any).y, (v as any).z] : [];
    const q = a.slice(0, 3).map(Number);
    if (q.length === 3 && q.every(Number.isFinite)) nodes[k] = q as V3;
  }
  const unknown: string[] = [];
  const members: MemberSpec[] = [];
  (input.members || []).forEach((raw, i) => {
    const o = raw as any;
    const from = Array.isArray(o) ? o[0] : o?.from;
    const to = Array.isArray(o) ? o[1] : o?.to;
    if (!nodes[from] || !nodes[to]) {
      unknown.push(`member ${i + 1}: unknown node ${!nodes[from] ? from : to}`);
      return;
    }
    members.push({
      name: String((Array.isArray(o) ? o[3] : o?.name) || `Profil ${i + 1}`),
      from: nodes[from],
      to: nodes[to],
      section: parseSection(Array.isArray(o) ? o[2] : o?.section) || base,
    });
  });
  const r = buildFrame({ members, materialId: input.materialId, idPrefix });
  return { ...r, issues: [...unknown, ...r.issues] };
}

// ─── Prompt → template ──────────────────────────────────────────────────────

const SHEET_BOX = /(?:sac|saç|plate|sheet)[^,.;]{0,12}(?:kutu|box)|kutu (?:kaide|şase|şasi|gövde)|ızgaralı|izgarali|egg[- ]?crate|ribbed (?:base|box)|federli/i;
const FRAME_WORDS = /şasi|şase|sasi\b|chassis|weldment|kaynaklı (gövde|iskelet|çerçeve|masa|sehpa)|profil (iskelet|çerçeve|masa|sehpa)|welded frame|tube frame|römork|romork|trailer|skid|kızak|portal vin|gantry (crane|portal|frame)|makine (sehpa|kaide|ayağ)|machine (stand|table|base)|robot (kaide|pedestal)|kaynak masası|welding (table|bench)|raf (çerçeve|iskelet)|rack frame/i;
const NOT_FRAME = /drone|quadcopter|elektronik|electronic|muhafaza|enclosure|kayış|anakart/i;

const KEYWORDS: [ChassisTemplateId, RegExp][] = [
  ['outline-frame', /çizim(?:den|e göre)|konturdan|kontura göre|serbest kontur|from (?:the|my|a) (?:drawing|sketch|outline)|outline frame/i],
  ['sheet-box', SHEET_BOX],
  ['trailer-chassis', /römork|romork|trailer|çeki oku|drawbar/i],
  ['equipment-skid', /skid|kızak|pompa|pump|jeneratör|generator|kompresör|compressor/i],
  ['gantry-portal', /portal|gantry|vinç|crane/i],
  ['robot-pedestal', /robot|kaide|pedestal|kolon/i],
  ['storage-rack', /\braf\b|raflı|rack|kafes|cage/i],
  ['machine-table', /sehpa|masa|table|bench|tezgah|tezgâh|stand|makine|machine/i],
  ['ladder-chassis', /./],
];

const BENT = /bükümlü|bükme|bükülmüş|kıvrımlı|abkant|\bbent\b|folded|press[- ]?brake/i;
const DECK = /(?:sac|saç|sheet)[^,.;]{0,25}(?:tabla|kapl|zemin|taban|platform|deck|top|floor|shel)|(?:tabla|üst|taban|zemin|raf|deck|floor)[^,.;]{0,15}(?:sac|saç|sheet)|(?:sac|saç) levha|sheet panel/i;
const TRAY = /(?:bükümlü|kıvrımlı|abkant|bent|folded)[^,.;]{0,20}(?:tabla|tava|raf|zemin|platform|deck|tray|floor|shel)|kenar(?:ı|ları)?\s*(?:bükümlü|kıvrımlı)|\btava\b|\btray\b/i;

/** Reads "bent sheet", "U profile", "sheet deck" and similar wishes. */
function parseSheetWork(text: string): Pick<ChassisConfig, 'form' | 'deck'> & { memberT?: number } {
  const tray = TRAY.test(text);
  const rest = text.replace(new RegExp(TRAY.source, 'gi'), ' ');
  const closedBox = /(?:bükümlü|abkant|bent|folded)[^,.;]{0,20}(?:kutu|kapalı|box)/i.test(rest);
  const channel = BENT.test(rest) || /\b[UC][- ]?(?:profil|channel|kesit)/.test(rest) || /\bU\s*\d+\s*[x×]/.test(rest);
  const form: SectionForm | undefined = closedBox ? 'box' : channel ? 'channel' : undefined;
  const hasDeck = tray || DECK.test(rest);
  // "4 mm bent sheet ..., 3 mm sheet deck": the deck owns the last thickness in its own clause
  const found = [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*mm\s*(?:kalınlığında\s*|et\s*|thick\s*)?(?:bükümlü\s*|düz\s*|bent\s*|folded\s*)?(?:sac|saç|sheet)/gi)]
    .map((q) => ({ at: q.index!, t: parseFloat(q[1].replace(',', '.')) }));
  let deckAt = -1;
  if (hasDeck) {
    let pos = 0;
    for (const clause of text.split(/(;|,(?!\d))/)) {
      const own = found.filter((q) => q.at >= pos && q.at < pos + clause.length);
      if (own.length && (TRAY.test(clause) || DECK.test(clause))) deckAt = own[own.length - 1].at;
      pos += clause.length;
    }
  }
  return {
    form,
    deck: hasDeck ? { type: tray ? 'tray' : 'flat', t: found.find((q) => q.at === deckAt)?.t ?? 3 } : null,
    memberT: form ? found.find((q) => q.at !== deckAt)?.t : undefined,
  };
}

export function parseChassisPrompt(text: string): ChassisConfig | null {
  if (!(FRAME_WORDS.test(text) || SHEET_BOX.test(text)) || NOT_FRAME.test(text)) return null;
  const templateId = KEYWORDS.find(([, re]) => re.test(text))![0];
  const t = getChassisTemplate(templateId)!;
  const params: Record<string, number> = {};
  let section: HollowSection | undefined;

  const triples = [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)(?:\s*[x×*]\s*(\d+(?:[.,]\d+)?))?\s*(mm|cm|m)?\b/gi)];
  const keys = t.params.filter((q) => ['length', 'width', 'height'].includes(q.key)).map((q) => q.key);
  for (const q of triples) {
    const v = [q[1], q[2], q[3]].filter(Boolean).map((x) => parseFloat(x!.replace(',', '.')));
    const s = v.length === 3 ? { h: v[0], b: v[1], t: v[2] } : null;
    if (s && s.t <= 12.5 && Math.max(s.h, s.b) <= 300 && isValidSection(s)) {
      section = section || s;
    } else if (params.length == null && params.width == null) {
      const k = q[4]?.toLowerCase() === 'm' ? 1000 : q[4]?.toLowerCase() === 'cm' ? 10 : 1;
      ['length', 'width', 'height'].forEach((key, i) => {
        if (v[i] != null && keys.includes(key)) params[key] = v[i] * k;
      });
    }
  }
  const load = text.match(/(\d+(?:[.,]\d+)?)\s*(kg|ton|t)\b/i);
  if (load && t.params.some((q) => q.key === 'payload')) {
    params.payload = parseFloat(load[1].replace(',', '.')) * (load[2].toLowerCase() === 'kg' ? 1 : 1000);
  }
  const count = (re: RegExp) => {
    const q = text.match(re);
    return q ? Number(q[1]) : undefined;
  };
  const set = (key: string, v?: number) => { if (v != null && t.params.some((q) => q.key === key)) params[key] = v; };
  set('crossBars', count(/(\d+)\s*(?:adet\s*)?(?:travers|cross[- ]?member|ara kayıt)/i));
  set('levels', count(/(\d+)\s*(?:katlı|kat\b|raflı|level|shel)/i));
  set('crossRibs', count(/(\d+)\s*(?:adet\s*)?(?:çapraz|enine|cross)\s*(?:feder|rib)/i));
  set('longRibs', count(/(\d+)\s*(?:adet\s*)?(?:boyuna|long(?:itudinal)?)\s*(?:feder|rib)/i));
  set('machining', count(/(\d+(?:[.,]\d+)?)\s*mm\s*(?:işleme|talaş|machining)/i));
  if (/alt (?:yüzey|sac)[^,.;]{0,20}işlen|bottom[^,.;]{0,15}machin/i.test(text)) set('machineBottom', 1);
  const single = (key: string, re: RegExp) => {
    const q = text.match(re);
    if (q && params[key] == null) set(key, parseFloat(q[1].replace(',', '.')) * (q[2]?.toLowerCase() === 'm' ? 1000 : q[2]?.toLowerCase() === 'cm' ? 10 : 1));
  };
  single('length', /(\d+(?:[.,]\d+)?)\s*(mm|cm|m)\s*(?:uzunluk|uzunluğunda|boy|açıklık|long|span)/i);
  single('width', /(\d+(?:[.,]\d+)?)\s*(mm|cm|m)\s*(?:genişlik|genişliğinde|\ben\b|wide)/i);
  single('height', /(\d+(?:[.,]\d+)?)\s*(mm|cm|m)\s*(?:yükseklik|yüksekliğinde|high|tall)/i);

  const materialId = /paslanmaz|stainless|304|inox/i.test(text) ? 'steel-304' : /alüminyum|aluminyum|alumin(i)?um|6061/i.test(text) ? 'al-6061-t6' : 'steel-s235';
  const { memberT, ...sheet } = parseSheetWork(text);
  if (!section && memberT) section = { ...t.section, t: memberT };
  // Rolled sections: "UPN 120", "IPE profil", "köşebent L50x50x5"
  // "bent tray" words belong to the deck, not to the frame section
  const frameText = text.replace(new RegExp(TRAY.source, 'gi'), ' ');
  const rolled: SectionForm | undefined = /\b(?:UPN|NPU|U[- ]?profil)/i.test(text) && !BENT.test(frameText) ? 'upn' : /\b(?:IPE|NPI|I[- ]?profil|I[- ]?beam)/i.test(text) ? 'ipe' : /köşebent|kosebent|\bangle\b|\bL[- ]?profil/i.test(text) ? 'angle' : undefined;
  if (templateId === 'sheet-box') {
    const wall = rolled === 'upn' ? 1 : rolled === 'ipe' ? 2 : /kutu profil|box (?:section|tube)|\bRHS\b|\bSHS\b/i.test(text) ? 3 : undefined;
    if (wall) params.wallForm = wall;
    if (/tırnaksız|tirnaksiz|without tabs|no tabs/i.test(text)) params.tabs = 0;
    else if (/tırnak|tirnak|tab[- ]and[- ]slot|\btabs?\b/i.test(text)) params.tabs = 1;
  }
  const cut = /plazma|plasma/i.test(text) ? { process: 'plasma' as const, allowanceMm: count(/(\d+(?:[.,]\d+)?)\s*mm\s*(?:kesim )?pay/i) ?? 3 } : undefined;
  return { templateId, params, section, materialId, ...sheet, ...(rolled ? { form: rolled } : {}), ...(cut ? { cut } : {}) };
}
