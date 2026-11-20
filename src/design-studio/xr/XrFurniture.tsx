'use client';

/**
 * Procedural VR furniture (see xrFurnitureGeo.ts): the station workbench and the projector pedestal.
 * Budget: workbench <= 3 draw calls (body incl. props, accent strip, console screen), pedestal 2.
 */

import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { drawIcon } from './xrIcons';
import {
  consoleGeometry,
  draftingPropsGeometry,
  gaugePropsGeometry,
  pedestalGeometry,
  workbenchGeometry,
} from './xrFurnitureGeo';

const noRaycast = () => null;
const ACCENT = '#22d3ee';

function useDisposeOnUnmount<T extends { dispose: () => void }>(v: T): void {
  useEffect(() => () => v.dispose(), [v]);
}

function makeScreenTexture(kind: 'drafting' | 'calculators'): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = '#0b1218';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#1d3a47';
    g.lineWidth = 1;
    for (let x = 16; x < w; x += 16) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, h);
      g.stroke();
    }
    for (let y = 16; y < h; y += 16) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
    }
    g.strokeStyle = ACCENT;
    g.lineWidth = 3;
    g.strokeRect(3, 3, w - 6, h - 6);
    drawIcon(g, kind === 'drafting' ? 'draft' : 'calc', w / 2, h / 2, 76, ACCENT, 5);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Station workbench: bevelled metal top on a tube frame, glowing front strip, kind-specific props. */
export function Workbench({
  width,
  depth,
  height,
  kind,
}: {
  width: number;
  depth: number;
  height: number;
  kind: 'drafting' | 'calculators' | 'studio';
}) {
  const built = useMemo(() => {
    const wb = workbenchGeometry({ width, depth, height });
    const parts: THREE.BufferGeometry[] = [wb.frame, wb.top];
    let screen: ReturnType<typeof consoleGeometry>['screen'] | null = null;
    if (kind === 'drafting') parts.push(draftingPropsGeometry({ width, depth, height }));
    if (kind === 'calculators') {
      parts.push(gaugePropsGeometry({ width, depth, height }));
      const c = consoleGeometry({ width, depth, height });
      parts.push(c.geometry);
      screen = c.screen;
    }
    const body = mergeGeometries(parts) ?? new THREE.BufferGeometry();
    parts.forEach((p) => p.dispose());
    return { body, accent: wb.accent, screen };
  }, [width, depth, height, kind]);
  const tex = useMemo(() => (built.screen && kind !== 'studio' ? makeScreenTexture(kind) : null), [built.screen, kind]);
  useDisposeOnUnmount(built.body);
  useDisposeOnUnmount(built.accent);
  useEffect(() => () => tex?.dispose(), [tex]);
  const s = built.screen;
  return (
    <group name="xr-workbench">
      <mesh geometry={built.body} raycast={noRaycast}>
        <meshStandardMaterial color="#2a323d" roughness={0.55} metalness={0.55} />
      </mesh>
      <mesh geometry={built.accent} raycast={noRaycast}>
        <meshBasicMaterial color={ACCENT} toneMapped={false} />
      </mesh>
      {s && tex && (
        <mesh position={s.position} rotation={s.rotation} raycast={noRaycast}>
          <planeGeometry args={[s.width, s.height]} />
          <meshBasicMaterial map={tex} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

/** Round projector pedestal for the holo-table; its top lip is at `height`. */
export function ProjectorPedestal({ radius, height }: { radius: number; height: number }) {
  const geo = useMemo(() => pedestalGeometry({ radius, height }), [radius, height]);
  useDisposeOnUnmount(geo.body);
  useDisposeOnUnmount(geo.lightRing);
  return (
    <group name="xr-pedestal">
      <mesh geometry={geo.body} raycast={noRaycast}>
        <meshStandardMaterial color="#1b232d" roughness={0.4} metalness={0.7} />
      </mesh>
      <mesh geometry={geo.lightRing} raycast={noRaycast}>
        <meshBasicMaterial color="#38bdf8" toneMapped={false} />
      </mesh>
    </group>
  );
}
