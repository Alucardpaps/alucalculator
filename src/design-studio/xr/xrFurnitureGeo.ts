/**
 * Procedural furniture geometry for the VR hub (pure three.js, no React, no DOM).
 * All dimensions in metres. Local frame: origin at the floor centre of the piece, user at +Z,
 * the back of the piece at -Z. Static parts are merged into as few buffers as possible
 * (Meta Quest draw-call / triangle budget).
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Slab thickness of the bench top (including bevels). */
export const BENCH_TOP_T = 0.04;

/** Number of triangles of a geometry (indexed or not). */
export function triangleCount(geo: THREE.BufferGeometry): number {
  const idx = geo.getIndex();
  if (idx) return idx.count / 3;
  const pos = geo.getAttribute('position');
  return pos ? pos.count / 3 : 0;
}

/** Merge parts (all converted to non-indexed so attribute sets match). Inputs are disposed. */
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = parts.map((p) => {
    const f = p.index ? p.toNonIndexed() : p;
    if (f !== p) p.dispose();
    return f;
  });
  const g = mergeGeometries(flat);
  flat.forEach((p) => p.dispose());
  return g ?? new THREE.BufferGeometry();
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, rotY = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotY) g.rotateY(rotY);
  g.translate(x, y, z);
  return g;
}

/** Vertical cylinder standing on `y0`. */
function cyl(rTop: number, rBottom: number, h: number, x: number, y0: number, z: number, seg = 16): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBottom, h, seg);
  g.translate(x, y0 + h / 2, z);
  return g;
}

/** Horizontal ring (torus lying flat). */
function flatTorus(R: number, tube: number, y: number, seg = 48): THREE.BufferGeometry {
  const g = new THREE.TorusGeometry(R, tube, 5, seg);
  g.rotateX(Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}

// ---------------------------------------------------------------- workbench

export interface WorkbenchGeo {
  /** legs, rails, shelf, modesty panel */
  frame: THREE.BufferGeometry;
  /** bevelled top slab, top surface at `height` */
  top: THREE.BufferGeometry;
  /** thin light strip along the front edge of the top */
  accent: THREE.BufferGeometry;
}

export function workbenchGeometry({ width, depth, height }: { width: number; depth: number; height: number }): WorkbenchGeo {
  const legT = 0.05;
  const legH = height - BENCH_TOP_T;
  const lx = width / 2 - 0.05;
  const lz = depth / 2 - 0.05;
  const parts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(box(legT, legH, legT, sx * lx, legH / 2, sz * lz));
      parts.push(cyl(0.022, 0.026, 0.012, sx * lx, 0, sz * lz, 10)); // adjustable foot
    }
  }
  // lower stretcher rails
  const railY = 0.14;
  parts.push(box(2 * lx - legT, 0.04, 0.025, 0, railY, lz)); // front
  parts.push(box(2 * lx - legT, 0.04, 0.025, 0, railY, -lz)); // back
  parts.push(box(0.025, 0.04, 2 * lz - legT, lx, railY, 0)); // right
  parts.push(box(0.025, 0.04, 2 * lz - legT, -lx, railY, 0)); // left
  // lower shelf and under-top apron
  parts.push(box(2 * lx - legT, 0.018, 2 * lz - legT, 0, 0.2, 0));
  parts.push(box(2 * lx - legT, 0.07, 0.02, 0, legH - 0.035, lz)); // front apron
  // back modesty panel
  const panelBottom = 0.24;
  parts.push(box(2 * lx - legT, legH - panelBottom, 0.018, 0, panelBottom + (legH - panelBottom) / 2, -lz + 0.02));
  const frame = merge(parts);

  // bevelled top: rounded-rectangle shape extruded flat
  const bevel = 0.006;
  const sw = width - 2 * bevel;
  const sd = depth - 2 * bevel;
  const r = 0.03;
  const s = new THREE.Shape();
  const x0 = -sw / 2;
  const y0 = -sd / 2;
  s.moveTo(x0 + r, y0);
  s.lineTo(x0 + sw - r, y0);
  s.absarc(x0 + sw - r, y0 + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x0 + sw, y0 + sd - r);
  s.absarc(x0 + sw - r, y0 + sd - r, r, 0, Math.PI / 2, false);
  s.lineTo(x0 + r, y0 + sd);
  s.absarc(x0 + r, y0 + sd - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x0, y0 + r);
  s.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
  const slab = BENCH_TOP_T - 2 * bevel;
  const ex = new THREE.ExtrudeGeometry(s, {
    depth: slab,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: 5,
  });
  ex.rotateX(-Math.PI / 2); // shape y -> -z, extrusion z -> +y; y range [-bevel, slab + bevel]
  ex.translate(0, height - (slab + bevel), 0);
  ex.computeVertexNormals();
  const top = merge([ex]);

  const accent = box(width * 0.9, 0.008, 0.006, 0, height - BENCH_TOP_T / 2, depth / 2 + 0.003);
  return { frame, top, accent };
}

// ---------------------------------------------------------------- console

export interface ConsoleGeo {
  geometry: THREE.BufferGeometry;
  /** Screen plane for a canvas texture: position / Euler X rotation (radians) / size, in the bench frame. */
  screen: { position: [number, number, number]; rotation: [number, number, number]; width: number; height: number };
}

export function consoleGeometry({
  width,
  height = 0.78,
  depth = 0.55,
}: {
  width: number;
  /** bench top height (the console stands on it) */
  height?: number;
  depth?: number;
}): ConsoleGeo {
  const lean = (20 * Math.PI) / 180;
  const cw = Math.min(width * 0.72, 0.7);
  const ch = 0.2;
  const th = 0.03;
  const cz = -depth / 2 + 0.13;
  const baseH = 0.024;
  const parts: THREE.BufferGeometry[] = [];
  parts.push(box(cw * 0.9, baseH, 0.15, 0, height + baseH / 2, cz)); // plinth
  // screen housing leaning back; pivot at its centre
  const cy = height + baseH + (ch / 2) * Math.cos(lean) + 0.004;
  const slab = new THREE.BoxGeometry(cw, ch, th);
  slab.rotateX(-lean);
  slab.translate(0, cy, cz);
  parts.push(slab);
  // knob row on the plinth front
  for (let i = -2; i <= 2; i++) parts.push(cyl(0.011, 0.012, 0.014, i * 0.07, height + baseH, cz + 0.06, 8));
  const geometry = merge(parts);
  // screen plane sits just proud of the front face (face normal = (0, sin lean, cos lean))
  const off = th / 2 + 0.0015;
  const screen = {
    position: [0, cy + Math.sin(lean) * off, cz + Math.cos(lean) * off] as [number, number, number],
    rotation: [-lean, 0, 0] as [number, number, number],
    width: cw - 0.04,
    height: ch - 0.04,
  };
  return { geometry, screen };
}

// ---------------------------------------------------------------- props

/** Drafting-machine arm (two links + head) and a straight ruler lying on the bench top. */
export function draftingPropsGeometry({
  width = 1.3,
  depth = 0.55,
  height = 0.78,
}: { width?: number; depth?: number; height?: number } = {}): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const bx = -width / 2 + 0.13;
  const bz = -depth / 2 + 0.1;
  const link = (len: number, phi: number, x: number, z: number, y: number) => {
    // box long axis is X; rotateY(-phi) turns it towards direction (cos phi, sin phi) in the XZ plane
    parts.push(box(len, 0.014, 0.03, x + (Math.cos(phi) * len) / 2, y, z + (Math.sin(phi) * len) / 2, -phi));
    return [x + Math.cos(phi) * len, z + Math.sin(phi) * len] as const;
  };
  parts.push(cyl(0.035, 0.04, 0.03, bx, height, bz, 20)); // clamp base
  parts.push(cyl(0.012, 0.012, 0.045, bx, height + 0.03, bz, 10)); // post
  const [e1x, e1z] = link(0.28, 0.5, bx, bz, height + 0.06);
  parts.push(cyl(0.02, 0.02, 0.03, e1x, height + 0.052, e1z, 14)); // elbow
  const [e2x, e2z] = link(0.25, -0.2, e1x, e1z, height + 0.07);
  parts.push(cyl(0.028, 0.028, 0.03, e2x, height + 0.055, e2z, 16)); // protractor head
  parts.push(box(0.2, 0.006, 0.018, e2x, height + 0.04, e2z, 0.2)); // scale arm 1
  parts.push(box(0.2, 0.006, 0.018, e2x, height + 0.04, e2z, 0.2 + Math.PI / 2)); // scale arm 2
  // ruler along the front
  parts.push(box(0.55, 0.004, 0.045, 0.25, height + 0.002, 0.12, 0.06));
  return merge(parts);
}

/** Two small round gauges with bezels, tilted towards the user. */
export function gaugePropsGeometry({
  width = 0.9,
  depth = 0.55,
  height = 0.78,
}: { width?: number; depth?: number; height?: number } = {}): THREE.BufferGeometry {
  void depth;
  const parts: THREE.BufferGeometry[] = [];
  const tilt = 0.9; // rad, face turned up/towards the user
  for (const sx of [-1, 1]) {
    const x = sx * width * 0.3;
    const z = 0.1;
    parts.push(cyl(0.03, 0.04, 0.03, x, height, z, 14)); // stand
    const body = new THREE.CylinderGeometry(0.05, 0.05, 0.035, 24);
    const bezel = new THREE.TorusGeometry(0.05, 0.007, 6, 28);
    bezel.rotateX(Math.PI / 2);
    bezel.translate(0, 0.0175, 0);
    const gauge = merge([body, bezel]);
    gauge.rotateX(tilt);
    gauge.translate(x, height + 0.03 + 0.045, z);
    parts.push(gauge);
  }
  return merge(parts);
}

// ---------------------------------------------------------------- pedestal

export interface PedestalGeo {
  body: THREE.BufferGeometry;
  lightRing: THREE.BufferGeometry;
}

/**
 * Round projector pedestal: stepped base, tapered fluted column, top lip at `height`.
 * The emitter disc / rim of the holo-table sit within 0.9 * radius.
 */
export function pedestalGeometry({ radius, height }: { radius: number; height: number }): PedestalGeo {
  const stepH = 0.035;
  const step2H = 0.03;
  const lipH = 0.05;
  const colBottom = stepH + step2H;
  const colH = height - lipH - colBottom;
  const parts: THREE.BufferGeometry[] = [];
  parts.push(cyl(radius * 0.97, radius, stepH, 0, 0, 0, 48));
  parts.push(cyl(radius * 0.92, radius * 0.95, step2H, 0, stepH, 0, 48));

  // tapered column with vertical flutes (radial displacement of the side wall)
  const col = new THREE.CylinderGeometry(radius * 0.8, radius * 0.88, colH, 96, 1, true);
  const pos = col.getAttribute('position');
  const flutes = 24;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const a = Math.atan2(z, x);
    const f = 1 - 0.045 * (0.5 - 0.5 * Math.cos(flutes * a));
    pos.setX(i, x * f);
    pos.setZ(i, z * f);
  }
  col.translate(0, colBottom + colH / 2, 0);
  col.computeVertexNormals();
  parts.push(col);

  // top lip (slightly flared) and a closing underside collar
  parts.push(cyl(radius * 0.9, radius * 0.84, lipH, 0, height - lipH, 0, 48));
  const body = merge(parts);

  const lightRing = merge([
    flatTorus(radius * 0.91, 0.006, colBottom + 0.004),
    flatTorus(radius * 0.815, 0.007, height - lipH - 0.002),
  ]);
  return { body, lightRing };
}
