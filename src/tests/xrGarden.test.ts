/**
 * Hub room windows + garden (src/design-studio/xr/xrGardenGeo.ts, XrGarden.tsx).
 * Heuristic Tier: Quest 3 render budget (72–90 fps) and layout rules, locked by these cases.
 */
import { describe, expect, it } from 'vitest';
import { buildGroundGeometry, buildLightShafts, hubExteriorBudget, insideRoomFootprint, placeGarden, windowPanes, TREE_COUNT, BUSH_COUNT } from '../design-studio/xr/xrGardenGeo';
import { insideRoom, polygonArea, roomLayout, roomWalls, wallOpenings, wallRects, WALL_T } from '../design-studio/xr/xrMedia';
import { fadeFactor, FADE_FAR, FADE_NEAR } from '../design-studio/xr/XrGarden';

const L = roomLayout();

describe('room size', () => {
  it('is 1.3–1.6× the 18 × 15 m box it replaces, with a high ceiling', () => {
    const area = polygonArea(L.outline);
    expect(area / 270).toBeGreaterThanOrEqual(1.3);
    expect(area / 270).toBeLessThanOrEqual(1.6);
    expect(L.height).toBeGreaterThan(3.4);
  });
});

describe('windows', () => {
  const walls = roomWalls(L);
  it('fit inside their wall and below the ceiling, without overlapping', () => {
    const used = new Set(L.windows.map((w) => w.wall));
    expect(used.size).toBeGreaterThanOrEqual(3);
    for (const wall of used) {
      const ops = wallOpenings(L, wall).sort((a, b) => a.c - b.c);
      ops.forEach((o, i) => {
        expect(o.c - o.w / 2).toBeGreaterThan(0.3);
        expect(o.c + o.w / 2).toBeLessThan(walls[wall].length - 0.3);
        expect(o.y1).toBeLessThan(L.height);
        if (i) expect(o.c - o.w / 2).toBeGreaterThan(ops[i - 1].c + ops[i - 1].w / 2);
      });
    }
  });

  it('wall pieces plus openings cover every wall area exactly', () => {
    for (const w of walls) {
      const rects = wallRects(0, w.length, L.height, w.openings);
      const solid = rects.reduce((a, r) => a + (r.u1 - r.u0) * (r.v1 - r.v0), 0);
      const holes = w.openings.reduce((a, o) => a + o.w * (o.y1 - o.y0), 0);
      expect(solid + holes).toBeCloseTo(w.length * L.height, 6);
    }
  });

  it('panes stay inside their opening', () => {
    for (const w of L.windows)
      for (const p of windowPanes(w)) {
        expect(p.u0).toBeGreaterThan(w.c - w.w / 2);
        expect(p.u1).toBeLessThan(w.c + w.w / 2);
        expect(p.v0).toBeGreaterThan(w.y0);
        expect(p.v1).toBeLessThan(w.y1);
      }
  });

  it('casts the sun patches on the floor inside the room only', () => {
    const g = buildLightShafts(L);
    const pos = g.getAttribute('position');
    expect(pos.count).toBeGreaterThan(0);
    for (let i = 0; i < pos.count; i++) expect(insideRoom(L, pos.getX(i), pos.getZ(i))).toBe(true);
    g.dispose();
  });
});

describe('garden ground', () => {
  const g = buildGroundGeometry(L);
  const pos = g.getAttribute('position');
  const idx = g.getIndex()!;
  const centroids: [number, number][] = [];
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i), b = idx.getX(i + 1), c = idx.getX(i + 2);
    centroids.push([(pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3, (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3]);
  }
  it('never covers the room footprint (walls included)', () => {
    for (const [x, z] of centroids) expect(insideRoomFootprint(L, x, z, -1e-6)).toBe(false);
  });
  it('fills the notches of the plan right up to the walls', () => {
    // outside corners of the plan: grass within one wall thickness of the outer face
    const near = (x: number, z: number) => centroids.some(([cx, cz]) => Math.hypot(cx - x, cz - z) < 1.2);
    expect(near(10, -8)).toBe(true); // between the calculator wing and the lounge
    expect(near(-9, 6)).toBe(true); // between the drafting zone and the fabrication benches
    expect(near(9, 6)).toBe(true);
    expect(insideRoomFootprint(L, 10, -8)).toBe(false);
    expect(insideRoomFootprint(L, 0, 0)).toBe(true);
    expect(insideRoomFootprint(L, -12 - WALL_T / 2, 0)).toBe(true); // inside the west wall
  });
});

describe('garden', () => {
  const p = placeGarden(L);

  it('is deterministic', () => {
    expect(placeGarden(L)).toEqual(p);
  });

  it('places the full planting and nothing grows inside the room', () => {
    expect(p.trees.length).toBe(TREE_COUNT);
    expect(p.bushes.length).toBe(BUSH_COUNT);
    for (const t of p.trees) expect(insideRoomFootprint(L, t.x, t.z, 2)).toBe(false);
    for (const b of p.bushes) expect(insideRoomFootprint(L, b.x, b.z, 1)).toBe(false);
    for (const f of p.flowers) expect(insideRoomFootprint(L, f.x, f.z)).toBe(false);
    expect(insideRoomFootprint(L, p.bench.x, p.bench.z)).toBe(false);
  });

  it('stays inside the Quest budget: one draw call per layer', () => {
    const b = hubExteriorBudget(L);
    expect(b.drawCalls).toBeLessThanOrEqual(13);
    expect(b.triangles).toBeLessThan(120_000);
  });

  it('fades to the horizon with distance', () => {
    expect(fadeFactor(FADE_NEAR - 1)).toBe(0);
    expect(fadeFactor(FADE_FAR + 1)).toBe(1);
    expect(fadeFactor((FADE_NEAR + FADE_FAR) / 2)).toBeCloseTo(0.5, 6);
  });
});
