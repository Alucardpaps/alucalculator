'use client';

/**
 * Signs for stations and devices: icon + name + one line on what it does, on one canvas texture
 * (one draw call). The sign brightens when you come within ~1.8 m or point at it, so you can see
 * what is in reach. Colours are three.js texture colours (design-system exception for 3D materials).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { XR_UI } from './XrCanvasUi';
import { drawIcon, type XrIcon } from './xrIcons';
import { drawFrame, drawReadout, fitText, wrapToWidth } from './xrPanelStyle';

const PX_PER_M = 1400;
const NEAR_M = 1.8;

export interface XrSignProps {
  icon: XrIcon;
  title: string;
  desc: string;
  position: [number, number, number];
  rotation?: [number, number, number];
  widthM?: number;
  name?: string;
  /** Canvas resolution; a big overhead sign read from afar can use fewer pixels per metre. */
  pxPerM?: number;
  /** Horizontal distance (m) within which the sign lights up. */
  nearM?: number;
}

export function XrSign({ icon, title, desc, position, rotation, widthM = 0.62, name, pxPerM = PX_PER_M, nearM = NEAR_M }: XrSignProps) {
  const camera = useThree((s) => s.camera);
  const mesh = useRef<THREE.Mesh>(null);
  const [lit, setLit] = useState(false);
  const hovered = useRef(false);
  const heightM = widthM * 0.24;
  const canvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = Math.round(widthM * pxPerM);
    c.height = Math.round(heightM * pxPerM);
    return c;
  }, [widthM, heightM, pxPerM]);
  const texture = useMemo(() => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, [canvas]);
  const geometry = useMemo(() => new THREE.PlaneGeometry(widthM, heightM), [widthM, heightM]);
  useEffect(() => () => {
    texture.dispose();
    geometry.dispose();
  }, [texture, geometry]);

  useEffect(() => {
    const g = canvas.getContext('2d');
    if (!g) return;
    const w = canvas.width;
    const h = canvas.height;
    g.clearRect(0, 0, w, h);
    // machined plate (its status LED lights when in reach), the icon set in a recessed legend well,
    // the name as the plate title and the description in up to two lines (wrapped, not shrunk)
    drawFrame(g, w, h, lit);
    const well = Math.round(h * 0.62);
    const wx = Math.round(h * 0.2);
    drawReadout(g, { x: wx, y: (h - well) / 2, w: well, h: well }, '');
    drawIcon(g, icon, wx + well / 2, h / 2, well * 0.66, lit ? XR_UI.cyan : XR_UI.alu);
    g.textBaseline = 'middle';
    const x0 = wx + well + h * 0.16;
    const maxW = w - x0 - h * 0.22;
    g.fillStyle = XR_UI.ink;
    fitText(g, title, x0, h * 0.34, maxW, Math.round(h * 0.27), '650', 'left');
    g.fillRect(x0, Math.round(h * 0.52), Math.min(maxW, h * 0.5), 2);
    g.fillStyle = lit ? XR_UI.alu : XR_UI.muted;
    const ds = Math.round(h * 0.13);
    const lines = wrapToWidth(g, desc, maxW, `450 ${ds}px ${XR_UI.font}`, 2);
    const y0 = lines.length > 1 ? h * 0.64 : h * 0.7;
    lines.forEach((ln, k) => fitText(g, ln, x0, y0 + k * ds * 1.2, maxW, ds, '450', 'left'));
    texture.needsUpdate = true;
  }, [canvas, texture, icon, title, desc, lit]);

  const tmp = useMemo(() => ({ a: new THREE.Vector3(), b: new THREE.Vector3() }), []);
  const acc = useRef(0);
  useFrame((_, dt) => {
    acc.current += dt;
    if (acc.current < 0.2 || !mesh.current) return; // 5 checks per second is plenty
    acc.current = 0;
    mesh.current.getWorldPosition(tmp.a);
    camera.getWorldPosition(tmp.b);
    const near = Math.hypot(tmp.a.x - tmp.b.x, tmp.a.z - tmp.b.z) < nearM;
    const next = near || hovered.current;
    if (next !== lit) setLit(next);
  });

  return (
    <mesh
      ref={mesh}
      name={name}
      geometry={geometry}
      position={position}
      rotation={rotation}
      onPointerOver={() => void (hovered.current = true)}
      onPointerOut={() => void (hovered.current = false)}
    >
      <meshBasicMaterial map={texture} transparent toneMapped={false} depthWrite={false} />
    </mesh>
  );
}

