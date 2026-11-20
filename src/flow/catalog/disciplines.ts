/**
 * Discipline grouping and text search for the node library.
 * Layer: flow/catalog (no UI).
 */

import type { EngineeringNodeSchema } from '../types/core';
import { PORT_UNITS } from '../core/ports';

export interface Discipline {
    id: string;
    en: string;
    tr: string;
}

export const DISCIPLINES: Discipline[] = [
    { id: 'inputs', en: 'Inputs & constants', tr: 'Girdiler & sabitler' },
    { id: 'fasteners', en: 'Fasteners & joints', tr: 'Bağlantı elemanları' },
    { id: 'shafts', en: 'Shafts & bearings', tr: 'Miller & rulmanlar' },
    { id: 'drives', en: 'Gears & drives', tr: 'Dişliler & tahrikler' },
    { id: 'springs', en: 'Springs & fits', tr: 'Yaylar & geçmeler' },
    { id: 'structures', en: 'Structures & strength', tr: 'Yapı & mukavemet' },
    { id: 'checks', en: 'Checks & validation', tr: 'Kontroller & doğrulama' },
    { id: 'units', en: 'Unit conversion', tr: 'Birim dönüşümü' },
    { id: 'geometry', en: 'Geometry & sections', tr: 'Geometri & kesitler' },
    { id: 'materials', en: 'Materials', tr: 'Malzemeler' },
    { id: 'manufacturing', en: 'Manufacturing', tr: 'İmalat' },
    { id: 'physics', en: 'Physics', tr: 'Fizik' },
    { id: 'chemistry', en: 'Chemistry', tr: 'Kimya' },
    { id: 'math', en: 'Math & logic', tr: 'Matematik & mantık' },
    { id: 'export', en: 'Export & CAD', tr: 'Dışa aktarım & CAD' },
];

const RULES: [RegExp, string][] = [
    [/^conv-/, 'units'],
    [/^val-|undercut|iso6336/, 'checks'],
    [/bolt|vdi2230|weld|rivet/, 'fasteners'],
    [/shaft|bearing|torsion|reactions/, 'shafts'],
    [/gear|belt|chain|power-torque|hydraulic/, 'drives'],
    [/spring|fit|iso286/, 'springs'],
    [/machining|sheet-metal|milling|grinding/, 'manufacturing'],
    [/beam|column|buckling|vessel|stress|mohr|castigliano|area-moment|golden/, 'structures'],
];

export function disciplineOf(schema: EngineeringNodeSchema): string {
    if (schema.discipline) return schema.discipline;
    if (schema.category === 'input') return 'inputs';
    if (schema.category === 'export' || schema.id.startsWith('cad-') || schema.id.includes('expose') || schema.id.includes('update-geometry')) return 'export';
    for (const [re, id] of RULES) if (re.test(schema.id)) return id;
    if (schema.category === 'validation') return 'checks';
    if (schema.category === 'material') return 'materials';
    if (schema.category === 'geometry') return 'geometry';
    if (schema.category === 'physics') return 'physics';
    if (schema.category === 'chemical') return 'chemistry';
    if (schema.category === 'mechanical') return 'structures';
    return 'math';
}

/** Searchable text: title, id, description, standard and port units/types. */
export function searchText(schema: EngineeringNodeSchema): string {
    const ports = [...schema.inputs, ...schema.outputs].map((p) => `${p.label} ${p.type} ${PORT_UNITS[p.type] ?? ''}`).join(' ');
    return `${schema.title} ${schema.id} ${schema.description} ${schema.isoStandard ?? ''} ${schema.formula ?? ''} ${ports}`.toLowerCase();
}

/** All query words must appear (AND), order-free. Scores title hits higher. */
export function searchSchemas(schemas: EngineeringNodeSchema[], query: string): EngineeringNodeSchema[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return schemas;
    const scored: { s: EngineeringNodeSchema; score: number }[] = [];
    for (const s of schemas) {
        const text = searchText(s);
        if (!words.every((w) => text.includes(w))) continue;
        const title = s.title.toLowerCase();
        const score = words.reduce((acc, w) => acc + (title.startsWith(w) ? 4 : title.includes(w) ? 2 : (s.isoStandard ?? '').toLowerCase().includes(w) ? 1.5 : 0), 0) + (s.tier ? 0.5 : 0);
        scored.push({ s, score });
    }
    return scored.sort((a, b) => b.score - a.score || a.s.title.localeCompare(b.s.title)).map((x) => x.s);
}

/** Port summary like "N·m, mm → SF". */
export function portSummary(schema: EngineeringNodeSchema, max = 4): string {
    const uniq = (list: string[]) => [...new Set(list)].slice(0, max);
    const ins = uniq(schema.inputs.map((p) => PORT_UNITS[p.type] ?? p.type));
    const outs = uniq(schema.outputs.filter((p) => !['json', 'dxf_file', 'validation_report'].includes(p.type)).map((p) => PORT_UNITS[p.type] ?? p.type));
    return `${ins.join(', ') || '—'} → ${outs.join(', ') || '—'}`;
}
