import { describe, expect, it } from 'vitest';
import { TABLE_DEFAULTS, WALK_SCALE, modelTransform, partsBounds, sceneToWorld, type FramingItem } from '@/design-studio/xr/xrMath';

/**
 * Tabletop framing with the gear tool's real "Send to 3D" output (two gear-blank parts on X, the
 * wheel rotated about Y) and with a large, off-origin, rotated part: the model must sit centred on
 * the table, its lowest point on the table top, fit the table size, in the parts' own orientation.
 */

/** gear-blank geometry box (scene units = cm, axis along Y): diameter d mm, face width b mm. */
function gear(d: number, b: number, pos: [number, number, number], rot: [number, number, number] = [0, 0, 0]): FramingItem {
  const r = d / 20;
  return { min: [-r, -b / 20, -r], max: [r, b / 20, r], pose: { position: { x: pos[0], y: pos[1], z: pos[2] }, rotation: { x: rot[0], y: rot[1], z: rot[2] } } };
}

function worldBox(items: FramingItem[]) {
  const b = partsBounds(items)!;
  const t = modelTransform('table', b);
  const lo = sceneToWorld(b.min, t);
  const hi = sceneToWorld(b.max, t);
  return { lo, hi, t };
}

describe('tabletop framing', () => {
  it('frames the owner gear pair (z=60 gear 335.9 mm) centred on the table top, at table size', () => {
    // pinion d≈112 mm at x = −112, wheel d = 335.9 mm at x = +112 (centre distance 224), b = 40 mm, wheel rotated 3° about Y
    const items = [gear(112, 40, [-112, 0, 0]), gear(335.9, 40, [112, 0, 0], [0, 3, 0])];
    const { lo, hi, t } = worldBox(items);
    expect(lo[1]).toBeCloseTo(TABLE_DEFAULTS.heightM, 6); // resting on the table top
    expect(Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])).toBeLessThanOrEqual(TABLE_DEFAULTS.sizeM + 1e-9);
    expect((lo[0] + hi[0]) / 2).toBeCloseTo(0, 6); // centred left/right
    expect((lo[2] + hi[2]) / 2).toBeCloseTo(-TABLE_DEFAULTS.distanceM, 6); // in front of the user
    expect(t.scale).toBeLessThanOrEqual(WALK_SCALE); // never enlarged; a 0.45 m pair fits the 0.6 m table at true size
    // flat gears stay flat: height = face width × scale
    expect(hi[1] - lo[1]).toBeCloseTo(4 * t.scale, 6);
  });

  it('keeps a large, off-origin, rotated part upright in its own orientation and on the table', () => {
    // a 1.2 m long beam 3 m away from the origin, 2 m up, stood on end (rotated 90° about X)
    const beam: FramingItem = { min: [-60, -5, -5], max: [60, 5, 5], pose: { position: { x: 3000, y: 2000, z: -1500 }, rotation: { x: 0, y: 0, z: 90 } } };
    const { lo, hi } = worldBox([beam]);
    expect(lo[1]).toBeCloseTo(TABLE_DEFAULTS.heightM, 6);
    expect((lo[0] + hi[0]) / 2).toBeCloseTo(0, 6);
    // rotated 90° about Z: the long axis is now vertical
    expect(hi[1] - lo[1]).toBeGreaterThan(hi[0] - lo[0]);
    expect(hi[1] - lo[1]).toBeCloseTo(TABLE_DEFAULTS.sizeM, 6);
  });

  it('uses part scale and returns null without parts', () => {
    const scaled: FramingItem = { ...gear(100, 20, [0, 0, 0]), scale: [2, 1, 2] };
    const b = partsBounds([scaled])!;
    expect(b.max[0] - b.min[0]).toBeCloseTo(20, 6);
    expect(partsBounds([])).toBeNull();
  });
});
