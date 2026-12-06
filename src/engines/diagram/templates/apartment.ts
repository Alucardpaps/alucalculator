/**
 * Apartment electrical plan + smart-home layer (plan template).
 *
 * Underlay: an archPlan flat (read-only) or an imported plan. Symbols: IEC 60617 installation
 * symbols + lettered smart-home symbols explained by the auto legend. Calculations: elecplan/calc.ts
 * (EİTY + IEC 60364), smart-home infrastructure / ecosystem / coverage checks (Heuristic tier).
 */

import type { DiagramDoc, DiagramNode, DiagramTemplate, ParamDef, ResultTable } from '../schema';
import { row, tx } from '../schema';
import { emptySolution, finish, globalNum, globalParam, p } from './common';
import { DEVICE_BY_ID, DEVICE_TYPES, ECOSYSTEMS, PROTOCOLS, integration, type Ecosystem, type Protocol } from '../elecplan/catalogue';
import { calculate, coverage, protocolOf, type ElecSettings } from '../elecplan/calc';
import { underlayFromBrief, roomAt, wallCrossings, WET_KINDS } from '../elecplan/plan';
import { labelNodes, minSocketsByRegulation, populate, type PopulateOptions } from '../elecplan/populate';
import { automations, buildBom, legend, singleLineDoc } from '../elecplan/outputs';
import { EITY_DU_LIMIT_PCT, EITY_MIN_LIGHTING_CIRCUITS, EITY_REF } from '../elecplan/regulation';

const protocolParam = (ids: Protocol[]): ParamDef =>
  p('protocol', 'Protocol', 'Protokol', 'choice', ids[0], undefined, undefined, { options: ids.map((v) => ({ value: v, label: PROTOCOLS[v].title })) });

const yesNo = (key: string, en: string, tr: string, def: 'yes' | 'no'): ParamDef =>
  p(key, en, tr, 'choice', def, undefined, undefined, { options: [{ value: 'yes', label: tx('Yes', 'Evet') }, { value: 'no', label: tx('No', 'Hayır') }] });

const symbols = DEVICE_TYPES.map((t) => {
  const params: ParamDef[] = [
    p('room', 'Room id (auto)', 'Oda kimliği (otomatik)', 'text', ''),
    protocolParam(t.protocols),
    p('height_m', 'Mounting height (project)', 'Montaj yüksekliği (proje)', 'height_m', t.heightM ?? '', 0, 4, { optional: true }),
    p('power_w', 'Rated power (blank = rule / default)', 'Anma gücü (boş = kural / varsayılan)', 'power_w', '', 0, 22000, { optional: true }),
  ];
  if (t.circuit === 'dedicated') params.push(p('in_a', 'MCB rating In', 'Sigorta anma akımı In', 'current_a', t.id === 'ev_charger' ? 32 : 16, 6, 63));
  params.push(p('auto', 'Auto-placed (1) / manual (0)', 'Otomatik (1) / elle (0)', 'count', 0, 0, 1));
  return { id: t.id, title: t.title, w: t.w, h: t.h, shape: t.shape, params, tag: t.tag, layer: t.layer };
});

const ECO_OPTIONS = (Object.keys(ECOSYSTEMS) as Ecosystem[]).map((v) => ({ value: v, label: ECOSYSTEMS[v] }));
const PROTO_PREF: Protocol[] = ['matter-thread', 'zigbee', 'zwave', 'matter-wifi', 'wifi', 'knx'];

export const apartmentTemplate: DiagramTemplate = {
  id: 'apartment-electrical',
  category: 'electrical',
  layout: 'plan',
  title: tx('Apartment electrical + smart home', 'Daire elektrik + akıllı ev planı'),
  description: tx(
    'Lights, sockets, switches, data / TV and smart devices on the flat plan; circuits, MCB / RCD, cable and voltage drop, demand, panel schedule, single-line, BOM, protocol / ecosystem and coverage checks.',
    'Daire planında aydınlatma, priz, anahtar, data / TV ve akıllı cihazlar; linyeler, sigorta / kaçak akım, kablo ve gerilim düşümü, eş zamanlılık, pano çizelgesi, tek hat, malzeme listesi, protokol / ekosistem ve kapsama kontrolleri.',
  ),
  drawingStandard: 'IEC 60617 installation symbols (lettered project symbols for smart devices)',
  methodologyType: 'normative',
  standardReference: `${EITY_REF}; IEC 60364-4-41 §411.3.3; IEC 60364-4-43 §433.1; IEC 60364-5-52 Annex G; IEC 60364-7-701; IEC 60364-7-722; IEC 60898-1`,
  methodologyCitation:
    'Lighting 12 W/m², socket 300 W (EİTY xi/xii); demand 60 % ≤ 8 kW + 40 % (EİTY M.57); ΔU = b(ρ1·L/S·cosφ + λ·L·sinφ)·Ib ≤ 1.5 % (EİTY M.57); Ib ≤ In ≤ Iz; smart-home coverage: heuristic planning ranges',
  symbols,
  edgeKinds: [{ id: 'wire', title: tx('Home-run / wiring note', 'Hat / kablo notu'), style: 'dashed', arrow: false, params: [] }],
  globals: [
    p('bedrooms', 'Bedrooms (n+1)', 'Yatak odası (n+1)', 'count', 2, 1, 5),
    p('area_m2', 'Flat gross area', 'Daire brüt alanı (m²)', 'count', 90, 35, 300),
    p('smart_level', 'Smart-home level', 'Akıllı ev seviyesi', 'choice', 'basic', undefined, undefined, {
      options: [
        { value: 'none', label: tx('None (conventional)', 'Yok (klasik)') },
        { value: 'basic', label: tx('Basic', 'Temel') },
        { value: 'full', label: tx('Full', 'Tam') },
      ],
    }),
    p('protocol', 'Preferred protocol', 'Tercih edilen protokol', 'choice', 'matter-thread', undefined, undefined, { options: PROTO_PREF.map((v) => ({ value: v, label: PROTOCOLS[v].title })) }),
    p('ecosystem', 'Ecosystem', 'Ekosistem', 'choice', 'matter', undefined, undefined, { options: ECO_OPTIONS }),
    yesNo('neutral_at_switch', 'Neutral at switch boxes', 'Anahtar kutularında nötr var', 'yes'),
    p('heating', 'Heating', 'Isıtma', 'choice', 'radiator', undefined, undefined, {
      options: [
        { value: 'radiator', label: tx('Radiators', 'Radyatör') },
        { value: 'floor', label: tx('Underfloor', 'Yerden ısıtma') },
        { value: 'ac', label: tx('Heat pump / A/C', 'Isı pompası / klima') },
        { value: 'none', label: tx('None', 'Yok') },
      ],
    }),
    yesNo('air_con', 'Air-conditioners', 'Klima', 'no'),
    yesNo('shutters', 'Motorised shutters', 'Motorlu panjur', 'no'),
    yesNo('ev', 'EV charger', 'Elektrikli araç şarjı', 'no'),
    yesNo('gas', 'Natural gas appliance', 'Doğalgaz cihazı', 'yes'),
    p('phases', 'Supply', 'Besleme', 'choice', 'auto', undefined, undefined, {
      options: [
        { value: 'auto', label: tx('Auto (three-phase when single-phase is not enough)', 'Otomatik (monofaze yetmezse trifaze)') },
        { value: '1', label: tx('Single-phase', 'Monofaze') },
        { value: '3', label: tx('Three-phase', 'Trifaze') },
      ],
    }),
    p('u0_v', 'Phase voltage U0', 'Faz gerilimi U0', 'voltage_v', 230, 100, 400),
    p('cos_phi', 'Power factor cosφ (EİTY: 1 for ohmic)', 'Güç faktörü cosφ (EİTY: omik 1)', 'power_factor', 1, 0.5, 1),
    p('ceiling_m', 'Ceiling height (cable route)', 'Tavan yüksekliği (kablo güzergâhı)', 'height_m', 2.7, 2.2, 4),
    p('feeder_m', 'Meter → panel cable length', 'Sayaç → pano kablo boyu', 'length_m', 15, 1, 200),
    p('feeder_csa', 'Meter → panel cross-section', 'Sayaç → pano kesiti', 'area_mm2', 10, 2.5, 50),
    p('in_lighting', 'Lighting MCB In (project)', 'Aydınlatma sigortası In (proje)', 'current_a', 10, 6, 16),
    p('in_socket', 'Socket MCB In (project)', 'Priz sigortası In (proje)', 'current_a', 16, 10, 20),
    p('rcd_max', 'Circuits per RCD (project)', 'Kaçak akım rölesi başına linye (proje)', 'count', 4, 1, 12),
    p('iz_2_5', 'Iz of 2.5 mm² (Annex B / Çizelge 13)', '2,5 mm² Iz (Ek B / Çizelge 13)', 'current_a', '', 1, 200, { optional: true }),
    p('iz_4', 'Iz of 4 mm²', '4 mm² Iz', 'current_a', '', 1, 200, { optional: true }),
    p('iz_6', 'Iz of 6 mm²', '6 mm² Iz', 'current_a', '', 1, 200, { optional: true }),
    p('iz_10', 'Iz of 10 mm²', '10 mm² Iz', 'current_a', '', 1, 300, { optional: true }),
    p('range_wifi_m', 'Wi-Fi planning range (heuristic)', 'Wi-Fi planlama menzili (sezgisel)', 'length_m', 12, 2, 50),
    p('range_mesh_m', 'Thread / Zigbee planning range (heuristic)', 'Thread / Zigbee planlama menzili (sezgisel)', 'length_m', 10, 2, 50),
    p('range_zwave_m', 'Z-Wave planning range (heuristic)', 'Z-Wave planlama menzili (sezgisel)', 'length_m', 12, 2, 60),
    p('range_ble_m', 'BLE planning range (heuristic)', 'BLE planlama menzili (sezgisel)', 'length_m', 6, 1, 30),
    p('wall_penalty_m', 'Equivalent metres per wall (heuristic)', 'Duvar başına eşdeğer metre (sezgisel)', 'length_m', 3, 0, 20),
  ],
  aiHint:
    'For a flat, set globals only (bedrooms, area_m2, smart_level, protocol, ecosystem, heating, air_con, shutters, ev, gas, neutral_at_switch, phases). A/C → air_con "yes", motorised shutters / blinds → shutters "yes", EV charging → ev "yes" (globals, NOT nodes). Do NOT output rooms or coordinates and do NOT add the board, hub, thermostat, lights, sockets or switches: the engine builds the plan (archPlan) and places all standard points by rule. Use "nodes": [] unless the user explicitly asks for an extra device the rules do not place (e.g. a camera in the bedroom), with params.room set to a room kind (living, kitchen, master, bedroom, bath, wc, entry, corridor, balcony). Keep phases "auto" unless the user asks for single-phase ("1") or three-phase ("3").',
  related: [{ href: '/diagram-studio', label: tx('Single-line (generated)', 'Tek hat şeması (üretilen)') }],

  example(): DiagramDoc {
    const doc: DiagramDoc = { version: 1, templateId: 'apartment-electrical', title: '2+1 — Matter / smart home', globals: {}, nodes: [], edges: [] };
    return apartmentTemplate.prepare!(doc);
  },

  prepare(input, previous) {
    // AI nodes without coordinates for things the rule engine places itself become design flags
    // (A/C, shutters, EV) or are dropped as duplicates (board, hub, thermostat …)
    const FLAG_OF: Record<string, string> = { outlet_ac: 'air_con', shutter: 'shutters', ev_charger: 'ev', ir_blaster: 'air_con' };
    const RULE_PLACED = new Set(['panel', 'hub', 'thermostat', 'wifi_ap', 'thread_br', 'zigbee_hub', 'zwave_hub', 'knx_psu', 'dali_gw', 'bridge', 'outlet_washer', 'outlet_dishwasher', 'outlet_oven']);
    const flags: Record<string, string> = {};
    const kept = input.nodes.filter((n) => {
      if (Number(n.params.auto) === 1 || (Number.isFinite(n.x) && Number.isFinite(n.y))) return true;
      if (FLAG_OF[n.symbol]) {
        flags[FLAG_OF[n.symbol]] = 'yes';
        return false;
      }
      return !RULE_PLACED.has(n.symbol);
    });
    const doc: DiagramDoc = { ...input, globals: { ...input.globals, ...flags }, nodes: kept };
    const g = (k: string) => globalParam(apartmentTemplate, doc, k);
    const bedrooms = Math.round(globalNum(apartmentTemplate, doc, 'bedrooms'));
    const area = globalNum(apartmentTemplate, doc, 'area_m2');
    const briefKey = `${bedrooms}|${area}`;
    const prevKey = previous ? `${Math.round(globalNum(apartmentTemplate, previous, 'bedrooms'))}|${globalNum(apartmentTemplate, previous, 'area_m2')}` : '';
    let underlay = doc.underlay ?? (previous && prevKey === briefKey ? previous.underlay : undefined);
    if (!underlay || (!doc.link && previous && prevKey !== briefKey && underlay.source.startsWith('archPlan'))) underlay = underlayFromBrief(bedrooms, area);
    const opts: PopulateOptions = {
      smartLevel: String(g('smart_level')) as PopulateOptions['smartLevel'],
      protocol: String(g('protocol')) as Protocol,
      neutralAtSwitch: String(g('neutral_at_switch')) === 'yes',
      heating: String(g('heating')) as PopulateOptions['heating'],
      airCon: String(g('air_con')) === 'yes',
      shutters: String(g('shutters')) === 'yes',
      ev: String(g('ev')) === 'yes',
      gas: String(g('gas')) === 'yes',
      ecosystem: String(g('ecosystem')) as Ecosystem,
      radio: {
        rangeM: { wifi: globalNum(apartmentTemplate, doc, 'range_wifi_m'), '802.15.4': globalNum(apartmentTemplate, doc, 'range_mesh_m'), 'sub-ghz': globalNum(apartmentTemplate, doc, 'range_zwave_m'), ble: globalNum(apartmentTemplate, doc, 'range_ble_m') },
        wallPenaltyM: globalNum(apartmentTemplate, doc, 'wall_penalty_m'),
      },
    };
    // manual nodes stay; auto nodes are regenerated (user-moved auto nodes keep their position)
    const manual = doc.nodes.filter((n) => Number(n.params.auto ?? 0) !== 1);
    const prevAuto = new Map([...(previous?.nodes ?? []), ...doc.nodes].filter((n) => Number(n.params.auto) === 1).map((n) => [n.id, n]));
    const auto = populate(underlay, opts).map((n) => {
      const was = prevAuto.get(n.id);
      return was && was.symbol === n.symbol ? { ...n, x: was.x, y: was.y, params: { ...n.params, ...pickUser(was.params) } } : n;
    });
    // manual nodes the AI gave a room kind instead of an id / without coordinates
    const placed = manual.map((n, i) => {
      let room = underlay!.rooms.find((r) => r.id === n.params.room) ?? underlay!.rooms.find((r) => r.kind === n.params.room);
      if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) {
        room = room ?? underlay!.rooms[0];
        const xs = room.poly.map((q) => q[0]);
        const ys = room.poly.map((q) => q[1]);
        return { ...n, x: Math.round((Math.min(...xs) + Math.max(...xs)) / 2 + 30 + 18 * (i % 3)), y: Math.round((Math.min(...ys) + Math.max(...ys)) / 2 + 30 + 18 * Math.floor(i / 3)), params: { ...n.params, room: room.id, auto: 0 } };
      }
      const at = roomAt(underlay, [n.x, n.y]);
      return { ...n, params: { ...n.params, room: at?.id ?? room?.id ?? '', auto: 0 } };
    });
    return { ...doc, underlay, nodes: labelNodes([...auto, ...placed]) };
  },

  solve(doc) {
    const tpl = apartmentTemplate;
    const sol = emptySolution();
    const warnings: string[] = [];
    const u = doc.underlay;
    const G = (k: string) => globalParam(tpl, doc, k);
    const N = (k: string) => globalNum(tpl, doc, k);
    // keep node → room in sync with where the symbol actually sits
    const nodes: DiagramNode[] = doc.nodes.map((n) => {
      const r = roomAt(u, [n.x, n.y]);
      return r && n.symbol !== 'panel' ? { ...n, params: { ...n.params, room: r.id } } : n;
    });
    const iz: ElecSettings['iz'] = {};
    for (const [k, s] of [['iz_2_5', 2.5], ['iz_4', 4], ['iz_6', 6], ['iz_10', 10]] as const) {
      const v = Number(G(k));
      if (G(k) !== '' && Number.isFinite(v)) iz[s] = v;
    }
    const { s, autoPhase } = apartmentSettings({ ...doc, nodes }, iz);
    const r = calculate(u, nodes, s);
    if (autoPhase)
      sol.checks.push({ id: 'phase-auto', ok: true, message: tx('Supply set to three-phase automatically: single-phase demand exceeds the 63 A MCB series or the feeder alone uses the 1.5 % ΔU budget. Confirm with the distribution company (connection capacity).', 'Besleme otomatik olarak trifaze seçildi: monofaze eş zamanlı akım 63 A sigorta serisini aşıyor ya da kolon tek başına %1,5 ΔU bütçesini dolduruyor. Bağlantı gücünü dağıtım şirketiyle teyit edin.') });
    if (r.mainInA === null)
      sol.checks.push({ id: 'main-in', ok: false, message: tx(`Demand current ${r.demandCurrentA.toFixed(1)} A exceeds the 63 A MCB series — use three-phase supply.`, `Eş zamanlı akım ${r.demandCurrentA.toFixed(1)} A, 63 A sigorta serisini aşıyor — trifaze besleme kullanın.`) });
    if (r.feederDuPct >= EITY_DU_LIMIT_PCT.lightingSocket)
      sol.checks.push({ id: 'feeder-du', ok: false, message: tx(`Feeder ΔU ${r.feederDuPct.toFixed(2)} % alone uses the ${EITY_DU_LIMIT_PCT.lightingSocket} % budget (EİTY M.57) — larger feeder cross-section, shorter route or three-phase supply.`, `Kolon ΔU %${r.feederDuPct.toFixed(2)} tek başına %${EITY_DU_LIMIT_PCT.lightingSocket} bütçeyi dolduruyor (EİTY M.57) — kolon kesitini büyütün, güzergâhı kısaltın ya da trifaze besleyin.`) });
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const roomName = (id: string) => u?.rooms.find((x) => x.id === id)?.name ?? { en: id, tr: id };

    // ── regulation checks
    if (!u) sol.needsData.push(tx('No floor plan: set bedrooms / area or import an archPlan flat.', 'Plan yok: yatak odası / alan girin ya da archPlan dairesi alın.'));
    const panel = nodes.find((n) => n.symbol === 'panel');
    sol.checks.push({ id: 'panel', ok: !!panel, message: panel ? tx('Distribution board placed', 'Daire panosu yerleştirildi') : tx('No distribution board on the plan.', 'Planda daire panosu yok.') });
    for (const room of u?.rooms ?? []) {
      const need = minSocketsByRegulation(room);
      if (!need) continue;
      const have = nodes.filter((n) => n.params.room === room.id && DEVICE_BY_ID.get(n.symbol)?.circuit === 'socket').length;
      sol.checks.push({ id: `sock-${room.id}`, target: undefined, ok: have >= need, message: tx(`${room.name.en}: ${have} sockets (EİTY min ${need})`, `${room.name.tr}: ${have} priz (EİTY en az ${need})`) });
    }
    const nLight = r.circuits.filter((c) => c.cls === 'lighting').length;
    sol.checks.push({ id: 'light-circuits', ok: nLight >= EITY_MIN_LIGHTING_CIRCUITS, message: tx(`${nLight} lighting circuits (EİTY ≥ ${EITY_MIN_LIGHTING_CIRCUITS})`, `${nLight} aydınlatma linyesi (EİTY ≥ ${EITY_MIN_LIGHTING_CIRCUITS})`) });
    for (const [sym, en, trn] of [['outlet_washer', 'washing machine', 'çamaşır makinesi'], ['outlet_dishwasher', 'dishwasher', 'bulaşık makinesi'], ['outlet_oven', 'oven', 'fırın']] as const) {
      const ok = nodes.some((n) => n.symbol === sym);
      sol.checks.push({ id: `ded-${sym}`, ok, message: ok ? tx(`Dedicated circuit: ${en}`, `Müstakil linye: ${trn}`) : tx(`Missing dedicated ${en} circuit (EİTY viii).`, `Müstakil ${trn} linyesi eksik (EİTY viii).`) });
    }
    for (const n of nodes) {
      const t = DEVICE_BY_ID.get(n.symbol);
      const room = u?.rooms.find((x) => x.id === n.params.room);
      if (!t || !room) continue;
      if (room.kind === 'bath' && t.category === 'switching' && t.box === 'switch')
        sol.checks.push({ id: `bath-sw-${n.id}`, target: n.id, ok: false, message: tx(`${n.label}: switches go outside the bathroom (EİTY, Şekil 21).`, `${n.label}: anahtarlar banyonun dışına konmalı (EİTY, Şekil 21).`) });
      if (WET_KINDS.has(room.kind) && (n.symbol === 'socket' || n.symbol === 'socket_double'))
        sol.checks.push({ id: `wet-sock-${n.id}`, target: n.id, ok: false, message: tx(`${n.label}: use a splash-proof socket outside the 0.60 m zone in wet rooms.`, `${n.label}: ıslak hacimde 0,60 m bölgesi dışında etanj priz kullanın.`) });
    }
    // ── circuit checks
    const izKnown = Object.keys(iz).length > 0;
    for (const c of r.circuits) {
      sol.checks.push({ id: `ib-${c.id}`, ok: c.ib <= c.inA, message: tx(`${c.id}: Ib ${c.ib.toFixed(1)} A ≤ In ${c.inA} A`, `${c.id}: Ib ${c.ib.toFixed(1)} A ≤ In ${c.inA} A`) });
      sol.checks.push({
        id: `du-${c.id}`,
        ok: c.duTotalPct <= c.duLimitPct + 1e-9,
        message: tx(`${c.id}: ΔU ${c.duTotalPct.toFixed(2)} % (limit ${c.duLimitPct} %, ${c.csa} mm²)`, `${c.id}: ΔU %${c.duTotalPct.toFixed(2)} (sınır %${c.duLimitPct}, ${c.csa} mm²)`),
      });
      if (!izKnown && c.inA > N('in_socket'))
        sol.checks.push({ id: `iz-unknown-${c.id}`, ok: false, message: tx(`${c.id}: In ${c.inA} A — ${c.csa} mm² is sized for ΔU only; enter Iz (installation method) to size the cable for current.`, `${c.id}: In ${c.inA} A — ${c.csa} mm² yalnızca ΔU'ya göre; kesiti akıma göre boyutlandırmak için Iz değerlerini (döşeme yöntemi) girin.`) });
      if (izKnown) sol.checks.push({ id: `iz-${c.id}`, ok: c.izOk, message: tx(`${c.id}: In ${c.inA} A ≤ Iz (${c.csa} mm²)`, `${c.id}: In ${c.inA} A ≤ Iz (${c.csa} mm²)`) });
    }
    if (!izKnown)
      sol.needsData.push(tx('Iz of the cables (EİTY Çizelge 13 or IEC 60364-5-52 Annex B for your installation method) — In ≤ Iz is not checked until entered.', 'Kabloların Iz değerleri (döşeme yöntemine göre EİTY Çizelge 13 veya IEC 60364-5-52 Ek B) — girilene kadar In ≤ Iz kontrol edilmez.'));
    const rcdCovered = r.circuits.filter((c) => c.cls === 'socket' || c.wet || c.ev).every((c) => !!c.rcd);
    sol.checks.push({ id: 'rcd', ok: rcdCovered, message: tx('30 mA RCD on all socket, wet-room and EV circuits', 'Tüm priz, ıslak hacim ve EV linyelerinde 30 mA kaçak akım rölesi') });

    // ── smart-home checks
    const eco = String(G('ecosystem')) as Ecosystem;
    const neutral = String(G('neutral_at_switch')) === 'yes';
    const cov = coverage(nodes, { ecosystem: eco, neutralAtSwitch: neutral, rangeM: { wifi: N('range_wifi_m'), '802.15.4': N('range_mesh_m'), 'sub-ghz': N('range_zwave_m'), ble: N('range_ble_m') }, wallPenaltyM: N('wall_penalty_m') }, (a, b) => wallCrossings(u, a, b));
    const NEED_LABEL: Record<string, [string, string]> = {
      'thread-br': ['a Thread border router', 'Thread sınır yönlendiricisi'],
      'zigbee-coord': ['a Zigbee coordinator', 'Zigbee koordinatörü'],
      'zwave-ctrl': ['a Z-Wave controller', 'Z-Wave denetleyicisi'],
      'wifi-ap': ['a Wi-Fi access point', 'Wi-Fi erişim noktası'],
      'matter-ctrl': ['a Matter controller (hub / speaker)', 'Matter denetleyicisi (hub / hoparlör)'],
      'knx-psu': ['a KNX power supply', 'KNX güç kaynağı'],
      'dali-gw': ['a DALI gateway', 'DALI ağ geçidi'],
      ble: ['a BLE hub', 'BLE hub'],
    };
    for (const m of cov.missing) sol.checks.push({ id: `infra-${m.protocol}-${m.need}`, ok: false, message: tx(`${PROTOCOLS[m.protocol].title.en} devices need ${NEED_LABEL[m.need]?.[0] ?? m.need}.`, `${PROTOCOLS[m.protocol].title.tr} cihazları için ${NEED_LABEL[m.need]?.[1] ?? m.need} gerekli.`) });
    const usedProtos = [...new Set(nodes.map(protocolOf))].filter((x) => x !== 'wired');
    const hasBridge = nodes.some((n) => (DEVICE_BY_ID.get(n.symbol)?.provides ?? []).includes('bridge'));
    for (const pr of usedProtos) {
      const path = integration(pr, eco);
      const ok = path === 'native' || path === 'hub' || path === 'cloud' || (path === 'bridge' && hasBridge);
      sol.checks.push({
        id: `eco-${pr}`,
        ok,
        message: tx(`${PROTOCOLS[pr].title.en} → ${ECOSYSTEMS[eco].en}: ${path}${path === 'bridge' && !hasBridge ? ' (add a bridge)' : ''}`, `${PROTOCOLS[pr].title.tr} → ${ECOSYSTEMS[eco].tr}: ${path}${path === 'bridge' && !hasBridge ? ' (köprü ekleyin)' : ''}`),
      });
    }
    for (const n of nodes) {
      const t = DEVICE_BY_ID.get(n.symbol);
      if (!t) continue;
      if (t.needsNeutral && t.box === 'switch' && t.category === 'switching' && !neutral)
        sol.checks.push({ id: `neutral-${n.id}`, target: n.id, ok: false, message: tx(`${n.label}: needs a neutral in the switch box — pull N or use the no-neutral variant.`, `${n.label}: anahtar kutusunda nötr gerekir — N çekin ya da nötrsüz model kullanın.`) });
      if (cov.covered.get(n.id) === false)
        sol.checks.push({ id: `cov-${n.id}`, target: n.id, ok: false, message: tx(`${n.label}: outside ${PROTOCOLS[protocolOf(n)].title.en} coverage — add a mains router / repeater or move the hub.`, `${n.label}: ${PROTOCOLS[protocolOf(n)].title.tr} kapsaması dışında — şebeke beslemeli yönlendirici / tekrarlayıcı ekleyin ya da hub'ı taşıyın.`) });
    }

    // ── node results (circuit, flags)
    const circ = new Map(r.circuits.map((c) => [c.id, c]));
    for (const n of nodes) {
      const t = DEVICE_BY_ID.get(n.symbol);
      const cid = r.nodeCircuit.get(n.id);
      const c = cid ? circ.get(cid) : undefined;
      const rows = [];
      if (c) rows.push(row('c', 'Circuit', 'Linye', `${c.id} ${c.curve}${c.inA}`, '', 0));
      const flags = [t?.deepBox ? 'D' : '', t?.needsNeutral && t.box === 'switch' && t.category === 'switching' ? 'N' : '', protocolOf(n) !== 'wired' ? PROTOCOLS[protocolOf(n)].title.en.replace('Matter over ', 'M/') : ''].filter(Boolean).join(' ');
      if (flags) rows.push(row('f', 'Flags', 'İşaret', flags, '', 0));
      if (rows.length) sol.nodeResults[n.id] = rows;
    }

    // ── summary
    sol.summary.push(
      row('inst', 'Installed power', 'Kurulu güç', r.installedKw + r.evKw, 'kW', 2),
      row('dem', 'Demand power (EİTY 60/40 %, EV ×1)', 'Eş zamanlı güç (EİTY %60/40, EV ×1)', r.demandKw, 'kW', 2),
      row('id', 'Demand current', 'Eş zamanlı akım', r.demandCurrentA, 'A', 1),
      row('main', 'Main MCB', 'Ana sigorta', r.mainInA ?? '> 63', 'A', 0),
      row('fdu', 'Feeder ΔU (meter → panel)', 'Kolon ΔU (sayaç → pano)', r.feederDuPct, '%', 2),
      row('nc', 'Circuits', 'Linye sayısı', r.circuits.length, '', 0),
      row('nrcd', 'RCDs', 'Kaçak akım rölesi', r.rcds.length, '', 0),
    );
    if (s.phases === 3) sol.summary.push(row('ph', 'Phase currents L1 / L2 / L3 (installed)', 'Faz akımları L1 / L2 / L3 (kurulu)', `${r.phaseLoadA.L1.toFixed(1)} / ${r.phaseLoadA.L2.toFixed(1)} / ${r.phaseLoadA.L3.toFixed(1)}`, 'A', 0));

    // ── tables
    const tables: ResultTable[] = [];
    tables.push({
      id: 'panel',
      title: tx('Panel schedule', 'Pano çizelgesi'),
      columns: [tx('No', 'No'), tx('Circuit', 'Linye'), tx('Points', 'Sorti'), tx('P (W)', 'P (W)'), tx('Ib (A)', 'Ib (A)'), tx('MCB', 'Sigorta'), tx('RCD', 'KAR'), tx('Cable', 'Kablo'), tx('L (m)', 'L (m)'), tx('ΔU %', 'ΔU %'), tx('Phase', 'Faz')],
      rows: r.circuits.map((c) => [c.id, `${c.title.tr} | ${c.title.en}`, c.points, Math.round(c.powerW), +c.ib.toFixed(1), `${c.curve}${c.inA}`, c.rcd ?? '—', `3×${c.csa}`, +c.lengthM.toFixed(1), +c.duTotalPct.toFixed(2), c.phase]),
    });
    tables.push({
      id: 'rcd',
      title: tx('RCD groups', 'Kaçak akım grupları'),
      columns: [tx('RCD', 'KAR'), tx('Rating', 'Anma'), tx('Type', 'Tip'), tx('Circuits', 'Linyeler')],
      rows: r.rcds.map((g) => [g.id, `${g.inA} A / 30 mA`, g.type, g.circuits.join(', ')]),
    });
    const bom = buildBom(nodes, r, s.ceilingM);
    tables.push({
      id: 'bom',
      title: tx('Bill of materials', 'Malzeme listesi'),
      columns: [tx('Group', 'Grup'), tx('Item', 'Malzeme'), tx('Spec', 'Özellik'), tx('Qty', 'Miktar'), tx('Unit', 'Birim')],
      rows: bom.map((b) => [`${b.group.tr} | ${b.group.en}`, `${b.item.tr} | ${b.item.en}`, b.spec, b.qty, b.unit === 'pcs' ? 'ad' : b.unit]),
    });
    const smartRows = nodes
      .filter((n) => protocolOf(n) !== 'wired' || DEVICE_BY_ID.get(n.symbol)?.category === 'infra')
      .map((n) => {
        const t = DEVICE_BY_ID.get(n.symbol)!;
        const pr = protocolOf(n);
        return [n.label, `${t.title.tr} | ${t.title.en}`, roomName(String(n.params.room)).tr, PROTOCOLS[pr].title.en, t.supply, t.needsNeutral && t.box === 'switch' && t.category === 'switching' ? 'N' : '—', t.deepBox ? 'deep / derin' : '—', pr === 'wired' ? '—' : integration(pr, eco), cov.covered.get(n.id) === false ? '✗' : cov.covered.has(n.id) ? '✓' : '—'];
      });
    tables.push({
      id: 'smart',
      title: tx('Smart devices', 'Akıllı cihazlar'),
      columns: [tx('Tag', 'Etiket'), tx('Device', 'Cihaz'), tx('Room', 'Oda'), tx('Protocol', 'Protokol'), tx('Supply', 'Besleme'), tx('Neutral', 'Nötr'), tx('Box', 'Kutu'), tx(`→ ${ECOSYSTEMS[eco].en}`, `→ ${ECOSYSTEMS[eco].tr}`), tx('Coverage', 'Kapsama')],
      rows: smartRows,
    });
    const auto = automations(u, nodes);
    if (auto.length) tables.push({ id: 'auto', title: tx('Automation suggestions', 'Otomasyon önerileri'), columns: [tx('Room', 'Oda'), tx('Rule', 'Kural')], rows: auto.map((a) => [`${a.room.tr} | ${a.room.en}`, `${a.rule.tr} | ${a.rule.en}`]) });
    tables.push({
      id: 'legend',
      title: tx('Legend', 'Lejant'),
      columns: [tx('Symbol', 'Sembol'), tx('Meaning', 'Anlamı'), tx('Standard', 'Standart')],
      rows: legend(nodes).map((l) => [DEVICE_BY_ID.get(l.id)!.tag, `${l.title.tr} | ${l.title.en}`, l.iec ? 'IEC 60617' : 'project symbol / proje sembolü']),
    });
    sol.tables = tables;
    void byId;

    return finish(
      tpl,
      doc,
      sol,
      [
        'cable route = Manhattan distance panel → point through the ceiling + vertical drops (heuristic estimate)',
        'ΔU of a circuit with the whole circuit current at its farthest point (conservative)',
        'dedicated appliance powers and MCB ratings are project defaults (the EİTY appliance table is not legible in the consolidated text) — confirm',
        'mounting heights and counts above the EİTY minimum are project defaults',
        'smart-home coverage uses planning ranges + a wall penalty (heuristic); confirm with a site survey',
        'protocol → ecosystem integration paths are general; verify each product',
      ],
      warnings,
    );
  },
};

function pickUser(params: Record<string, unknown>): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const k of ['height_m', 'power_w', 'in_a', 'protocol']) if (params[k] !== undefined && params[k] !== '') out[k] = params[k] as string | number;
  return out;
}

/**
 * Electrical settings from the globals. phases = 'auto' resolves to single-phase unless the
 * single-phase demand current exceeds the largest MCB rating in the series (no main MCB) or
 * the feeder alone already uses the EİTY lighting/socket ΔU budget — then three-phase.
 */
export function apartmentSettings(doc: DiagramDoc, iz: ElecSettings['iz'] = {}): { s: ElecSettings; autoPhase: boolean } {
  const N = (k: string) => globalNum(apartmentTemplate, doc, k);
  const ph = String(globalParam(apartmentTemplate, doc, 'phases'));
  const s: ElecSettings = {
    u0: N('u0_v'),
    phases: ph === '3' ? 3 : 1,
    cosPhi: N('cos_phi'),
    ceilingM: N('ceiling_m'),
    feederLengthM: N('feeder_m'),
    feederCsa: N('feeder_csa'),
    inLighting: N('in_lighting'),
    inSocket: N('in_socket'),
    rcdMaxCircuits: Math.round(N('rcd_max')),
    iz,
    dedicatedW: {},
  };
  if (ph !== 'auto') return { s, autoPhase: false };
  const one = calculate(doc.underlay, doc.nodes, s);
  if (one.mainInA === null || one.feederDuPct >= EITY_DU_LIMIT_PCT.lightingSocket) return { s: { ...s, phases: 3 }, autoPhase: true };
  return { s, autoPhase: false };
}

/** Single-line diagram for the current apartment doc (same model). */
export function apartmentSingleLine(doc: DiagramDoc): DiagramDoc | null {
  if (doc.templateId !== 'apartment-electrical') return null;
  const tpl = apartmentTemplate;
  const N = (k: string) => globalNum(tpl, doc, k);
  const r = calculate(doc.underlay, doc.nodes, apartmentSettings(doc).s);
  return singleLineDoc(doc.title, r, new Map(doc.nodes.map((n) => [n.id, n])), { lengthM: N('feeder_m'), csa: N('feeder_csa') });
}
