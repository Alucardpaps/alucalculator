// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  ATLAS_PX,
  ATLAS_TOP_PX,
  RAIL,
  SWATCH,
  WORKBENCH,
  railHousingGeometry,
  stepZoom,
  swatchUv,
  triangleCount,
  turntableGeometry,
  turntableTopY,
  workTableGeometry,
  workbenchFraming,
  workbenchRailItems,
  yawDeg,
  ZOOM_MAX,
} from '@/design-studio/xr/xrWorkbenchGeo';
import { modelTransform, partsBounds, scaleRatioLabel, sceneToWorld, WALK_SCALE, type FramingItem } from '@/design-studio/xr/xrMath';
import { roomLayout } from '@/design-studio/xr/xrMedia';
import { useXrUiStore } from '@/design-studio/xr/xrUiStore';

const bbox = (g: THREE.BufferGeometry) => {
  g.computeBoundingBox();
  return g.boundingBox as THREE.Box3;
};

const holo = roomLayout().holo;

describe('VR work table geometry', () => {
  it('stands on the floor, top at the room height, inside its footprint, within budget', () => {
    const g = workTableGeometry(holo.height);
    const b = bbox(g);
    console.info('work table triangles', triangleCount(g));
    expect(triangleCount(g)).toBeLessThanOrEqual(1500);
    expect(b.min.y).toBeCloseTo(0, 6);
    // the fence and the band lip stand just proud of the plate; nothing else above it
    expect(b.max.y).toBeLessThanOrEqual(holo.height + 0.025);
    expect(holo.height).toBeGreaterThanOrEqual(0.9);
    expect(holo.height).toBeLessThanOrEqual(1.0);
    expect(b.max.x - b.min.x).toBeCloseTo(WORKBENCH.width, 6);
    expect(b.max.z - b.min.z).toBeCloseTo(WORKBENCH.depth, 6);
    // the room keeps a holo.radius-sized clearing around the table (xrLayout); the corners fit in it with the HUD margin it reserves
    expect(Math.hypot(WORKBENCH.width / 2, WORKBENCH.depth / 2)).toBeLessThanOrEqual((holo.radius * 2.3) / 2);
    g.dispose();
  });

  it('maps the plate top to the engraved region and every other face to a flat swatch', () => {
    const g = workTableGeometry(holo.height);
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    const swatchV = swatchUv(SWATCH.frame)[1];
    let topVerts = 0;
    for (let i = 0; i < pos.count; i++) {
      const onPlateTop = nor.getY(i) > 0.5 && Math.abs(pos.getY(i) - holo.height) < 1e-6;
      if (onPlateTop) {
        topVerts++;
        expect(uv.getX(i)).toBeGreaterThanOrEqual(-1e-6);
        expect(uv.getX(i)).toBeLessThanOrEqual(1 + 1e-6);
        expect(uv.getY(i)).toBeGreaterThanOrEqual(1 - ATLAS_TOP_PX / ATLAS_PX - 1e-6);
      } else {
        expect(uv.getY(i)).toBeCloseTo(swatchV, 6);
      }
    }
    expect(topVerts).toBe(6); // one quad (two triangles, non-indexed)
    g.dispose();
  });

  it('turntable: face at the rise, inside the plate, rim on a plain corner', () => {
    const g = turntableGeometry();
    const b = bbox(g);
    expect(b.max.y).toBeCloseTo(WORKBENCH.turntableRise, 6);
    expect(b.min.y).toBeGreaterThan(-WORKBENCH.turntableT);
    expect(b.max.x).toBeCloseTo(WORKBENCH.turntableR, 3);
    expect(WORKBENCH.turntableR).toBeLessThan(WORKBENCH.depth / 2 - WORKBENCH.band);
    expect(triangleCount(g)).toBeLessThanOrEqual(400);
    g.dispose();
  });

  it('tool-rail housing hangs in front of the table edge, below eye height', () => {
    const g = railHousingGeometry(0.15, holo.height);
    const b = bbox(g);
    expect(b.min.z).toBeGreaterThanOrEqual(WORKBENCH.depth / 2 - 0.05);
    expect(b.max.y).toBeLessThan(holo.height + 0.25);
    expect(b.max.x).toBeLessThanOrEqual(WORKBENCH.width / 2 + 0.01);
    expect(RAIL.x - RAIL.widthM / 2).toBeGreaterThan(-WORKBENCH.width / 2);
    g.dispose();
  });
});

/** A part box (scene units = cm) at a pose (mm / deg). */
function part(min: [number, number, number], max: [number, number, number], pos: [number, number, number] = [0, 0, 0], rot: [number, number, number] = [0, 0, 0]): FramingItem {
  return { min, max, pose: { position: { x: pos[0], y: pos[1], z: pos[2] }, rotation: { x: rot[0], y: rot[1], z: rot[2] } } };
}

function framed(items: FramingItem[], zoom = 1) {
  const b = partsBounds(items)!;
  const t = modelTransform('table', b, workbenchFraming(holo, zoom));
  return { lo: sceneToWorld(b.min, t), hi: sceneToWorld(b.max, t), t };
}

describe('tabletop framing on the work table', () => {
  it('rests a large assembly on the turntable face, centred, inside the turntable at any turn', () => {
    // 1.2 m × 0.3 m × 0.8 m off-origin assembly
    const { lo, hi } = framed([part([-60, 0, -15], [60, 80, 15], [2500, 400, -900])]);
    expect(lo[1]).toBeCloseTo(turntableTopY(holo.height), 9); // never floats, never sinks into the table
    expect((lo[0] + hi[0]) / 2).toBeCloseTo(holo.x, 9);
    expect((lo[2] + hi[2]) / 2).toBeCloseTo(holo.z, 9);
    const r = 0.5 * Math.hypot(hi[0] - lo[0], hi[2] - lo[2]);
    expect(r).toBeLessThanOrEqual(WORKBENCH.fitRadiusM + 1e-9);
    expect(r).toBeLessThanOrEqual(WORKBENCH.turntableR);
    expect(hi[1] - lo[1]).toBeLessThanOrEqual(WORKBENCH.maxHeightM + 1e-9);
  });

  it('caps a tall model at the height limit', () => {
    const { lo, hi } = framed([part([-5, 0, -5], [5, 300, 5])]);
    expect(hi[1] - lo[1]).toBeCloseTo(WORKBENCH.maxHeightM, 9);
  });

  it('enlarges a small part to read at arm’s length, at most maxEnlarge ×', () => {
    // 80 × 10 × 50 mm bracket (the demo assembly size)
    const { t, lo, hi } = framed([part([-4, 0, -2.5], [4, 1, 2.5])]);
    expect(t.scale).toBeCloseTo(WALK_SCALE * WORKBENCH.maxEnlarge, 12);
    expect(scaleRatioLabel(t.scale)).toBe('4:1');
    expect(0.5 * Math.hypot(hi[0] - lo[0], hi[2] - lo[2])).toBeLessThanOrEqual(WORKBENCH.fitRadiusM);
  });

  it('view zoom scales the view only and keeps the model on the turntable face', () => {
    const items = [part([-20, 0, -20], [20, 10, 20])];
    const a = framed(items, 1);
    const b = framed(items, 2);
    expect(b.t.scale / a.t.scale).toBeCloseTo(2, 9);
    expect(b.lo[1]).toBeCloseTo(turntableTopY(holo.height), 9);
  });
});

describe('scale and turn readout', () => {
  it('labels shrunk, true and enlarged scales', () => {
    expect(scaleRatioLabel(WALK_SCALE)).toBe('1:1');
    expect(scaleRatioLabel(WALK_SCALE / 5)).toBe('1:5');
    expect(scaleRatioLabel(WALK_SCALE * 2.5)).toBe('2.5:1');
  });
  it('reads the turn as 0…359°', () => {
    expect(yawDeg(0)).toBe(0);
    expect(yawDeg(-Math.PI / 2)).toBe(90);
    expect(yawDeg(Math.PI / 2)).toBe(270);
    expect(yawDeg(-2 * Math.PI)).toBe(0);
  });
});

describe('work-table tool rail', () => {
  beforeEach(() => {
    useXrUiStore.setState({ tableZoom: 1, tableYaw: 0, explode: 0, section: 'off', tool: 'grab', grabTarget: 'assembly', partStudioPartId: null });
  });
  const ctx = () => {
    const s = useXrUiStore.getState();
    return { tool: s.tool, section: s.section, explode: s.explode, grabTarget: s.grabTarget, zoom: s.tableZoom, selectedId: null as string | null };
  };

  it('offers the wheel actions plus part editor, zoom and reset, each with a real action', () => {
    const items = workbenchRailItems(ctx());
    expect(items.map((i) => i.id)).toEqual(['grab-target', 'explode', 'section', 'measure', 'part-editor', 'zoom-out', 'zoom-in', 'reset-view']);
    const run = (id: string) => workbenchRailItems(ctx()).find((i) => i.id === id)!.run();
    run('grab-target');
    expect(useXrUiStore.getState().grabTarget).toBe('part');
    run('explode');
    expect(useXrUiStore.getState().explode).toBeGreaterThan(0);
    run('section');
    expect(useXrUiStore.getState().section).not.toBe('off');
    run('measure');
    expect(useXrUiStore.getState().tool).toBe('measure');
    run('zoom-in');
    expect(useXrUiStore.getState().tableZoom).toBeCloseTo(1.25, 6);
    useXrUiStore.getState().setTableYaw(1.2);
    run('reset-view');
    expect(useXrUiStore.getState().tableZoom).toBe(1);
    expect(useXrUiStore.getState().tableYaw).toBe(0);
  });

  it('part editor needs a selected part and opens it', () => {
    expect(workbenchRailItems(ctx()).find((i) => i.id === 'part-editor')!.disabled).toBe(true);
    const it = workbenchRailItems({ ...ctx(), selectedId: 'p1' }).find((i) => i.id === 'part-editor')!;
    expect(it.disabled).toBe(false);
    it.run();
    expect(useXrUiStore.getState().partStudioPartId).toBe('p1');
  });

  it('zoom steps stay inside the two-hand pinch range', () => {
    let z = 1;
    for (let i = 0; i < 20; i++) z = stepZoom(z, 1);
    expect(z).toBe(ZOOM_MAX);
    expect(workbenchRailItems({ ...ctx(), zoom: ZOOM_MAX }).find((i) => i.id === 'zoom-in')!.disabled).toBe(true);
  });
});
