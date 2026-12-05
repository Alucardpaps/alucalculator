import { describe, it, expect } from 'vitest';
import {
  generateBuilding, parseBriefFromText, buildingSolids, groupMesh, groupBounds, boxesVolume, openingHeights,
  STRUCT, type Box3, type SolidGroup,
} from '@/engines/cad/archPlan';
import { openingRect } from '@/engines/cad/archPlan/structure';

const inside = (bs: Box3[], x: number, y: number, z: number) => bs.some((b) => x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1 && z > b.z0 && z < b.z1);

describe('building model → 3D solids', () => {
  const bm = generateBuilding(parseBriefFromText('7 katlı apartman, her katta 4 daire, 110 m2, asansör').building!);
  const groups = buildingSolids(bm);
  const H = bm.storeyMm, slab = STRUCT.slabM * 1000;
  const g = (f: number, cls: SolidGroup['cls']) => groups.find((x) => x.floor === f && x.cls === cls);

  it('gives every storey its walls, slab, core, lift shaft, columns and stairs, named per level and class', () => {
    for (let f = 0; f < 7; f++) {
      for (const cls of ['wallExt', 'wallInt', 'core', 'lift', 'columns', 'slab', 'stairs'] as const) expect(g(f, cls), `${f} ${cls}`).toBeTruthy();
    }
    expect(g(2, 'wallExt')!.name.tr).toBe('2. Kat / Dış duvarlar');
    expect(g(0, 'slab')!.levelName.en).toBe('Ground floor');
    const roof = groups[groups.length - 1];
    expect(roof.cls).toBe('roof');
    expect(roof.name.tr).toBe('Çatı');
    expect(new Set(groups.map((x) => x.key)).size).toBe(groups.length);
    // merged per level and class: a 7-storey, 4-flat block stays light for the studio
    const tris = groups.reduce((n, x) => n + x.boxes.length * 12 + x.tris.length, 0);
    expect(groups.length).toBeLessThanOrEqual(7 * 7 + 1);
    expect(tris).toBeLessThan(60_000);
  });

  it('stacks the storeys at their floor elevations, slabs under the walls', () => {
    for (let f = 0; f < 7; f++) {
      const w = groupBounds(g(f, 'wallExt')!);
      expect(w.z0).toBe(f * H);
      expect(w.z1).toBe(f * H + H - slab);
      const s = g(f, 'slab')!.boxes;
      // upper slabs sit under the floor; the ground floor stands on the raft
      expect(Math.min(...s.map((b) => b.z0))).toBe(f === 0 ? -STRUCT.foundationM * 1000 : f * H - slab);
      expect(Math.max(...s.filter((b) => b.z0 < f * H).map((b) => b.z1))).toBe(f * H);
    }
    const roof = groupBounds(groups[groups.length - 1]);
    expect(roof.z0).toBe(7 * H - slab);
    expect(roof.z1).toBe(7 * H + 3000); // stair / lift overrun above the parapet
  });

  it('cuts the doors and windows out of the walls', () => {
    const typical = bm.levels.find((l) => l.floors.includes(3))!.model;
    const ext = g(3, 'wallExt')!.boxes, int = g(3, 'wallInt')!.boxes;
    const z = 3 * H;
    const win = typical.openings.find((o) => o.kind === 'window')!;
    const r = openingRect(win), [sill, head] = openingHeights(typical, win, H - slab);
    const cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2;
    expect(inside(ext, cx, cy, z + (sill + head) / 2)).toBe(false); // glass
    expect(inside(ext, cx, cy, z + sill / 2)).toBe(true); // parapet below the sill
    expect(inside(ext, cx, cy, z + (head + H - slab) / 2)).toBe(true); // lintel above
    const door = typical.openings.find((o) => o.kind === 'door' && o.rooms.every((id) => id !== 'outside'))!;
    const d = openingRect(door);
    const dx = (d.x0 + d.x1) / 2, dy = (d.y0 + d.y1) / 2;
    const walls = [...int, ...g(3, 'core')!.boxes, ...g(3, 'lift')!.boxes, ...ext];
    expect(inside(walls, dx, dy, z + 1000)).toBe(false);
    expect(inside(walls, dx, dy, z + 2500)).toBe(true);
    // every window of the floor removes wall volume
    const solid = buildingSolids(bm, { withOpenings: false }).find((x) => x.floor === 3 && x.cls === 'wallExt')!;
    expect(boxesVolume(ext)).toBeLessThan(boxesVolume(solid.boxes));
  });

  it('leaves the stair wells and lift shafts open in the upper slabs', () => {
    const typical = bm.levels.find((l) => l.floors.includes(3))!.model;
    const s = g(3, 'slab')!.boxes;
    const lift = typical.lifts[0].clear;
    expect(inside(s, (lift.x0 + lift.x1) / 2, (lift.y0 + lift.y1) / 2, 3 * H - 100)).toBe(false);
    const st = typical.stairs[0].clear;
    expect(inside(s, (st.x0 + st.x1) / 2, (st.y0 + st.y1) / 2, 3 * H - 100)).toBe(false);
    // the stair climbs one storey
    const stairs = groupBounds(g(3, 'stairs')!);
    expect(stairs.z0).toBe(3 * H);
    expect(stairs.z1).toBeGreaterThan(3 * H + H * 0.8);
  });

  it('builds a pitched roof from the brief, eaves overhanging the walls', () => {
    const p = { ...bm.program, envelope: { roof: 'gable' as const, front: 'x0' as const } };
    const pb = generateBuilding(p);
    const roof = buildingSolids(pb).at(-1)!;
    expect(roof.tris.length).toBeGreaterThanOrEqual(8);
    const b = groupBounds(roof);
    const top = pb.levels.reduce((m, l) => Math.max(m, ...l.floors), 0);
    expect(b.z1).toBeGreaterThan((top + 1) * pb.storeyMm + 1000);
    const walls = groupBounds(buildingSolids(pb).find((x) => x.floor === top && x.cls === 'wallExt')!);
    expect(b.x0).toBeLessThan(walls.x0 - 400);
  });

  it('meshes into studio axes (Y up, plan y → −Z) with unit normals', () => {
    const grp = g(2, 'columns')!;
    const m = groupMesh(grp, { x: 0, y: 0, z: 0 });
    expect(m.triangles).toBe(grp.boxes.length * 12);
    let minY = Infinity, maxY = -Infinity;
    for (let i = 1; i < m.positions.length; i += 3) { minY = Math.min(minY, m.positions[i]); maxY = Math.max(maxY, m.positions[i]); }
    expect(minY).toBe(2 * H);
    expect(maxY).toBe(2 * H + H - slab);
    const b = grp.boxes[0];
    expect(m.positions[2]).toBeLessThanOrEqual(-Math.min(b.y0, b.y1));
    for (let i = 0; i < 30; i += 3) expect(Math.hypot(m.normals[i], m.normals[i + 1], m.normals[i + 2])).toBeCloseTo(1, 5);
  });
});

/** Pairwise overlap volume (mm³) of boxes from different members, ignoring touching faces. */
function overlaps(items: Array<{ who: string; b: Box3 }>, tol = 0.5): Array<[string, string, number]> {
  const s = [...items].sort((p, q) => p.b.x0 - q.b.x0);
  const out: Array<[string, string, number]> = [];
  for (let i = 0; i < s.length; i++) {
    const a = s[i].b;
    for (let j = i + 1; j < s.length && s[j].b.x0 < a.x1 - tol; j++) {
      const b = s[j].b;
      const dx = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
      const dy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      const dz = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0);
      if (dx > tol && dy > tol && dz > tol && s[i].who !== s[j].who) out.push([s[i].who, s[j].who, dx * dy * dz]);
    }
  }
  return out;
}

describe('3D members never overlap (columns and walls separate, trimmed at faces)', () => {
  const cases = {
    residential: '7 katlı apartman, her katta 4 daire, 110 m2, asansör, 2 yangın merdiveni, balkon',
    uSchool: 'u şeklinde bir okul olsun onun ortası da bahçe olsun onun arkası ise spor salonu olsun. onun üstü de boş bahçe olsun sınıf sayısı 80 ve sınıflar 100 m2 olsun',
    hospital: '4 katlı hastane, 12 poliklinik, 4 ameliyathane, 2 yatak asansörü',
  };
  for (const [name, text] of Object.entries(cases)) {
    it(`${name}: zero overlap volume between any two members of a storey (incl. the slabs above / below)`, () => {
      const bm = generateBuilding(parseBriefFromText(text).building!);
      const groups = buildingSolids(bm);
      const floors = [...new Set(groups.map((g) => g.floor))];
      for (const f of floors) {
        // this storey's members + the slab / roofs that bound it from above
        const gs = groups.filter((g) => g.floor === f || (g.floor === f + 1 && (g.cls === 'slab' || g.cls === 'roof')));
        const items = gs.flatMap((g) => g.boxes.map((b) => ({ who: g.key, b })));
        const bad = overlaps(items);
        expect(bad.slice(0, 5), `floor ${f}`).toEqual([]);
      }
    });
  }

  it('columns and walls on a level: zero plan intersection area (bbox and rectangle polygons)', () => {
    const bm = generateBuilding(parseBriefFromText(cases.uSchool).building!);
    const groups = buildingSolids(bm);
    const cols = groups.find((g) => g.floor === 1 && g.cls === 'columns')!.boxes;
    const walls = groups.filter((g) => g.floor === 1 && ['wallExt', 'wallInt', 'core', 'lift'].includes(g.cls)).flatMap((g) => g.boxes);
    expect(cols.length).toBeGreaterThan(20);
    let area = 0;
    for (const c of cols) for (const w of walls) {
      const dx = Math.min(c.x1, w.x1) - Math.max(c.x0, w.x0), dy = Math.min(c.y1, w.y1) - Math.max(c.y0, w.y0);
      if (dx > 0 && dy > 0) area += dx * dy;
    }
    expect(area).toBe(0);
    // …but they touch: most columns have a wall against a face
    const touching = cols.filter((c) => walls.some((w) => (Math.abs(w.x1 - c.x0) < 1 || Math.abs(w.x0 - c.x1) < 1 || Math.abs(w.y1 - c.y0) < 1 || Math.abs(w.y0 - c.y1) < 1)
      && Math.min(c.x1, w.x1) >= Math.max(c.x0, w.x0) && Math.min(c.y1, w.y1) >= Math.max(c.y0, w.y0)));
    expect(touching.length / cols.length).toBeGreaterThan(0.5);
  });

  it('U school: no slab over the courtyard, the sports hall gets its own roof', () => {
    const bm = generateBuilding(parseBriefFromText(cases.uSchool).building!);
    const groups = buildingSolids(bm);
    const court = bm.levels[0].model.site!.courtyard!;
    const mid = { x: (court.x0 + court.x1) / 2, y: (court.y0 + court.y1) / 2 };
    for (const g of groups) for (const b of g.boxes) expect(mid.x > b.x0 && mid.x < b.x1 && mid.y > b.y0 && mid.y < b.y1, g.key).toBe(false);
    const hall = bm.levels[0].model.site!.annexes[0].hall;
    const low = groups.find((g) => g.key === '0-roof-low');
    expect(low).toBeTruthy();
    const hx = (hall.x0 + hall.x1) / 2, hy = (hall.y0 + hall.y1) / 2;
    expect(low!.boxes.some((b) => hx > b.x0 && hx < b.x1 && hy > b.y0 && hy < b.y1 && b.z1 === bm.storeyMm)).toBe(true);
  });
});
