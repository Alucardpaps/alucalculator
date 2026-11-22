import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CrossModuleBridge } from '@/system/crossModuleBridge';
import { useDesignStore } from '@/design-studio/designStore';
import { createCustomGeometry } from '@/design-studio/geometryFactory';
import { partsBounds, modelTransform } from '@/design-studio/xr/xrMath';

/**
 * The gear tool's "Send to 3D" pair as the VR room receives it: both gears present, at the computed
 * centre distance, the wheel phased half a tooth, and geometry light enough for a headset (a helical
 * wheel used to build ~330k triangles and could fail to show on the Quest).
 */
function exportPair(m: number, z1: number, z2: number, helix: number) {
  useDesignStore.setState({ parts: [], subAssemblies: [] } as never);
  CrossModuleBridge.exportGearsTo3D(
    [
      { name: 'Pinion', teeth: z1, module: m, faceWidth: 40, helixAngle: helix, pressureAngle: 20, profileShift: 0, hasKeyway: true, gearType: 'external', isInternal: false },
      { name: 'Wheel', teeth: z2, module: m, faceWidth: 40, helixAngle: -helix, pressureAngle: 20, profileShift: 0, hasKeyway: true, gearType: 'external', isInternal: false },
    ] as never,
    { centerDistance: undefined, meshType: 'external', clearExisting: true, switchWindow: false } as never,
  );
  return useDesignStore.getState().parts.filter((p) => p.kind === 'gear-blank');
}

function tri(g: THREE.BufferGeometry) {
  return (g.index ? g.index.count : g.getAttribute('position').count) / 3;
}

describe('gear pair in VR', () => {
  for (const [label, m, helix] of [
    ['spur', 5.42, 0],
    ['helical 15°', 5.42, 15],
  ] as const) {
    it(`${label}: both gears, centre distance, headset budget`, () => {
      const parts = exportPair(m, 20, 60, helix);
      expect(parts).toHaveLength(2);
      const [p, w] = parts;
      const cosB = Math.cos((helix * Math.PI) / 180);
      const a = (m * (20 + 60)) / (2 * cosB); // reference centre distance, transverse module m/cosβ
      expect(Math.abs(w.position.x - p.position.x)).toBeCloseTo(a, 1);
      expect(w.rotation.y).toBeCloseTo(180 / 60, 6); // half a tooth: teeth fall into gaps
      const geoms = parts.map((part) => createCustomGeometry(part, false, [], []));
      for (const g of geoms) expect(tri(g)).toBeLessThan(60_000); // was 159k / 327k for the helical pair
      // tabletop framing keeps both gears inside the frame
      const items = parts.map((part, i) => {
        const bb = (geoms[i].computeBoundingBox(), geoms[i].boundingBox!);
        return { min: [bb.min.x, bb.min.y, bb.min.z] as [number, number, number], max: [bb.max.x, bb.max.y, bb.max.z] as [number, number, number], pose: part };
      });
      const b = partsBounds(items)!;
      const t = modelTransform('table', b, { sizeM: 0.9 });
      expect((b.max[0] - b.min[0]) * t.scale).toBeLessThanOrEqual(0.9 + 1e-9);
    });
  }
});
