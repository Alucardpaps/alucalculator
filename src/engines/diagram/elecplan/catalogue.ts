/**
 * Vendor-neutral device catalogue for apartment electrical + smart-home plans.
 *
 * Every entry is a GENERIC device type: what it needs from the installation (supply, neutral at
 * the box, box depth, circuit) and which radio / bus protocols it can speak. Real products are
 * added as `CatalogueProduct` entries that reference a type — only from verifiable datasheets,
 * never invented. "Works with every product" is therefore achieved through standards
 * (Matter, Thread, Zigbee, Z-Wave, KNX, DALI, Wi-Fi, BLE) plus an extensible catalogue.
 *
 * Plan symbols: IEC 60617 installation symbols where IEC defines one (luminaire, socket-outlet,
 * switch, telecom / TV outlet, distribution board). Smart devices have no IEC symbol; they use
 * a lettered box that the auto-generated legend explains.
 */

import type { I18nText, ShapePrim } from '../schema';
import { tx } from '../schema';

// ───────────────────────── protocols & ecosystems ─────────────────────────

export type Protocol = 'wired' | 'matter-thread' | 'matter-wifi' | 'zigbee' | 'zwave' | 'wifi' | 'ble' | 'knx' | 'dali';

export const PROTOCOLS: Record<Protocol, { title: I18nText; standard: string; mesh: boolean; radio: 'none' | '802.15.4' | 'sub-ghz' | 'wifi' | 'ble' | 'bus' }> = {
  wired: { title: tx('Conventional (wired)', 'Klasik (kablolu)'), standard: 'IEC 60669-1 / IEC 60884-1', mesh: false, radio: 'none' },
  'matter-thread': { title: tx('Matter over Thread', 'Matter (Thread)'), standard: 'CSA Matter 1.x; Thread 1.3 (IEEE 802.15.4)', mesh: true, radio: '802.15.4' },
  'matter-wifi': { title: tx('Matter over Wi-Fi', 'Matter (Wi-Fi)'), standard: 'CSA Matter 1.x; IEEE 802.11', mesh: false, radio: 'wifi' },
  zigbee: { title: tx('Zigbee 3.0', 'Zigbee 3.0'), standard: 'CSA Zigbee 3.0 (IEEE 802.15.4)', mesh: true, radio: '802.15.4' },
  zwave: { title: tx('Z-Wave', 'Z-Wave'), standard: 'ITU-T G.9959 / Z-Wave Alliance', mesh: true, radio: 'sub-ghz' },
  wifi: { title: tx('Wi-Fi (vendor cloud)', 'Wi-Fi (üretici bulutu)'), standard: 'IEEE 802.11', mesh: false, radio: 'wifi' },
  ble: { title: tx('Bluetooth LE', 'Bluetooth LE'), standard: 'Bluetooth Core 5.x', mesh: false, radio: 'ble' },
  knx: { title: tx('KNX TP (bus)', 'KNX TP (bus)'), standard: 'ISO/IEC 14543-3 (KNX)', mesh: false, radio: 'bus' },
  dali: { title: tx('DALI (lighting bus)', 'DALI (aydınlatma bus)'), standard: 'IEC 62386', mesh: false, radio: 'bus' },
};

export type Ecosystem = 'matter' | 'apple' | 'google' | 'alexa' | 'smartthings' | 'homeassistant';

export const ECOSYSTEMS: Record<Ecosystem, I18nText> = {
  matter: tx('Matter (any controller)', 'Matter (her denetleyici)'),
  apple: tx('Apple Home', 'Apple Home'),
  google: tx('Google Home', 'Google Home'),
  alexa: tx('Amazon Alexa', 'Amazon Alexa'),
  smartthings: tx('SmartThings', 'SmartThings'),
  homeassistant: tx('Home Assistant', 'Home Assistant'),
};

/**
 * How a protocol reaches an ecosystem (Heuristic tier — general integration paths, verify per
 * product): native = the ecosystem's controller speaks it; hub = needs that ecosystem's hub with
 * the radio; bridge = needs a third-party bridge (e.g. a Matter bridge); cloud = vendor cloud link.
 */
export type Integration = 'native' | 'hub' | 'bridge' | 'cloud' | 'n/a';

export function integration(p: Protocol, e: Ecosystem): Integration {
  if (p === 'wired') return 'n/a';
  if (p === 'matter-thread' || p === 'matter-wifi') return 'native';
  if (e === 'matter') return 'bridge'; // a non-Matter device enters a Matter fabric through a bridge
  switch (p) {
    case 'zigbee':
      return e === 'homeassistant' || e === 'smartthings' || e === 'alexa' ? 'hub' : 'bridge';
    case 'zwave':
      return e === 'homeassistant' || e === 'smartthings' ? 'hub' : 'bridge';
    case 'wifi':
      return e === 'homeassistant' ? 'native' : e === 'apple' ? 'bridge' : 'cloud';
    case 'ble':
      return e === 'apple' ? 'native' : e === 'homeassistant' ? 'hub' : 'bridge';
    case 'knx':
    case 'dali':
      return e === 'homeassistant' ? 'hub' : 'bridge';
  }
  return 'bridge';
}

// ───────────────────────── device types ─────────────────────────

export type Capability = 'thread-br' | 'zigbee-coord' | 'zwave-ctrl' | 'wifi-ap' | 'matter-ctrl' | 'knx-psu' | 'knx-ip' | 'dali-gw' | 'ble' | 'bridge';

export type DeviceCategory = 'lighting' | 'switching' | 'power' | 'dedicated' | 'data' | 'panel' | 'sensor' | 'security' | 'climate' | 'infra' | 'energy';
/** circuit class the device is fed from */
export type CircuitClass = 'lighting' | 'socket' | 'dedicated' | 'none';
export type Supply = 'mains' | 'mains-plug' | 'battery' | 'bus' | 'poe' | 'none';
export type BoxType = 'switch' | 'socket' | 'ceiling' | 'none';

export interface DeviceType {
  id: string;
  title: I18nText;
  category: DeviceCategory;
  /** CAD layer (DXF / PDF) */
  layer: string;
  /** symbol drawing, centred on (0,0), plan units = cm */
  shape: ShapePrim[];
  w: number;
  h: number;
  tag: string;
  /** IEC 60617 symbol? (false → lettered project symbol explained by the legend) */
  iec: boolean;
  protocols: Protocol[];
  supply: Supply;
  /** needs a neutral conductor in its back box */
  needsNeutral: boolean;
  /** needs a deep (≥ 60 mm) back box for the module electronics */
  deepBox: boolean;
  box: BoxType;
  circuit: CircuitClass;
  /** mains-powered radio devices act as mesh routers (Zigbee / Thread / Z-Wave) */
  meshRouter: boolean;
  /** infrastructure the device provides for other devices */
  provides?: Capability[];
  /** default rated power for load calculation (W); null = from rule (lighting W/m², socket 300 W) */
  powerW: number | null;
  /** default mounting height above finished floor (m) — project default, not a regulatory value */
  heightM: number | null;
}

const T = (s: string, y = 0, size = 11): ShapePrim => ({ k: 'text', x: 0, y, s, size });
const box = (letter: string): ShapePrim[] => [{ k: 'rect', x: -11, y: -11, w: 22, h: 22 }, T(letter, 0, letter.length > 2 ? 8 : 10)];
const roundBox = (letter: string): ShapePrim[] => [{ k: 'circle', cx: 0, cy: 0, r: 11 }, T(letter, 0, letter.length > 2 ? 7 : 9)];

// IEC 60617-11 style glyphs (drawn, not copied)
const LUMINAIRE: ShapePrim[] = [{ k: 'circle', cx: 0, cy: 0, r: 11 }, { k: 'line', x1: -7.8, y1: -7.8, x2: 7.8, y2: 7.8 }, { k: 'line', x1: -7.8, y1: 7.8, x2: 7.8, y2: -7.8 }];
const WALL_LUMINAIRE: ShapePrim[] = [...LUMINAIRE, { k: 'line', x1: -11, y1: 12, x2: 11, y2: 12 }];
const SOCKET: ShapePrim[] = [{ k: 'poly', pts: [[-11, 4], [-10, -1], [-7, -6], [-3, -8.5], [0, -9], [3, -8.5], [7, -6], [10, -1], [11, 4]] }, { k: 'line', x1: -11, y1: 4, x2: 11, y2: 4 }, { k: 'line', x1: 0, y1: 4, x2: 0, y2: 10 }, { k: 'line', x1: -6, y1: -12, x2: 6, y2: -12 }];
const SOCKET_DOUBLE: ShapePrim[] = [...SOCKET, { k: 'text', x: 12, y: -10, s: '2', size: 8 }];
const SWITCH: ShapePrim[] = [{ k: 'circle', cx: 0, cy: 0, r: 4 }, { k: 'line', x1: 3, y1: -3, x2: 11, y2: -11 }, { k: 'line', x1: 11, y1: -11, x2: 14, y2: -8 }];
const SWITCH_2WAY: ShapePrim[] = [...SWITCH, { k: 'line', x1: -3, y1: 3, x2: -11, y2: 11 }, { k: 'line', x1: -11, y1: 11, x2: -14, y2: 8 }];
const DIMMER: ShapePrim[] = [...SWITCH, { k: 'poly', pts: [[-9, 8], [-3, 8], [-3, 2]], closed: true }];
const outlet = (s: string): ShapePrim[] => [{ k: 'poly', pts: [[-11, 4], [-10, -1], [-7, -6], [-3, -8.5], [0, -9], [3, -8.5], [7, -6], [10, -1], [11, 4]] }, { k: 'line', x1: -11, y1: 4, x2: 11, y2: 4 }, T(s, 11, 7)];
const PANEL: ShapePrim[] = [{ k: 'rect', x: -20, y: -9, w: 40, h: 18 }, { k: 'poly', pts: [[-20, 9], [20, -9], [20, 9]], closed: true, fill: true }];

const dev = (d: Omit<DeviceType, 'w' | 'h' | 'iec'> & Partial<Pick<DeviceType, 'w' | 'h' | 'iec'>>): DeviceType => ({ w: 26, h: 26, iec: false, ...d });

export const DEVICE_TYPES: DeviceType[] = [
  // ── conventional (IEC 60617) ──
  dev({ id: 'light', title: tx('Ceiling luminaire', 'Tavan armatürü'), category: 'lighting', layer: 'E-LIGHT', shape: LUMINAIRE, tag: 'L', iec: true, protocols: ['wired', 'dali'], supply: 'mains', needsNeutral: true, deepBox: false, box: 'ceiling', circuit: 'lighting', meshRouter: false, powerW: null, heightM: null }),
  dev({ id: 'light_wall', title: tx('Wall luminaire', 'Duvar armatürü (aplik)'), category: 'lighting', layer: 'E-LIGHT', shape: WALL_LUMINAIRE, tag: 'LW', iec: true, protocols: ['wired', 'dali'], supply: 'mains', needsNeutral: true, deepBox: false, box: 'ceiling', circuit: 'lighting', meshRouter: false, powerW: null, heightM: 2.0 }),
  dev({ id: 'switch', title: tx('Switch, one-way', 'Anahtar (adi)'), category: 'switching', layer: 'E-LIGHT', shape: SWITCH, tag: 'S', iec: true, protocols: ['wired'], supply: 'none', needsNeutral: false, deepBox: false, box: 'switch', circuit: 'none', meshRouter: false, powerW: 0, heightM: 1.1 }),
  dev({ id: 'switch_2way', title: tx('Switch, two-way', 'Vaviyen anahtar'), category: 'switching', layer: 'E-LIGHT', shape: SWITCH_2WAY, tag: 'S', iec: true, protocols: ['wired'], supply: 'none', needsNeutral: false, deepBox: false, box: 'switch', circuit: 'none', meshRouter: false, powerW: 0, heightM: 1.1 }),
  dev({ id: 'dimmer', title: tx('Dimmer', 'Dimmer'), category: 'switching', layer: 'E-LIGHT', shape: DIMMER, tag: 'D', iec: true, protocols: ['wired'], supply: 'none', needsNeutral: false, deepBox: false, box: 'switch', circuit: 'none', meshRouter: false, powerW: 0, heightM: 1.1 }),
  dev({ id: 'socket', title: tx('Socket-outlet with earth', 'Topraklı priz'), category: 'power', layer: 'E-POWER', shape: SOCKET, tag: 'P', iec: true, protocols: ['wired'], supply: 'mains', needsNeutral: true, deepBox: false, box: 'socket', circuit: 'socket', meshRouter: false, powerW: null, heightM: 0.3 }),
  dev({ id: 'socket_double', title: tx('Double socket-outlet', 'İkili topraklı priz'), category: 'power', layer: 'E-POWER', shape: SOCKET_DOUBLE, tag: 'P', iec: true, protocols: ['wired'], supply: 'mains', needsNeutral: true, deepBox: false, box: 'socket', circuit: 'socket', meshRouter: false, powerW: null, heightM: 0.3 }),
  dev({ id: 'socket_wet', title: tx('Socket-outlet, splash-proof', 'Etanj (nemli yer) priz'), category: 'power', layer: 'E-POWER', shape: [...SOCKET, T('IP', 18, 6)], tag: 'PE', iec: true, protocols: ['wired'], supply: 'mains', needsNeutral: true, deepBox: false, box: 'socket', circuit: 'socket', meshRouter: false, powerW: null, heightM: 1.2 }),
  dev({ id: 'outlet_washer', title: tx('Washing machine outlet (dedicated)', 'Çamaşır makinesi prizi (müstakil)'), category: 'dedicated', layer: 'E-POWER', shape: outlet('ÇM'), tag: 'CM', iec: true, protocols: ['wired'], supply: 'mains', needsNeutral: true, deepBox: false, box: 'socket', circuit: 'dedicated', meshRouter: false, powerW: 2200, heightM: 0.3 }),
  dev({ id: 'outlet_dishwasher', title: tx('Dishwasher outlet (dedicated)', 'Bulaşık makinesi prizi (müstakil)'), category: 'dedicated', layer: 'E-POWER', shape: outlet('BM'), tag: 'BM', iec: true, protocols: ['wired'], supply: 'mains', needsNeutral: true, deepBox: false, box: 'socket', circuit: 'dedicated', meshRouter: false, powerW: 2000, heightM: 0.3 }),
  dev({ id: 'outlet_oven', title: tx('Oven / hob outlet (dedicated)', 'Fırın / ocak prizi (müstakil)'), category: 'dedicated', layer: 'E-POWER', shape: outlet('F'), tag: 'F', iec: true, protocols: ['wired'], supply: 'mains', needsNeutral: true, deepBox: false, box: 'socket', circuit: 'dedicated', meshRouter: false, powerW: 3000, heightM: 0.3 }),
  dev({ id: 'outlet_ac', title: tx('Air-conditioner outlet (dedicated)', 'Klima prizi (müstakil)'), category: 'dedicated', layer: 'E-POWER', shape: outlet('K'), tag: 'K', iec: true, protocols: ['wired'], supply: 'mains', needsNeutral: true, deepBox: false, box: 'socket', circuit: 'dedicated', meshRouter: false, powerW: 1500, heightM: 2.2 }),
  dev({ id: 'outlet_heater', title: tx('Water heater outlet (dedicated)', 'Termosifon / şofben prizi (müstakil)'), category: 'dedicated', layer: 'E-POWER', shape: outlet('T'), tag: 'T', iec: true, protocols: ['wired'], supply: 'mains', needsNeutral: true, deepBox: false, box: 'socket', circuit: 'dedicated', meshRouter: false, powerW: 2000, heightM: 1.8 }),
  dev({ id: 'data', title: tx('Data outlet (RJ45)', 'Data prizi (RJ45)'), category: 'data', layer: 'E-DATA', shape: outlet('TP'), tag: 'DT', iec: true, protocols: ['wired'], supply: 'none', needsNeutral: false, deepBox: false, box: 'socket', circuit: 'none', meshRouter: false, powerW: 0, heightM: 0.3 }),
  dev({ id: 'tv', title: tx('TV outlet', 'TV prizi'), category: 'data', layer: 'E-DATA', shape: outlet('TV'), tag: 'TV', iec: true, protocols: ['wired'], supply: 'none', needsNeutral: false, deepBox: false, box: 'socket', circuit: 'none', meshRouter: false, powerW: 0, heightM: 0.3 }),
  dev({ id: 'panel', title: tx('Distribution board', 'Dağıtım tablosu (daire panosu)'), category: 'panel', layer: 'E-PANEL', shape: PANEL, tag: 'DP', iec: true, w: 42, h: 20, protocols: ['wired'], supply: 'mains', needsNeutral: true, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, powerW: 0, heightM: 1.6 }),

  // ── smart control ──
  dev({ id: 'smart_switch', title: tx('Smart switch (neutral)', 'Akıllı anahtar (nötrlü)'), category: 'switching', layer: 'SMART-CTRL', shape: [...SWITCH, { k: 'circle', cx: 0, cy: 0, r: 7, }, T('N', 13, 7)], tag: 'SS', protocols: ['matter-thread', 'zigbee', 'zwave', 'matter-wifi', 'wifi', 'knx'], supply: 'mains', needsNeutral: true, deepBox: true, box: 'switch', circuit: 'lighting', meshRouter: true, powerW: 1, heightM: 1.1 }),
  dev({ id: 'smart_switch_nn', title: tx('Smart switch (no neutral)', 'Akıllı anahtar (nötrsüz)'), category: 'switching', layer: 'SMART-CTRL', shape: [...SWITCH, { k: 'circle', cx: 0, cy: 0, r: 7 }], tag: 'SS', protocols: ['zigbee', 'matter-thread', 'zwave'], supply: 'mains', needsNeutral: false, deepBox: true, box: 'switch', circuit: 'lighting', meshRouter: false, powerW: 1, heightM: 1.1 }),
  dev({ id: 'smart_dimmer', title: tx('Smart dimmer', 'Akıllı dimmer'), category: 'switching', layer: 'SMART-CTRL', shape: [...DIMMER, { k: 'circle', cx: 0, cy: 0, r: 7 }], tag: 'SD', protocols: ['matter-thread', 'zigbee', 'zwave', 'matter-wifi', 'knx', 'dali'], supply: 'mains', needsNeutral: true, deepBox: true, box: 'switch', circuit: 'lighting', meshRouter: true, powerW: 1, heightM: 1.1 }),
  dev({ id: 'smart_plug', title: tx('Smart plug / metering plug', 'Akıllı priz adaptörü'), category: 'power', layer: 'SMART-CTRL', shape: box('SP'), tag: 'SP', protocols: ['matter-thread', 'matter-wifi', 'zigbee', 'zwave', 'wifi'], supply: 'mains-plug', needsNeutral: false, deepBox: false, box: 'none', circuit: 'none', meshRouter: true, powerW: 1, heightM: 0.3 }),
  dev({ id: 'relay', title: tx('In-box relay module', 'Kasa içi röle modülü'), category: 'switching', layer: 'SMART-CTRL', shape: box('R'), tag: 'RL', protocols: ['matter-thread', 'matter-wifi', 'zigbee', 'zwave', 'wifi'], supply: 'mains', needsNeutral: true, deepBox: true, box: 'switch', circuit: 'lighting', meshRouter: true, powerW: 1, heightM: 1.1 }),
  dev({ id: 'shutter', title: tx('Shutter / blind controller', 'Panjur / perde kontrolcüsü'), category: 'switching', layer: 'SMART-CTRL', shape: box('PJ'), tag: 'PJ', protocols: ['matter-thread', 'zigbee', 'zwave', 'matter-wifi', 'knx'], supply: 'mains', needsNeutral: true, deepBox: true, box: 'switch', circuit: 'lighting', meshRouter: true, powerW: 150, heightM: 1.1 }),
  // ── climate ──
  dev({ id: 'thermostat', title: tx('Room thermostat', 'Oda termostatı'), category: 'climate', layer: 'SMART-CLIMATE', shape: roundBox('θ'), tag: 'TH', protocols: ['matter-thread', 'matter-wifi', 'zigbee', 'zwave', 'wifi', 'knx'], supply: 'mains', needsNeutral: true, deepBox: false, box: 'switch', circuit: 'lighting', meshRouter: true, powerW: 2, heightM: 1.5 }),
  dev({ id: 'trv', title: tx('Radiator valve (TRV)', 'Akıllı radyatör vanası'), category: 'climate', layer: 'SMART-CLIMATE', shape: roundBox('TRV'), tag: 'TV', protocols: ['matter-thread', 'zigbee', 'zwave', 'ble'], supply: 'battery', needsNeutral: false, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, powerW: 0, heightM: 0.5 }),
  dev({ id: 'ir_blaster', title: tx('IR blaster (A/C, TV)', 'IR verici (klima, TV)'), category: 'climate', layer: 'SMART-CLIMATE', shape: roundBox('IR'), tag: 'IR', protocols: ['matter-wifi', 'wifi', 'zigbee', 'matter-thread'], supply: 'mains-plug', needsNeutral: false, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, powerW: 1, heightM: 1.2 }),
  // ── sensors ──
  dev({ id: 'sensor_motion', title: tx('Motion / presence sensor', 'Hareket / varlık sensörü'), category: 'sensor', layer: 'SMART-SENSOR', shape: roundBox('PIR'), tag: 'MS', protocols: ['matter-thread', 'zigbee', 'zwave', 'ble', 'knx'], supply: 'battery', needsNeutral: false, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, powerW: 0, heightM: 2.2 }),
  dev({ id: 'sensor_contact', title: tx('Door / window contact', 'Kapı / pencere sensörü'), category: 'sensor', layer: 'SMART-SENSOR', shape: roundBox('DW'), tag: 'DW', protocols: ['matter-thread', 'zigbee', 'zwave', 'ble'], supply: 'battery', needsNeutral: false, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, powerW: 0, heightM: 2.0 }),
  dev({ id: 'sensor_smoke', title: tx('Smoke alarm', 'Duman dedektörü'), category: 'sensor', layer: 'SMART-SAFETY', shape: roundBox('SD'), tag: 'SM', protocols: ['matter-thread', 'zigbee', 'zwave', 'wifi'], supply: 'battery', needsNeutral: false, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, powerW: 0, heightM: null }),
  dev({ id: 'sensor_co', title: tx('CO alarm', 'Karbonmonoksit dedektörü'), category: 'sensor', layer: 'SMART-SAFETY', shape: roundBox('CO'), tag: 'CO', protocols: ['matter-thread', 'zigbee', 'zwave', 'wifi'], supply: 'battery', needsNeutral: false, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, powerW: 0, heightM: 1.5 }),
  dev({ id: 'sensor_leak', title: tx('Water leak sensor', 'Su kaçağı sensörü'), category: 'sensor', layer: 'SMART-SAFETY', shape: roundBox('WL'), tag: 'WL', protocols: ['matter-thread', 'zigbee', 'zwave', 'wifi'], supply: 'battery', needsNeutral: false, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, powerW: 0, heightM: 0 }),
  dev({ id: 'sensor_climate', title: tx('Temperature / humidity sensor', 'Sıcaklık / nem sensörü'), category: 'sensor', layer: 'SMART-SENSOR', shape: roundBox('TH'), tag: 'TS', protocols: ['matter-thread', 'zigbee', 'zwave', 'ble'], supply: 'battery', needsNeutral: false, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, powerW: 0, heightM: 1.5 }),
  // ── security ──
  dev({ id: 'camera', title: tx('IP camera', 'IP kamera'), category: 'security', layer: 'SMART-SECURITY', shape: box('CAM'), tag: 'CM', protocols: ['matter-wifi', 'wifi'], supply: 'mains-plug', needsNeutral: false, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, powerW: 5, heightM: 2.4 }),
  dev({ id: 'doorbell', title: tx('Video doorbell', 'Görüntülü kapı zili'), category: 'security', layer: 'SMART-SECURITY', shape: box('DB'), tag: 'DB', protocols: ['wifi', 'matter-wifi'], supply: 'mains', needsNeutral: false, deepBox: false, box: 'switch', circuit: 'lighting', meshRouter: false, powerW: 5, heightM: 1.4 }),
  dev({ id: 'lock', title: tx('Smart lock', 'Akıllı kilit'), category: 'security', layer: 'SMART-SECURITY', shape: box('LK'), tag: 'LK', protocols: ['matter-thread', 'zigbee', 'zwave', 'ble'], supply: 'battery', needsNeutral: false, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, powerW: 0, heightM: 1.0 }),
  // ── infrastructure ──
  dev({ id: 'hub', title: tx('Smart hub / speaker (controller)', 'Akıllı ev merkezi / hoparlör (denetleyici)'), category: 'infra', layer: 'SMART-NET', shape: box('HUB'), tag: 'HB', protocols: ['wired'], supply: 'mains-plug', needsNeutral: false, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, provides: ['matter-ctrl', 'thread-br', 'zigbee-coord', 'ble'], powerW: 5, heightM: 1.0 }),
  dev({ id: 'thread_br', title: tx('Thread border router', 'Thread sınır yönlendiricisi'), category: 'infra', layer: 'SMART-NET', shape: box('TBR'), tag: 'BR', protocols: ['wired'], supply: 'mains-plug', needsNeutral: false, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, provides: ['thread-br'], powerW: 3, heightM: 1.0 }),
  dev({ id: 'zigbee_hub', title: tx('Zigbee coordinator', 'Zigbee koordinatörü'), category: 'infra', layer: 'SMART-NET', shape: box('ZB'), tag: 'ZC', protocols: ['wired'], supply: 'mains-plug', needsNeutral: false, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, provides: ['zigbee-coord'], powerW: 3, heightM: 1.0 }),
  dev({ id: 'zwave_hub', title: tx('Z-Wave controller', 'Z-Wave denetleyicisi'), category: 'infra', layer: 'SMART-NET', shape: box('ZW'), tag: 'ZW', protocols: ['wired'], supply: 'mains-plug', needsNeutral: false, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, provides: ['zwave-ctrl'], powerW: 3, heightM: 1.0 }),
  dev({ id: 'wifi_ap', title: tx('Wi-Fi access point / router', 'Wi-Fi erişim noktası / modem'), category: 'infra', layer: 'SMART-NET', shape: box('AP'), tag: 'AP', protocols: ['wired'], supply: 'mains-plug', needsNeutral: false, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, provides: ['wifi-ap'], powerW: 10, heightM: 2.2 }),
  dev({ id: 'bridge', title: tx('Protocol bridge (e.g. Matter bridge)', 'Protokol köprüsü (ör. Matter köprüsü)'), category: 'infra', layer: 'SMART-NET', shape: box('BRG'), tag: 'BG', protocols: ['wired'], supply: 'mains-plug', needsNeutral: false, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, provides: ['bridge'], powerW: 3, heightM: 1.0 }),
  dev({ id: 'knx_psu', title: tx('KNX power supply + IP interface', 'KNX güç kaynağı + IP arayüzü'), category: 'infra', layer: 'SMART-NET', shape: box('KNX'), tag: 'KX', protocols: ['knx'], supply: 'mains', needsNeutral: true, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, provides: ['knx-psu', 'knx-ip'], powerW: 10, heightM: 1.6 }),
  dev({ id: 'dali_gw', title: tx('DALI gateway / PSU', 'DALI ağ geçidi / güç kaynağı'), category: 'infra', layer: 'SMART-NET', shape: box('DLI'), tag: 'DG', protocols: ['dali'], supply: 'mains', needsNeutral: true, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, provides: ['dali-gw'], powerW: 5, heightM: 1.6 }),
  // ── energy ──
  dev({ id: 'ev_charger', title: tx('EV charger (wallbox)', 'Elektrikli araç şarj ünitesi'), category: 'energy', layer: 'E-POWER', shape: box('EV'), tag: 'EV', protocols: ['wired', 'wifi', 'matter-wifi'], supply: 'mains', needsNeutral: true, deepBox: false, box: 'none', circuit: 'dedicated', meshRouter: false, powerW: 7360, heightM: 1.2 }),
  dev({ id: 'energy_meter', title: tx('Energy meter (DIN rail)', 'Enerji ölçer (ray tipi)'), category: 'energy', layer: 'E-PANEL', shape: box('kWh'), tag: 'EM', protocols: ['zigbee', 'wifi', 'matter-wifi', 'knx'], supply: 'mains', needsNeutral: true, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, powerW: 1, heightM: 1.6 }),
  dev({ id: 'smart_breaker', title: tx('Smart MCB / load controller (DIN rail)', 'Akıllı sigorta / yük kontrolcüsü (ray tipi)'), category: 'energy', layer: 'E-PANEL', shape: box('QS'), tag: 'QS', protocols: ['zigbee', 'wifi', 'matter-wifi', 'knx'], supply: 'mains', needsNeutral: true, deepBox: false, box: 'none', circuit: 'none', meshRouter: false, powerW: 1, heightM: 1.6 }),
];

export const DEVICE_BY_ID = new Map(DEVICE_TYPES.map((d) => [d.id, d]));

/** A real product, added only from a verifiable datasheet. */
export interface CatalogueProduct {
  typeId: string;
  brand: string;
  model: string;
  protocols: Protocol[];
  needsNeutral: boolean;
  boxDepthMm?: number;
  maxLoadW?: number;
  standbyW?: number;
  datasheetUrl: string;
}

/** Empty on purpose: entries are added only with a datasheet reference. */
export const PRODUCTS: CatalogueProduct[] = [];
