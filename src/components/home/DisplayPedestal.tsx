'use client';

/**
 * DisplayPedestal — the heavy machined display base AeGiS hovers over on the home page.
 *
 * Drawn as one flat SVG in a fixed oblique projection (no CSS 3-D, no Three.js): every
 * solid is a stack of projected cylinders and boxes, painted back to front. The geometry is
 * computed once at module load, so rendering costs nothing per frame. The only motion (the
 * emitter halo and light column) lives in two HTML layers animated with opacity, which the
 * compositor handles without repainting the SVG. Colours come from the `--pd-*` tokens in
 * HomeStage.module.css, which derive from the theme (and the mascot's own shell tokens).
 *
 * Layout contract: the emitter's top-centre (plan origin at elevation Z_EMIT) sits at
 * EMIT_Y_FRAC of the box height; HomeStage.module.css places that point on the mascot's
 * ground-shadow line.
 */

import React, { useId } from 'react';
import styles from './HomeStage.module.css';

// ─── projection ─────────────────────────────────────────────────────────────
// Plan coordinates (x right, y towards the viewer) and elevation z map to screen as
// (x, y·K − z). K is the foreshortening of the top faces.
const K = 0.3;

const f = (n: number) => (Math.abs(n) < 1e-6 ? '0' : n.toFixed(1));
const pt = (x: number, y: number, z: number) => `${f(x)},${f(y * K - z)}`;
const rad = (deg: number) => (deg * Math.PI) / 180;

// elevations (screen px in viewBox units)
const Z_PLINTH = 18; // plinth wall top
const Z_DECK = 25; // deck (after the chamfer)
const Z_FLOOR = 15; // recessed hex plate
const Z_EMIT = 31; // emitter top — AeGiS hovers over this point

// radii
const R_PLINTH = 196;
const R_DECK = 186;
const R_WELL = 140;
const R_EMIT = 48;

/** Visible front of a (possibly tapered) cylinder wall between two elevations. */
function wall(rb: number, zb: number, rt: number, zt: number) {
  return [
    `M${f(-rt)},${f(-zt)}`,
    `L${f(-rb)},${f(-zb)}`,
    `A${f(rb)},${f(rb * K)} 0 0 0 ${f(rb)},${f(-zb)}`,
    `L${f(rt)},${f(-zt)}`,
    `A${f(rt)},${f(rt * K)} 0 0 1 ${f(-rt)},${f(-zt)}`,
    'Z',
  ].join(' ');
}

/** Flat annulus sector on a horizontal plane, as a sampled polygon. */
function annulusSector(r1: number, r2: number, a0: number, a1: number, z: number) {
  const n = 18;
  const outer: string[] = [];
  const inner: string[] = [];
  for (let i = 0; i <= n; i++) {
    const a = rad(a0 + ((a1 - a0) * i) / n);
    outer.push(pt(Math.cos(a) * r2, Math.sin(a) * r2, z));
    inner.push(pt(Math.cos(a) * r1, Math.sin(a) * r1, z));
  }
  return `M${outer.join(' L')} L${inner.reverse().join(' L')} Z`;
}

type Face = { d: string; tone: 'top' | 'end' | 'side' };

/**
 * A radial box (foot / rib) at plan angle `a`, from radius r0 to r1, half-width s, z0..z1.
 * Returns only the faces that face the viewer, in paint order.
 */
function radialBox(a: number, r0: number, r1: number, s: number, z0: number, z1: number): Face[] {
  const u = [Math.cos(rad(a)), Math.sin(rad(a))];
  const v = [-u[1], u[0]];
  const P = (r: number, w: number) => [u[0] * r + v[0] * w, u[1] * r + v[1] * w];
  const c = { il: P(r0, -s), ir: P(r0, s), or: P(r1, s), ol: P(r1, -s) };
  const quad = (p: number[], q: number[]) =>
    `M${pt(p[0], p[1], z0)} L${pt(q[0], q[1], z0)} L${pt(q[0], q[1], z1)} L${pt(p[0], p[1], z1)} Z`;
  const faces: Face[] = [];
  // vertical faces whose outward normal points towards the viewer (+y)
  if (u[1] > 0.01) faces.push({ d: quad(c.ol, c.or), tone: 'end' });
  if (v[1] > 0.01) faces.push({ d: quad(c.ir, c.or), tone: 'side' });
  if (-v[1] > 0.01) faces.push({ d: quad(c.il, c.ol), tone: 'side' });
  faces.push({
    d: `M${pt(c.il[0], c.il[1], z1)} L${pt(c.ir[0], c.ir[1], z1)} L${pt(c.or[0], c.or[1], z1)} L${pt(c.ol[0], c.ol[1], z1)} Z`,
    tone: 'top',
  });
  return faces;
}

/** Vent slots across the top of a rib: short strokes perpendicular to the radius. */
function ventSlots(a: number, r0: number, r1: number, s: number, z: number, count: number) {
  const u = [Math.cos(rad(a)), Math.sin(rad(a))];
  const v = [-u[1], u[0]];
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    const r = r0 + ((r1 - r0) * (i + 0.5)) / count;
    parts.push(
      `M${pt(u[0] * r - v[0] * s, u[1] * r - v[1] * s, z)} L${pt(u[0] * r + v[0] * s, u[1] * r + v[1] * s, z)}`
    );
  }
  return parts.join(' ');
}

// ─── precomputed geometry ───────────────────────────────────────────────────

const FOOT_ANGLES = [45, 135, 225, 315];
const BACK_FEET = FOOT_ANGLES.filter((a) => Math.sin(rad(a)) < 0);
const FRONT_FEET = FOOT_ANGLES.filter((a) => Math.sin(rad(a)) >= 0);

function footFaces(a: number) {
  return [
    ...radialBox(a, 182, 234, 25, 0, 16), // bracket block
    ...radialBox(a, 190, 226, 13, 16, 23), // raised rib with vents
  ];
}
const FEET = Object.fromEntries(
  FOOT_ANGLES.map((a) => [a, { faces: footFaces(a), vents: ventSlots(a, 194, 224, 9, 23, 4) }])
) as Record<number, { faces: Face[]; vents: string }>;

const WALL_PLINTH = wall(R_PLINTH, 0, R_PLINTH, Z_PLINTH);
const WALL_CHAMFER = wall(R_PLINTH, Z_PLINTH, R_DECK, Z_DECK);
const WALL_EMIT = wall(R_EMIT, Z_FLOOR, R_EMIT, Z_EMIT);

// light-coloured segmented band on the deck, broken at the feet
const BAND = [0, 90, 180, 270].map((c) => annulusSector(150, 172, c - 37, c + 37, Z_DECK)).join(' ');

// engraved graduation on the band's inner edge (instrument dial heritage)
const TICKS = Array.from({ length: 72 }, (_, i) => i * 5)
  .filter((a) => FOOT_ANGLES.every((fa) => Math.abs(((a - fa + 540) % 360) - 180) > 7))
  .map((a) => {
    const c = Math.cos(rad(a));
    const s = Math.sin(rad(a));
    const r1 = a % 30 === 0 ? 162 : 157;
    return `M${pt(c * 151, s * 151, Z_DECK)} L${pt(c * r1, s * r1, Z_DECK)}`;
  })
  .join(' ');

const DECK_BOLTS = Array.from({ length: 12 }, (_, i) => rad(i * 30 + 15)).map((a) => ({
  x: Math.cos(a) * 179,
  y: Math.sin(a) * 179 * K - Z_DECK,
}));
const FLOOR_BOLTS = Array.from({ length: 6 }, (_, i) => rad(i * 60 + 30)).map((a) => ({
  x: Math.cos(a) * 122,
  y: Math.sin(a) * 122 * K - Z_FLOOR,
}));

// emitter cap: a 12-tooth gear ring around a hex lens (plan space, drawn under scale(1,K))
const GEAR = (() => {
  const teeth = 12;
  const pts: string[] = [];
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    const step = (Math.PI * 2) / teeth;
    for (const [da, r] of [
      [0, 32],
      [step * 0.18, 39],
      [step * 0.5, 39],
      [step * 0.68, 32],
    ] as const) {
      pts.push(`${f(Math.cos(a + da) * r)},${f(Math.sin(a + da) * r)}`);
    }
  }
  return `M${pts.join(' L')} Z`;
})();
const HEX = (r: number) =>
  `M${Array.from({ length: 6 }, (_, i) => rad(i * 60 + 30))
    .map((a) => `${f(Math.cos(a) * r)},${f(Math.sin(a) * r)}`)
    .join(' L')} Z`;
const LENS = HEX(17);
const LENS_CORE = HEX(8);

// honeycomb tile (flat-top hexes, side 8)
const HS = 8;
const HH = HS * Math.sqrt(3);
const HONEY = `M0,${f(HH / 2)} L${f(HS / 2)},0 L${f(1.5 * HS)},0 L${f(2 * HS)},${f(HH / 2)} L${f(1.5 * HS)},${f(HH)} L${f(HS / 2)},${f(HH)} Z M${f(2 * HS)},${f(HH / 2)} L${f(3 * HS)},${f(HH / 2)}`;

// The emitter top (y = −Z_EMIT = −31) sits at (−31 + 96) / 180 = 36.11 % of the box height and
// the box is 180 / 504 of its width tall — HomeStage.module.css relies on both numbers.
const VIEWBOX = { x: -252, y: -96, w: 504, h: 180 } as const;

export const DisplayPedestal = React.memo(function DisplayPedestal() {
  const gid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const id = (n: string) => `${gid}-${n}`;
  const url = (n: string) => `url(#${id(n)})`;

  const faceClass = { top: styles.pTop, end: styles.pWallLo, side: styles.pWall } as const;
  const renderFoot = (a: number) => (
    <g key={a}>
      {FEET[a].faces.map((face, i) => (
        <path key={i} d={face.d} className={`${faceClass[face.tone]} ${styles.pEdge}`} />
      ))}
      <path d={FEET[a].vents} className={styles.pVent} />
    </g>
  );

  return (
    <div aria-hidden className={styles.pedestal}>
      <svg viewBox={`${VIEWBOX.x} ${VIEWBOX.y} ${VIEWBOX.w} ${VIEWBOX.h}`} className={styles.layer}>
        <defs>
          <radialGradient id={id('shadow')}>
            <stop offset="0.55" className={styles.sShadow} />
            <stop offset="1" className={styles.sShadow} stopOpacity="0" />
          </radialGradient>
          <radialGradient id={id('floorglow')}>
            <stop offset="0" className={styles.sCyan} stopOpacity="0.16" />
            <stop offset="1" className={styles.sCyan} stopOpacity="0" />
          </radialGradient>
          {/* turned metal: dark at the silhouette, a soft highlight left of centre */}
          <linearGradient id={id('wall')} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" className={styles.sWallLo} />
            <stop offset="0.3" className={styles.sWallHi} />
            <stop offset="0.55" className={styles.sWall} />
            <stop offset="1" className={styles.sWallLo} />
          </linearGradient>
          <linearGradient id={id('chamfer')} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" className={styles.sWall} />
            <stop offset="0.32" className={styles.sBand} />
            <stop offset="1" className={styles.sWall} />
          </linearGradient>
          <radialGradient id={id('deck')} cx="0.42" cy="0.35" r="0.75">
            <stop offset="0" className={styles.sTopHi} />
            <stop offset="1" className={styles.sTop} />
          </radialGradient>
          <radialGradient id={id('lens')}>
            <stop offset="0" className={styles.sCyanCore} />
            <stop offset="0.6" className={styles.sCyan} />
            <stop offset="1" className={styles.sCyan} stopOpacity="0.55" />
          </radialGradient>
          <pattern id={id('honey')} width={3 * HS} height={HH} patternUnits="userSpaceOnUse">
            <path d={HONEY} className={styles.pMesh} />
          </pattern>
          <clipPath id={id('well')}>
            <ellipse cx="0" cy={-Z_DECK} rx={R_WELL} ry={R_WELL * K} />
          </clipPath>
        </defs>

        {/* floor: soft contact shadow and a faint cyan spill */}
        <ellipse cx="0" cy="62" rx="250" ry="34" fill={url('floorglow')} />
        <ellipse cx="0" cy="4" rx="236" ry="58" fill={url('shadow')} />

        {BACK_FEET.map(renderFoot)}

        {/* plinth, chamfer, deck */}
        <path d={WALL_PLINTH} fill={url('wall')} className={styles.pEdge} />
        <path d={WALL_CHAMFER} fill={url('chamfer')} className={styles.pEdge} />

        {FRONT_FEET.map(renderFoot)}

        <ellipse cx="0" cy={-Z_DECK} rx={R_DECK} ry={R_DECK * K} fill={url('deck')} className={styles.pEdge} />
        <path d={BAND} className={`${styles.pBand} ${styles.pEdge}`} />
        <path d={TICKS} className={styles.pTick} />
        {DECK_BOLTS.map((b, i) => (
          <ellipse key={i} cx={f(b.x)} cy={f(b.y)} rx="3.4" ry={f(3.4 * K + 0.4)} className={styles.pHole} />
        ))}

        {/* recessed hex plate: rim → inner wall → floor, clipped by the rim */}
        <ellipse cx="0" cy={-Z_DECK} rx={R_WELL + 3} ry={(R_WELL + 3) * K} className={styles.pLip} />
        <g clipPath={url('well')}>
          <ellipse cx="0" cy={-Z_DECK} rx={R_WELL} ry={R_WELL * K} className={styles.pWallLo} />
          <ellipse cx="0" cy={-Z_FLOOR} rx={R_WELL} ry={R_WELL * K} className={styles.pWell} />
          <g transform={`translate(0 ${-Z_FLOOR}) scale(1 ${K})`}>
            <circle r={R_WELL} fill={url('honey')} />
          </g>
          {FLOOR_BOLTS.map((b, i) => (
            <ellipse key={i} cx={f(b.x)} cy={f(b.y)} rx="3" ry={f(3 * K + 0.4)} className={styles.pHole} />
          ))}
          {/* emitter boss rising from the plate */}
          <path d={WALL_EMIT} fill={url('wall')} className={styles.pEdge} />
        </g>
        <path
          d={`M${-R_WELL},${-Z_DECK} A${R_WELL},${R_WELL * K} 0 0 0 ${R_WELL},${-Z_DECK}`}
          className={styles.pLipHi}
        />

        {/* emitter cap: gear ring, hex lens */}
        <g transform={`translate(0 ${-Z_EMIT}) scale(1 ${K})`}>
          <circle r={R_EMIT} fill={url('deck')} className={styles.pEdge} />
          <path d={GEAR} className={styles.pGear} />
          <circle r="27" className={styles.pWell} />
          <path d={LENS} fill={url('lens')} />
          <path d={LENS_CORE} className={styles.pLensCore} />
        </g>
      </svg>
      <span className={styles.beam} />
      <span className={styles.halo} />
    </div>
  );
});

export default DisplayPedestal;
