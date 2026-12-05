import { describe, it, expect } from 'vitest';
import { parseBriefFromText, generateFloorPlan, drawPlan, wallOutline, openingCut } from '@/engines/cad/archPlan';
import { coverGrid, gridRegions } from '@/engines/cad/archPlan/geometry';
import { SpatialIndex } from '@/cad/geometry/SpatialIndex';

const ringArea = (r: { x: number; y: number }[]) => {
  let s = 0;
  for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a.x * b.y - b.x * a.y; }
  return s / 2;
};

describe('large AI floor plans stay light in the 2D editor', () => {
  const b = parseBriefFromText('7 katlı apartman, her katta 4 daire, her daire 120m2, 2 banyo, 2 balkon, asansör ve yangın merdiveni');
  const m = generateFloorPlan({ ...b.building!, sheets: 'perFloor' });

  it('wall poché regions cover exactly the same area as the grid strips', () => {
    const o = wallOutline(m.walls.map((w) => w.rect), m.openings.map(openingCut));
    const regionArea = o.regions.reduce((s, r) => s + ringArea(r.outer) + r.holes.reduce((h, x) => h + ringArea(x), 0), 0);
    const solidArea = o.solids.reduce((s, r) => s + (r.x1 - r.x0) * (r.y1 - r.y0), 0);
    expect(regionArea).toBe(solidArea);
    expect(o.regions.length).toBeLessThan(o.solids.length / 3);
  });

  it('a ring of walls becomes one region with one hole', () => {
    const g = coverGrid([{ x0: 0, y0: 0, x1: 100, y1: 10 }, { x0: 0, y0: 90, x1: 100, y1: 100 }, { x0: 0, y0: 0, x1: 10, y1: 100 }, { x0: 90, y0: 0, x1: 100, y1: 100 }]);
    const r = gridRegions(g);
    expect(r).toHaveLength(1);
    expect(r[0].holes).toHaveLength(1);
    expect(ringArea(r[0].outer) + ringArea(r[0].holes[0])).toBe(100 * 100 - 80 * 80);
  });

  it('draws a 7-floor plan with one wall hatch per connected region', () => {
    const ents = drawPlan(m, { idPrefix: 'p' });
    const wallHatches = ents.filter((e) => e.geometry.type === 'HATCH' && e.layerId === 'layer-arch-wall-patt');
    expect(wallHatches.length).toBeLessThan(400); // was 1 260 strips
  });

  it('spatial index sizes its cells to the drawing and answers zoomed-out queries', () => {
    const ents = drawPlan(m, { idPrefix: 'q' }).map((e) => ({ ...e, isVisible: true }));
    const idx = new SpatialIndex();
    const t0 = performance.now();
    idx.rebuild(ents);
    const tBuild = performance.now() - t0;
    expect(idx.size).toBeGreaterThan(ents.length * 0.9);
    const all = idx.queryBBox({ minX: -1e7, minY: -1e7, maxX: 1e7, maxY: 1e7 });
    expect(all.length).toBe(idx.size);
    expect(tBuild).toBeLessThan(1500);
  });
});
