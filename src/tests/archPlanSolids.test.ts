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
