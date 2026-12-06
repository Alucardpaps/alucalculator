/**
 * "Send to 3D studio": maps a VR calculator's inputs / engine outputs to the 3D studio's own part
 * generators (designStore addGearPair / addPart kinds and their parameter names). Pure: the plan is
 * built here and unit tested (src/tests/xrCalcSend.test.ts); xrCalcActions.ts applies it to the store.
 *
 * Dimensions come from the same mapping the desk model uses (xrCalcVisualGeo / xrCalcVisualMore), so
 * the part in the studio is the part on the desk. Families without a studio generator get no plan.
 */

import type { GearPairConfig } from '@/design-studio/designStore';
import { beamParams, bearingParams, boltParams, gearParams, hexHead, shaftParams, type VisualFamily } from './xrCalcVisualGeo';
import { discParams, flywheelParams, hydraulicParams, pipeParams, pulleyParams, sectionParams, vesselParams } from './xrCalcVisualMore';

type Vals = Record<string, number | string | boolean>;
type Outs = Record<string, number>;

export interface PlannedPart {
  /** designStore DesignKind */
  kind: string;
  name: string;
  params: Record<string, number>;
  /** offset from the first part (mm, studio x / z) */
  offset?: { x: number; z: number };
}

export type StudioPlan = { kind: 'gear-pair'; config: GearPairConfig } | { kind: 'parts'; parts: PlannedPart[] };

const r1 = (x: number) => Math.round(x * 10) / 10;

export function studioPlan(family: VisualFamily, v: Vals, o: Outs = {}): StudioPlan | null {
  switch (family) {
    case 'gear': {
      const p = gearParams(v, o);
      if (p.kind === 'pair') return { kind: 'gear-pair', config: { module: p.m, z1: p.z1, z2: p.z2, faceWidth: p.b, pressureAngle: p.alpha, helixAngle: p.beta } };
      const blank = (z: number, name: string, offset?: { x: number; z: number }): PlannedPart => ({
        kind: 'gear-blank',
        name,
        params: { module: p.m, teeth: z, depth: r1('b' in p ? p.b : 10 * p.m), bore: r1(Math.max(2 * p.m, 0.2 * p.m * z)) },
        offset,
      });
      if (p.kind === 'single') return { kind: 'parts', parts: [blank(p.z1, `Gear m${p.m} z${p.z1}`)] };
      if (p.kind === 'planetary') {
        const a = (p.m * (p.zs + p.zp)) / 2;
        return {
          kind: 'parts',
          parts: [
            blank(p.zs, `Sun gear z${p.zs}`),
            ...Array.from({ length: Math.min(p.N, 6) }, (_, i) => {
              const ang = (2 * Math.PI * i) / p.N;
              return blank(p.zp, `Planet gear ${i + 1} z${p.zp}`, { x: r1(a * Math.cos(ang)), z: r1(a * Math.sin(ang)) });
            }),
          ],
        };
      }
      return null; // worm: no worm generator in the studio
    }
    case 'bolt': {
      const p = boltParams(v, o);
      const h = hexHead(p.diameter);
      return { kind: 'parts', parts: [{ kind: 'hex-bolt', name: `Bolt M${r1(p.diameter)}`, params: { diameter: p.diameter, length: p.length ?? 4 * p.diameter, headSize: h.s, headHeight: h.k } }] };
    }
    case 'shaft': {
      const p = shaftParams(v, o);
      return { kind: 'parts', parts: [{ kind: 'cylinder', name: `Shaft Ø${r1(p.diameter)}`, params: { diameter: r1(p.diameter), length: r1(p.length) } }] };
    }
    case 'bearing': {
      const p = bearingParams(v);
      return p ? { kind: 'parts', parts: [{ kind: 'bearing-race', name: `Bearing ${p.code}`, params: { diameter: p.D, innerDiameter: p.d, depth: p.B, shoulder: r1(0.08 * (p.D - p.d)) } }] } : null;
    }
    case 'beam':
    case 'section': {
      const s =
        family === 'beam'
          ? (() => {
              const b = beamParams(v, o);
              return { type: b.profile, h: b.height, b: b.width, tw: b.web, tf: b.flange, length: b.length };
            })()
          : sectionParams(v);
      const dims = { flangeW: r1(s.b), webH: r1(s.h), flangeT: r1(s.tf), webT: r1(s.tw), length: r1(s.length) };
      if (s.type === 'I') return { kind: 'parts', parts: [{ kind: 'I-beam', name: `I-section ${dims.webH}×${dims.flangeW}`, params: dims }] };
      if (s.type === 'channel') return { kind: 'parts', parts: [{ kind: 'U-channel', name: `Channel ${dims.webH}×${dims.flangeW}`, params: dims }] };
      if (s.type === 'angle') return { kind: 'parts', parts: [{ kind: 'L-bracket', name: `Angle ${dims.webH}×${dims.flangeW}`, params: dims }] };
      if (s.type === 'rect') return { kind: 'parts', parts: [{ kind: 'box', name: `Bar ${dims.webH}×${dims.flangeW}`, params: { width: dims.length, height: dims.webH, depth: dims.flangeW } }] };
      return null; // box section: no hollow-rectangle generator
    }
    case 'flywheel': {
      const p = flywheelParams(v);
      return { kind: 'parts', parts: [{ kind: 'tube', name: `Flywheel rim Ø${r1(p.Do)}`, params: { diameter: p.Do, wall: r1((p.Do - p.Di) / 2), length: p.b } }] };
    }
    case 'vessel': {
      const p = vesselParams(v);
      return { kind: 'parts', parts: [{ kind: 'tube', name: `Vessel shell Ø${r1(2 * p.ro)}`, params: { diameter: r1(2 * p.ro), wall: r1(p.ro - p.ri), length: r1(4 * p.ro) } }] };
    }
    case 'hydraulic': {
      const p = hydraulicParams(v, o);
      return {
        kind: 'parts',
        parts: [
          { kind: 'tube', name: `Cylinder barrel Ø${r1(p.bore)}`, params: { diameter: r1(p.bore * 1.2), wall: r1(p.bore * 0.1), length: r1(p.stroke + p.bore) } },
          { kind: 'cylinder', name: `Piston rod Ø${r1(p.rod)}`, params: { diameter: r1(p.rod), length: r1(p.stroke + p.bore) }, offset: { x: 0, z: r1(p.bore * 1.5) } },
        ],
      };
    }
    case 'pulleys': {
      const p = pulleyParams(v, o);
      if (p.z1 > 0) return null; // sprockets: no sprocket generator
      const pulley = (d: number, name: string, offset?: { x: number; z: number }): PlannedPart => ({
        kind: 'pulley',
        name,
        params: { diameter: r1(d), innerDiameter: r1(0.24 * d), depth: r1(p.width), grooveDepth: r1(0.05 * d) },
        offset,
      });
      return { kind: 'parts', parts: [pulley(p.d1, `Driver pulley Ø${r1(p.d1)}`), pulley(p.d2, `Driven pulley Ø${r1(p.d2)}`, { x: r1(p.C), z: 0 })] };
    }
    case 'disc': {
      const p = discParams(v);
      return { kind: 'parts', parts: [{ kind: 'washer', name: `Friction disc Ø${r1(2 * p.ro)}`, params: { diameter: r1(2 * p.ro), innerDiameter: r1(2 * p.ri), depth: r1(0.1 * p.ro) } }] };
    }
    case 'pipe': {
      const p = pipeParams(v);
      return { kind: 'parts', parts: [{ kind: 'tube', name: `Pipe DN${Math.round(p.D)}`, params: { diameter: r1(p.D + 2 * p.wall), wall: r1(p.wall), length: r1(6 * p.D) } }] };
    }
    default:
      return null;
  }
}
