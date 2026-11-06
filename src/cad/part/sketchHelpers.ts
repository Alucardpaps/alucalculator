/**
 * Sketch helpers: catalogue profiles drawn as ordinary, editable sketch entities (lines and
 * arcs sharing points) with their main driving dimensions, so a catalogue block can be
 * rebuilt by hand in Part Studio.
 *
 * Methodology:
 *  - Involute spur gear outline: ISO 53 basic rack (α = 20°, ha = m, hf = 1.25 m) and
 *    ISO 21771 tooth geometry (involute inv α = tan α − α, tooth thickness s = m(π/2 + 2x tan α))
 *    — Normative Tier; root fillet drawn as the root circle (no trochoid).
 *  - IPE sections: EN 10365:2017 dimensions (h, b, tw, tf, r) — Normative Tier.
 *  - Equal angles: EN 10056-1:2017 (a, t, r1 root, r2 = r1/2 toe) — Normative Tier.
 *  - Parallel keys / keyways: DIN 6885-1:1968 (b × h, shaft depth t1 per shaft Ø) — Normative Tier.
 *  - 40 × 40 slot-8 aluminium profile: simplified outline after manufacturer catalogues
 *    (slot opening 8.2 mm, centre bore Ø6.8) — Heuristic Tier.
 * Regression-tested in src/tests/part-templates.test.ts (areas against the tables).
 */
import { addPoint, addLine, addCircle, skId, type Sketch, type SkConstraint } from './sketch';

type Pt = { x: number; y: number };

/** closed outline of points and (optional) arcs: each item is a point, or an arc to the next point */
type Seg = { p: Pt; arcCentre?: Pt };

/** Add a closed outline (lines, and CCW arcs where `arcCentre` is set on the start point). */
function addOutline(s: Sketch, segs: Seg[]): { sketch: Sketch; lineIds: string[]; pointIds: string[] } {
  let sk = s;
  const ids: string[] = [];
  for (const g of segs) { const r = addPoint(sk, g.p.x, g.p.y); sk = r.sketch; ids.push(r.id); }
  const lineIds: string[] = [];
  const entities = [...sk.entities];
  const points = { ...sk.points };
  for (let i = 0; i < segs.length; i++) {
    const a = ids[i], b = ids[(i + 1) % ids.length];
    const c = segs[i].arcCentre;
    if (c) {
      const cid = skId('pc');
      points[cid] = { id: cid, x: c.x, y: c.y };
      entities.push({ id: skId('A'), type: 'arc', c: cid, p1: a, p2: b });
    } else {
      const id = skId('L');
      entities.push({ id, type: 'line', p1: a, p2: b });
      lineIds.push(id);
    }
  }
  return { sketch: { ...sk, points, entities }, lineIds, pointIds: ids };
}

const withDims = (s: Sketch, dims: SkConstraint[]): Sketch => ({ ...s, constraints: [...s.constraints, ...dims] });

// ───────────────────────────── basic shapes ─────────────────────────────

/** Regular polygon: `size` = across flats when `acrossFlats`, else circumscribed Ø. */
export function addPolygon(s: Sketch, c: Pt, n: number, size: number, acrossFlats = true, rotDeg = 0): Sketch {
  const N = Math.max(3, Math.round(n));
  const R = acrossFlats ? size / 2 / Math.cos(Math.PI / N) : size / 2;
  const a0 = (rotDeg * Math.PI) / 180 + (acrossFlats ? Math.PI / N : 0);
  const segs = Array.from({ length: N }, (_, i) => ({ p: { x: c.x + R * Math.cos(a0 + (2 * Math.PI * i) / N), y: c.y + R * Math.sin(a0 + (2 * Math.PI * i) / N) } }));
  const r = addOutline(s, segs);
  // all sides equal, one side dimensioned
  const side = 2 * R * Math.sin(Math.PI / N);
  return withDims(r.sketch, [
    { id: skId('D'), type: 'length', line: r.lineIds[0], value: side },
    ...r.lineIds.slice(1).map((l) => ({ id: skId('E'), type: 'equal' as const, a: r.lineIds[0], b: l })),
  ]);
}

/** Straight slot: centre-to-centre length L, width W, at angle. */
export function addSlot(s: Sketch, c: Pt, L: number, W: number, angleDeg = 0): Sketch {
  const a = (angleDeg * Math.PI) / 180;
  const u = { x: Math.cos(a), y: Math.sin(a) }, n = { x: -u.y, y: u.x }, r = W / 2;
  const c1 = { x: c.x - (u.x * L) / 2, y: c.y - (u.y * L) / 2 }, c2 = { x: c.x + (u.x * L) / 2, y: c.y + (u.y * L) / 2 };
  const P = (o: Pt, k: number) => ({ x: o.x + n.x * r * k, y: o.y + n.y * r * k });
  const o = addOutline(s, [
    { p: P(c1, -1) }, { p: P(c2, -1), arcCentre: c2 }, { p: P(c2, 1) }, { p: P(c1, 1), arcCentre: c1 },
  ]);
  return withDims(o.sketch, [{ id: skId('D'), type: 'length', line: o.lineIds[0], value: L }]);
}

/** Rectangle w × h with corner radius r, centred on c. */
export function addRoundedRect(s: Sketch, c: Pt, w: number, h: number, r: number): Sketch {
  const rr = Math.max(0, Math.min(r, w / 2 - 1e-6, h / 2 - 1e-6));
  const x0 = c.x - w / 2, x1 = c.x + w / 2, y0 = c.y - h / 2, y1 = c.y + h / 2;
  if (rr <= 1e-9) {
    const o = addOutline(s, [{ p: { x: x0, y: y0 } }, { p: { x: x1, y: y0 } }, { p: { x: x1, y: y1 } }, { p: { x: x0, y: y1 } }]);
    return withDims(o.sketch, [
      { id: skId('H'), type: 'horizontal', line: o.lineIds[0] }, { id: skId('V'), type: 'vertical', line: o.lineIds[1] },
      { id: skId('H'), type: 'horizontal', line: o.lineIds[2] }, { id: skId('V'), type: 'vertical', line: o.lineIds[3] },
      { id: skId('D'), type: 'length', line: o.lineIds[0], value: w }, { id: skId('D'), type: 'length', line: o.lineIds[1], value: h },
    ]);
  }
  const o = addOutline(s, [
    { p: { x: x0 + rr, y: y0 } }, { p: { x: x1 - rr, y: y0 }, arcCentre: { x: x1 - rr, y: y0 + rr } },
    { p: { x: x1, y: y0 + rr } }, { p: { x: x1, y: y1 - rr }, arcCentre: { x: x1 - rr, y: y1 - rr } },
    { p: { x: x1 - rr, y: y1 } }, { p: { x: x0 + rr, y: y1 }, arcCentre: { x: x0 + rr, y: y1 - rr } },
    { p: { x: x0, y: y1 - rr } }, { p: { x: x0, y: y0 + rr }, arcCentre: { x: x0 + rr, y: y0 + rr } },
  ]);
  return o.sketch;
}

// ───────────────────────────── involute gear ─────────────────────────────

export interface GearGeom { rp: number; rb: number; ra: number; rf: number; pts: Pt[] }

/** Full outline of an external involute spur gear (module m, z teeth, pressure angle α, profile shift x). */
export function involuteGear(m: number, z: number, alphaDeg = 20, x = 0, flankPts = 10): GearGeom {
  const al = (alphaDeg * Math.PI) / 180;
  const inv = (a: number) => Math.tan(a) - a;
  const rp = (m * z) / 2, rb = rp * Math.cos(al), ra = rp + m * (1 + x), rf = rp - m * (1.25 - x);
  // half tooth angle at the pitch circle, then along the involute: φ(r) = ψ + inv α − inv α_r
  const psi = (m * (Math.PI / 2 + 2 * x * Math.tan(al))) / (2 * rp);
  const half = (r: number) => psi + inv(al) - inv(Math.acos(Math.min(1, rb / Math.max(r, rb))));
  const r0 = Math.max(rb, rf);
  const flank: { r: number; a: number }[] = [];
  for (let i = 0; i <= flankPts; i++) { const r = r0 + ((ra - r0) * i) / flankPts; flank.push({ r, a: half(r) }); }
  const pts: Pt[] = [];
  const P = (r: number, t: number) => ({ x: r * Math.cos(t), y: r * Math.sin(t) });
  const pitchAng = (2 * Math.PI) / z;
  for (let k = 0; k < z; k++) {
    const c = k * pitchAng;
    // root (rf) → radial line to the base circle when rb > rf → flank → tip → other flank → root
    if (rf < r0) pts.push(P(rf, c - flank[0].a));
    for (const f of flank) pts.push(P(f.r, c - f.a));
    for (const f of [...flank].reverse()) pts.push(P(f.r, c + f.a));
    if (rf < r0) pts.push(P(rf, c + flank[0].a));
    // root land: a few points on the root circle up to the next tooth
    const a1 = c + flank[0].a, a2 = c + pitchAng - flank[0].a;
    for (let j = 1; j < 4; j++) pts.push(P(rf, a1 + ((a2 - a1) * j) / 4));
  }
  return { rp, rb, ra, rf, pts };
}

export function addGear(s: Sketch, c: Pt, m: number, z: number, alphaDeg = 20, x = 0, boreD = 0): Sketch {
  const g = involuteGear(m, z, alphaDeg, x);
  let sk = addOutline(s, g.pts.map((p) => ({ p: { x: c.x + p.x, y: c.y + p.y } }))).sketch;
  if (boreD > 0) sk = addCircle(sk, c, boreD / 2).sketch;
  return sk;
}

// ───────────────────────────── standard sections ─────────────────────────────

/** EN 10365 IPE: h, b, tw, tf, r (mm). */
export const IPE: Record<string, [number, number, number, number, number]> = {
  'IPE 80': [80, 46, 3.8, 5.2, 5], 'IPE 100': [100, 55, 4.1, 5.7, 7], 'IPE 120': [120, 64, 4.4, 6.3, 7],
  'IPE 140': [140, 73, 4.7, 6.9, 7], 'IPE 160': [160, 82, 5.0, 7.4, 9], 'IPE 180': [180, 91, 5.3, 8.0, 9],
  'IPE 200': [200, 100, 5.6, 8.5, 12], 'IPE 220': [220, 110, 5.9, 9.2, 12], 'IPE 240': [240, 120, 6.2, 9.8, 15],
  'IPE 270': [270, 135, 6.6, 10.2, 15], 'IPE 300': [300, 150, 7.1, 10.7, 15],
};

/** I section centred on c with root fillets (CCW outline). */
export function addIBeam(s: Sketch, c: Pt, size: string): Sketch {
  const [h, b, tw, tf, r] = IPE[size] ?? IPE['IPE 200'];
  const X = (x: number) => c.x + x, Y = (y: number) => c.y + y;
  const hb = b / 2, hw = tw / 2, hh = h / 2;
  const p = (x: number, y: number, arc?: Pt): Seg => ({ p: { x: X(x), y: Y(y) }, arcCentre: arc ? { x: X(arc.x), y: Y(arc.y) } : undefined });
  // concave web-flange fillets are arcs whose centres sit in the open space (CW from the outline's view)
  // → traverse them as CCW arcs by listing the arc from its later point; simplest: polyline the fillet
  const fil = (cx: number, cy: number, a0: number, a1: number): Seg[] => Array.from({ length: 7 }, (_, i) => {
    const t = a0 + ((a1 - a0) * i) / 6;
    return p(cx + r * Math.cos(t), cy + r * Math.sin(t));
  });
  const yIn = hh - tf; // inner face of the flanges
  const segs: Seg[] = [
    p(-hb, -hh), p(hb, -hh), p(hb, -yIn),
    ...fil(hw + r, -yIn + r, -Math.PI / 2, -Math.PI),
    ...fil(hw + r, yIn - r, Math.PI, Math.PI / 2),
    p(hb, yIn), p(hb, hh), p(-hb, hh), p(-hb, yIn),
    ...fil(-hw - r, yIn - r, Math.PI / 2, 0),
    ...fil(-hw - r, -yIn + r, 0, -Math.PI / 2),
    p(-hb, -yIn),
  ];
  return addOutline(s, segs).sketch;
}

/** EN 10056-1 equal angles: a, t, r1 (root); toe radius r2 = r1 / 2. */
export const ANGLES: Record<string, [number, number, number]> = {
  'L 40×4': [40, 4, 6], 'L 50×5': [50, 5, 7], 'L 60×6': [60, 6, 8], 'L 80×8': [80, 8, 10], 'L 100×10': [100, 10, 12],
};

/** Equal angle with its heel at c, legs along +x and +y. */
export function addAngle(s: Sketch, c: Pt, size: string): Sketch {
  const [a, t, r1] = ANGLES[size] ?? ANGLES['L 50×5'];
  const r2 = r1 / 2;
  const P = (x: number, y: number): Seg => ({ p: { x: c.x + x, y: c.y + y } });
  const arcPts = (cx: number, cy: number, r: number, a0: number, a1: number): Seg[] => Array.from({ length: 6 }, (_, i) => {
    const q = a0 + ((a1 - a0) * i) / 5;
    return P(cx + r * Math.cos(q), cy + r * Math.sin(q));
  });
  const segs: Seg[] = [
    P(0, 0), P(a, 0),
    ...arcPts(a - r2, t - r2, r2, 0, Math.PI / 2), // toe of the horizontal leg
    ...arcPts(t + r1, t + r1, r1, -Math.PI / 2, -Math.PI), // root fillet
    ...arcPts(t - r2, a - r2, r2, 0, Math.PI / 2), // toe of the vertical leg
    P(0, a),
  ];
  return addOutline(s, segs).sketch;
}

/** 40 × 40 slot-8 aluminium profile (simplified) with a Ø6.8 centre bore. */
export function addTSlot40(s: Sketch, c: Pt): Sketch {
  const H = 20, open = 8.2 / 2, wall = 2.2, cham = 16 / 2, depth = 7.5, core = 7;
  // one side (on +y): corner → opening → down the neck → out to the chamber → chamber bottom → back
  const side: Pt[] = [
    { x: H, y: H }, { x: open, y: H }, { x: open, y: H - wall }, { x: cham, y: H - wall }, { x: core, y: H - depth },
    { x: -core, y: H - depth }, { x: -cham, y: H - wall }, { x: -open, y: H - wall }, { x: -open, y: H },
  ];
  const rot = (p: Pt, k: number) => {
    const a = (k * Math.PI) / 2;
    return { x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) };
  };
  const pts: Pt[] = [];
  for (let k = 0; k < 4; k++) for (const p of side) pts.push(rot(p, k));
  let sk = addOutline(s, pts.map((p) => ({ p: { x: c.x + p.x, y: c.y + p.y } }))).sketch;
  sk = addCircle(sk, c, 6.8 / 2).sketch;
  return sk;
}

// ───────────────────────────── DIN 6885 keyway ─────────────────────────────

/** DIN 6885-1 rows: shaft Ø over…up to, key b × h, shaft keyway depth t1. */
export const DIN6885: [number, number, number, number, number][] = [
  [6, 8, 2, 2, 1.2], [8, 10, 3, 3, 1.8], [10, 12, 4, 4, 2.5], [12, 17, 5, 5, 3.0], [17, 22, 6, 6, 3.5],
  [22, 30, 8, 7, 4.0], [30, 38, 10, 8, 5.0], [38, 44, 12, 8, 5.0], [44, 50, 14, 9, 5.5], [50, 58, 16, 10, 6.0],
  [58, 65, 18, 11, 7.0], [65, 75, 20, 12, 7.5], [75, 85, 22, 14, 9.0],
];

export function keywayFor(d: number): { b: number; h: number; t1: number } | null {
  const row = DIN6885.find(([lo, hi]) => d > lo && d <= hi);
  return row ? { b: row[2], h: row[3], t1: row[4] } : null;
}

/** Keyway cut profile on a shaft end: width b, from t1 below the surface to 1 mm past it. */
export function addKeywaySlot(s: Sketch, c: Pt, d: number): Sketch {
  const k = keywayFor(d);
  if (!k) return s;
  const y0 = d / 2 - k.t1, y1 = d / 2 + 1;
  return addRoundedRect(s, { x: c.x, y: c.y + (y0 + y1) / 2 }, k.b, y1 - y0, 0);
}
