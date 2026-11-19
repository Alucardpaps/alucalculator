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
import { drawFrame } from './xrPanelStyle';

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
}

export function XrSign({ icon, title, desc, position, rotation, widthM = 0.62, name }: XrSignProps) {
  const camera = useThree((s) => s.camera);
  const mesh = useRef<THREE.Mesh>(null);
  const [lit, setLit] = useState(false);
  const hovered = useRef(false);
  const heightM = widthM * 0.24;
  const canvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = Math.round(widthM * PX_PER_M);
    c.height = Math.round(heightM * PX_PER_M);
    return c;
  }, [widthM, heightM]);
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
    drawFrame(g, w, h, lit);
    const icon0 = h * 0.62;
    drawIcon(g, icon, h * 0.52, h / 2, icon0, lit ? XR_UI.cyan : '#7fdcef', 2.2);
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.fillStyle = lit ? '#ffffff' : XR_UI.ink;
    let size = Math.round(h * 0.3);
    g.font = `700 ${size}px ${XR_UI.font}`;
    const x0 = h * 1.02;
    const maxW = w - x0 - h * 0.18;
    while (size > 12 && g.measureText(title).width > maxW) g.font = `700 ${(size -= 2)}px ${XR_UI.font}`;
    g.fillText(title, x0, h * 0.36);
    let ds = Math.round(h * 0.19);
    g.font = `500 ${ds}px ${XR_UI.font}`;
    while (ds > 10 && g.measureText(desc).width > maxW) g.font = `500 ${(ds -= 1)}px ${XR_UI.font}`;
    g.fillStyle = lit ? XR_UI.ink : XR_UI.muted;
    g.fillText(desc, x0, h * 0.7);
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
    const near = Math.hypot(tmp.a.x - tmp.b.x, tmp.a.z - tmp.b.z) < NEAR_M;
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

