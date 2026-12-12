/**
 * Reads an engineering request written in Turkish or English.
 *
 * Pure text → numbers; no geometry. Handles unit words (mm, cm, m, inch),
 * decimal commas, "boyu 200" as well as "200 mm boyunda", and Turkish letters.
 * Tier: heuristic, verified by src/tests/aegis-local-parts.test.ts.
 */

export type HoleKind = 'clearance' | 'tap' | 'counterbore' | 'countersink';

export interface HoleRequest {
  /** undefined = the text asks for holes without a number */
  count?: number;
  metric?: number;
  dia?: number;
  kind: HoleKind;
}

export type SizeKey = 'length' | 'width' | 'height' | 'thickness' | 'outer' | 'inner' | 'dia' | 'pcd' | 'stroke' | 'teeth' | 'module';

export interface PromptFacts {
  /** Lower-case ASCII text with units in mm and decimal points. */
  text: string;
  size: Partial<Record<SizeKey, number>>;
  /** "a x b x c" groups in mm, in reading order; dia marks a leading Ø. */
  chains: { v: number[]; dia: boolean }[];
  holes: HoleRequest[];
  /** Sizes in mm that no word explains, in reading order. */
  loose: number[];
  centreHole?: number;
  noHoles: boolean;
  /** Spacing of a rectangular hole pattern. */
  spacing?: [number, number];
  /** First thread size, with the length of "M10x60". */
  metric?: { m: number; length?: number };
}

const N = '(\\d+(?:\\.\\d+)?)';

/** Lower-case ASCII: "Kalınlığı Ø40" → "kalinligi ø40". */
export function foldText(s: string): string {
  return s
    .normalize('NFC')
    .replace(/İ/g, 'i')
    .toLowerCase()
    .replace(/[ıîì]/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ş/g, 's')
    .replace(/ç/g, 'c')
    .replace(/[öô]/g, 'o')
    .replace(/[üû]/g, 'u')
    .replace(/â/g, 'a')
    .replace(/[×✕]/g, 'x')
    .replace(/(\d)\s*(?:\*|'?\s*y?[ae]\s|by\s)\s*(?=\d)/g, '$1 x ') // "250 ye 180"
    .replace(/[⌀∅]/g, 'ø');
}

const MM: Record<string, number> = { mm: 1, cm: 10, m: 1000, in: 25.4 };
const round = (v: number) => Number(v.toFixed(3));

/** Decimal points, and every length in mm. */
export function normalizeUnits(folded: string): string {
  let t = folded
    .replace(/\b(\d{1,3})[.,](\d{3})(?=\s*(?:mm|milimetre)\b)/g, (q, a, b) => (a === '0' ? q : a + b)) // 1.500 mm
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\b(\d+)\s*\/\s*(\d+)\s*(?=inch|inc?\b|")/g, (_, a, b) => `${round(a / b)} `)
    .replace(/(\d)\s*(?:mm\b|milimetre|millimet(?:er|re)s?)/g, '$1 mm')
    .replace(/(\d)\s*(?:santimetre|santim|centimet(?:er|re)s?)/g, '$1 cm')
    .replace(/(\d)\s*(?:metre|met(?:er|re)s?)(?=$|[^a-z0-9])/g, '$1 m')
    .replace(/(\d)\s*(?:inch(?:es)?|inc\b|")/g, '$1 in');
  const unit = '(?:\\s*(mm|cm|m(?!\\s*=)|in)\\b(?!\\s*\\d+(?:\\.\\d+)?\\s*x))?';
  t = t.replace(
    new RegExp(`${N}(?:\\s*(mm|cm|m|in)\\b)?((?:\\s*x\\s*\\d+(?:\\.\\d+)?(?:\\s*(?:mm|cm|m|in)\\b)?)+)`, 'g'),
    (_, first, u0, rest) => {
      const parts = [{ v: first, u: u0 }, ...[...rest.matchAll(new RegExp(`x\\s*${N}(?:\\s*(mm|cm|m|in)\\b)?`, 'g'))].map((q) => ({ v: q[1], u: q[2] }))];
      // A missing unit is the next one written: "10x6 inch", "2 x 1 m"
      let next = 'mm';
      for (let i = parts.length - 1; i >= 0; i--) {
        if (parts[i].u) next = parts[i].u;
        else parts[i].u = next;
      }
      return `${parts.map((p) => round(p.v * MM[p.u])).join('x')} mm`;
    }
  );
  return t.replace(new RegExp(N + unit.replace('mm|', ''), 'g'), (q, v, u) => (u ? `${round(v * MM[u])} mm` : q));
}

/** Numbers that are not sizes: alloys, standards, loads, grades, fits. */
const NOISE = [
  /\b(?:din|iso|en|vdi|asme|astm|ansi|ts)(?:[\s-]*(?:en|iso|din))*[\s-]*\d+(?:[-–:]\d+)*/g,
  /\b(?:al|en aw|aw|aisi|alasim)?[\s-]*(?:6061|6063|6082|7075|5083|5754|2024|4140|4340|1040|1045|1050)(?:[\s-]*t\d+)?\b(?!\s*(?:mm|x))/g,
  /\b(?:aisi\s*)?(?:304|316|321|430)l?\b(?!\s*(?:mm|x\s*\d))/g,
  /\b(?:st|s|c|ck)\s?(?:235|275|355|37|44|52|45|60)(?:jr|j2|n)?\b/g,
  /\b(?:4|5|6|8|10|12)\.(?:6|8|9)\s*(?:kalite|sinif|class|grade)\w*/g,
  /\bip\s?\d{2}\b/g,
  /\bpn\s?\d+\b/g,
  /\d+(?:\.\d+)?\s*(?:kg|ton|kn|nm|n|bar|kw|mpa|rpm|devir|d\/dk|litre|lt|derece|°|%)(?![a-z0-9])/g,
];

const COUNT = '(?:adet|tane|pcs|delik(?:li|ler)?|holes?)';

const KEYS: [SizeKey, RegExp][] = [
  ['teeth', /^(?:dis say\w*|teeth|z(?=\s*=))/],
  ['module', /^(?:modul\w*|module|m(?=\s*=))/],
  ['outer', /^(?:dis cap\w*|outer dia\w*|outside dia\w*|od\b)/],
  ['inner', /^(?:ic cap\w*|delik(?:\s*cap\w*)?(?=\s*(?:ø\s*)?\d)|(?:merkez|gobek|mil) (?:delik|delig|cap)\w*|inner dia\w*|id\b|bore\b)/],
  ['pcd', /^(?:pcd|bolu[mn] (?:daire\w*|cap\w*)|delik daire\w*|bolt circle)/],
  ['stroke', /^(?:strok\w*|kurs\w*|stroke)/],
  ['thickness', /^(?:(?:et |sac )?kalinli[kg]\w*|et\b|(?:wall )?thick(?:ness)?|wall|t(?=\s*=))/],
  ['length', /^(?:boy(?:u|unda|lu|undaki)?\b|uzunlu[kg]\w*|length|long|l(?=\s*=))/],
  ['width', /^(?:genisli[kg]\w*|en(?:i|inde)?\b|width|wide|w(?=\s*=)|b(?=\s*=))/],
  ['height', /^(?:yuksekli[kg]\w*|height|high|tall|h(?=\s*=))/],
  ['dia', /^(?:(?:piston |alt |taban )?cap\w*|dia(?:meter)?\b|d(?=\s*=))/],
];
const ROUND: SizeKey[] = ['outer', 'inner', 'dia', 'pcd'];

type Token = { k: 'num'; v: number; dia: boolean; mm?: boolean } | { k: 'key'; key: SizeKey } | { k: 'stop' };

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let s = text;
  while (s) {
    const skip = s.match(/^(?:\s+|mm\b|=|:(?!\d)|olan\b|bir\b|yaklasik\b|about\b|of\b|is\b)/);
    if (skip) { s = s.slice(skip[0].length); continue; }
    const key = KEYS.find(([, re]) => re.test(s));
    if (key) { out.push({ k: 'key', key: key[0] }); s = s.slice(s.match(key[1])![0].length); continue; }
    const num = s.match(/^(ø\s*)?(\d+(?:\.\d+)?)(?![a-z0-9])/);
    if (num) { s = s.slice(num[0].length); out.push({ k: 'num', v: +num[2], dia: !!num[1], mm: /^\s*mm\b/.test(s) }); continue; }
    out.push({ k: 'stop' });
    s = s.slice(s.match(/^(?:[a-z0-9ø]+|[^])/)![0].length);
  }
  return out;
}

/** Links numbers with the size word before or after them. */
function readSizes(text: string): { size: Partial<Record<SizeKey, number>>; loose: number[] } {
  const loose: number[] = [];
  const size: Partial<Record<SizeKey, number>> = {};
  const put = (key: SizeKey, v: number) => { if (size[key] == null) size[key] = v; };
  const tokens = tokenize(text);
  const linked = (a: Token | undefined, b: Token | undefined) => {
    if (!a || !b || a.k === b.k || a.k === 'stop' || b.k === 'stop') return false;
    const num = a.k === 'num' ? a : (b as Extract<Token, { k: 'num' }>);
    const key = a.k === 'key' ? a : (b as Extract<Token, { k: 'key' }>);
    return !num.dia || ROUND.includes(key.key);
  };
  for (let i = 0; i < tokens.length; ) {
    let end = i;
    while (linked(tokens[end], tokens[end + 1])) end++;
    // "4 modul 1.5": a bare number before number-word-number belongs to something else
    const head = tokens[i];
    if (head.k === 'num' && !head.mm && !head.dia && end > i && tokens[end].k === 'num') {
      loose.push(head.v);
      i++;
    }
    // The chain alternates; its first token tells whether the words lead or follow
    for (let j = i; j < end; j += 2) {
      const [a, b] = [tokens[j], tokens[j + 1]];
      if (a.k === 'key' && b.k === 'num') put(a.key, b.v);
      if (a.k === 'num' && b.k === 'key') put(b.key, a.v);
    }
    if (end === i) {
      const t = tokens[i];
      if (t.k === 'num') {
        if (t.dia) put('dia', t.v);
        else loose.push(t.v);
      }
    }
    i = end + 1;
  }
  return { size, loose };
}

export function readPrompt(prompt: string): PromptFacts {
  let t = normalizeUnits(foldText(prompt));
  const full = t;
  for (const re of NOISE) t = t.replace(re, ' ; ');

  const noHoles = /delik\s*(?:siz|yok|olmasin|istemiyorum|istemem)|deliksiz|without holes?|no holes?/.test(t);
  const kind: HoleKind = /silindirik havsa|imbus|counterbore/.test(full)
    ? 'counterbore'
    : /havsa|countersink|countersunk/.test(full)
      ? 'countersink'
      : /kilavuz|dis(?:li)? delik|dis acil|\btap(?:ped|s)?\b|threaded/.test(full) ? 'tap' : 'clearance';

  // Centre hole first, so that it is not counted as a bolt hole
  let centreHole: number | undefined;
  const take = (re: RegExp, fn: (q: RegExpMatchArray) => void) => {
    const q = t.match(re);
    if (!q) return false;
    fn(q);
    t = t.replace(re, ' ; ');
    return true;
  };
  const centre = '(?:orta(?:da|sinda|sina|ya)?|merkez(?:de|inde|i|ine)?|cent(?:er|re|ral))';
  const centreFns = [
    new RegExp(`\\b${centre}\\s+(?:bir\\s+|a\\s+)?(?:delik\\s+)?ø\\s*${N}(?:\\s*mm)?(?:\\s*\\w*\\s*(?:delik|hole|bore))?`),
    new RegExp(`\\b${centre}\\s+(?:delik|hole|bore|gobek)\\w*\\s*(?:cap\\w*\\s*)?ø?\\s*${N}(?:\\s*mm)?`),
    new RegExp(`ø\\s*${N}(?:\\s*mm)?\\s+(?:merkez|cent(?:er|re))\\w*(?:\\s+(?:delik|delig|hole|bore|pilot)\\w*)?`),
    new RegExp(`\\b1\\s*(?:x|adet|tane)\\s*ø\\s*${N}(?:\\s*mm)?\\s*(?:delik|hole)?`),
    new RegExp(`\\b(?:${centre}\\s+(?:bir\\s+|a\\s+)?|(?:1|bir)\\s*(?:adet|tane)\\s*)${N}\\s*mm(?:\\s*(?:lik|cap\\w*))?\\s*(?:delik|hole|bore)\\w*`),
  ];
  for (const re of centreFns) if (centreHole == null) take(re, (q) => { centreHole = +q[1]; });

  let spacing: [number, number] | undefined;
  take(new RegExp(`(?:delik (?:aralig|merkez|eksen)\\w*|eksen aralig\\w*|hole spacing|spacing)\\s*(?:arasi\\s*)?${N}(?:x${N})?(?:\\s*mm)?`), (q) => {
    spacing = [+q[1], +(q[2] || q[1])];
  });

  if (!spacing) take(new RegExp(`${N}x${N}(?:\\s*mm)?\\s*(?:delik )?(?:aralik|aralig|eksen|merkez)\\w*`), (q) => { spacing = [+q[1], +q[2]]; });

  const holes: HoleRequest[] = [];
  const add = (count: string | undefined, sym: string, v: string) =>
    holes.push({ count: count ? Math.min(48, +count) : undefined, ...(sym === 'm' ? { metric: +v } : { dia: +v }), kind });
  const sized = `(m|ø)\\s?(\\d+(?:\\.\\d+)?)`;
  const patterns: [RegExp, (q: RegExpExecArray) => void][] = [
    [new RegExp(`\\b(\\d+)\\s*(?:x|${COUNT})\\s*(?:${COUNT}\\s*)?${sized}(?!\\s*x)(?:\\s*mm)?(?:\\s*(?:lik\\s*)?(?:delik|hole)\\w*)?`, 'g'), (q) => add(q[1], q[2], q[3])],
    [new RegExp(`${sized}(?:\\s*mm)?\\s+(\\d+)\\s*${COUNT}`, 'g'), (q) => add(q[3], q[1], q[2])],
    // "6 M8 delik", but not "kalınlık 12 M8 delik"
    [new RegExp(`(?<!(?:kalin|gen|yuk|boy|uzun|cap|en|et|thick|wid|heigh|len|dia)\\w*\\s*|[\\d.])\\b(\\d{1,2})\\s+${sized}(?:\\s*mm)?\\s+(?:delik|hole)\\w*`, 'g'), (q) => add(q[1], q[2], q[3])],
    [new RegExp(`${sized}(?:\\s*mm)?\\s+(?:\\w+\\s+)?(?:delik|hole)\\w*`, 'g'), (q) => add(undefined, q[1], q[2])],
    [new RegExp(`(?:\\b(\\d+)\\s*(?:x|adet|tane)?\\s*)?(?<![\\d.])${N}\\s*mm(?:\\s*(?:lik|cap\\w*))?\\s*(?:delik|hole)\\w*`, 'g'), (q) => add(q[1], 'ø', q[2])],
    [new RegExp(`\\b(\\d+)\\s*(?:adet\\s*|tane\\s*)?(?:delik|hole)\\w*\\s+${N}\\s*mm(?!\\s*(?:kal|gen|yuk|boy|uzun|et\\b|thick|wide|high|long))`, 'g'), (q) => add(q[1], 'ø', q[2])],
    // not "çap 160 delik 28" (two diameters) and not "24 diş delik 15"
    [new RegExp(`(?<!cap\\w*\\s*|dia\\s*|[\\d.])(\\d+)\\s*(?:adet\\s*|tane\\s*)?(?:(?!dis\\b|mm\\b)[a-z]+\\s+)?(?:delik|hole)\\w*`, 'g'), (q) => holes.push({ count: Math.min(48, +q[1]), kind })],
  ];
  for (const [re, fn] of patterns) {
    t = t.replace(re, (...args) => {
      fn(args as unknown as RegExpExecArray);
      return ' ; ';
    });
  }
  // "4 delik M8": the size stands apart from the count
  const bare = holes.find((h) => h.metric == null && h.dia == null);
  let metric: PromptFacts['metric'];
  take(new RegExp(`\\bm\\s?(\\d+(?:\\.\\d+)?)(?:\\s*x\\s*${N}(?:\\s*mm)?)?(?![a-z0-9])`), (q) => {
    metric = { m: +q[1], length: q[2] ? +q[2] : undefined };
  });
  if (bare && metric) bare.metric = metric.m;

  const chains: PromptFacts['chains'] = [];
  t = t.replace(/(ø\s*)?(\d+(?:\.\d+)?(?:x\d+(?:\.\d+)?)+)(?:\s*mm)?/g, (_, dia, list) => {
    chains.push({ v: list.split('x').map(Number), dia: !!dia });
    return ' ; ';
  });

  // Ratios and catalogue codes (IPE 200, DN80) are not sizes
  const { size, loose } = readSizes(t.replace(/\b\d+\s*:\s*\d+\b|\b(?:ipe|ipn|hea|heb|upn|npu|npi|dn|nema|ucp|nu)\s?-?\d+\w*/g, ' ; '));
  // "3 mm sac", "0.5 mm sheet"
  if (size.thickness == null) {
    const sheet = t.match(new RegExp(`${N}\\s*mm\\s*(?:sac|sheet)\\b`));
    if (sheet) {
      size.thickness = +sheet[1];
      loose.splice(loose.indexOf(size.thickness), 1);
    }
  }
  return { text: full, size, loose, chains, holes: noHoles ? [] : holes, centreHole, noHoles, spacing, metric };
}

/** Material named in the text; undefined when the text names none. */
export function readMaterial(prompt: string): string | undefined {
  const t = foldText(prompt);
  if (/7075|havacilik|\bucak/.test(t)) return 'al-7075-t6';
  if (/paslanmaz|inox|stainless|\b(?:304|316|321)l?\b(?!\s*(?:mm|x\s*\d))/.test(t)) return 'steel-304';
  if (/4140|42crmo4|\bislah/.test(t)) return 'steel-4140';
  if (/\bcelik|steel|\bst\s?(?:37|44|52)|\bs(?:235|275|355)|galvaniz/.test(t)) return 'steel-s235';
  if (/pirinc|brass|bronz/.test(t)) return 'brass-c360';
  if (/titan|ti-?6al/.test(t)) return 'ti-6al-4v';
  if (/alumin|aluminyum|\b(?:6061|6063|6082|5083|5754)\b/.test(t)) return 'al-6061-t6';
  return undefined;
}

const NOUNS: [string, string][] = [
  ['gearbox', 'disli kutusu|reduktor\\w*|sanziman|gear ?box|disli cift\\w*|gear pair|gear reducer'],
  ['pillow', 'ucp ?\\d+|(?:yatakli|kaideli) rulman\\w*|rulman blogu|pillow ?block'],
  ['cylinder-unit', '(?:hidrolik|pnomatik|hydraulic|pneumatic) (?:silindir\\w*|piston\\w*|cylinder)'],
  ['nema', 'nema ?-?\\d+|(?:step|nema) ?\\d* ?motor (?:montaj )?(?:plaka\\w*|flans\\w*|mount)'],
  ['gusset', 'gusset\\w*|bayrak sac\\w*|takviye (?:sac\\w*|plaka\\w*)|ucgen (?:sac|plaka|levha)\\w*'],
  ['section', '[lt](?= \\d+x\\d+x)|(?:ipe|ipn|hea|heb|upn|npu|npi) ?-?\\d+|(?:kutu|[iuhtl]|celik|koseli|sigma|aluminyum) ?-?(?:profil\\w*|kiris\\w*|beam)|t-?slot|kosebent\\w*|angle bar|sigma|profil\\w*|kiris\\w*|putrel|square tube'],
  ['enclosure', '(?:elektronik|pano|kontrol|junction|electronics?) ?(?:kutu\\w*|kasa\\w*|box)|muhafaza\\w*|enclosure|housing|kasa|kutu(?:su)?'],
  ['bracket', 'l-?\\s?bra(?:ket|cket)\\w*|bra(?:ket|cket)\\w*|montaj ayag\\w*'],
  ['flange', 'kor flans\\w*|blind flange|flans(?:i|lar|lari)?|flange'],
  ['pulley', 'kasna[kg]\\w*|pulley|sheave'],
  ['coupling', 'kaplin\\w*|coupling'],
  ['bearing', 'rulman\\w*|bearing|\\b(?:6(?!061|063|082)[023]\\d{2}|nu2\\d{2}|302\\d{2}|222\\d{2}e?)\\b(?! ?(?:mm|x|kg|n\\b|alum|t\\d))'],
  ['washer', 'rondela\\w*|pul(?:u)?|washer'],
  ['nut', 'somun\\w*|nut'],
  ['bolt', 'civata(?:si|lar|lari)?|vida(?:si|lar|lari)?|bolt|screw'],
  ['gear', 'disli(?: cark\\w*)?|cark|gear|pinyon|pinion'],
  ['key', '(?:paralel )?kama(?! ?kanal)|parallel key'],
  ['spring', '(?:basma )?yay(?:i)?|(?:compression )?spring'],
  ['ring', 'halka(?:si)?|ring'],
  ['bush', 'burc\\w*|kovan|bush(?:ing)?|sleeve'],
  ['pipe', 'boru(?:su|lar)?|pipe|tube'],
  ['hexbar', '(?:altigen|altikose|hex) (?:cubuk|mil|bar|lama)'],
  ['shaft', 'mil(?:i|ler|leri)?|saft|shaft|aks|spindle'],
  ['pin', 'pim(?:i)?|perno|pin|cubuk|round bar|rod|tapa|silindir|cylinder|disk|disc'],
  ['sphere', 'kure|bilya|sphere|ball'],
  ['cone', 'koni(?:k)?|cone|huni'],
  ['torus', 'o-?\\s?ring|torus|halka conta'],
  ['tank', 'depo(?:su)?|tank\\w*|varil|vessel'],
  ['hinge', 'mentese\\w*|hinge'],
  ['vase', 'vazo|vase|sise|bottle'],
  ['table', 'masa(?:si)?|tezgah|table|desk'],
  ['shelf', 'kitaplik|raf(?:i|li)?|shelf|bookcase|shelving'],
  ['block', 'blo[kg]\\w*|takoz|kup|prizma|cube|block'],
  ['plate', 'plaka\\w*|levha\\w*|plate|sac|lama|fikstur\\w*|fixture|panel'],
];
/** What follows a word that only describes another part: "mil için", "dişli delik". */
const NOT_HEAD = /^\s*(?:icin|delik|delig|yuva|for\b|hole|bore|uzerine|gecme|baglanti)/;

/** The part the request is about: the last part name of the first clause that has one. */
export function readPartNoun(text: string): { noun: string; all: string[] } | null {
  const clauses = text.split(/[,;.](?!\d)|\b(?:with|for|ile)\b/);
  const hitsIn = (clause: string) => {
    const hits: { noun: string; at: number; end: number; weak: boolean }[] = [];
    for (const [noun, src] of NOUNS) {
      for (const q of clause.matchAll(new RegExp(`(?<![a-z0-9])(?:${src})(?![a-z])`, 'g'))) {
        const end = q.index! + q[0].length;
        if (NOT_HEAD.test(clause.slice(end))) continue;
        hits.push({ noun, at: q.index!, end, weak: /^\s*(?:cap|dia)/.test(clause.slice(end)) });
      }
    }
    // Keep the longer of two overlapping names ("kutu profil" over "profil")
    return hits.filter((h) => !hits.some((o) => o !== h && o.at <= h.at && o.end >= h.end && o.end - o.at > h.end - h.at)).sort((a, b) => a.at - b.at);
  };
  const all = clauses.flatMap(hitsIn).map((h) => h.noun);
  for (const c of clauses) {
    let hits = hitsIn(c);
    // "3 mm sac" names the stock when another part is named too
    // and "mil çapı 20" describes the hole of another part
    const strong = hits.filter((h) => !h.weak && !/^sac$/.test(c.slice(h.at, h.end)));
    if (strong.length) hits = strong;
    if (!hits.length) continue;
    const noun = hits[hits.length - 1].noun;
    const special = hits.find((h) => h.noun === 'nema' || h.noun === 'gusset');
    return { noun: special && ['plate', 'flange', 'bracket'].includes(noun) ? special.noun : noun, all };
  }
  return null;
}
