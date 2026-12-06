'use client';

/**
 * The VR 3D-studio work table (geometry and data in xrWorkbench.ts): a machined steel surface plate
 * with an engraved grid, mm rulers and a datum corner, a turntable the model stands on, a soft
 * contact shadow, a calm under-light, studio key / rim lights and a tool rail on the front edge.
 *
 * Look: "precision instrument" — machined, neutral, no glow halos; cyan only for the index mark and
 * active keys. Colours are three.js texture / material colours (design-system exception for 3D).
 *
 * Budget (Quest 3): table 1 draw call (merged, one atlas material incl. the under-light), floor light
 * pool 1, turntable 1, contact shadow 1, rail housing 1 + its panel 1. Textures are drawn once into
 * canvases; every geometry / texture / material is built once and disposed on unmount.
 */

import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { t12 } from '@/locales/t12';
import { useDesignStore } from '@/design-studio/designStore';
import { useXrScene } from './xrContext';
import { useXrUiStore } from './xrUiStore';
import { XrPanel, XR_UI, type XrPanelButton, type XrPanelLine } from './XrCanvasUi';
import { layoutPanel } from './xrPanelLayout';
import { scaleRatioLabel } from './xrMath';
import {
  ATLAS_PX,
  ATLAS_PX_PER_M,
  ATLAS_TOP_PX,
  RAIL,
  SWATCH,
  SWATCH_COLOR,
  SWATCH_W,
  SWATCH_Y0,
  WORKBENCH,
  railHousingGeometry,
  turntableGeometry,
  workTableGeometry,
  workbenchRailItems,
  yawDeg,
} from './xrWorkbenchGeo';

const noRaycast = () => null;

/** Built once per mount, disposed on unmount. */
function useOnce<T extends { dispose: () => void }>(make: () => T): T {
  const [v] = useState(make);
  useEffect(() => () => v.dispose(), [v]);
  return v;
}

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (g) draw(g);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Small deterministic PRNG (same texture on every run). */
function rng(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Engraved line: a dark cut with a faint lit lower lip. */
function engrave(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, w: number, a: number) {
  g.lineWidth = w;
  g.strokeStyle = `rgba(18,21,25,${a})`;
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
  g.lineWidth = 1;
  g.strokeStyle = `rgba(255,255,255,${a * 0.3})`;
  g.beginPath();
  g.moveTo(x0 + (y0 === y1 ? 0 : w * 0.6), y0 + (y0 === y1 ? w * 0.6 : 0));
  g.lineTo(x1 + (y0 === y1 ? 0 : w * 0.6), y1 + (y0 === y1 ? w * 0.6 : 0));
  g.stroke();
}

/** Brushed-metal streaks along X over a rectangle. */
function brush(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, n: number, rnd: () => number) {
  for (let i = 0; i < n; i++) {
    const yy = y + rnd() * h;
    const xx = x + rnd() * w;
    const len = 40 + rnd() * w * 0.4;
    const light = rnd() > 0.5;
    g.strokeStyle = light ? `rgba(255,255,255,${0.025 + rnd() * 0.035})` : `rgba(0,0,0,${0.03 + rnd() * 0.04})`;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(xx, yy);
    g.lineTo(Math.min(x + w, xx + len), yy);
    g.stroke();
  }
}

/**
 * Table atlas: the steel plate (engraved 10 / 50 / 100 mm grid from the datum corner, mm rulers
 * along the front and left edges, datum symbols, the turntable recess and its index mark, corner
 * screws) and the flat swatch strip used by every other face.
 */
function makeTableAtlas(): THREE.CanvasTexture {
  const { width: W, depth: D, band: b, turntableR: R } = WORKBENCH;
  const P = ATLAS_PX_PER_M;
  const px = (x: number) => (x + W / 2) * P;
  const py = (z: number) => (z + D / 2) * P;
  return canvasTexture(ATLAS_PX, ATLAS_PX, (g) => {
    const rnd = rng(7);
    // swatch strip
    for (const s of Object.values(SWATCH)) {
      g.fillStyle = SWATCH_COLOR[s];
      g.fillRect(s * SWATCH_W, SWATCH_Y0, SWATCH_W, ATLAS_PX - SWATCH_Y0);
    }
    // plate: ground steel
    g.fillStyle = '#656c74';
    g.fillRect(0, 0, ATLAS_PX, ATLAS_TOP_PX);
    brush(g, 0, 0, ATLAS_PX, ATLAS_TOP_PX, 9000, rnd);

    // datum corner (inside the band, back-left) and the working area
    const x0 = -W / 2 + b;
    const z0 = -D / 2 + b;
    const x1 = W / 2 - b;
    const rulerW = 0.045;
    const zRuler = D / 2 - b - rulerW; // front ruler strip starts here
    const xRuler = x0 + 0.018; // left ruler strip (beside the datum fence)
    const gx0 = xRuler + rulerW;
    // grid from the datum: 10 mm faint, 50 mm medium, 100 mm major
    for (let mm = 10; x0 + mm / 1000 < x1 - 0.004; mm += 10) {
      const x = x0 + mm / 1000;
      if (x < gx0) continue;
      const major = mm % 100 === 0;
      const mid = mm % 50 === 0;
      engrave(g, px(x), py(z0 + 0.02), px(x), py(zRuler - 0.004), major ? 3 : mid ? 2 : 1, major ? 0.5 : mid ? 0.32 : 0.14);
    }
    for (let mm = 10; z0 + mm / 1000 < zRuler - 0.004; mm += 10) {
      const z = z0 + mm / 1000;
      const major = mm % 100 === 0;
      const mid = mm % 50 === 0;
      engrave(g, px(gx0), py(z), px(x1 - 0.004), py(z), major ? 3 : mid ? 2 : 1, major ? 0.5 : mid ? 0.32 : 0.14);
    }

    // rulers: satin strips with 1 / 5 / 10 / 50 mm ticks and a figure every 100 mm (measured from the datum)
    g.fillStyle = '#7e858d';
    g.fillRect(px(x0), py(zRuler), px(x1) - px(x0), rulerW * P);
    g.fillRect(px(xRuler), py(z0), rulerW * P, py(zRuler) - py(z0));
    brush(g, px(x0), py(zRuler), px(x1) - px(x0), rulerW * P, 600, rnd);
    g.fillStyle = 'rgba(18,21,25,0.9)';
    g.font = `600 ${Math.round(0.011 * P)}px ${XR_UI.mono}`;
    g.textBaseline = 'alphabetic';
    // front ruler: ticks hang from the front edge toward the back, read from the front
    const fe = py(D / 2 - b);
    for (let mm = 0; x0 + mm / 1000 <= x1 + 1e-6; mm++) {
      const x = px(x0 + mm / 1000);
      const len = mm % 100 === 0 ? 0.02 : mm % 50 === 0 ? 0.015 : mm % 10 === 0 ? 0.011 : mm % 5 === 0 ? 0.007 : 0.004;
      g.fillRect(Math.round(x) - (mm % 10 === 0 ? 1 : 0.5), fe - len * P, mm % 10 === 0 ? 2 : 1, len * P);
      if (mm % 100 === 0 && mm > 0) {
        g.textAlign = 'center';
        g.fillText(String(mm), x, fe - 0.025 * P);
      }
    }
    // left ruler: from the back datum toward the front; figures turned to read from the left side
    const le = px(xRuler);
    for (let mm = 0; z0 + mm / 1000 <= zRuler; mm++) {
      const y = py(z0 + mm / 1000);
      const len = mm % 100 === 0 ? 0.02 : mm % 50 === 0 ? 0.015 : mm % 10 === 0 ? 0.011 : mm % 5 === 0 ? 0.007 : 0.004;
      g.fillRect(le, Math.round(y) - (mm % 10 === 0 ? 1 : 0.5), len * P, mm % 10 === 0 ? 2 : 1);
      if (mm % 100 === 0 && mm > 0) {
        g.save();
        g.translate(le + 0.025 * P, y);
        g.rotate(Math.PI / 2);
        g.textAlign = 'center';
        g.fillText(String(mm), 0, 0);
        g.restore();
      }
    }

    // datum symbols (ISO 1101 style: filled triangle on the datum edge, letter in a frame)
    const datum = (cx: number, cy: number, letter: string, toward: 'up' | 'left') => {
      const s = 0.012 * P;
      g.fillStyle = 'rgba(18,21,25,0.9)';
      g.beginPath();
      if (toward === 'up') {
        g.moveTo(cx - s / 2, cy);
        g.lineTo(cx + s / 2, cy);
        g.lineTo(cx, cy - s * 0.8);
      } else {
        g.moveTo(cx, cy - s / 2);
        g.lineTo(cx, cy + s / 2);
        g.lineTo(cx - s * 0.8, cy);
      }
      g.closePath();
      g.fill();
      const fx = toward === 'up' ? cx : cx + s * 1.6;
      const fy = toward === 'up' ? cy + s * 1.6 : cy;
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(18,21,25,0.9)';
      g.beginPath();
      if (toward === 'up') {
        g.moveTo(cx, cy);
        g.lineTo(cx, fy - s * 0.9);
      } else {
        g.moveTo(cx, cy);
        g.lineTo(fx - s * 0.9, cy);
      }
      g.stroke();
      g.strokeRect(fx - s * 0.9, fy - s * 0.9, s * 1.8, s * 1.8);
      g.font = `700 ${Math.round(s * 1.25)}px ${XR_UI.font}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(letter, fx, fy + 1);
    };
    datum(px(x0 + 0.33), py(z0 + 0.018), 'A', 'up');
    datum(px(gx0 + 0.006), py(z0 + 0.25), 'B', 'left');

    // turntable recess (shadow gap) and the index mark in front of it
    const cx = px(0);
    const cy = py(0);
    g.fillStyle = '#25292e';
    g.beginPath();
    g.arc(cx, cy, (R + 0.006) * P, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.18)';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(cx, cy, (R + 0.006) * P + 1, 0, Math.PI * 2);
    g.stroke();
    const iy = py(R + 0.009);
    g.fillStyle = XR_UI.cyan;
    g.beginPath();
    g.moveTo(cx, iy);
    g.lineTo(cx - 0.008 * P, iy + 0.016 * P);
    g.lineTo(cx + 0.008 * P, iy + 0.016 * P);
    g.closePath();
    g.fill();

    // countersunk screws in the plate corners
    for (const [sx, sz] of [[x0 + 0.03, z0 + 0.03], [x1 - 0.03, z0 + 0.03], [x0 + 0.03, D / 2 - b - 0.03 - rulerW], [x1 - 0.03, D / 2 - b - 0.03 - rulerW]] as const) {
      const r = 0.007 * P;
      const grd = g.createRadialGradient(px(sx) - r * 0.3, py(sz) - r * 0.3, 1, px(sx), py(sz), r);
      grd.addColorStop(0, '#b5bcc4');
      grd.addColorStop(1, '#4c5259');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(px(sx), py(sz), r, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(18,21,25,0.85)';
      g.fillRect(px(sx) - r * 0.6, py(sz) - 1.5, r * 1.2, 3);
    }
  });
}

/** Emissive mask in the same UV layout: only the under-light swatch glows (tiny, no mipmaps). */
function makeTableEmissive(): THREE.CanvasTexture {
  const S = 64;
  const k = S / ATLAS_PX;
  const t = canvasTexture(S, S, (g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, S, S);
    g.fillStyle = '#fff';
    g.fillRect(SWATCH.light * SWATCH_W * k, SWATCH_Y0 * k, SWATCH_W * k, (ATLAS_PX - SWATCH_Y0) * k);
  });
  t.generateMipmaps = false;
  t.minFilter = THREE.NearestFilter;
  t.magFilter = THREE.NearestFilter;
  return t;
}

/**
 * Turntable face (cap UVs: canvas x ↔ world +z, canvas y ↔ world −x): lathe-turned rings, 50 mm
 * circles, a centre cross, four T-slots and a degree ring (figures every 30°, read from outside).
 */
function makeTurntableTexture(): THREE.CanvasTexture {
  const S = 1024;
  const C = S / 2;
  const R = WORKBENCH.turntableR;
  const P = C / R;
  return canvasTexture(S, S, (g) => {
    const rnd = rng(3);
    g.fillStyle = '#5a6067';
    g.fillRect(0, 0, S, S); // also the rim colour (corner sampled by the side faces)
    // lathe finish
    for (let r = 2; r < C; r += 2) {
      g.strokeStyle = rnd() > 0.5 ? `rgba(255,255,255,${0.02 + rnd() * 0.03})` : `rgba(0,0,0,${0.03 + rnd() * 0.03})`;
      g.lineWidth = 1;
      g.beginPath();
      g.arc(C, C, r, 0, Math.PI * 2);
      g.stroke();
    }
    // T-slots on the diagonals
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + (k * Math.PI) / 2;
      g.save();
      g.translate(C, C);
      g.rotate(a);
      g.fillStyle = '#23272c';
      g.fillRect(0.07 * P, -0.007 * P, 0.21 * P, 0.014 * P);
      g.fillStyle = 'rgba(255,255,255,0.16)';
      g.fillRect(0.07 * P, 0.007 * P, 0.21 * P, 2);
      g.restore();
    }
    // 50 mm circles and the centre cross
    g.strokeStyle = 'rgba(18,21,25,0.45)';
    for (let r = 0.05; r < R - 0.04; r += 0.05) {
      g.lineWidth = Math.abs((r * 1000) % 100) < 1 ? 3 : 2;
      g.beginPath();
      g.arc(C, C, r * P, 0, Math.PI * 2);
      g.stroke();
    }
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(C - 0.03 * P, C);
    g.lineTo(C + 0.03 * P, C);
    g.moveTo(C, C - 0.03 * P);
    g.lineTo(C, C + 0.03 * P);
    g.stroke();
    // degree ring
    const r0 = R - 0.034;
    g.fillStyle = '#8f969e';
    g.beginPath();
    g.arc(C, C, C - 2, 0, Math.PI * 2);
    g.arc(C, C, r0 * P, 0, Math.PI * 2, true);
    g.fill();
    g.strokeStyle = 'rgba(18,21,25,0.9)';
    for (let d = 0; d < 360; d++) {
      // value d sits at canvas angle −d (see yawDeg: the index then reads the turn)
      const a = (-d * Math.PI) / 180;
      const len = d % 30 === 0 ? 0.016 : d % 10 === 0 ? 0.011 : d % 5 === 0 ? 0.008 : 0.005;
      g.lineWidth = d % 10 === 0 ? 3 : 1.5;
      g.beginPath();
      g.moveTo(C + Math.cos(a) * (C - 3), C + Math.sin(a) * (C - 3));
      g.lineTo(C + Math.cos(a) * (C - 3 - len * P), C + Math.sin(a) * (C - 3 - len * P));
      g.stroke();
    }
    g.fillStyle = 'rgba(18,21,25,0.92)';
    g.font = `700 ${Math.round(0.011 * P)}px ${XR_UI.mono}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let d = 0; d < 360; d += 30) {
      const a = (-d * Math.PI) / 180;
      const rr = (R - 0.026) * P;
      g.save();
      g.translate(C + Math.cos(a) * rr, C + Math.sin(a) * rr);
      g.rotate(a - Math.PI / 2); // figure tops point to the centre: readable from outside the table
      g.fillText(String(d), 0, 0);
      g.restore();
    }
  });
}

/** Soft radial falloff (white, alpha only) for the contact shadow and the floor light pool. */
function makeFalloffTexture(inner: number): THREE.CanvasTexture {
  const S = 128;
  return canvasTexture(
    S,
    S,
    (g) => {
      const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(inner, 'rgba(255,255,255,0.75)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, S, S);
    },
    false,
  );
}

/**
 * The static work table at the room's holo-table spot (local origin on the floor under its centre):
 * one merged mesh, plus a soft light pool on the floor under it.
 */
export function WorkTable({ height }: { height: number }) {
  const gl = useThree((s) => s.gl);
  const res = useOnce(() => {
    const geo = workTableGeometry(height);
    const map = makeTableAtlas();
    map.anisotropy = Math.min(4, gl.capabilities.getMaxAnisotropy());
    const emissiveMap = makeTableEmissive();
    const mat = new THREE.MeshStandardMaterial({
      map,
      emissiveMap,
      emissive: new THREE.Color('#dfe7ef'),
      emissiveIntensity: 0.85,
      roughness: 0.5,
      metalness: 0.3,
    });
    const poolTex = makeFalloffTexture(0.25);
    const poolGeo = new THREE.PlaneGeometry(WORKBENCH.width + 0.5, WORKBENCH.depth + 0.45).rotateX(-Math.PI / 2);
    const poolMat = new THREE.MeshBasicMaterial({ color: '#c9d4df', alphaMap: poolTex, transparent: true, opacity: 0.09, depthWrite: false, toneMapped: false });
    return {
      geo,
      mat,
      poolGeo,
      poolMat,
      dispose: () => {
        [geo, poolGeo].forEach((g) => g.dispose());
        [map, emissiveMap, poolTex].forEach((t) => t.dispose());
        [mat, poolMat].forEach((m) => m.dispose());
      },
    };
  });
  return (
    <group name="xr-work-table">
      <mesh geometry={res.geo} material={res.mat} raycast={noRaycast} />
      <mesh geometry={res.poolGeo} material={res.poolMat} position={[0, 0.002, 0]} renderOrder={1} raycast={noRaycast} />
    </group>
  );
}

/** Turntable disc; its parent group sits at the table top (the face is turntableRise above it). */
export function Turntable() {
  const res = useOnce(() => {
    const geo = turntableGeometry();
    const map = makeTurntableTexture();
    const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.55, metalness: 0.25 });
    return { geo, mat, dispose: () => { geo.dispose(); map.dispose(); mat.dispose(); } };
  });
  return <mesh name="xr-turntable" geometry={res.geo} material={res.mat} raycast={noRaycast} />;
}

/** Soft contact shadow under the model, model-aligned, on the turntable face (parent: turntable group). */
export function ContactShadow({ w, d }: { w: number; d: number }) {
  const res = useOnce(() => {
    const tex = makeFalloffTexture(0.45);
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: '#000000',
      alphaMap: tex,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    return { geo, mat, dispose: () => { tex.dispose(); geo.dispose(); mat.dispose(); } };
  });
  // a bit wider than the footprint, never wider than the turntable
  const cap = 2 * WORKBENCH.turntableR;
  return (
    <mesh
      name="xr-contact-shadow"
      geometry={res.geo}
      material={res.mat}
      position={[0, WORKBENCH.turntableRise + 0.0006, 0]}
      scale={[Math.min(cap, w * 1.3 + 0.03), 1, Math.min(cap, d * 1.3 + 0.03)]}
      renderOrder={2}
      raycast={noRaycast}
    />
  );
}

/**
 * Studio lighting for the work area (tabletop): a warm key from the front-left above the user's
 * shoulder and a cool rim from the back-right, both aimed at the table; the room's hemisphere
 * light is the fill. Replaces the room's general directional light, so it adds one light only.
 */
export function WorkbenchLights({ x, y, z }: { x: number; y: number; z: number }) {
  const target = useMemo(() => {
    const o = new THREE.Object3D();
    o.position.set(x, y + 0.15, z);
    return o;
  }, [x, y, z]);
  return (
    <group name="xr-workbench-lights">
      <primitive object={target} />
      <directionalLight position={[x - 1.3, y + 1.9, z + 1.6]} intensity={1.15} color="#fff3e4" target={target} />
      <directionalLight position={[x + 1.1, y + 1.2, z - 1.8]} intensity={0.85} color="#dce8ff" target={target} />
    </group>
  );
}

/**
 * Tool rail on the table's front edge (tabletop studio): a slanted console with the scale / turn
 * readout and keys for grab target, exploded view, section, measure, part editor, zoom and reset.
 * Coordinates are table-local (parent group at the table centre on the floor).
 */
export function WorkbenchRail({ height, scale, yaw }: { height: number; scale: number; yaw: number }) {
  const lang = useXrScene().language;
  const tool = useXrUiStore((s) => s.tool);
  const section = useXrUiStore((s) => s.section);
  const explode = useXrUiStore((s) => s.explode);
  const grabTarget = useXrUiStore((s) => s.grabTarget);
  const zoom = useXrUiStore((s) => s.tableZoom);
  const selectedId = useDesignStore((s) => s.selectedId);
  const buttons = useMemo<XrPanelButton[]>(
    () =>
      workbenchRailItems({ tool, section, explode, grabTarget, zoom, selectedId }).map((it) => ({
        label: t12(lang, it.labelKey, it.labelTr),
        icon: it.icon,
        active: it.active,
        disabled: it.disabled,
        onSelect: it.run,
      })),
    [tool, section, explode, grabTarget, zoom, selectedId, lang],
  );
  const lines = useMemo<XrPanelLine[]>(
    () => [{ text: `${t12(lang, 'Scale')} ${scaleRatioLabel(scale)}  ·  ${yawDeg(yaw)}°`, bold: true, tone: 'cyan' }],
    [lang, scale, yaw],
  );
  const cols = 4;
  const pxPerM = 3200;
  // housing sized from the panel's real layout (one geometry per panel height; the layout depends on counts only)
  const panelH = useMemo(() => layoutPanel(RAIL.widthM, pxPerM, cols, buttons, lines, false, RAIL.rowHeightM).hPx / pxPerM, [buttons.length, lines.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const housing = useMemo(() => railHousingGeometry(panelH, height), [panelH, height]);
  useEffect(() => () => housing.dispose(), [housing]);
  return (
    <group name="xr-workbench-rail">
      <mesh geometry={housing} raycast={noRaycast}>
        <meshStandardMaterial color={SWATCH_COLOR[SWATCH.frame]} roughness={0.6} metalness={0.35} />
      </mesh>
      <XrPanel
        name="xr-workbench-rail-panel"
        widthM={RAIL.widthM}
        rowHeightM={RAIL.rowHeightM}
        cols={cols}
        pxPerM={pxPerM}
        position={[RAIL.x, height + RAIL.y, WORKBENCH.depth / 2 + RAIL.zOut]}
        rotation={[-RAIL.tilt, 0, 0]}
        lines={lines}
        buttons={buttons}
      />
    </group>
  );
}
