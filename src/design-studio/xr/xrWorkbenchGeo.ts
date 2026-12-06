/**
 * The VR 3D-studio work table ("workbench"): a machined steel surface plate on a powder-coated
 * frame, with an aluminium edge band, an engraved grid and mm rulers, a datum corner and a
 * turntable the model stands on. Pure three.js + data (no React, no DOM): dimensions, geometry,
 * texture-atlas UVs, the tabletop framing options and the tool-rail actions, so all of it is unit
 * tested (src/tests/xrWorkbench.test.ts).
 *
 * Local frame: origin on the floor under the table centre (roomLayout().holo x/z), user at +Z.
 * Budget: the whole static table is ONE merged mesh with ONE material (a canvas atlas: top face
 * mapped to the engraved plate, every other face to a flat swatch; the under-light strip glows via
 * an emissive swatch), the turntable is one more mesh.
 *
 * Methodology (AGENTS.md §6.1): Heuristic Tier — layout geometry and rigid scaling only, no
 * engineering formula; verified by src/tests/xrWorkbench.test.ts and src/tests/xrFraming.test.ts.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SceneBounds, TabletopOptions } from './xrMath';
import { actionWheelItems, type ActionItem } from './xrActions';
import { useXrUiStore } from './xrUiStore';

/** Work-table dimensions (m). The top surface height comes from the room layout (holo.height). */
export const WORKBENCH = {
  /** Overall top incl. the edge band, X (left–right as seen by the user). */
  width: 1.1,
  /** Overall top incl. the edge band, Z (front–back). */
  depth: 0.86,
  /** Aluminium edge band width around the steel plate. */
  band: 0.02,
  /** The band stands this much proud of the plate (a lip that frames the surface). */
  bandLip: 0.002,
  /** Steel plate thickness. */
  plateT: 0.03,
  /** Edge band height (down from the lip). */
  bandH: 0.05,
  /** Turntable radius and the height of its face above the table top. */
  turntableR: 0.36,
  turntableRise: 0.012,
  turntableT: 0.016,
  /** Model placement on the turntable: XZ circumscribed radius and height limits, and the largest enlargement. */
  fitRadiusM: 0.34,
  maxHeightM: 0.6,
  maxEnlarge: 4,
} as const;

/** Height of the turntable face (where the model's lowest point rests) above the floor. */
export function turntableTopY(tableHeight: number): number {
  return tableHeight + WORKBENCH.turntableRise;
}

/**
 * Tabletop framing on the work table: centred over the turntable, lowest point on its face, the
 * footprint inside the turntable (so it never overhangs the table, whatever the turn), at most
 * maxHeightM tall; small models are enlarged up to maxEnlarge × so they read at arm's length.
 */
export function workbenchFraming(holo: { x: number; z: number; height: number }, zoom = 1): TabletopOptions {
  return {
    heightM: turntableTopY(holo.height),
    distanceM: -holo.z,
    centerXM: holo.x,
    sizeM: 2 * WORKBENCH.fitRadiusM,
    fitRadiusM: WORKBENCH.fitRadiusM,
    maxHeightM: WORKBENCH.maxHeightM,
    maxEnlarge: WORKBENCH.maxEnlarge,
    zoom,
  };
}

// ---------------------------------------------------------------- texture atlas

/** Atlas canvas size (px). The top face uses the upper part, the swatches a strip at the bottom. */
export const ATLAS_PX = 2048;
/** Height of the plate region (px): the plate keeps its aspect ratio at ATLAS_PX px across. */
export const ATLAS_TOP_PX = Math.round((ATLAS_PX * WORKBENCH.depth) / WORKBENCH.width);
export const SWATCH_Y0 = 1664;
export const SWATCH_W = 256;

/** Flat colour swatches in the atlas strip (index = column). */
export const SWATCH = {
  frame: 0,
  edge: 1,
  light: 2,
  anodised: 3,
  rubber: 4,
  plateSide: 5,
} as const;
export type Swatch = (typeof SWATCH)[keyof typeof SWATCH];

/** Swatch colours (graphite theme family; design-system exception for 3D materials). */
export const SWATCH_COLOR: Record<Swatch, string> = {
  0: '#2b3038',
  1: '#868d95',
  2: '#e6ebf0',
  3: '#16191d',
  4: '#0e1012',
  5: '#4d535a',
};

/** UV of a swatch centre (CanvasTexture flipY: v = 1 − canvasY / size). */
export function swatchUv(s: Swatch): [number, number] {
  return [(s * SWATCH_W + SWATCH_W / 2) / ATLAS_PX, 1 - (SWATCH_Y0 + (ATLAS_PX - SWATCH_Y0) / 2) / ATLAS_PX];
}

/** UV of a point on the table top (local x, z) in the plate region of the atlas. */
export function topUv(x: number, z: number): [number, number] {
  const u = (x + WORKBENCH.width / 2) / WORKBENCH.width;
  const v = 1 - ((z + WORKBENCH.depth / 2) / WORKBENCH.depth) * (ATLAS_TOP_PX / ATLAS_PX);
  return [u, v];
}

/** Table-top metres → atlas pixels (for drawing the engraving at true positions). */
export const ATLAS_PX_PER_M = ATLAS_PX / WORKBENCH.width;

// ---------------------------------------------------------------- geometry

/** Number of triangles of a geometry (indexed or not). */
export function triangleCount(geo: THREE.BufferGeometry): number {
  const idx = geo.getIndex();
  if (idx) return idx.count / 3;
  const pos = geo.getAttribute('position');
  return pos ? pos.count / 3 : 0;
}

/** Non-indexed copy with every UV set to a swatch, or (top) the up-facing faces mapped onto the plate. Input disposed. */
function paint(g: THREE.BufferGeometry, swatch: Swatch, mapTop = false): THREE.BufferGeometry {
  const f = g.index ? g.toNonIndexed() : g;
  if (f !== g) g.dispose();
  const pos = f.getAttribute('position');
  const nor = f.getAttribute('normal');
  const uv = new Float32Array(pos.count * 2);
  const [su, sv] = swatchUv(swatch);
  for (let i = 0; i < pos.count; i++) {
    const up = mapTop && nor && nor.getY(i) > 0.5;
    const [u, v] = up ? topUv(pos.getX(i), pos.getZ(i)) : [su, sv];
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }
  f.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return f;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, z);
}

function cyl(r: number, h: number, x: number, y0: number, z: number, seg = 12): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(r, r, h, seg).translate(x, y0 + h / 2, z);
}

function mergeAll(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts) ?? new THREE.BufferGeometry();
  parts.forEach((p) => p.dispose());
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/**
 * The static work table, one merged geometry (position / normal / uv): steel plate with its top
 * surface at `height`, aluminium edge band, recessed under-light strip, apron, four legs with
 * levelling feet, a lower shelf and the black-anodised datum fence in the back-left corner.
 */
export function workTableGeometry(height: number): THREE.BufferGeometry {
  const { width: W, depth: D, band: b, bandLip, plateT, bandH } = WORKBENCH;
  const parts: THREE.BufferGeometry[] = [];
  // steel plate (inside the band); its top face carries the engraved grid / rulers
  parts.push(paint(box(W - 2 * b, plateT, D - 2 * b, 0, height - plateT / 2, 0), SWATCH.plateSide, true));
  // aluminium edge band: front / back full width, sides between them
  const by = height + bandLip - bandH / 2;
  parts.push(paint(box(W, bandH, b, 0, by, D / 2 - b / 2), SWATCH.edge));
  parts.push(paint(box(W, bandH, b, 0, by, -D / 2 + b / 2), SWATCH.edge));
  parts.push(paint(box(b, bandH, D - 2 * b, W / 2 - b / 2, by, 0), SWATCH.edge));
  parts.push(paint(box(b, bandH, D - 2 * b, -W / 2 + b / 2, by, 0), SWATCH.edge));
  // under-light: a strip tucked under the band on the front and both sides, lighting the apron
  const ly = height + bandLip - bandH - 0.004;
  parts.push(paint(box(W - 0.1, 0.006, 0.012, 0, ly, D / 2 - b - 0.012), SWATCH.light));
  parts.push(paint(box(0.012, 0.006, D - 0.14, W / 2 - b - 0.012, ly, 0), SWATCH.light));
  parts.push(paint(box(0.012, 0.006, D - 0.14, -W / 2 + b + 0.012, ly, 0), SWATCH.light));
  // apron (set back from the band so the light strip reads as a shadow gap)
  const apH = 0.08;
  const ay = height - plateT - apH / 2;
  const ax = W / 2 - 0.07;
  const az = D / 2 - 0.07;
  parts.push(paint(box(2 * ax, apH, 0.02, 0, ay, az), SWATCH.frame));
  parts.push(paint(box(2 * ax, apH, 0.02, 0, ay, -az), SWATCH.frame));
  parts.push(paint(box(0.02, apH, 2 * az, ax, ay, 0), SWATCH.frame));
  parts.push(paint(box(0.02, apH, 2 * az, -ax, ay, 0), SWATCH.frame));
  // legs, levelling feet
  const leg = 0.05;
  const footH = 0.02;
  const legTop = height - plateT;
  const lx = ax - leg / 2;
  const lz = az - leg / 2;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(paint(box(leg, legTop - footH, leg, sx * lx, footH + (legTop - footH) / 2, sz * lz), SWATCH.frame));
      parts.push(paint(cyl(0.024, footH, sx * lx, 0, sz * lz), SWATCH.rubber));
    }
  }
  // lower shelf and its side rails
  parts.push(paint(box(2 * lx, 0.018, 2 * lz, 0, 0.16, 0), SWATCH.frame));
  parts.push(paint(box(2 * lx, 0.035, 0.02, 0, 0.16, lz), SWATCH.frame));
  parts.push(paint(box(2 * lx, 0.035, 0.02, 0, 0.16, -lz), SWATCH.frame));
  // datum fence: an L of black-anodised bars in the back-left corner (datum A / B edges)
  const fenceH = 0.022;
  const fy = height + fenceH / 2;
  const x0 = -W / 2 + b;
  const z0 = -D / 2 + b;
  parts.push(paint(box(0.26, fenceH, 0.016, x0 + 0.13, fy, z0 + 0.008), SWATCH.anodised));
  parts.push(paint(box(0.016, fenceH, 0.2, x0 + 0.008, fy, z0 + 0.1), SWATCH.anodised));
  return mergeAll(parts);
}

/**
 * Turntable disc: its face at `turntableRise` above y = 0 (the group sits at the table top), the
 * top cap mapped onto the whole turntable texture (radial UVs), the rim onto its plain corner.
 */
export function turntableGeometry(): THREE.BufferGeometry {
  const { turntableR: R, turntableT: T, turntableRise: rise } = WORKBENCH;
  const g = new THREE.CylinderGeometry(R, R, T, 96, 1, false);
  g.translate(0, rise - T / 2, 0);
  const f = g.toNonIndexed();
  g.dispose();
  const nor = f.getAttribute('normal');
  const uv = f.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    // cylinder caps already carry radial UVs (0.5 ± 0.5 cos / sin); the rim samples a plain corner
    if (Math.abs(nor.getY(i)) < 0.5) uv.setXY(i, 0.015, 0.985);
  }
  uv.needsUpdate = true;
  f.computeBoundingBox();
  return f;
}

// ---------------------------------------------------------------- tool rail

/** Tool-rail console on the front edge, right of centre (table-local, metres / radians). */
export const RAIL = {
  x: 0.27,
  /** Distance in front of the table's front face (the panel overhangs the edge band). */
  zOut: 0.075,
  /** Centre height above the table top. */
  y: 0.075,
  /** Lean back from vertical, so the face points up at a standing user. */
  tilt: 0.9,
  widthM: 0.46,
  rowHeightM: 0.032,
} as const;

/** Housing (a slanted box behind the panel) for a panel of the given height, in table-local metres. */
export function railHousingGeometry(panelHeightM: number, tableHeight: number): THREE.BufferGeometry {
  const t = 0.022;
  const w = RAIL.widthM + 0.02;
  const h = panelHeightM + 0.02;
  const g = new THREE.BoxGeometry(w, h, t);
  g.translate(0, 0, -t / 2 - 0.002);
  g.rotateX(-RAIL.tilt);
  g.translate(RAIL.x, tableHeight + RAIL.y, WORKBENCH.depth / 2 + RAIL.zOut);
  // support arm from the band into the housing back
  const arm = new THREE.BoxGeometry(0.12, 0.018, RAIL.zOut + 0.03).translate(RAIL.x, tableHeight + 0.018, WORKBENCH.depth / 2 + (RAIL.zOut - 0.03) / 2);
  const out = mergeGeometries([g.toNonIndexed(), arm.toNonIndexed()]) ?? new THREE.BufferGeometry();
  g.dispose();
  arm.dispose();
  return out;
}

/** Turn of the turntable, 0…359°. */
export function yawDeg(yaw: number): number {
  const d = Math.round(((((-yaw * 180) / Math.PI) % 360) + 360) % 360);
  return d === 360 ? 0 : d;
}

export const ZOOM_STEP = 1.25;
/** Same range as the two-hand pinch (xrStations twoHandZoom). */
export const ZOOM_MIN = 0.2;
export const ZOOM_MAX = 2.5;

export function stepZoom(zoom: number, dir: 1 | -1): number {
  const z = dir > 0 ? zoom * ZOOM_STEP : zoom / ZOOM_STEP;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 1000) / 1000));
}

export interface RailCtx {
  tool: ReturnType<typeof useXrUiStore.getState>['tool'];
  section: ReturnType<typeof useXrUiStore.getState>['section'];
  explode: number;
  grabTarget: 'assembly' | 'part';
  zoom: number;
  selectedId: string | null;
}

/**
 * The tool rail's keys: the most-used model actions, taken from the main-hand action wheel
 * (xrActions) so both run the very same code, plus part editor, zoom and reset view.
 */
export function workbenchRailItems(ctx: RailCtx): ActionItem[] {
  const ui = useXrUiStore.getState;
  const noop = () => {};
  const wheel = actionWheelItems({
    drafting: false,
    tool: ctx.tool,
    section: ctx.section,
    explode: ctx.explode,
    settingsOpen: false,
    grabTarget: ctx.grabTarget,
    canUndo: false,
    canRedo: false,
    draw: noop,
    undo: noop,
    redo: noop,
  });
  const pick = (id: string) => wheel.find((w) => w.id === id)!;
  return [
    pick('grab-target'),
    pick('explode'),
    pick('section'),
    pick('measure'),
    {
      id: 'part-editor',
      icon: 'tools',
      labelKey: 'Part editor',
      disabled: !ctx.selectedId,
      run: () => {
        if (ctx.selectedId) ui().setPartStudioPart(ctx.selectedId);
      },
    },
    { id: 'zoom-out', icon: 'minus', labelKey: 'Zoom out', disabled: ctx.zoom <= ZOOM_MIN, run: () => ui().setTableZoom(stepZoom(ui().tableZoom, -1)) },
    { id: 'zoom-in', icon: 'add', labelKey: 'Zoom in', disabled: ctx.zoom >= ZOOM_MAX, run: () => ui().setTableZoom(stepZoom(ui().tableZoom, 1)) },
    {
      id: 'reset-view',
      icon: 'back',
      labelKey: 'Reset view',
      labelTr: 'Görünümü sıfırla',
      run: () => {
        ui().setTableZoom(1);
        ui().setTableYaw(0);
      },
    },
  ];
}

/**
 * Footprint of the framed model on the turntable (world metres, model-aligned, centred on the
 * turntable since the framing centres the model there), for the contact shadow; null = none.
 */
export function footprintM(bounds: SceneBounds | null, scale: number): { w: number; d: number } | null {
  if (!bounds) return null;
  const w = (bounds.max[0] - bounds.min[0]) * scale;
  const d = (bounds.max[2] - bounds.min[2]) * scale;
  if (!(w > 0) || !(d > 0)) return null;
  return { w, d };
}
