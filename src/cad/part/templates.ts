/**
 * Feature templates: catalogue blocks inserted as ordinary, editable Part Studio history
 * (sketch → extrude / revolve / cut / hole / pattern …) instead of one-shot generators, and
 * face features (corner holes, pocket, slot, isogrid) placed on a picked planar face with
 * defaults taken from that face's size.
 *
 * Methodology: each template only chains the regular features, whose own sources apply
 * (DIN 6885 keyways, ISO 4017 hex bolts with ISO 261 coarse pitch, ISO 15 bearing 6205
 * boundary dimensions d × D × B = 25 × 52 × 15, EN 10365 / EN 10056-1 sections, ISO 53 /
 * ISO 21771 gears via `sketchHelpers`) — the assembled shape is Heuristic Tier where the
 * catalogue simplifies (bearing rings / balls, bolt thread length b = 2d + 6),
 * regression-tested in src/tests/part-templates.test.ts.
 */
import {
  ORIGIN_PLANES, featureId, nextName,
  type PartDoc, type Feature, type SketchFeature, type PlaneFrame, type V3,
} from './features';
import { emptySketch, addCircle, addPoint, addLine, addPointEntity, skId, type Sketch } from './sketch';
import { addPolygon, addRoundedRect, addSlot, addGear, addIBeam, addAngle, addTSlot40, addKeywaySlot, keywayFor, IPE, ANGLES } from './sketchHelpers';

export interface TemplateParam { key: string; tr: string; en: string; def: number; min?: number; options?: string[] }
export interface TemplateDef { id: string; tr: string; en: string; params: TemplateParam[]; face?: boolean }

const P = (key: string, tr: string, en: string, def: number, min = 0.1): TemplateParam => ({ key, tr, en, def, min });

export const TEMPLATES: TemplateDef[] = [
  { id: 'box', tr: 'Kutu', en: 'Box', params: [P('L', 'Boy L', 'Length L', 60), P('W', 'En W', 'Width W', 40), P('H', 'Yükseklik H', 'Height H', 30)] },
  { id: 'cylinder', tr: 'Silindir', en: 'Cylinder', params: [P('D', 'Çap D', 'Diameter D', 40), P('H', 'Yükseklik H', 'Height H', 50)] },
  { id: 'tube', tr: 'Boru', en: 'Tube', params: [P('D', 'Dış çap D', 'Outer Ø D', 40), P('d', 'İç çap d', 'Inner Ø d', 32), P('H', 'Boy H', 'Length H', 100)] },
  { id: 'holePlate', tr: 'Delikli plaka', en: 'Hole plate', params: [P('L', 'Boy L', 'Length L', 120), P('W', 'En W', 'Width W', 80), P('T', 'Kalınlık T', 'Thickness T', 10), P('hd', 'Delik Ø', 'Hole Ø', 9), P('e', 'Kenardan e', 'Edge distance e', 12)] },
  { id: 'lBracket', tr: 'L braket', en: 'L-bracket', params: [P('a', 'Kol a', 'Leg a', 60), P('b', 'Kol b', 'Leg b', 60), P('t', 'Kalınlık t', 'Thickness t', 8), P('w', 'Genişlik w', 'Width w', 40), P('r', 'İç radius r', 'Inner radius r', 6, 0)] },
  { id: 'iBeam', tr: 'I profil (IPE)', en: 'I-beam (IPE)', params: [{ key: 'size', tr: 'Boyut', en: 'Size', def: 6, options: Object.keys(IPE) }, P('L', 'Boy L', 'Length L', 500)] },
  { id: 'angle', tr: 'L köşebent', en: 'Equal angle', params: [{ key: 'size', tr: 'Boyut', en: 'Size', def: 1, options: Object.keys(ANGLES) }, P('L', 'Boy L', 'Length L', 300)] },
  { id: 'tslot', tr: '40×40 T-kanal profil', en: '40×40 T-slot profile', params: [P('L', 'Boy L', 'Length L', 300)] },
  { id: 'keywayShaft', tr: 'Kamalı mil (DIN 6885)', en: 'Keyway shaft (DIN 6885)', params: [P('d', 'Mil Ø d', 'Shaft Ø d', 30, 6.1), P('L', 'Boy L', 'Length L', 120), P('lk', 'Kama yuvası boyu', 'Keyway length', 40)] },
  { id: 'spurGear', tr: 'Düz dişli (ISO 53)', en: 'Spur gear (ISO 53)', params: [P('m', 'Modül m', 'Module m', 2), P('z', 'Diş sayısı z', 'Teeth z', 24, 6), P('b', 'Diş genişliği b', 'Face width b', 20), P('bore', 'Delik Ø', 'Bore Ø', 12, 0)] },
  { id: 'bearing6205', tr: 'Rulman 6205', en: 'Bearing 6205', params: [P('n', 'Bilye sayısı', 'Ball count', 9, 3)] },
  { id: 'hexBolt', tr: 'Altıgen cıvata (ISO 4017)', en: 'Hex bolt (ISO 4017)', params: [{ key: 'size', tr: 'Boyut', en: 'Size', def: 2, options: ['M6', 'M8', 'M10', 'M12', 'M16', 'M20'] }, P('L', 'Boy L', 'Length L', 40), { key: 'thread', tr: 'Diş aç (1/0)', en: 'Cut thread (1/0)', def: 1, min: 0 }] },
  // face features: placed on a picked planar face
  { id: 'cornerHoles', tr: '4 köşe deliği', en: '4 corner holes', face: true, params: [P('hd', 'Delik Ø', 'Hole Ø', 6.6), P('e', 'Kenardan e', 'Edge distance e', 0, 0), P('depth', 'Derinlik (0 = boydan)', 'Depth (0 = through)', 0, 0)] },
  { id: 'pocket', tr: 'Cep', en: 'Pocket', face: true, params: [P('w', 'En (0 = yüzün %60)', 'Width (0 = 60 % of face)', 0, 0), P('h', 'Boy (0 = yüzün %60)', 'Height (0 = 60 % of face)', 0, 0), P('r', 'Köşe R', 'Corner R', 3, 0), P('depth', 'Derinlik', 'Depth', 5)] },
  { id: 'faceSlot', tr: 'Kanal (slot)', en: 'Slot', face: true, params: [P('L', 'Merkezler arası (0 = otomatik)', 'Centre distance (0 = auto)', 0, 0), P('W', 'Genişlik', 'Width', 8), P('depth', 'Derinlik (0 = boydan)', 'Depth (0 = through)', 0, 0)] },
  { id: 'isogrid', tr: 'İzogrid hafifletme', en: 'Isogrid lightening', face: true, params: [P('cell', 'Hücre kenarı', 'Cell side', 30), P('rib', 'Kaburga', 'Rib', 3), P('margin', 'Kenar payı', 'Margin', 6), P('depth', 'Derinlik', 'Depth', 4)] },
];

/** ISO 4017 / ISO 261: d, s (across flats), k (head height), coarse pitch */
const HEX: Record<string, [number, number, number, number]> = {
  M6: [6, 10, 4, 1], M8: [8, 13, 5.3, 1.25], M10: [10, 16, 6.4, 1.5], M12: [12, 18, 7.5, 1.75], M16: [16, 24, 10, 2], M20: [20, 30, 12.5, 2.5],
};

/** A picked planar face: its plane (sketch frame) and its extent in that frame. */
export interface FaceTarget { plane: PlaneFrame; label: string; bounds: { x0: number; y0: number; x1: number; y1: number } }

/** a feature without its id / name (distributes over the Feature union) */
type Draft<F = Feature> = F extends Feature ? Omit<F, 'id' | 'name'> & { name?: string } : never;

class Builder {
  features: Feature[] = [];
  constructor(private doc: PartDoc) {}
  private all() { return { ...this.doc, features: [...this.doc.features, ...this.features] }; }
  // "Keyway 8×7" + 1 would read as 8×71: separate a trailing number from the counter
  name(base: string) { return nextName(this.all(), /\d$/.test(base) ? `${base} #` : base); }
  sketch(base: string, plane: PlaneFrame, label: string, draw: (s: Sketch) => Sketch): string {
    const id = featureId('sk');
    const f: SketchFeature = { id, type: 'sketch', name: this.name(base), plane, planeLabel: label, sketch: draw(emptySketch(id, id)), visible: false };
    this.features.push(f);
    return id;
  }
  push(f: Draft, prefix: string, base: string): string {
    const id = featureId(prefix);
    this.features.push({ ...f, id, name: f.name ?? this.name(base) } as unknown as Feature);
    return id;
  }
  extrude(sketchId: string, distance: number, operation: 'new' | 'join' | 'cut', direction: 'normal' | 'reverse' | 'symmetric' = 'normal', base = 'Extrude') {
    return this.push({ type: 'extrude', sketchId, regionKeys: [], distance, direction, operation }, 'ex', base);
  }
}

const XY = ORIGIN_PLANES.XY, XZ = ORIGIN_PLANES.XZ;
const frame = (p: PlaneFrame): PlaneFrame => ({ origin: p.origin, normal: p.normal, xDir: p.xDir });

/** Build the feature list of a template (body templates) — appended to the document. */
export function buildTemplate(doc: PartDoc, id: string, v: Record<string, number>, face?: FaceTarget): Feature[] | null {
  const b = new Builder(doc);
  const op = doc.features.some((f) => f.type !== 'sketch' && !f.suppressed) ? 'new' : 'new';
  const o = { x: 0, y: 0 };
  switch (id) {
    case 'box': {
      const s = b.sketch('Box sketch', frame(XZ), 'XZ', (k) => addRoundedRect(k, o, v.L, v.W, 0));
      b.extrude(s, v.H, op, 'normal', 'Box');
      break;
    }
    case 'cylinder': {
      const s = b.sketch('Cylinder sketch', frame(XZ), 'XZ', (k) => addCircle(k, o, v.D / 2).sketch);
      b.extrude(s, v.H, op, 'normal', 'Cylinder');
      break;
    }
    case 'tube': {
      if (!(v.d < v.D)) return null;
      const s = b.sketch('Tube sketch', frame(XZ), 'XZ', (k) => addCircle(addCircle(k, o, v.D / 2).sketch, o, v.d / 2).sketch);
      b.extrude(s, v.H, op, 'normal', 'Tube');
      break;
    }
    case 'holePlate': {
      const s = b.sketch('Plate sketch', frame(XZ), 'XZ', (k) => addRoundedRect(k, o, v.L, v.W, 0));
      b.extrude(s, v.T, op, 'normal', 'Plate');
      const top: PlaneFrame = { origin: [0, v.T, 0], normal: [0, 1, 0], xDir: [1, 0, 0] };
      const ex = v.L / 2 - v.e, ey = v.W / 2 - v.e;
      const hs = b.sketch('Hole points', top, 'Top face', (k) => {
        let sk = k;
        for (const [x, y] of [[-ex, -ey], [ex, -ey], [ex, ey], [-ex, ey]]) sk = addPointEntity(sk, x, y).sketch;
        return sk;
      });
      b.push({ type: 'hole', holeType: 'simple', standardSize: 'Custom', diameter: v.hd, depth: v.T, isThroughAll: true, direction: 'reverse', plane: top, planeLabel: 'Top face', center: { x: 0, y: 0 }, sketchId: hs }, 'hl', 'Holes');
      break;
    }
    case 'lBracket': {
      const s = b.sketch('L sketch', frame(XY), 'XY', (k) => {
        let sk = k;
        const pts = [[0, 0], [v.a, 0], [v.a, v.t], [v.t, v.t], [v.t, v.b], [0, v.b]];
        const ids: string[] = [];
        for (const [x, y] of pts) { const r = addPoint(sk, x, y); sk = r.sketch; ids.push(r.id); }
        for (let i = 0; i < ids.length; i++) sk = addLine(sk, ids[i], ids[(i + 1) % ids.length]).sketch;
        return sk;
      });
      b.extrude(s, v.w, op, 'symmetric', 'L-bracket');
      if (v.r > 0) b.push({ type: 'fillet', kind: 'fillet', radius: v.r, edges: [{ pts: [[v.t, v.t, -v.w / 2], [v.t, v.t, v.w / 2]] as V3[], closed: false }] }, 'fl', 'Fillet');
      break;
    }
    case 'iBeam': case 'angle': case 'tslot': {
      const size = id === 'iBeam' ? Object.keys(IPE)[Math.round(v.size)] : id === 'angle' ? Object.keys(ANGLES)[Math.round(v.size)] : '';
      const s = b.sketch(id === 'iBeam' ? size : id === 'angle' ? size : '40×40 profile', frame(XY), 'XY',
        (k) => (id === 'iBeam' ? addIBeam(k, o, size) : id === 'angle' ? addAngle(k, o, size) : addTSlot40(k, o)));
      b.extrude(s, v.L, op, 'normal', id === 'iBeam' ? 'Beam' : id === 'angle' ? 'Angle' : 'Profile');
      break;
    }
    case 'keywayShaft': {
      const k = keywayFor(v.d);
      if (!k) return null;
      const s = b.sketch('Shaft sketch', frame(XY), 'XY', (sk) => addCircle(sk, o, v.d / 2).sketch);
      b.extrude(s, v.L, op, 'normal', 'Shaft');
      const kw = b.sketch(`Keyway ${k.b}×${k.h}`, frame(XY), 'XY', (sk) => addKeywaySlot(sk, o, v.d));
      b.extrude(kw, Math.min(v.lk, v.L), 'cut', 'normal', 'Keyway');
      break;
    }
    case 'spurGear': {
      const s = b.sketch(`Gear m${v.m} z${Math.round(v.z)}`, frame(XY), 'XY', (sk) => addGear(sk, o, v.m, Math.round(v.z), 20, 0, v.bore));
      b.extrude(s, v.b, op, 'normal', 'Gear');
      break;
    }
    case 'bearing6205': {
      // ISO 15: d 25, D 52, B 15; balls Ø7.938 on the pitch Ø 38.5 (catalogue), rings to the ball
      const d = 25, D = 52, B = 15, Dw = 7.938, rpw = 38.5 / 2, gap = Dw * 0.42;
      const ring = (r0: number, r1: number) => (sk: Sketch) => addRoundedRect(sk, { x: (r0 + r1) / 2, y: 0 }, r1 - r0, B, 0);
      const inner = b.sketch('Inner ring', frame(XY), 'XY', ring(d / 2, rpw - gap));
      b.push({ type: 'revolve', sketchId: inner, regionKeys: [], axis: 'Y', angle: 360, operation: 'new' }, 'rv', 'Inner ring');
      const outer = b.sketch('Outer ring', frame(XY), 'XY', ring(rpw + gap, D / 2));
      b.push({ type: 'revolve', sketchId: outer, regionKeys: [], axis: 'Y', angle: 360, operation: 'new' }, 'rv', 'Outer ring');
      // one ball: half disc revolved about its own diameter, then patterned around the bearing axis
      let axisId = '';
      const ball = b.sketch('Ball', frame(XY), 'XY', (sk) => {
        let k = sk;
        const a = addPoint(k, rpw, -Dw / 2); k = a.sketch;
        const c2 = addPoint(k, rpw, Dw / 2); k = c2.sketch;
        const cc = addPoint(k, rpw, 0); k = cc.sketch;
        const line = addLine(k, a.id, c2.id); k = line.sketch;
        axisId = line.ids[0] ?? '';
        k = { ...k, entities: [...k.entities, { id: skId('A'), type: 'arc', c: cc.id, p1: a.id, p2: c2.id }] };
        return k;
      });
      const ballFeat = b.push({ type: 'revolve', sketchId: ball, regionKeys: [], axis: axisId, angle: 360, operation: 'new' }, 'rv', 'Ball');
      b.push({ type: 'circularPattern', targetFeatureId: ballFeat, axis: 'Y', count: Math.max(3, Math.round(v.n)), totalAngle: 360 }, 'cp', 'Balls');
      break;
    }
    case 'hexBolt': {
      const size = ['M6', 'M8', 'M10', 'M12', 'M16', 'M20'][Math.round(v.size)] ?? 'M10';
      const [dd, s, kh, pitch] = HEX[size];
      const head = b.sketch(`${size} head`, frame(XZ), 'XZ', (sk) => addPolygon(sk, o, 6, s, true));
      b.extrude(head, kh, op, 'normal', 'Head');
      const shank = b.sketch(`${size} shank`, frame(XZ), 'XZ', (sk) => addCircle(sk, o, dd / 2).sketch);
      b.extrude(shank, v.L, 'join', 'reverse', 'Shank');
      if (v.thread >= 1) {
        const len = Math.min(v.L, 2 * dd + 6);
        b.push({
          type: 'coil', mode: 'helix', radius: dd / 2, pitch, turns: len / pitch, wireDiameter: pitch / 2, taperDeg: 0, leftHand: false,
          plane: { origin: [0, -v.L, 0], normal: [0, 1, 0], xDir: [1, 0, 0] }, planeLabel: 'Bolt end', center: { x: 0, y: 0 }, operation: 'cut', profile: 'iso60',
        }, 'cl', `Thread ${size}`);
      }
      break;
    }
    case 'cornerHoles': case 'pocket': case 'faceSlot': case 'isogrid': {
      if (!face) return null;
      const { x0, y0, x1, y1 } = face.bounds;
      const W = x1 - x0, H = y1 - y0, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const thru = 10000;
      if (id === 'cornerHoles') {
        const e = v.e > 0 ? v.e : Math.max(v.hd, Math.min(W, H) * 0.12);
        const s = b.sketch('Corner holes', face.plane, face.label, (sk) => {
          let k = sk;
          for (const [x, y] of [[x0 + e, y0 + e], [x1 - e, y0 + e], [x1 - e, y1 - e], [x0 + e, y1 - e]]) k = addCircle(k, { x, y }, v.hd / 2).sketch;
          return k;
        });
        b.extrude(s, v.depth > 0 ? v.depth : thru, 'cut', 'reverse', 'Corner holes');
      } else if (id === 'pocket') {
        const w = v.w > 0 ? v.w : W * 0.6, h = v.h > 0 ? v.h : H * 0.6;
        const s = b.sketch('Pocket', face.plane, face.label, (sk) => addRoundedRect(sk, { x: cx, y: cy }, w, h, v.r));
        b.extrude(s, v.depth, 'cut', 'reverse', 'Pocket');
      } else if (id === 'faceSlot') {
        const along = W >= H;
        const L = v.L > 0 ? v.L : Math.max(1, (along ? W : H) * 0.6 - v.W);
        const s = b.sketch('Slot', face.plane, face.label, (sk) => addSlot(sk, { x: cx, y: cy }, L, v.W, along ? 0 : 90));
        b.extrude(s, v.depth > 0 ? v.depth : thru, 'cut', 'reverse', 'Slot');
      } else {
        // equilateral triangle grid; each pocket is a cell shrunk by half a rib
        const a = v.cell, hgt = (a * Math.sqrt(3)) / 2, inset = v.rib / 2 / Math.tan(Math.PI / 6);
        const ix0 = x0 + v.margin, ix1 = x1 - v.margin, iy0 = y0 + v.margin, iy1 = y1 - v.margin;
        const s = b.sketch('Isogrid', face.plane, face.label, (sk) => {
          let k = sk;
          for (let row = 0; iy0 + (row + 1) * hgt <= iy1 + 1e-9; row++) {
            const yb = iy0 + row * hgt, yt = yb + hgt;
            for (let col = -1; ix0 + (col * a) / 2 <= ix1; col++) {
              const xl = ix0 + (col * a) / 2;
              const up = (col + row) % 2 === 0;
              const tri: [number, number][] = up ? [[xl, yb], [xl + a, yb], [xl + a / 2, yt]] : [[xl, yt], [xl + a / 2, yb], [xl + a, yt]];
              if (tri.some(([x, y]) => x < ix0 - 1e-9 || x > ix1 + 1e-9 || y < iy0 - 1e-9 || y > iy1 + 1e-9)) continue;
              // shrink towards the centroid so every pocket keeps a rib of width `rib`
              const gx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3, gy = (tri[0][1] + tri[1][1] + tri[2][1]) / 3;
              const ri = (a * Math.sqrt(3)) / 6; // inradius
              const f = Math.max(0, (ri - v.rib / 2) / ri);
              if (f <= 0.1) continue;
              const ids: string[] = [];
              for (const [x, y] of tri) { const r = addPoint(k, gx + (x - gx) * f, gy + (y - gy) * f); k = r.sketch; ids.push(r.id); }
              for (let i = 0; i < 3; i++) k = addLine(k, ids[i], ids[(i + 1) % 3]).sketch;
            }
          }
          void inset;
          return k;
        });
        b.extrude(s, v.depth, 'cut', 'reverse', 'Isogrid');
      }
      break;
    }
    default:
      return null;
  }
  return b.features;
}
