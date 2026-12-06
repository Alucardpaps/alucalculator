import { describe, expect, it } from 'vitest';
import { getTemplate, solveDiagram } from '@/engines/diagram/registry';
import { apartmentSingleLine } from '@/engines/diagram/templates/apartment';
import { parseDiagramJson } from '@/engines/diagram/ai';
import { dwellingDemandKw, nextRating, MCB_SERIES_A } from '@/engines/diagram/elecplan/regulation';
import { integration } from '@/engines/diagram/elecplan/catalogue';
import { underlayFromArchPlan, underlayFromBrief, wallCrossings, polyArea } from '@/engines/diagram/elecplan/plan';
import { calculate, type ElecSettings } from '@/engines/diagram/elecplan/calc';
import { voltageDropAnnexG } from '@/engines/diagram/calc/electrical';
import { generateFloorPlan } from '@/engines/cad/archPlan/layout';
import { defaultBuilding } from '@/engines/cad/archPlan/brief';
import { diagramToCad } from '@/engines/diagram/toCadEntities';
import { generateDXF } from '@/cad/dxf/DxfGenerator';
import type { DiagramDoc, DiagramSolution } from '@/engines/diagram/schema';

const tpl = getTemplate('apartment-electrical')!;
const withGlobals = (g: Record<string, string | number>): DiagramDoc => tpl.prepare!({ version: 1, templateId: tpl.id, title: 't', globals: g, nodes: [], edges: [] });
const check = (s: DiagramSolution, id: string) => s.checks.find((c) => c.id === id);
const table = (s: DiagramSolution, id: string) => s.tables!.find((t) => t.id === id)!;
const settings = (over: Partial<ElecSettings> = {}): ElecSettings => ({
  u0: 230, phases: 1, cosPhi: 1, ceilingM: 2.7, feederLengthM: 15, feederCsa: 10, inLighting: 10, inSocket: 16, rcdMaxCircuits: 4, iz: {}, dedicatedW: {}, ...over,
});

describe('EİTY rules', () => {
  it('dwelling demand factor 60 % up to 8 kW, 40 % above, never below 3 kW (Madde 57)', () => {
    expect(dwellingDemandKw(10)).toBeCloseTo(0.6 * 8 + 0.4 * 2, 12);
    expect(dwellingDemandKw(6)).toBeCloseTo(3.6, 12);
    expect(dwellingDemandKw(2)).toBe(3);
  });
  it('MCB rating series (IEC 60898-1)', () => {
    expect(nextRating(MCB_SERIES_A, 13.1)).toBe(16);
    expect(nextRating(MCB_SERIES_A, 31.25)).toBe(32);
    expect(nextRating(MCB_SERIES_A, 70)).toBeNull();
  });
});

describe('archPlan underlay (read-only import)', () => {
  it('takes one flat with rooms, balcony, doors and windows in cm', () => {
    const plan = generateFloorPlan({ ...defaultBuilding(), bedrooms: 2, unitAreaM2: 90, floors: 1 });
    const u = underlayFromArchPlan(plan, 0);
    const unit = plan.units[0];
    expect(u.rooms.filter((r) => r.kind !== 'balcony').map((r) => r.id).sort()).toEqual([...unit.roomIds].sort());
    expect(u.rooms.some((r) => r.kind === 'balcony')).toBe(true);
    expect(u.openings.some((o) => o.kind === 'entrance')).toBe(true);
    const living = u.rooms.find((r) => r.kind === 'living')!;
    const src = plan.rooms.find((r) => r.id === living.id)!;
    expect(polyArea(living.poly)).toBeCloseTo(((src.rect.x1 - src.rect.x0) * (src.rect.y1 - src.rect.y0)) / 100, 6);
  });
  it('counts wall crossings between rooms', () => {
    const u = underlayFromBrief(2, 90);
    const a = u.rooms.find((r) => r.kind === 'master')!;
    const b = u.rooms.find((r) => r.kind === 'bedroom')!;
    const c = (r: typeof a) => r.poly.reduce((acc, p) => [acc[0] + p[0] / 4, acc[1] + p[1] / 4], [0, 0]) as [number, number];
    expect(wallCrossings(u, c(a), c(a))).toBe(0);
    expect(wallCrossings(u, c(a), c(b))).toBe(1);
  });
});

describe('apartment template — circuits and protection', () => {
  const doc = tpl.example();
  const s = solveDiagram(doc)!;

  it('example solves with all regulation checks green', () => {
    expect(s.checks.filter((c) => c.ok === false).map((c) => c.message.en)).toEqual([]);
    expect(s.metadata.calculationHash).toMatch(/^[0-9a-f]{64}$/);
    expect(solveDiagram(doc)!.metadata.calculationHash).toBe(s.metadata.calculationHash);
  });

  it('lighting = 12 W/m² of each room (EİTY xi), sockets 300 W each (xii)', () => {
    const r = calculate(doc.underlay, doc.nodes, settings());
    for (const [room, w] of r.lightingWByRoom) expect(w).toBeCloseTo(12 * doc.underlay!.rooms.find((x) => x.id === room)!.areaM2, 9);
    const sock = r.circuits.find((c) => c.cls === 'socket')!;
    expect(sock.powerW).toBe(300 * sock.points);
    expect(sock.ib).toBeCloseTo(sock.powerW / 230, 12);
  });

  it('voltage drop = feeder + circuit, IEC 60364-5-52 Annex G, ≤ 1.5 % (EİTY Madde 57)', () => {
    const r = calculate(doc.underlay, doc.nodes, settings());
    const feeder = voltageDropAnnexG({ phases: 1, conductor: 'Cu', lengthM: 15, csaMm2: 10, currentA: r.demandCurrentA, cosPhi: 1, u0V: 230 }).percent;
    expect(r.feederDuPct).toBeCloseTo(feeder, 12);
    for (const c of r.circuits) {
      const du = (2 * 0.0225 * c.lengthM * c.ib * 100) / (c.csa * 230);
      expect(c.duCircuitPct).toBeCloseTo(du, 9);
      expect(c.duTotalPct).toBeCloseTo(feeder + du, 9);
      expect(c.duTotalPct).toBeLessThanOrEqual(1.5 + 1e-9);
      expect(c.csa).toBeGreaterThanOrEqual(2.5);
      expect(c.ib).toBeLessThanOrEqual(c.inA);
    }
  });

  it('demand from installed power and main MCB', () => {
    const r = calculate(doc.underlay, doc.nodes, settings());
    const inst = r.circuits.reduce((a, c) => a + c.powerW, 0) / 1000;
    expect(r.installedKw).toBeCloseTo(inst, 12);
    expect(r.demandKw).toBeCloseTo(dwellingDemandKw(inst), 12);
    expect(r.mainInA).toBe(nextRating(MCB_SERIES_A, r.demandCurrentA));
  });

  it('≥ 2 lighting circuits, 3 dedicated circuits, 30 mA RCD on sockets and wet rooms', () => {
    const r = calculate(doc.underlay, doc.nodes, settings());
    expect(r.circuits.filter((c) => c.cls === 'lighting').length).toBeGreaterThanOrEqual(2);
    expect(r.circuits.filter((c) => c.cls === 'dedicated').length).toBe(3);
    for (const c of r.circuits.filter((x) => x.cls === 'socket' || x.cls === 'dedicated' || x.wet)) expect(c.rcd).not.toBeNull();
    expect(table(s, 'panel').rows.length).toBe(r.circuits.length);
  });

  it('flags a missing socket (EİTY min) and a switch inside the bathroom', () => {
    const d = structuredClone(doc);
    const kitchen = d.underlay!.rooms.find((r) => r.kind === 'kitchen')!;
    d.nodes = d.nodes.filter((n) => !(n.params.room === kitchen.id && n.symbol === 'socket'));
    const bath = d.underlay!.rooms.find((r) => r.kind === 'bath')!;
    const [x, y] = bath.poly[0];
    d.nodes.push({ id: 'sw', symbol: 'switch', label: 'S99', x: x + 60, y: y + 60, params: {} });
    const s2 = solveDiagram(d)!;
    expect(check(s2, `sock-${kitchen.id}`)!.ok).toBe(false);
    expect(check(s2, 'bath-sw-sw')!.ok).toBe(false);
  });

  it('In ≤ Iz is only checked when Iz values are entered', () => {
    expect(s.needsData.some((n) => n.en.includes('Iz'))).toBe(true);
    expect(s.checks.some((c) => c.id.startsWith('iz-'))).toBe(false);
    const d = structuredClone(doc);
    d.globals = { ...d.globals, iz_2_5: 12, iz_4: 30, iz_6: 40, iz_10: 50 };
    const s2 = solveDiagram(d)!;
    const iz = s2.checks.filter((c) => c.id.startsWith('iz-'));
    expect(iz.length).toBeGreaterThan(0);
    // a 2.5 mm² cable with Iz 12 A cannot carry a B16 → the sizing steps the cable up instead
    const r = calculate(d.underlay, d.nodes, settings({ iz: { 2.5: 12, 4: 30, 6: 40, 10: 50 } }));
    for (const c of r.circuits.filter((x) => x.inA === 16)) expect(c.csa).toBeGreaterThanOrEqual(4);
  });

  it('EV charger: dedicated 32 A, diversity 1, RCD type A + 6 mA DC (IEC 60364-7-722)', () => {
    const d = withGlobals({ ev: 'yes' });
    const r = calculate(d.underlay, d.nodes, settings());
    const ev = r.circuits.find((c) => c.ev)!;
    expect(ev.inA).toBe(32);
    expect(r.evKw).toBeCloseTo(7.36, 9); // 230 V × 32 A
    expect(r.demandKw).toBeCloseTo(dwellingDemandKw(r.installedKw) + 7.36, 9);
    expect(r.rcds.find((g) => g.id === ev.rcd)!.type).toBe('A+6mA DC');
  });

  it('three-phase supply spreads circuits over L1–L3', () => {
    const d = withGlobals({ phases: '3', ev: 'yes', air_con: 'yes' });
    const r = calculate(d.underlay, d.nodes, settings({ phases: 3 }));
    const total = r.circuits.reduce((a, c) => a + c.ib, 0);
    expect(r.phaseLoadA.L1 + r.phaseLoadA.L2 + r.phaseLoadA.L3).toBeCloseTo(total, 9);
    expect(new Set(r.circuits.map((c) => c.phase)).size).toBe(3);
  });
});

describe('supply phases', () => {
  it('auto picks three-phase when single-phase exceeds the 63 A series or the ΔU budget, and says so', () => {
    const heavy = withGlobals({ smart_level: 'full', air_con: 'yes', ev: 'yes' });
    const s = solveDiagram(heavy)!;
    expect(check(s, 'phase-auto')?.ok).toBe(true);
    expect(s.checks.filter((c) => c.id.startsWith('du-') && !c.ok)).toEqual([]);
    expect(check(s, 'main-in')).toBeUndefined();
    // forced single-phase: the overload is reported, not hidden
    heavy.globals.phases = '1';
    const one = solveDiagram(heavy)!;
    expect(check(one, 'phase-auto')).toBeUndefined();
    expect(check(one, 'main-in')?.ok).toBe(false);
    // a light flat stays single-phase
    expect(check(solveDiagram(withGlobals({ smart_level: 'none' }))!, 'phase-auto')).toBeUndefined();
  });
});

describe('smart-home layer', () => {
  it('no neutral at the switch → no-neutral switches are placed and pass', () => {
    const d = withGlobals({ neutral_at_switch: 'no' });
    expect(d.nodes.some((n) => n.symbol === 'smart_switch')).toBe(false);
    expect(d.nodes.some((n) => n.symbol === 'smart_switch_nn')).toBe(true);
    expect(solveDiagram(d)!.checks.some((c) => c.id.startsWith('neutral-'))).toBe(false);
  });
  it('a neutral-requiring smart switch without neutral is flagged', () => {
    const d = withGlobals({ neutral_at_switch: 'yes' });
    d.globals.neutral_at_switch = 'no';
    const s = solveDiagram(d)!;
    expect(s.checks.filter((c) => c.id.startsWith('neutral-')).every((c) => c.ok === false)).toBe(true);
    expect(s.checks.some((c) => c.id.startsWith('neutral-'))).toBe(true);
  });
  it('protocol → ecosystem: Zigbee into Apple Home needs a bridge', () => {
    expect(integration('matter-thread', 'apple')).toBe('native');
    expect(integration('zigbee', 'apple')).toBe('bridge');
    const d = withGlobals({ protocol: 'zigbee', ecosystem: 'apple' });
    // placement adds the bridge itself …
    expect(d.nodes.filter((n) => n.symbol === 'bridge')).toHaveLength(1);
    expect(check(solveDiagram(d)!, 'eco-zigbee')!.ok).toBe(true);
    // … and the check catches it when the user deletes it
    d.nodes = d.nodes.filter((n) => n.symbol !== 'bridge');
    expect(check(solveDiagram(d)!, 'eco-zigbee')!.ok).toBe(false);
    // native path: no bridge placed
    expect(withGlobals({ protocol: 'matter-thread', ecosystem: 'apple', smart_level: 'basic' }).nodes.some((n) => n.symbol === 'bridge')).toBe(false);
  });
  it('Thread devices without a border router / Matter controller are flagged', () => {
    const d = withGlobals({});
    d.nodes = d.nodes.filter((n) => n.symbol !== 'hub');
    const s = solveDiagram(d)!;
    expect(check(s, 'infra-matter-thread-thread-br')!.ok).toBe(false);
    expect(check(s, 'infra-matter-thread-matter-ctrl')!.ok).toBe(false);
  });
  it('coverage: a battery sensor far from any router is outside the mesh', () => {
    const d = withGlobals({});
    d.globals.range_mesh_m = 2;
    d.globals.wall_penalty_m = 0;
    const s = solveDiagram(d)!;
    expect(s.checks.some((c) => c.id.startsWith('cov-') && c.ok === false)).toBe(true);
    d.globals.range_mesh_m = 40;
    expect(solveDiagram(d)!.checks.some((c) => c.id.startsWith('cov-'))).toBe(false);
  });
  it('placement extends infrastructure until every radio device is covered', () => {
    for (const protocol of ['matter-wifi', 'matter-thread', 'zigbee', 'zwave']) {
      const d = withGlobals({ smart_level: 'full', protocol, ecosystem: 'google', air_con: 'yes', shutters: 'yes', ev: 'yes' });
      const s = solveDiagram(d)!;
      expect(s.checks.filter((c) => c.id.startsWith('cov-') && !c.ok).map((c) => c.id), protocol).toEqual([]);
      const reps = d.nodes.filter((n) => n.params.role === 'repeater');
      expect(reps.length, protocol).toBeLessThanOrEqual(6);
      for (const n of reps) expect(['matter-thread', 'zigbee', 'zwave']).toContain(n.params.protocol);
    }
  });
  it('smart devices appear in the BOM and their power in the load', () => {
    const d = withGlobals({ smart_level: 'full', shutters: 'yes' });
    const s = solveDiagram(d)!;
    const bom = table(s, 'bom').rows.map((r) => String(r[1]));
    expect(bom.some((x) => x.includes('Panjur'))).toBe(true);
    expect(bom.some((x) => x.includes('derin'))).toBe(true);
    const r = calculate(d.underlay, d.nodes, settings());
    const shutters = d.nodes.filter((n) => n.symbol === 'shutter').length;
    expect(shutters).toBeGreaterThan(0);
    const light = r.circuits.filter((c) => c.cls === 'lighting').reduce((a, c) => a + c.powerW, 0);
    const lightingRule = [...r.lightingWByRoom.values()].reduce((a, b) => a + b, 0);
    expect(light).toBeGreaterThanOrEqual(lightingRule + 150 * shutters);
  });
});

describe('single-line from the same model + exports + AI', () => {
  it('generates an electrical-single-line doc the existing solver accepts', () => {
    const doc = tpl.example();
    const sld = apartmentSingleLine(doc)!;
    const r = calculate(doc.underlay, doc.nodes, settings());
    const loads = sld.nodes.filter((n) => n.symbol === 'load');
    expect(loads.length).toBe(r.circuits.length);
    expect(loads.reduce((a, n) => a + Number(n.params.p_kw), 0)).toBeCloseTo(r.circuits.reduce((a, c) => a + Math.round(c.powerW), 0) / 1000, 9);
    const s = solveDiagram(sld)!;
    expect(s.metadata.validationStatus).not.toBe('error');
  });
  it('DXF has one layer per installation system', () => {
    const doc = withGlobals({ smart_level: 'full' });
    const { entities, layers } = diagramToCad(doc, tpl, solveDiagram(doc), 'tr', { showResults: true });
    const names = new Set(layers.map((l) => l.name));
    for (const l of ['E-LIGHT', 'E-POWER', 'E-DATA', 'E-PANEL', 'SMART-SENSOR', 'SMART-NET', 'A-ROOMS']) expect(names.has(l)).toBe(true);
    const dxf = generateDXF(entities, layers);
    expect(dxf).toContain('SMART-SENSOR');
  });
  it('AI answer with globals only → full plan, points and calculations', () => {
    const { doc } = parseDiagramJson(
      '{"templateId":"apartment-electrical","title":"2+1 akıllı ev","globals":{"bedrooms":2,"area_m2":90,"smart_level":"basic","protocol":"matter-thread","ecosystem":"google"},"nodes":[{"id":"x1","symbol":"camera","label":"CAM","params":{"room":"entry"}}]}',
    );
    expect(doc.underlay!.rooms.length).toBeGreaterThan(5);
    expect(doc.nodes.length).toBeGreaterThan(40);
    const cam = doc.nodes.find((n) => n.id === 'x1')!;
    expect(doc.underlay!.rooms.find((r) => r.id === cam.params.room)!.kind).toBe('entry');
    const s = solveDiagram(doc)!;
    expect(check(s, 'eco-matter-thread')!.ok).toBe(true);
    // an edit keeps the plan and the manual device
    const { doc: edited } = parseDiagramJson({ ...JSON.parse('{"templateId":"apartment-electrical","title":"2+1"}'), globals: { ...doc.globals, ev: 'yes' }, nodes: [{ id: 'x1', symbol: 'camera', label: 'CAM', params: { room: cam.params.room } }] }, undefined, doc);
    expect(edited.underlay).toEqual(doc.underlay);
    expect(edited.nodes.some((n) => n.symbol === 'ev_charger')).toBe(true);
    expect(edited.nodes.find((n) => n.id === 'x1')!.x).toBe(cam.x);
  });
});

describe('placement', () => {
  it('every auto-placed point lies inside the room it belongs to', async () => {
    const { pointInPoly } = await import('@/engines/diagram/elecplan/plan');
    for (const g of [{}, { smart_level: 'full', shutters: 'yes', air_con: 'yes', ev: 'yes' }, { bedrooms: 3, area_m2: 120 }]) {
      const d = withGlobals(g);
      for (const n of d.nodes) {
        const room = d.underlay!.rooms.find((r) => r.id === n.params.room)!;
        expect(pointInPoly([n.x, n.y], room.poly), `${n.label} in ${room.kind}`).toBe(true);
      }
    }
  });
});

describe('AI normalisation (real AeGiS output)', () => {
  it('feature nodes become design flags, rule-placed duplicates are dropped', () => {
    // what a live model returned for "2+1, Matter, Google Home, A/C, shutters, EV"
    const { doc } = parseDiagramJson({
      templateId: 'apartment-electrical',
      title: '2+1',
      globals: { bedrooms: 2, area_m2: 90, smart_level: 'full', ecosystem: 'google', protocol: 'matter-wifi' },
      nodes: ['panel', 'thermostat', 'outlet_ac', 'shutter', 'ev_charger'].map((s, i) => ({ id: `m${i}`, symbol: s, label: s, params: { room: 'entry' } })),
    });
    expect(doc.globals).toMatchObject({ air_con: 'yes', shutters: 'yes', ev: 'yes' });
    expect(doc.nodes.filter((n) => n.symbol === 'panel').length).toBe(1);
    expect(doc.nodes.filter((n) => n.symbol === 'thermostat').length).toBe(1);
    expect(doc.nodes.some((n) => n.symbol === 'outlet_ac' && n.params.auto === 1)).toBe(true);
    expect(doc.nodes.filter((n) => n.symbol === 'ev_charger').length).toBe(1);
  });
});

describe('feeder voltage drop', () => {
  it('a feeder that alone exceeds the ΔU budget is reported; final circuits are not upsized to the end of the series', () => {
    const d = withGlobals({ smart_level: 'full', air_con: 'yes', ev: 'yes', phases: '1' });
    const s = solveDiagram(d)!;
    expect(check(s, 'feeder-du')?.ok).toBe(false);
    const panel = table(s, 'panel');
    expect(panel.rows.length).toBeGreaterThan(0);
    const r = calculate(d.underlay, d.nodes, settings());
    expect(r.feederDuPct).toBeGreaterThanOrEqual(1.5);
    expect(r.circuits.filter((c) => !c.ev).every((c) => c.csa <= 4)).toBe(true);
  });
});

describe('cable sizing without Iz data', () => {
  it('circuits above the socket rating are flagged instead of silently passing on ΔU alone', () => {
    const d = withGlobals({ ev: 'yes' });
    const s = solveDiagram(d)!;
    const flagged = s.checks.filter((c) => c.id.startsWith('iz-unknown-'));
    expect(flagged.length).toBeGreaterThan(0);
    expect(flagged.every((c) => !c.ok)).toBe(true);
    d.globals.iz_2_5 = 24; d.globals.iz_4 = 32; d.globals.iz_6 = 41; d.globals.iz_10 = 57; // user-entered test values
    expect(solveDiagram(d)!.checks.some((c) => c.id.startsWith('iz-unknown-'))).toBe(false);
  });
});
