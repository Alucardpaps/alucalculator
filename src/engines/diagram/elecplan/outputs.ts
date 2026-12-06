/**
 * Derived outputs of the apartment model: bill of materials, automation suggestions and the
 * single-line diagram (as an `electrical-single-line` DiagramDoc, so the same model also feeds
 * the IEC 60909 / Annex G single-line solver).
 */

import type { DiagramDoc, DiagramEdge, DiagramNode, I18nText, PlanUnderlay } from '../schema';
import { DEVICE_BY_ID, DEVICE_TYPES, PROTOCOLS, type Protocol } from './catalogue';
import type { ElecResult } from './calc';
import { protocolOf } from './calc';
import { EITY_MCB_ICU_SOCKET_KA } from './regulation';

export interface BomLine {
  group: I18nText;
  item: I18nText;
  spec: string;
  qty: number;
  unit: string;
}

const G = {
  dev: { en: 'Devices', tr: 'Cihazlar' },
  box: { en: 'Boxes', tr: 'Kutular' },
  prot: { en: 'Protection (panel)', tr: 'Koruma (pano)' },
  cable: { en: 'Cables', tr: 'Kablolar' },
  smart: { en: 'Smart home', tr: 'Akıllı ev' },
};

export function buildBom(nodes: DiagramNode[], r: ElecResult, ceilingM: number): BomLine[] {
  const out: BomLine[] = [];
  const add = (l: BomLine) => {
    const ex = out.find((x) => x.item.en === l.item.en && x.spec === l.spec);
    if (ex) ex.qty += l.qty;
    else out.push({ ...l });
  };
  for (const n of nodes) {
    const t = DEVICE_BY_ID.get(n.symbol);
    if (!t) continue;
    const proto = protocolOf(n);
    const smart = !t.protocols.includes('wired') || proto !== 'wired' || t.category === 'infra';
    add({ group: smart ? G.smart : G.dev, item: t.title, spec: proto === 'wired' ? '—' : PROTOCOLS[proto].title.en, qty: 1, unit: 'pcs' });
    if (t.box === 'switch' || t.box === 'socket') add({ group: G.box, item: t.deepBox ? { en: 'Flush box, deep (≥ 60 mm)', tr: 'Sıva altı kutu, derin (≥ 60 mm)' } : { en: 'Flush box', tr: 'Sıva altı kutu' }, spec: 'Ø68', qty: 1, unit: 'pcs' });
    if (t.box === 'ceiling') add({ group: G.box, item: { en: 'Ceiling / junction box', tr: 'Tavan / buat kutusu' }, spec: '—', qty: 1, unit: 'pcs' });
  }
  if (r.mainInA) add({ group: G.prot, item: { en: 'Main switch / MCB', tr: 'Ana şalter / sigorta' }, spec: `${r.mainInA} A`, qty: 1, unit: 'pcs' });
  for (const c of r.circuits) add({ group: G.prot, item: { en: 'MCB 1P (IEC 60898-1)', tr: 'Otomatik sigorta 1K (IEC 60898-1)' }, spec: `${c.curve}${c.inA}, Icu ≥ ${EITY_MCB_ICU_SOCKET_KA} kA`, qty: 1, unit: 'pcs' });
  for (const g of r.rcds) add({ group: G.prot, item: { en: 'RCCB 30 mA (IEC 61008-1)', tr: 'Kaçak akım rölesi 30 mA (IEC 61008-1)' }, spec: `${g.inA} A, type ${g.type}`, qty: 1, unit: 'pcs' });
  for (const c of r.circuits) add({ group: G.cable, item: { en: 'Cu cable L-N-PE', tr: 'Bakır kablo L-N-PE' }, spec: `3×${c.csa} mm²`, qty: Math.ceil(c.cableM), unit: 'm' });
  const panel = nodes.find((n) => n.symbol === 'panel');
  const runs = (sym: string) =>
    nodes.filter((n) => n.symbol === sym).reduce((a, n) => a + (panel ? (Math.abs(n.x - panel.x) + Math.abs(n.y - panel.y)) / 100 + 2 * ceilingM : 0), 0);
  const cat = runs('data');
  if (cat) add({ group: G.cable, item: { en: 'Data cable U/UTP Cat 6', tr: 'Data kablosu U/UTP Cat 6' }, spec: 'ISO/IEC 11801', qty: Math.ceil(cat), unit: 'm' });
  const coax = runs('tv');
  if (coax) add({ group: G.cable, item: { en: 'Coaxial cable 75 Ω', tr: 'Koaksiyel kablo 75 Ω' }, spec: 'TV / SAT', qty: Math.ceil(coax), unit: 'm' });
  const knx = nodes.filter((n) => protocolOf(n) === 'knx');
  if (knx.length && panel) add({ group: G.cable, item: { en: 'KNX bus cable', tr: 'KNX bus kablosu' }, spec: 'J-Y(St)Y 2×2×0.8', qty: Math.ceil(knx.reduce((a, n) => a + (Math.abs(n.x - panel.x) + Math.abs(n.y - panel.y)) / 100 + 2 * ceilingM, 0)), unit: 'm' });
  return out;
}

/** Room-by-room automation suggestions from the devices actually placed (vendor-neutral). */
export function automations(u: PlanUnderlay | undefined, nodes: DiagramNode[]): { room: I18nText; rule: I18nText }[] {
  const out: { room: I18nText; rule: I18nText }[] = [];
  const has = (room: string, ...types: string[]) => types.every((t) => nodes.some((n) => n.symbol === t && n.params.room === room));
  const any = (...types: string[]) => types.every((t) => nodes.some((n) => n.symbol === t));
  const smartSwitch = (room: string) => has(room, 'smart_switch') || has(room, 'smart_switch_nn') || has(room, 'smart_dimmer') || has(room, 'relay');
  for (const r of u?.rooms ?? []) {
    const add = (en: string, tr: string) => out.push({ room: r.name, rule: { en, tr } });
    if (has(r.id, 'sensor_motion') && (smartSwitch(r.id) || r.kind === 'corridor' || r.kind === 'entry')) add('Motion → light on at night level, off after 2 min without motion', 'Hareket → ışığı gece seviyesinde aç, 2 dk hareket yoksa kapat');
    if (has(r.id, 'sensor_leak')) add('Leak → push alert + all-room notification' + (any('smart_plug') ? '; cut the washing machine plug' : ''), 'Su kaçağı → bildirim + tüm odalara uyarı' + (any('smart_plug') ? '; çamaşır makinesi prizini kes' : ''));
    if (has(r.id, 'sensor_smoke') || has(r.id, 'sensor_co')) add('Smoke / CO → all lights 100 %, shutters up, alert', 'Duman / CO → tüm ışıklar %100, panjurlar yukarı, bildirim');
    if (has(r.id, 'trv') && any('sensor_contact')) add('Window open → radiator valve to frost protection', 'Pencere açık → radyatör vanasını donma korumasına al');
    if (has(r.id, 'shutter')) add('Shutters: open at sunrise, close at sunset; close on high indoor temperature', 'Panjur: gün doğumunda aç, gün batımında kapat; iç sıcaklık yüksekse kapat');
    if (has(r.id, 'sensor_climate') && any('outlet_ac') && any('ir_blaster')) add('Bedroom > 26 °C at night → A/C quiet mode via IR', 'Gece yatak odası > 26 °C → IR ile klima sessiz mod');
    if (r.kind === 'entry' && has(r.id, 'sensor_contact')) add('Front door opens after sunset → hall light on', 'Gün batımından sonra kapı açılırsa → hol ışığı yanar');
  }
  if (any('lock')) out.push({ room: { en: 'Whole flat', tr: 'Tüm daire' }, rule: { en: '"Leaving" scene: lock, all lights off, heating eco, cameras armed', tr: '"Evden çıkış" senaryosu: kilitle, tüm ışıkları kapat, ısıtma eko, kameraları kur' } });
  if (any('ev_charger')) out.push({ room: { en: 'Whole flat', tr: 'Tüm daire' }, rule: { en: 'EV charging limited when household load approaches the main breaker (load management)', tr: 'Ev yükü ana sigortaya yaklaşınca EV şarjını kıs (yük yönetimi)' } });
  return out;
}

/** Single-line diagram generated from the same model (template `electrical-single-line`). */
export function singleLineDoc(title: string, r: ElecResult, nodesById: Map<string, DiagramNode>, feeder: { lengthM: number; csa: number }): DiagramDoc {
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const gap = 110;
  const width = Math.max(1, r.circuits.length) * gap;
  nodes.push({ id: 'Q', symbol: 'grid', label: 'Şebeke / Grid', x: width / 2, y: 30, params: {} });
  nodes.push({ id: 'QF0', symbol: 'breaker', label: 'QF0', x: width / 2, y: 140, params: { in_a: r.mainInA ?? 63, icu_ka: 10 } });
  nodes.push({ id: 'B1', symbol: 'busbar', label: 'DP', x: width / 2, y: 260, params: {} });
  edges.push({ id: 'e0', from: 'Q', to: 'QF0', kind: 'link', params: {} });
  edges.push({ id: 'e1', from: 'QF0', to: 'B1', kind: 'cable', params: { length_m: feeder.lengthM, csa_mm2: feeder.csa, conductor: 'Cu' } });
  r.circuits.forEach((c, i) => {
    const x = gap / 2 + i * gap;
    nodes.push({ id: `QF${i + 1}`, symbol: 'breaker', label: `${c.id} ${c.curve}${c.inA}${c.rcd ? ` · ${c.rcd}` : ''}`, x, y: 370, params: { in_a: c.inA, icu_ka: 6 } });
    nodes.push({
      id: `L${i + 1}`, symbol: 'load', label: c.id, x, y: 520,
      params: { p_kw: Math.round(c.powerW) / 1000, cos_phi: 1, kind: c.cls === 'lighting' ? 'lighting' : 'other' },
    });
    edges.push({ id: `b${i + 1}`, from: 'B1', to: `QF${i + 1}`, kind: 'link', params: {} });
    edges.push({ id: `c${i + 1}`, from: `QF${i + 1}`, to: `L${i + 1}`, kind: 'cable', params: { length_m: Math.round(c.lengthM * 10) / 10, csa_mm2: c.csa, conductor: 'Cu' } });
  });
  void nodesById;
  return {
    version: 1,
    templateId: 'electrical-single-line',
    title: `${title} — single-line`,
    globals: { un_v: 400, phases: '1', du_lighting_pct: 1.5, du_other_pct: 1.5 },
    nodes,
    edges,
  };
}

/** Legend rows for every symbol used (IEC 60617 or lettered project symbol). */
export function legend(nodes: DiagramNode[]): { id: string; title: I18nText; iec: boolean; protocols: Protocol[] }[] {
  const used = new Set(nodes.map((n) => n.symbol));
  return DEVICE_TYPES.filter((t) => used.has(t.id)).map((t) => ({ id: t.id, title: t.title, iec: t.iec, protocols: t.protocols }));
}
