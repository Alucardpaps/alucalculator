/**
 * Revisions: "uzunluğu 12 m yap", "hızı %20 artır", "kalınlık 12 olsun".
 *
 * A design remembers where it came from (DesignSource), not only its geometry, so
 * a change is applied to the inputs and the whole design is built again. Every
 * part revision is verified on the rebuilt part before it is accepted.
 * Tier: heuristic, verified by src/tests/machine-projects.test.ts.
 */

import { buildChassis, getChassisTemplate, parseChassisPrompt, type ChassisConfig } from '@/design-studio/weldments/chassis/chassisTemplates';
import { isValidSection, sectionLabel } from '@/design-studio/weldments/chassis/frameKernel';
import { addPart, moveItem, removeItem, setSection } from '@/design-studio/weldments/chassis/chassisEdit';
import type { Bi, LocalPart } from './local/localPartBase';
import { readLocalPart } from './local/localParts';
import { foldText, readMaterial } from './local/promptReader';
import { machineText, reviseMachineInputs } from './machine/machineReader';
import { buildMachine, findMachine, getMachine, reviseMachine } from './machine/machineProject';
import type { MachineDef, ParamDef } from './machine/machineTypes';

/** `id` is set when the design is placed in a workspace; revisions keep it. */
export type DesignSource = { id?: string; log: string[] } & (
  | { type: 'machine'; machine: string; given: Record<string, number> }
  | { type: 'chassis'; config: ChassisConfig }
  | { type: 'part'; prompt: string }
  /** Answer of a connected AI; only an AI can change it. */
  | { type: 'ai'; space: '2d' | '3d'; prompt: string; raw: string }
);

export interface RevisionResult {
  /** Missing when nothing could be applied. */
  source?: DesignSource;
  changes: Bi[];
  /** Why (part of) the text was not applied. */
  note?: Bi;
}

/** The revision table lists what was changed, not what was typed. */
const logLine = (changes: Bi[]) => changes.map((c) => c.tr).join('; ');

const unreadNote = (unread: string[], names: Bi[]): Bi => ({
  tr: `Anlaşılmadı: "${unread.join('", "')}". Değiştirebileceğim değerler: ${names.map((n) => n.tr.toLocaleLowerCase('tr')).join(', ')}.`,
  en: `Not understood: "${unread.join('", "')}". Values I can change: ${names.map((n) => n.en.toLowerCase()).join(', ')}.`,
});

// ─── Chassis ────────────────────────────────────────────────────────────────

const CHASSIS_WORDS: Record<string, string> = {
  length: 'uzunlu\\w*|uzat\\w*|kisalt\\w*|boy(?:u|unu|una)?(?![a-z])|acikli\\w*|length|longer|shorter|span',
  width: '(?:dis )?genisli\\w*|genislet\\w*|daralt\\w*|derinli\\w*|en(?:i|ini)(?![a-z])|width|wider|depth',
  height: 'yuksekli\\w*|yukselt\\w*|alcalt\\w*|height|higher|lower',
  payload: 'yuk(?:u|unu)?(?![a-z])|tasima\\w*|kapasite\\w*|payload|load',
  crossBars: 'travers\\w*|ara kayit\\w*|cross[- ]?(?:member|bar)\\w*',
  legPairs: 'ayak cift\\w*|leg pair\\w*',
  levels: 'raf\\w*|kat(?:i|ini)?(?![a-z])|level\\w*|shel\\w*',
  wheelbase: 'dingil\\w*|wheelbase',
  drawbar: '(?:ceki )?ok(?:u|unu)?(?![a-z])|drawbar',
  padSpacing: 'pabuc\\w*|pad spacing',
  base: 'taban\\w*|base',
  top: 'ust flans\\w*|top plate',
  plateT: 'plaka kalinli\\w*|plate thickness',
  gusset: 'bayrak\\w*|kose takviye\\w*|gusset\\w*',
  bracing: 'capraz\\w*|bracing',
};

/** Words for the part groups of the templates, for "traversler 60x40x3 olsun". The first group a template has is used. */
const PART_WORDS: [string, string[]][] = [
  ['(?:ust )?ara kayit\\w*|travers\\w*|cross[- ]?(?:member|bar)s?', ['cross-member', 'top-cross-bar', 'shelf-mid-bar', 'base-beam']],
  ['ayak\\w*|ayag\\w*|legs?', ['leg', 'inclined-leg', 'post']],
  ['dikme\\w*|posts?', ['post', 'leg', 'added-post']],
  ['capraz\\w*|diagonals?', ['diagonal', 'back-diagonal']],
  ['(?:ceki )?ok(?:u|unu)?(?![a-z])|drawbar', ['drawbar']],
  ['raf kay\\w*|raf orta\\w*|shelf bars?', ['shelf-mid-bar']],
];

/** "traversler 60x40x3", "2. traversi sil", "3. traversi 100 mm sağa kaydır", "1200 mm'ye travers ekle". */
function reviseChassisParts(cfg: ChassisConfig, text: string): { cfg: ChassisConfig; rest: string; changes: Bi[] } {
  const changes: Bi[] = [];
  let rest = text;
  for (const [words, groups] of PART_WORDS) {
    const of = () => {
      const d = buildChassis(cfg);
      const g = groups.find((k) => d.items.some((q) => q.group === k));
      return { d, g, list: d.items.filter((q) => q.group === g && !q.added) };
    };
    const w = `(?:${words})`;
    // Section of the group
    rest = rest.replace(new RegExp(`${w}(?: (?:profil\\w*|kesit\\w*|section))?\\s*[:=]?\\s*(\\d+(?:\\.\\d+)?)\\s*x\\s*(\\d+(?:\\.\\d+)?)\\s*x\\s*(\\d+(?:\\.\\d+)?)(?:\\s*mm)?(?:\\s*(?:yap|olsun))?`), (q, h, b, t) => {
      const s = { h: +h, b: +b, t: +t };
      const item = of().list[0];
      if (!item?.section || !isValidSection(s)) return q;
      cfg = setSection(cfg, item, s, 'group');
      changes.push({ tr: `${item.name}: ${sectionLabel(item.section)} → ${sectionLabel(s)}`, en: `${item.group}: ${sectionLabel(item.section)} → ${sectionLabel(s)}` });
      return ' ';
    });
    // One of them by number, counted from the left
    rest = rest.replace(new RegExp(`(\\d{1,2})\\.?\\s*${w}\\s*(sil\\w*|kaldir\\w*|cikar\\w*)|(?:remove|delete)\\s*${w}\\s*(\\d{1,2})`), (q, a, _verb, b) => {
      const item = of().list[+(a ?? b) - 1];
      if (!item || item.removed) return q;
      cfg = removeItem(cfg, item);
      changes.push({ tr: `${item.name} ${a ?? b} çıkarıldı`, en: `${item.group} ${a ?? b} removed` });
      return ' ';
    });
    rest = rest.replace(new RegExp(`(\\d{1,2})\\.\\s*${w}\\s*(\\d+(?:\\.\\d+)?)\\s*(mm|cm|m)?(?:'?[yd]?[aei]n?)?\\s*(saga|sola|right|left)?\\s*(?:kaydir\\w*|tasi\\w*|al\\b|koy|move)?`), (q, i, v, unit, dir) => {
      const item = of().list[+i - 1];
      if (!item?.station || item.removed) return q;
      const mm = +v * (unit === 'm' ? 1000 : unit === 'cm' ? 10 : 1);
      const to = dir ? item.station.value + (/^(?:saga|right)/.test(dir) ? mm : -mm) : mm;
      const next = moveItem(cfg, item, to);
      const at = buildChassis(next).items.find((k) => k.key === item.key)!.station!.value;
      cfg = next;
      changes.push({ tr: `${item.name} ${i}: sol uçtan ${Math.round(item.station.value)} → ${Math.round(at)} mm`, en: `${item.group} ${i}: ${Math.round(item.station.value)} → ${Math.round(at)} mm from the left end` });
      return ' ';
    });
  }
  // Additions
  const kinds = [['travers|cross[- ]?member', 'cross'], ['boy kayit|orta kayit|long rail', 'long'], ['dikme|posts?', 'post'], ['plaka|plate', 'plate']] as const;
  for (const [words, kind] of kinds) {
    const re = new RegExp(`(?:(\\d+(?:\\.\\d+)?)\\s*(mm|cm|m)(?:'?[yd]?[aei]n?)?\\s*)?(?:ek |bir |ara )*(?:${words})\\w*\\s*(?:ekle\\w*|koy)|add (?:an? )?(?:${words})(?:\\s*at\\s*(\\d+(?:\\.\\d+)?)\\s*(mm|cm|m)?)?`);
    rest = rest.replace(re, (q, v1, u1, v2, u2) => {
      if (!buildChassis(cfg).addable.includes(kind)) return q;
      const [v, u] = [v1 ?? v2, u1 ?? u2];
      const at = v == null ? undefined : +v * (u === 'm' ? 1000 : u === 'cm' ? 10 : 1);
      const r = addPart(cfg, kind, at == null ? {} : { at });
      cfg = r.config;
      const item = buildChassis(cfg).items.find((k) => k.added === r.id);
      const where = item?.station ? Math.round(item.station.value) : 0;
      changes.push({ tr: `${item?.name ?? kind} eklendi (${where} mm)`, en: `Added ${kind} (${where} mm)` });
      return ' ';
    });
  }
  return { cfg, rest, changes };
}

function reviseChassis(src: Extract<DesignSource, { type: 'chassis' }>, text: string): RevisionResult {
  const single = reviseChassisParts(src.config, machineText(text));
  const cfg = { ...single.cfg };
  const t = getChassisTemplate(cfg.templateId)!;
  const now = buildChassis(cfg);
  const changes: Bi[] = [...single.changes];
  let rest = single.rest;
  // A section is three numbers with a thin wall: "profil 80x80x4"
  rest = rest.replace(/(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)(?:\s*mm)?/, (q, h, b, w) => {
    const s = { h: +h, b: +b, t: +w };
    if (!isValidSection(s)) return q;
    changes.push({ tr: `Profil: ${now.section.h}x${now.section.b}x${now.section.t} → ${s.h}x${s.b}x${s.t}`, en: `Section: ${now.section.h}x${now.section.b}x${now.section.t} → ${s.h}x${s.b}x${s.t}` });
    cfg.section = s;
    return ' ';
  });
  const mat = readMaterial(text);
  const id = mat?.startsWith('al-') ? 'al-6061-t6' : mat === 'steel-304' ? 'steel-304' : mat ? 'steel-s235' : undefined;
  if (id && id !== now.materialId) {
    changes.push({ tr: `Malzeme: ${now.materialId} → ${id}`, en: `Material: ${now.materialId} → ${id}` });
    cfg.materialId = id;
  }
  const params: ParamDef[] = t.params.map((p) => ({
    key: p.key, tr: p.tr, en: p.en, dim: p.unit === 'kg' ? 'mass' : p.unit === 'mm' ? 'length' : 'rpm', unit: p.unit,
    min: p.min, max: p.max, words: CHASSIS_WORDS[p.key] ?? p.key.toLowerCase(), bare: p.key === 'payload',
  }));
  const def: MachineDef = { id: t.id, name: { tr: t.tr, en: t.en }, match: /$^/, params, chain: [], example: { tr: '', en: '' }, build: () => { throw new Error('unused'); } };
  const r = reviseMachineInputs(rest, def, cfg.params ?? {}, now.params);
  cfg.params = r.given;
  const built = buildChassis(cfg);
  for (const q of r.changes) {
    const p = t.params.find((k) => k.key === q.key)!;
    const [a, b] = [Math.round(q.from), Math.round(built.params[q.key])];
    changes.push({ tr: `${p.tr}: ${a} → ${b} ${p.unit}`.trim(), en: `${p.en}: ${a} → ${b} ${p.unit}`.trim() });
  }
  const names = [...t.params, { tr: 'profil ölçüsü', en: 'section size' }, { tr: 'malzeme', en: 'material' }];
  const unread = r.unread.filter((u) => !/^\W*(?:(?:ve|and|ana)\b|(?:kutu )?profil\w*|kesit\w*|malzeme\w*|section|material|yap|olsun|celik|alumin\w*|paslanmaz|stainless|steel|\W)*$/.test(u));
  return {
    source: changes.length ? { ...src, config: cfg, log: [...src.log, logLine(changes)] } : undefined,
    changes,
    note: unread.length || !changes.length ? unreadNote(unread.length ? unread : [text.trim()], names) : undefined,
  };
}

// ─── Single library parts ───────────────────────────────────────────────────

type SizeName = 'length' | 'width' | 'height' | 'thickness' | 'dia' | 'bore' | 'teeth' | 'module' | 'count' | 'hole';

const PART_PARAMS: (ParamDef & { key: SizeName })[] = ([
  ['length', 'Boy', 'Length', 'uzunlu\\w*|uzat\\w*|kisalt\\w*|boy(?:u|unu|una)?(?![a-z])|length|longer|shorter'],
  ['width', 'Genişlik', 'Width', 'genisli\\w*|genislet\\w*|daralt\\w*|en(?:i|ini)(?![a-z])|width|wider'],
  ['height', 'Yükseklik', 'Height', 'yuksekli\\w*|yukselt\\w*|alcalt\\w*|height|higher'],
  ['thickness', 'Kalınlık', 'Thickness', '(?:et |sac )?kalinli\\w*|kalinlastir\\w*|incelt\\w*|thickness|thicker|wall'],
  ['bore', 'Delik çapı', 'Bore', '(?:ic|delik|gobek|merkez delik|mil delig\\w*) cap\\w*|bore|inner diameter'],
  ['dia', 'Çap', 'Diameter', '(?:dis |mil )?cap\\w*|diameter'],
  ['teeth', 'Diş sayısı', 'Teeth', 'dis say\\w*|teeth'],
  ['module', 'Modül', 'Module', 'modul\\w*|module'],
  ['count', 'Delik sayısı', 'Number of holes', 'delik (?:say|aded)\\w*|number of holes|hole count'],
] as [SizeName, string, string, string][]).map(([key, tr, en, words]) => ({ key, tr, en, dim: 'length', unit: ['teeth', 'module', 'count'].includes(key) ? '' : 'mm', min: 0, max: 1e5, words }));

/** Current sizes of a part, read from its specification. */
export function partSizes(p: LocalPart): Partial<Record<SizeName, number>> {
  const s = p.spec;
  switch (s.t) {
    case 'plate': return { length: s.w, width: s.h, height: s.h, thickness: s.th, count: s.holes.filter((h) => h.metric).length || undefined, hole: s.holes.find((h) => h.metric)?.metric };
    case 'turned': return { dia: Math.max(...s.steps.map((q) => q.d)), length: s.steps.reduce((a, q) => a + q.l, 0), thickness: s.steps.length === 1 ? s.steps[0].l : undefined, bore: s.bore || undefined, count: s.holes.filter((h) => h.metric).length || undefined, hole: s.holes.find((h) => h.metric)?.metric };
    case 'section': return { length: s.L, height: s.h, width: s.b, thickness: s.tw };
    case 'bracket': return { width: s.w, height: s.h, thickness: s.th, length: s.len };
    case 'gear': return { teeth: s.z, module: s.m, width: s.b, thickness: s.b, bore: s.bore || undefined };
    case 'pulley': return { dia: s.datum, width: s.width, bore: s.bore || undefined };
    case 'bolt': return { length: s.L };
    case 'enclosure': return { length: s.w, width: s.w, height: s.h, thickness: s.wall };
    case 'hexbar': return { length: s.L };
    case 'sphere': return { dia: s.d };
    case 'cone': return { dia: s.d, height: s.h };
    case 'spring': return { dia: s.D, length: s.L, height: s.L };
    default: return {};
  }
}

const TERM: Record<SizeName, (v: number) => string> = {
  length: (v) => `uzunluk ${v} mm`, width: (v) => `genişlik ${v} mm`, height: (v) => `yükseklik ${v} mm`, thickness: (v) => `kalınlık ${v} mm`,
  dia: (v) => `çap ${v} mm`, bore: (v) => `iç çap ${v} mm`, teeth: (v) => `${v} diş`, module: (v) => `modül ${v}`, count: (v) => `${v} adet M8 delik`, hole: (v) => `M${v} delik`,
};

/** Every way to write the new value into the request text; the caller verifies them. */
function* rewrites(prompt: string, key: SizeName, from: number | undefined, to: number): Generator<string> {
  const num = (v: number) => String(v).replace('.', '[.,]');
  if (key === 'hole') {
    if (from != null) yield prompt.replace(new RegExp(`(?<![a-wyz])M\\s?${num(from)}(?![\\d.,])`, 'gi'), `M${to}`);
  } else if (key === 'count' && from != null) {
    yield prompt.replace(new RegExp(`(?<![\\d.,])${num(from)}(?=\\s*(?:x|×|adet|tane|delik|M\\d|hole))`, 'i'), String(to));
  } else if (from != null) {
    const re = new RegExp(`(?<![\\d.,])${num(from)}(?![\\d]|[.,]\\d)`, 'g');
    const hits = [...prompt.matchAll(re)].map((q) => q.index!);
    for (const i of hits) yield prompt.slice(0, i) + to + prompt.slice(i).replace(re, (q, at) => (at === 0 ? '' : q));
    // Units other than mm: "2 m" is 2000
    for (const [unit, k] of [['m', 1000], ['cm', 10]] as const) {
      const u = new RegExp(`(?<![\\d.,])${num(from / k)}\\s*${unit}(?![a-z0-9])`, 'i');
      if (u.test(prompt)) yield prompt.replace(u, `${to} mm`);
    }
  }
  yield `${prompt}, ${TERM[key](to)}`;
}

function revisePart(src: Extract<DesignSource, { type: 'part' }>, text: string): RevisionResult {
  let prompt = src.prompt;
  const start = readLocalPart(prompt);
  if (!start) return { changes: [] };
  const changes: Bi[] = [];
  const failed: string[] = [];
  // Sizes the user never wrote (a bore that follows the module) may follow the change
  const stated = (v?: number) => v != null && [v, v / 10, v / 1000].some((q) => new RegExp(`(?<![\\d.,])${String(q).replace('.', '[.,]')}(?![\\d]|[.,]\\d)`).test(prompt));
  const apply = (key: SizeName, to: number, label: Bi, unit: string) => {
    const part = readLocalPart(prompt)!;
    const before = partSizes(part);
    const from = before[key];
    for (const next of rewrites(prompt, key, from, to)) {
      const after = readLocalPart(next);
      if (!after || after.noun !== part.noun || after.spec.t !== part.spec.t) continue;
      const now = partSizes(after);
      // Only the requested size may move; width and height are one size on some parts
      const same = (Object.keys(before) as SizeName[]).every((k) => k === key || !stated(before[k]) || before[k] === before[key] || Math.abs((now[k] ?? 0) - (before[k] ?? 0)) < 0.06);
      if (Math.abs((now[key] ?? NaN) - to) < 0.06 && same) {
        prompt = next;
        changes.push({ tr: `${label.tr}: ${from ?? '–'} → ${to} ${unit}`.trim(), en: `${label.en}: ${from ?? '–'} → ${to} ${unit}`.trim() });
        return;
      }
    }
    failed.push(label.tr.toLowerCase());
  };

  let rest = machineText(text);
  // Catalogue designations: "DN80 yap", "IPE 240 olsun"
  for (const q of [...rest.matchAll(/\b(dn|pn|nema|ipe|hea|heb|upn|ucp)\s?(\d+)/g)]) {
    const next = prompt.replace(new RegExp(`(${q[1]}\\s?)\\d+`, 'i'), `$1${q[2]}`);
    const [a, b] = [readLocalPart(prompt)!, next === prompt ? null : readLocalPart(next)];
    if (!b || b.noun !== a.noun || b.name.tr === a.name.tr) continue;
    changes.push({ tr: `${a.name.tr} → ${b.name.tr}`, en: `${a.name.en} → ${b.name.en}` });
    prompt = next;
    rest = rest.replace(q[0], ' ');
  }
  const thread = rest.match(/\bm\s?(\d+(?:\.\d+)?)(?![a-z0-9])/);
  if (thread && partSizes(start).hole != null) {
    rest = rest.replace(thread[0], ' ');
    if (+thread[1] !== partSizes(start).hole) apply('hole', +thread[1], { tr: 'Delik ölçüsü (M)', en: 'Hole size (M)' }, '');
  }
  const count = rest.match(/\b(\d{1,2})\s*(?:adet\s*|tane\s*)?(?:delik|hole)/);
  if (count) {
    rest = rest.replace(count[0], ' ');
    apply('count', +count[1], { tr: 'Delik sayısı', en: 'Number of holes' }, '');
  }
  const values = partSizes(readLocalPart(prompt)!) as Record<string, number>;
  const params = PART_PARAMS.filter((p) => values[p.key] != null);
  const def: MachineDef = { id: 'part', name: start.name, match: /$^/, params, chain: [], example: { tr: '', en: '' }, build: () => { throw new Error('unused'); } };
  const r = reviseMachineInputs(rest, def, {}, values);
  for (const q of r.changes) {
    const p = params.find((k) => k.key === q.key)!;
    if (q.to != null) apply(p.key, Number(q.to.toFixed(2)), { tr: p.tr, en: p.en }, p.unit);
  }
  const mat = readMaterial(text);
  if (mat && mat !== start.materialId) {
    const word = { 'al-7075-t6': '7075', 'steel-304': 'paslanmaz 304', 'steel-4140': '4140', 'steel-s235': 'çelik S235', 'brass-c360': 'pirinç', 'ti-6al-4v': 'titanyum', 'al-6061-t6': 'alüminyum 6061' }[mat] ?? mat;
    const bare = prompt.replace(/paslanmaz(?:\s+çelik)?(?:\s+304)?|çelik(?:\s+s\d+)?|al[uü]minyum(?:\s+6061)?|6061|7075|4140|\b304\b|pirinç|titanyum|stainless(?: steel)?|steel|alumini?um/gi, ' ').trim();
    if (readLocalPart(`${bare} ${word}`)?.materialId === mat) {
      prompt = `${bare} ${word}`;
      changes.push({ tr: `Malzeme: ${word}`, en: `Material: ${word}` });
    }
  }
  const unread = r.unread.filter((u) => !(changes.length && /^\W*(?:(?:delik|delig|hole)\w*|malzeme\w*|material|yap\w*|olsun|celik|alumin\w*|paslanmaz|stainless|steel|adet|\d+|\W)*$/.test(u)));
  const names = [...params, ...(values.hole ? [{ tr: 'delik ölçüsü', en: 'hole size' }] : []), { tr: 'malzeme', en: 'material' }];
  return {
    source: changes.length ? { ...src, prompt, log: [...src.log, logLine(changes)] } : undefined,
    changes,
    note: failed.length
      ? { tr: `Uygulanamadı: ${failed.join(', ')}. Bu parçada standart ölçü olabilir.`, en: `Could not apply: ${failed.join(', ')}. It may be a standard size of this part.` }
      : unread.length || !changes.length ? unreadNote(unread.length ? unread : [text.trim()], names) : undefined,
  };
}

// ─── Entry points ───────────────────────────────────────────────────────────

/** Source of a request the local generator can build itself; null for ready-made layouts and unknown parts. */
export function sourceOfPrompt(prompt: string): DesignSource | null {
  const def = findMachine(prompt);
  if (def) return null; // the machine builder sets its own source
  const chassis = parseChassisPrompt(prompt);
  if (chassis) return { type: 'chassis', config: chassis, log: [] };
  return readLocalPart(prompt) ? { type: 'part', prompt, log: [] } : null;
}

/** Applies a revision without an AI. */
export function reviseLocally(src: DesignSource, text: string): RevisionResult {
  if (!text.trim()) return { changes: [] };
  if (src.type === 'machine') {
    const def = getMachine(src.machine);
    if (!def) return { changes: [] };
    const r = reviseMachine(buildMachine(def, src.given, src.log), text);
    // A leftover that only names the machine ("vinç") is not an unread request
    const unread = r.unread.filter((u) => u.replace(def.match, '').replace(/[\s.,;:!?-]+/g, '').length > 2);
    return {
      source: r.changes.length ? { ...src, given: r.design.given, log: r.design.log } : undefined,
      changes: r.changes,
      note: unread.length ? unreadNote(unread, def.params) : undefined,
    };
  }
  if (src.type === 'chassis') return reviseChassis(src, text);
  if (src.type === 'part') return revisePart(src, text);
  return { changes: [], note: { tr: 'Bu tasarımı bir AI çizdi; revize için AI bağlantısı gerekir.', en: 'An AI made this design; a connected AI is needed to revise it.' } };
}

/** "revize: ...", "uzunluğu 12 m yap": a change to the current design, not a new one. */
export function looksLikeRevision(text: string): boolean {
  const t = foldText(text);
  if (/^\s*(?:revize|revizyon|degistir|revise|change)\b/.test(t)) return true;
  if (/\bolsun\b/.test(t)) return true;
  if (findMachine(text) || parseChassisPrompt(text) || readLocalPart(text)) return false;
  return /\b(?:yap|olsun|otomatik|indir|artir|arttir|azalt|uzat|kisalt|buyut|kucult|yukselt|alcalt|dusur|genislet|daralt|hizlandir|yavaslat|kalinlastir|incelt|cikar|increase|decrease|reduce|make it|longer|shorter|wider|higher|faster|slower)\w*/.test(t);
}

export const stripRevisionWord = (text: string) => text.replace(/^\s*(?:revize|revizyon|değiştir|revise|change)(?:\s+et)?\s*[:,-]?\s*/i, '');
