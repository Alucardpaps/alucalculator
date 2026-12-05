/**
 * Deterministic text tools for the AeGiS capability index: Turkish/English folding,
 * tokenising, light suffix stemming and a bilingual synonym map.
 * Pure — no I/O, no React.
 */

/** Fold Turkish letters and case so "Mil Çapı" and "mil capi" match. */
export function fold(s: string): string {
  return s
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'i')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[âà]/g, 'a')
    .replace(/[îì]/g, 'i')
    .replace(/[ûù]/g, 'u')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '');
}

const STOP = new Set(
  (
    'a an the of for to and or in on with by at from is are be this that it as into per via using ' +
    'calculator calculation calc tool solver module design analysis check compute find get show give me my ' +
    'bir ve ile icin bu su o da de mi mu ne nasil hesapla hesabi hesap hesaplama yap yapar misin lutfen bana ' +
    'olan olarak gore kadar cok az en icin ama veya hem gibi ise'
  ).split(' '),
);

/** unit spellings — handled by the quantity extractor, not by text search */
const UNIT_WORDS = new Set('mm cm nm kn kw mpa gpa bar psi dk rpm kg hz kpa'.split(' '));

/** Turkish inflection suffixes, longest first. Only stripped from tokens longer than 4. */
const TR_SUFFIXES = [
  'lerinin', 'larinin', 'lerini', 'larini', 'lerine', 'larina', 'lerin', 'larin', 'leri', 'lari',
  'ler', 'lar', 'nin', 'nun', 'inin', 'unun', 'sinin', 'sini', 'sina', 'sine', 'si', 'su',
  'yi', 'yu', 'ya', 'ye', 'da', 'de', 'ta', 'te', 'dan', 'den', 'tan', 'ten', 'in', 'un', 'i', 'u', 'a', 'e',
];

export function stem(t: string): string {
  if (t.length <= 4 || /\d/.test(t)) return t;
  for (const s of TR_SUFFIXES) {
    if (t.length - s.length >= 3 && t.endsWith(s)) return t.slice(0, -s.length);
  }
  if (t.endsWith('ies') && t.length > 5) return t.slice(0, -3) + 'y';
  if (t.endsWith('s') && !t.endsWith('ss') && t.length > 4) return t.slice(0, -1);
  return t;
}

/**
 * Bilingual synonym groups. Every member maps to the group's first word, so a
 * Turkish query and an English capability title meet on one canonical token.
 * This is a dictionary of the engineering vocabulary, not a list of capabilities.
 */
const SYNONYM_GROUPS: string[][] = [
  // phrases first: "bilyalı vida" is a ball screw, not a bearing plus a bolt
  ['ballscrew', 'ball screw', 'bilyali vida', 'bilyali mil', 'vidali mil', 'trapez vida'],
  ['shaft', 'mil', 'mili', 'aks', 'axle', 'saft'],
  ['gear', 'disli', 'cark', 'pinion', 'pinyon'],
  ['spur', 'duz disli', 'duz'],
  ['helical', 'helis', 'helisel', 'egik'],
  ['planetary', 'planet', 'gezegen'],
  ['worm', 'sonsuz', 'salyangoz'],
  ['bearing', 'rulman', 'yatak', 'bilyali', 'makarali'],
  ['bolt', 'civata', 'cıvata', 'vida', 'screw', 'fastener', 'baglanti elemani'],
  ['nut', 'somun'],
  ['keyway', 'kama', 'key', 'feather'],
  ['spline', 'kanalli mil', 'yiv'],
  ['spring', 'yay', 'helezon'],
  ['compression', 'basma', 'bası', 'compressive'],
  ['open', 'git', 'goster', 'sayfa', 'sayfasi', 'page'],
  ['beam', 'kiris', 'putrel'],
  ['column', 'kolon', 'sutun', 'buckling', 'burkulma', 'flambaj'],
  ['deflection', 'sehim', 'cokme', 'egilme miktari'],
  ['bending', 'egilme', 'moment'],
  ['torsion', 'burulma', 'twist'],
  ['torque', 'tork', 'dondurme moment', 'motor moment', 'motorun moment', 'mil moment', 'burulma moment'],
  ['power', 'guc', 'kw', 'beygir', 'hp'],
  ['speed', 'devir', 'rpm', 'hiz', 'velocity'],
  ['force', 'kuvvet', 'yuk', 'yuku', 'yukler', 'load', 'itme', 'cekme'],
  ['pressure', 'basinc', 'bar', 'psi'],
  ['stress', 'gerilme', 'gerilim'],
  ['fatigue', 'yorulma', 'endurance'],
  ['safety', 'emniyet', 'guvenlik', 'sf'],
  ['weld', 'kaynak', 'welding', 'fillet weld', 'kose kaynak'],
  ['sheet', 'sac', 'levha', 'plate', 'plaka'],
  ['bend', 'bukum', 'bukme', 'abkant', 'k-factor', 'kfaktor'],
  ['cylinder', 'silindir', 'piston', 'actuator', 'aktuator'],
  ['hydraulic', 'hidrolik'],
  ['pneumatic', 'pnomatik', 'havali'],
  ['pump', 'pompa'],
  ['pipe', 'boru', 'hat', 'tube'],
  ['flow', 'akis', 'debi', 'akim'],
  ['heat', 'isi', 'termal', 'thermal', 'sicaklik', 'temperature'],
  ['expansion', 'genlesme', 'uzama'],
  ['vibration', 'titresim', 'natural frequency', 'dogal frekans', 'rezonans', 'resonance'],
  ['tolerance', 'tolerans', 'fit', 'gecme', 'iso 286'],
  ['press', 'sikigecme', 'interference', 'shrink'],
  ['seal', 'sizdirmazlik', 'conta', 'oring', 'o-ring'],
  ['chain', 'zincir', 'sprocket'],
  ['belt', 'kayis', 'kasnak', 'pulley'],
  ['motor', 'elektrik motoru', 'tahrik'],
  ['gearbox', 'reduktor', 'redüktör', 'sanziman', 'reducer'],
  ['wire', 'halat', 'rope', 'tel'],
  ['linear', 'lineer', 'ray', 'rail', 'kizak'],
  ['material', 'malzeme', 'celik', 'steel', 'aluminyum', 'aluminum'],
  ['weight', 'agirlik', 'kutle', 'mass'],
  ['profile', 'profil', 'sigma', 'tslot', 't-slot'],
  ['cut', 'kesim', 'kesme', 'cutting'],
  ['nesting', 'yerlestirme', 'nest'],
  ['machining', 'talasli', 'freze', 'torna', 'milling', 'turning', 'cnc'],
  ['drawing', 'cizim', 'teknik resim', 'resim', 'drafting', 'sketch', 'eskiz', 'kroki'],
  ['model', 'modelle', 'kati model', 'solid', 'part', 'parca', '3d', '3b'],
  ['assembly', 'montaj', 'mate', 'esleme'],
  ['fea', 'sonlu elemanlar', 'fem', 'simulasyon', 'simulation', 'analiz'],
  ['extrude', 'ekstrude', 'uzat', 'extrusion'],
  ['revolve', 'dondur', 'revolve'],
  ['hole', 'delik', 'drill', 'delme'],
  ['thread', 'vida disi', 'threading', 'disli vida'],
  ['tooth', 'dis', 'teeth', 'dis sayisi'],
  ['module', 'modul'],
  ['strength', 'mukavemet', 'dayanim', 'dayanimi'],
  ['radial', 'radyal'],
  ['axial', 'eksenel'],
  ['class', 'sinif', 'sinifi', 'grade'],
  ['fillet', 'radyus', 'yuvarlatma', 'round'],
  ['chamfer', 'pah'],
  ['pattern', 'dizi', 'array', 'cogalt', 'kopyala'],
  ['mirror', 'ayna', 'simetri'],
  ['shell', 'kabuk', 'oyma'],
  ['circle', 'daire', 'cember'],
  ['line', 'cizgi', 'hat'],
  ['rectangle', 'dikdortgen', 'kare', 'square'],
  ['arc', 'yay parcasi'],
  ['dimension', 'olcu', 'olcülendirme', 'olculendirme', 'dim'],
  ['plan', 'kat plani', 'floor', 'mimari', 'architectural', 'daire plani', 'apartment', 'apartman', 'oda', 'room'],
  ['stair', 'merdiven'],
  ['ramp', 'rampa'],
  ['foundation', 'temel'],
  ['slab', 'doseme', 'dose'],
  ['slope', 'sev', 'egim'],
  ['concrete', 'beton', 'betonarme'],
  ['export', 'disa aktar', 'indir', 'download', 'kaydet'],
  ['dxf'], ['step', 'stp'], ['stl'], ['pdf'], ['csv'],
  ['report', 'rapor'],
  ['cost', 'maliyet', 'fiyat'],
  ['voltage', 'gerilim dusumu', 'volt'],
  ['current', 'akim', 'amper'],
  ['electric', 'elektrik', 'electrical'],
  ['transformer', 'trafo'],
  ['diameter', 'cap', 'capi', 'ø'],
  ['length', 'boy', 'uzunluk'],
  ['width', 'genislik', 'en'],
  ['thickness', 'kalinlik', 'et kalinligi'],
  ['life', 'omur', 'omru', 'l10', 'l10h'],
];

const SYN = new Map<string, string>();
for (const g of SYNONYM_GROUPS) {
  const head = g[0];
  for (const w of g) {
    const f = fold(w);
    if (!f.includes(' ') && !SYN.has(f)) SYN.set(f, head);
    if (!f.includes(' ')) SYN.set(stem(f), SYN.get(stem(f)) ?? head);
  }
}
/**
 * Multi-word phrases rewritten before tokenising. The last word may carry a Turkish
 * suffix ("köşe kaynağı" → "kose kaynag|i": the stem before ğ/g softening is matched too).
 */
const softenTail = (w: string) => w.replace(/k$/, '[kg]').replace(/t$/, '[td]').replace(/p$/, '[pb]').replace(/c$/, '[cç]');
const PHRASES: Array<[RegExp, string]> = SYNONYM_GROUPS.flatMap((g) =>
  g
    .filter((w) => w.includes(' '))
    .map((w) => [new RegExp(`\\b${softenTail(fold(w).replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&'))}\\w*\\b`, 'g'), ` ${g[0]} `] as [RegExp, string]),
);

export function canonicalToken(t: string): string {
  return SYN.get(t) ?? SYN.get(stem(t)) ?? stem(t);
}

/** Tokenise for indexing/search: folded, stop-words removed, stemmed, synonyms canonicalised. */
export function tokenize(s: string): string[] {
  let f = ` ${fold(s)} `;
  for (const [re, rep] of PHRASES) f = f.replace(re, rep);
  const out: string[] = [];
  for (const raw of f.split(/[^a-z0-9ø]+/)) {
    if (!raw || raw.length < 2 && !/\d/.test(raw)) continue;
    if (STOP.has(raw) || UNIT_WORDS.has(raw) || /^\d+$/.test(raw)) continue;
    out.push(canonicalToken(raw));
  }
  return out;
}
