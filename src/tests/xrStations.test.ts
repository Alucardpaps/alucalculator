import { describe, it, expect } from 'vitest';
import {
  buildStations,
  stationTotals,
  arcLayout,
  paletteSector,
  stickSector,
  nextPinch,
  twoHandZoom,
  summonPose,
  hubArcLayout,
  hubStationPoses,
  vrStations,
} from '@/design-studio/xr/xrStations';
import { MODULE_REGISTRY } from '@/config/modules';
import { CALCULATOR_REGISTRY_V2 } from '@/calculators/registry-v2';

describe('xrStations from the real registries', () => {
  const stations = buildStations(MODULE_REGISTRY as never, CALCULATOR_REGISTRY_V2 as never);
  it('always has the studio and drafting stations first', () => {
    expect(stations[0].kind).toBe('studio');
    expect(stations[1].kind).toBe('drafting');
  });
  it('lists every registry entry exactly once (counts derived, not typed)', () => {
    const keys = new Set([...Object.keys(MODULE_REGISTRY), ...Object.keys(CALCULATOR_REGISTRY_V2)]);
    const listed = stations.flatMap((s) => s.entries.map((e) => e.key));
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed.length).toBe(keys.size);
    const t = stationTotals(stations);
    expect(t.tools).toBe(keys.size);
    expect(t.vrTools).toBe(Object.keys(CALCULATOR_REGISTRY_V2).length);
  });
  it('marks V2-schema calculators as VR-capable and others as desktop', () => {
    const all = stations.flatMap((s) => s.entries);
    for (const e of all) expect(e.vr).toBe(e.key in CALCULATOR_REGISTRY_V2);
  });
});

describe('xrStations synthetic', () => {
  it('groups by category and merges a module with its schema', () => {
    const s = buildStations(
      { 'bolt-x': { title: 'Bolt', category: 'mechanical' }, cost: { title: 'Cost', category: 'finance' } },
      { 'bolt-x': { metadata: { title: 'Bolt V2', category: 'mechanical' } }, ohm: { metadata: { title: 'Ohm', category: 'electrical' } } },
    );
    expect(s.map((x) => x.id)).toEqual(['studio', 'drafting', 'group:mechanical', 'group:electrical', 'group:finance']);
    expect(s[2].entries).toEqual([{ key: 'bolt-x', title: 'Bolt', vr: true }]);
    expect(s[4].entries[0].vr).toBe(false);
  });
});

describe('arc layout and palette math', () => {
  it('places desks on the arc facing the centre, ≥ 1 m apart', () => {
    const a = arcLayout(10, 3.2);
    expect(a).toHaveLength(10);
    for (const p of a) expect(Math.hypot(p.x, p.z)).toBeCloseTo(3.2, 9);
    for (let i = 1; i < a.length; i++) expect(Math.hypot(a[i].x - a[i - 1].x, a[i].z - a[i - 1].z)).toBeGreaterThanOrEqual(0.99);
    // a desk's +Z (front) points at the origin
    for (const p of a) {
      const fx = Math.sin(p.rotY);
      const fz = Math.cos(p.rotY);
      const toCx = -p.x / 3.2;
      const toCz = -p.z / 3.2;
      expect(fx * toCx + fz * toCz).toBeCloseTo(1, 9);
    }
    expect(arcLayout(1)).toEqual([{ x: 0, z: -3.2, rotY: 0 }]);
  });

  it('radial sectors: 12 o’clock = 0, clockwise, centre = -1', () => {
    expect(paletteSector(0, 1, 8, 0.3, 1.2)).toBe(0);
    expect(paletteSector(1, 0, 8, 0.3, 1.2)).toBe(2);
    expect(paletteSector(0, -1, 8, 0.3, 1.2)).toBe(4);
    expect(paletteSector(-1, 0, 8, 0.3, 1.2)).toBe(6);
    expect(paletteSector(0.1, 0.1, 8, 0.3, 1.2)).toBe(-1);
    expect(paletteSector(2, 0, 8, 0.3, 1.2)).toBeNull();
    // stick forward (y = -1) = top sector; dead zone = null
    expect(stickSector(0, -1, 6)).toBe(0);
    expect(stickSector(0.1, 0.1, 6)).toBeNull();
  });

  it('pinch hysteresis and two-hand zoom', () => {
    expect(nextPinch(false, 0.025)).toBe(false);
    expect(nextPinch(false, 0.015)).toBe(true);
    expect(nextPinch(true, 0.025)).toBe(true); // stays closed through jitter
    expect(nextPinch(true, 0.04)).toBe(false);
    expect(twoHandZoom(0.2, 0.4, 1)).toBe(2);
    expect(twoHandZoom(0.2, 4, 1)).toBe(2.5); // capped: a tabletop model must not push through table and floor
    expect(twoHandZoom(0, 0.4, 1.5)).toBe(1.5);
  });

  it('summoned station appears ahead of the head, facing it', () => {
    const p = summonPose({ x: 1, y: 1.6, z: 2 }, { x: 0, z: -1 }, 0.9);
    expect(p.x).toBeCloseTo(1, 9);
    expect(p.z).toBeCloseTo(1.1, 9);
    expect(p.y).toBeCloseTo(1.05, 9);
    expect(p.rotY).toBeCloseTo(0, 9); // front (+Z) faces the user at +Z
  });
});

describe('hub station poses', () => {
  it('shifts the arc with its centre and puts the drafting table at its own pose', () => {
    const a = hubArcLayout([0.9, 0.9, 0.9], 8);
    const b = hubArcLayout([0.9, 0.9, 0.9], 8, undefined, undefined, { x: 1, z: -2 });
    a.forEach((p, i) => {
      expect(b[i].x).toBeCloseTo(p.x + 1, 9);
      expect(b[i].z).toBeCloseTo(p.z - 2, 9);
      expect(b[i].rotY).toBeCloseTo(p.rotY, 9);
    });
    const draftDesk = { x: -7, z: -3, rotY: 1 };
    const poses = hubStationPoses(
      [{ id: 'drafting', kind: 'drafting' }, { id: 'group:a', kind: 'calculators' }, { id: 'group:b', kind: 'calculators' }],
      { calcArc: { x: 0, z: 0, radius: 8 }, draftDesk },
    );
    expect(poses.get('drafting')).toEqual(draftDesk);
    expect(poses.size).toBe(3);
    for (const id of ['group:a', 'group:b']) expect(Math.hypot(poses.get(id)!.x, poses.get(id)!.z)).toBeCloseTo(8, 9);
  });
});

describe('vrStations (what the VR room shows)', () => {
  it('hides desktop-only tools and desks left empty', () => {
    const s = vrStations(
      buildStations(
        { 'bolt-x': { title: 'Bolt', category: 'mechanical' }, nut: { title: 'Nut', category: 'mechanical' }, cost: { title: 'Cost', category: 'finance' } },
        { 'bolt-x': { metadata: { title: 'Bolt V2', category: 'mechanical' } } },
      ),
    );
    expect(s.map((x) => x.id)).toEqual(['studio', 'drafting', 'group:mechanical']);
    expect(s[2].entries.map((e) => e.key)).toEqual(['bolt-x']);
  });
  it('every desk in the real room has at least one VR tool', () => {
    const s = vrStations(buildStations(MODULE_REGISTRY as never, CALCULATOR_REGISTRY_V2 as never));
    for (const st of s) if (st.kind === 'calculators') expect(st.entries.length).toBeGreaterThan(0);
    for (const st of s) for (const e of st.entries) expect(e.vr).toBe(true);
  });
});
