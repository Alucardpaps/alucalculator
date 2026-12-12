/**
 * AeGiS prompt reading: shows what a free-written request was read as and rewrites it
 * into the detailed form the calculated generators understand.
 *
 * Heuristic tier: keyword / quantity reader of the machine and chassis generators
 * (machineReader.ts, chassisTemplates.ts), covered by src/tests/prompt-detail.test.ts.
 * The AI rewrite only rephrases the request; it never adds sizes the user did not give.
 */

import { parseMachinePrompt, show } from './machine/machineProject';
import { getChassisTemplate, parseChassisPrompt } from '@/design-studio/weldments/chassis/chassisTemplates';
import { getActiveConnection } from '@/lib/ai/aiSettingsStore';
import { streamChat } from '@/lib/ai/providers';
import type { Bi } from './local/localPartBase';
import { classifyIntent, defaultBuilding, detectTypology, normalizeText, parseBuildingFields, type BuildingProgram } from './archPlan';

export interface PromptReading {
  kind: 'machine' | 'chassis' | 'building';
  /** What the request was recognised as. */
  title: Bi;
  /** Values taken from the text. */
  given: Bi[];
  /** Values the generator chose itself. */
  assumed: Bi[];
  /** The request rewritten with every value, ready to edit. */
  detailed: Bi;
}

const join = (list: Bi[], sep = '; '): Bi => ({ tr: list.map((q) => q.tr).join(sep), en: list.map((q) => q.en).join(sep) });

/** Deterministic reading of a request; null when no calculated generator recognises it. */
export function readPrompt(prompt: string): PromptReading | null {
  const text = prompt.trim();
  if (!text) return null;
  const m = parseMachinePrompt(text);
  if (m) {
    const line = (key: string, v: number): Bi | null => {
      const p = m.def.params.find((q) => q.key === key);
      return p && Number.isFinite(v) ? { tr: `${p.tr}: ${show(p, v)}`, en: `${p.en}: ${show(p, v, 'en')}` } : null;
    };
    const given = Object.entries(m.given).map(([k, v]) => line(k, v)).filter((q): q is Bi => !!q);
    // Options that are off are left out: "payanda: yok" would read as a request for braces
    const all = m.def.params.map((p) => (m.values[p.key] != null && !(p.choices && !m.values[p.key]) ? line(p.key, m.values[p.key]) : null)).filter((q): q is Bi => !!q);
    const body = join(all);
    return {
      kind: 'machine',
      title: m.def.name,
      given,
      assumed: m.assumed,
      detailed: { tr: `${m.def.name.tr}: ${body.tr}.`, en: `${m.def.name.en}: ${body.en}.` },
    };
  }
  const c = parseChassisPrompt(text);
  if (c) {
    const t = getChassisTemplate(c.templateId)!;
    const values = t.params.map((p): Bi => {
      const v = c.params?.[p.key] ?? p.def;
      return { tr: `${p.tr}: ${v} ${p.unit}`.trim(), en: `${p.en}: ${v} ${p.unit}`.trim() };
    });
    const given = t.params.filter((p) => c.params?.[p.key] != null).map((p): Bi => ({ tr: `${p.tr}: ${c.params![p.key]} ${p.unit}`.trim(), en: `${p.en}: ${c.params![p.key]} ${p.unit}`.trim() }));
    const sec = c.section ?? t.section;
    const secText = `${sec.h}x${sec.b}x${sec.t}`;
    const body = join(values);
    return {
      kind: 'chassis',
      title: { tr: t.tr, en: t.en },
      given: c.section ? [...given, { tr: `Profil: ${secText}`, en: `Section: ${secText}` }] : given,
      assumed: t.params.filter((p) => c.params?.[p.key] == null).map((p): Bi => ({ tr: `${p.tr} ${p.def} ${p.unit}`.trim(), en: `${p.en} ${p.def} ${p.unit}`.trim() })),
      detailed: { tr: `${t.tr}, ana profil ${secText}: ${body.tr}.`, en: `${t.en}, main section ${secText}: ${body.en}.` },
    };
  }
  return readBuilding(text);
}

/** Building programme fields a prompt can carry, with their labels. */
const BUILDING_FIELDS: [keyof BuildingProgram, string, string, string][] = [
  ['floors', 'Kat sayısı', 'Storeys', ''], ['basements', 'Bodrum', 'Basements', ''], ['unitsPerFloor', 'Daire / kat', 'Flats per floor', ''],
  ['unitAreaM2', 'Daire alanı', 'Flat area', 'm²'], ['bedrooms', 'Yatak odası', 'Bedrooms', ''], ['bathrooms', 'Banyo', 'Bathrooms', ''],
  ['wcs', 'WC', 'WCs', ''], ['balconies', 'Balkon', 'Balconies', ''], ['lifts', 'Asansör', 'Lifts', ''],
  ['mainStairs', 'Ana merdiven', 'Main stairs', ''], ['fireStairs', 'Yangın merdiveni', 'Fire stairs', ''], ['storeyHeightM', 'Kat yüksekliği', 'Storey height', 'm'],
];
const TYPOLOGY: Record<string, Bi> = {
  residential: { tr: 'Konut binası', en: 'Residential building' }, school: { tr: 'Okul', en: 'School' }, hospital: { tr: 'Hastane', en: 'Hospital' },
  mall: { tr: 'Alışveriş merkezi', en: 'Shopping mall' }, mixed: { tr: 'Karma yapı (ticaret + konut)', en: 'Mixed use (retail + residential)' },
};

/** Architecture briefs go to the 2D floor-plan generator (archPlan); read them with its own parser. */
function readBuilding(text: string): PromptReading | null {
  if (classifyIntent(text) !== 'building') return null;
  const fields = parseBuildingFields(text);
  const typology = detectTypology(normalizeText(text)) ?? fields.typology ?? 'residential';
  const base = { ...defaultBuilding(), ...fields, typology } as BuildingProgram;
  const line = ([k, tr, en, unit]: (typeof BUILDING_FIELDS)[number]): Bi => ({ tr: `${tr}: ${String(base[k])} ${unit}`.trim(), en: `${en}: ${String(base[k])} ${unit}`.trim() });
  const given = BUILDING_FIELDS.filter(([k]) => fields[k] != null).map(line);
  const assumed = BUILDING_FIELDS.filter(([k]) => fields[k] == null).map(line);
  const title = TYPOLOGY[typology] ?? TYPOLOGY.residential;
  const body = join(BUILDING_FIELDS.map(line));
  return { kind: 'building', title, given, assumed, detailed: { tr: `${title.tr}: ${body.tr}.`, en: `${title.en}: ${body.en}.` } };
}

const REWRITE = {
  tr: `Sen AluCAD OS içindeki AeGiS'sin. Kullanıcının serbest yazdığı CAD isteğini, CAD üreticisinin anlayacağı açık bir teknik isteme dönüştür.
Kurallar: yalnız kullanıcının verdiği ölçüleri ve istekleri kullan; yeni ölçü uydurma. Eksik bilgi varsa "belirtilmedi" yaz.
Birimleri mm, m, kN/m², ton olarak açık yaz. Yapı türünü (parça, montaj, şase, makine, çelik yapı) başta söyle.
Profil, malzeme, bağlantı (kaynak / cıvata) ve adet isteklerini ayrı maddeler halinde yaz. Sadece yeniden yazılmış istemi döndür, açıklama ekleme.`,
  en: `You are AeGiS inside AluCAD OS. Rewrite the user's free-written CAD request as a clear technical request that the CAD generator understands.
Rules: use only the sizes and wishes the user gave; never invent a size. Write "not given" for missing information.
Write units explicitly (mm, m, kN/m², ton). Name the kind of design first (part, assembly, chassis, machine, steel building).
Put sections, materials, connections (welded / bolted) and counts in separate items. Return only the rewritten request, no comments.`,
};

/** Asks the connected AI to rewrite a request; throws when no AI is connected. */
export async function detailPromptWithAI(prompt: string, lang: 'tr' | 'en', signal?: AbortSignal, onDelta?: (t: string) => void): Promise<string> {
  const conn = getActiveConnection();
  if (!conn.ready) throw new Error(lang === 'tr' ? 'AI bağlı değil (/ai-connect).' : 'No AI connected (/ai-connect).');
  const reading = readPrompt(prompt);
  const hint = reading ? `\n\n${lang === 'tr' ? 'Yerel okuma' : 'Local reading'}: ${reading.detailed[lang]}` : '';
  const text = await streamChat({
    provider: conn.provider, model: conn.model, apiKey: conn.apiKey, baseUrl: conn.baseUrl,
    messages: [{ role: 'system', content: REWRITE[lang] }, { role: 'user', content: prompt + hint }],
    temperature: 0.2, maxTokens: 900, signal, onDelta,
  });
  return text.trim().replace(/^```\w*\s*/, '').replace(/```\s*$/, '').trim();
}
