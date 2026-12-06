import { describe, it, expect } from 'vitest';
import { CALCULATOR_REGISTRY_V2 } from '@/calculators/registry-v2';
import { defaultValues, evaluateForm, renderability } from '@/design-studio/xr/xrCalcForm';
import { buildFamily, detectFamily, DESK_BOX_M, DESK_MAX_H_M, DESK_TRIANGLE_BUDGET, outputNumbers, triangleCount, visualKey } from '@/design-studio/xr/xrCalcVisualGeo';
import { beltLoop, camLift, camParams } from '@/design-studio/xr/xrCalcVisualMore';
import { studioPlan } from '@/design-studio/xr/xrCalcSend';
import type { CalculatorSchemaV2 } from '@/types/calculator-schema-v2';

/** registry key → [family, an input that shapes the model] */
const NEW: Record<string, [string, string]> = {
  'pressure-vessel': ['vessel', 'ri'],
  'hydraulic-cylinder': ['hydraulic', 'stroke'],
  'belt-drive': ['pulleys', 'd1'],
  'chain-drive': ['pulleys', 'z1'],
  'flywheel-design': ['flywheel', 'Do'],
  'welding-fillet': ['weld', 'a'],
  'sheet-metal': ['sheet', 'angle'],
  'area-moment-inertia': ['section', 'h'],
  'profile-weight': ['section', 'height'],
  'fluid-flow': ['pipe', 'diameter'],
  'brakes-clutches': ['disc', 'ro'],
  'cam-follower': ['cam', 'h'],
  aerodynamics: ['drag', 'area'],
  'heat-transfer': ['slab', 'thickness'],
  'welding-heat': ['butt', 't'],
};

describe('new desk-model families', () => {
  for (const [key, [fam, dim]] of Object.entries(NEW)) {
    it(`${key} → ${fam}: built from the engine defaults, inside the desk box and budget`, async () => {
      const s = ((await CALCULATOR_REGISTRY_V2[key].loader()) as { default: CalculatorSchemaV2 }).default;
      expect(renderability(s).ok).toBe(true);
      const family = detectFamily(key, s.id, s.metadata.category, s.metadata.title);
      expect(family).toBe(fam);
      const v = defaultValues(s);
      const outs = outputNumbers(evaluateForm(s, v).outputs);
      const b = buildFamily(family, v, outs)!;
      expect(b).not.toBeNull();
      b.body.computeBoundingBox();
      const bb = b.body.boundingBox!;
      expect(bb.max.y - bb.min.y).toBeLessThanOrEqual(DESK_MAX_H_M + 1e-6);
      expect(Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z)).toBeLessThanOrEqual(DESK_BOX_M + 1e-6);
      expect(bb.min.y).toBeGreaterThanOrEqual(-1e-6);
      const tris = triangleCount(b.body) + (b.accent ? triangleCount(b.accent) : 0);
      expect(tris).toBeLessThanOrEqual(DESK_TRIANGLE_BUDGET);
      for (const g of [b.body, b.accent]) if (g) expect([...(g.getAttribute('position').array as Float32Array)].every(Number.isFinite)).toBe(true);
      // the model follows its inputs: changing a dimension changes the memo key
      const k0 = visualKey(family, v, outs);
      expect(visualKey(family, { ...v, [dim]: (v[dim] as number) * 1.1 }, outs)).not.toBe(k0);
      b.body.dispose();
      b.accent?.dispose();
    });
  }

  it('belt loop: tangent wrap smaller on the small pulley', () => {
    const pts = beltLoop(50, 125, 500, 10);
    expect(pts).toHaveLength(22);
    // first point on pulley 1 at angle α with cos α = (r1 − r2)/C
    const a = Math.acos((50 - 125) / 500);
    expect(pts[0][0]).toBeCloseTo(-250 + 50 * Math.cos(a));
  });

  it('cam lift law: 0 at start, h at end of rise, mirrored return', () => {
    const p = camParams({ h: 25, Rb: 40, Rf: 10, thetaR: 120, profile: 'harmonic' });
    expect(camLift(p, 0)).toBeCloseTo(0);
    expect(camLift(p, 120)).toBeCloseTo(25);
    expect(camLift(p, 60)).toBeCloseTo(12.5);
    expect(camLift(p, 180)).toBeCloseTo(camLift(p, 60));
    expect(camLift(p, 300)).toBe(0);
  });
});

describe('send to 3D studio plans', () => {
  it('gear pair, bolt, belt pulleys; none for spring and chain', () => {
    const gear = studioPlan('gear', { m: 2, z1: 20, z2: 40, alpha: 20, b: 20 });
    expect(gear).toEqual({ kind: 'gear-pair', config: { module: 2, z1: 20, z2: 40, faceWidth: 20, pressureAngle: 20, helixAngle: 0 } });
    const bolt = studioPlan('bolt', { diameter: 10, length: 40 });
    expect(bolt && bolt.kind === 'parts' && bolt.parts[0]).toMatchObject({ kind: 'hex-bolt', params: { diameter: 10, length: 40, headSize: 16, headHeight: 6.4 } });
    const belt = studioPlan('pulleys', { d1: 100, d2: 250, centerDist: 500 });
    expect(belt && belt.kind === 'parts' && belt.parts.map((p) => p.kind)).toEqual(['pulley', 'pulley']);
    expect(studioPlan('pulleys', { chainSize: '10b', z1: 19, z2: 57 }, { d1: 96, d2: 288 })).toBeNull();
    expect(studioPlan('spring', { d: 5, D: 40 })).toBeNull();
  });
});
