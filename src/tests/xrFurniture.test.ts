// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  consoleGeometry,
  draftingPropsGeometry,
  gaugePropsGeometry,
  triangleCount,
  workbenchGeometry,
} from '@/design-studio/xr/xrFurnitureGeo';

const bbox = (g: THREE.BufferGeometry) => {
  g.computeBoundingBox();
  return g.boundingBox as THREE.Box3;
};

describe('xr furniture geometry', () => {
  for (const [name, width] of [['drafting', 1.3], ['calculators', 0.9]] as const) {
    it(`workbench ${name}: budget, floor, top height, footprint`, () => {
      const depth = 0.55;
      const height = 0.78;
      const wb = workbenchGeometry({ width, depth, height });
      const props = name === 'drafting' ? draftingPropsGeometry({ width, depth, height }) : gaugePropsGeometry({ width, depth, height });
      const con = consoleGeometry({ width, depth, height });
      const all = [wb.frame, wb.top, wb.accent, props, con.geometry];
      const tris = all.reduce((s, g) => s + triangleCount(g), 0);
      console.info(`${name} workbench triangles`, tris, all.map(triangleCount));
      expect(tris).toBeLessThanOrEqual(2500);

      const fb = bbox(wb.frame);
      expect(fb.min.y).toBeCloseTo(0, 3);
      const tb = bbox(wb.top);
      expect(Math.abs(tb.max.y - height)).toBeLessThanOrEqual(0.01);
      for (const g of all) {
        const b = bbox(g);
        expect(b.max.x - b.min.x).toBeLessThanOrEqual(width + 0.05);
        expect(b.max.z - b.min.z).toBeLessThanOrEqual(depth + 0.05);
        expect(b.min.x).toBeGreaterThanOrEqual(-width / 2 - 0.05);
        expect(b.max.x).toBeLessThanOrEqual(width / 2 + 0.05);
        expect(b.min.z).toBeGreaterThanOrEqual(-depth / 2 - 0.05);
        expect(b.max.z).toBeLessThanOrEqual(depth / 2 + 0.05);
      }
      // props and console stand on the bench top
      for (const g of [props, con.geometry]) expect(bbox(g).min.y).toBeGreaterThanOrEqual(height - 0.01);
      expect(con.screen.width).toBeGreaterThan(0);
    });
  }
});
