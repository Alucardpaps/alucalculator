'use client';
/**
 * 3-D view of the Analysis workspace: the part (face groups in set-up, contour plot in
 * results), load / support glyphs, min-max and probe markers. Rendering only — all
 * engineering numbers come from the solid FE core.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html, OrbitControls } from '@react-three/drei';
import { ContextLossWatcher, ViewportGuard } from '../rendering/gpuGuard';
import type { DisplayMesh } from './displayMesh';

export interface Glyph {
  key: string;
  origin: [number, number, number];
  /** unit direction the arrow points to */
  dir: [number, number, number];
  length: number;
  color: string;
  /** arrow ends at origin (push) instead of starting there */
  pointing?: boolean;
}

export interface Marker {
  key: string;
  position: [number, number, number];
  label: string;
  tone: 'max' | 'min' | 'probe';
}

export interface ViewportProps {
  display: DisplayMesh | null;
  mode: 'setup' | 'results';
  colorTexture: THREE.DataTexture;
  /** bumps whenever geometry attributes were rewritten */
  version: number;
  showEdges: boolean;
  edgeColor: string;
  baseColor: string;
  glyphs: Glyph[];
  markers: Marker[];
  fitKey: string;
  pickCursor: boolean;
  onHover?: (faceIndex: number) => void;
  onPick?: (faceIndex: number, point: THREE.Vector3) => void;
}

/** frameloop="demand": redraw when the canvas is resized (phones: the panel below loads and
 *  reflows the viewport after the first frame, which left it blank until the first touch). */
function RedrawOnResize() {
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    invalidate();
    const id = requestAnimationFrame(() => invalidate());
    return () => cancelAnimationFrame(id);
  }, [size.width, size.height, invalidate]);
  return null;
}

function CameraFit({ display, fitKey }: { display: DisplayMesh | null; fitKey: string }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void } | null;
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (!display) return;
    const bb = new THREE.Box3().setFromBufferAttribute(display.geometry.attributes.position as THREE.BufferAttribute);
    const c = bb.getCenter(new THREE.Vector3());
    const r = Math.max(bb.getSize(new THREE.Vector3()).length() / 2, 1e-3);
    const dist = r / Math.sin(((camera.fov ?? 45) * Math.PI) / 360) * 1.15;
    camera.position.copy(c).add(new THREE.Vector3(0.62, 0.48, 0.78).normalize().multiplyScalar(dist));
    camera.near = dist / 200;
    camera.far = dist * 20;
    camera.updateProjectionMatrix();
    if (controls) { controls.target.copy(c); controls.update(); }
    invalidate();
    // fit only when the model changes, not on every attribute update
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, controls]);
  return null;
}

function Arrow({ g }: { g: Glyph }) {
  const obj = useMemo(() => {
    const dir = new THREE.Vector3(...g.dir).normalize();
    const origin = new THREE.Vector3(...g.origin);
    const start = g.pointing ? origin.clone().addScaledVector(dir, -g.length) : origin;
    const a = new THREE.ArrowHelper(dir, start, g.length, new THREE.Color(g.color), g.length * 0.28, g.length * 0.14);
    (a.line.material as THREE.LineBasicMaterial).depthTest = false;
    (a.cone.material as THREE.MeshBasicMaterial).depthTest = false;
    a.renderOrder = 10;
    return a;
  }, [g]);
  useEffect(() => () => obj.dispose(), [obj]);
  return <primitive object={obj} />;
}

function Model({ display, mode, colorTexture, version, showEdges, edgeColor, baseColor, onHover, onPick }: ViewportProps) {
  const invalidate = useThree((s) => s.invalidate);
  const lastFace = useRef(-1);
  const down = useRef<{ x: number; y: number } | null>(null);
  const material = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0.05, side: THREE.DoubleSide }), []);
  const lineMat = useMemo(() => new THREE.LineBasicMaterial({ transparent: true, opacity: 0.35 }), []);
  useEffect(() => () => { material.dispose(); lineMat.dispose(); }, [material, lineMat]);
  useEffect(() => {
    if (mode === 'results') { material.map = colorTexture; material.vertexColors = false; material.color.set('#ffffff'); }
    else { material.map = null; material.vertexColors = true; material.color.set(baseColor); }
    material.needsUpdate = true;
    invalidate();
  }, [mode, colorTexture, baseColor, material, invalidate]);
  useEffect(() => { lineMat.color.set(edgeColor); invalidate(); }, [edgeColor, lineMat, invalidate]);
  useEffect(() => { invalidate(); }, [version, showEdges, invalidate]);
  if (!display) return null;
  return (
    <group>
      <mesh
        geometry={display.geometry}
        material={material}
        onPointerMove={(e: ThreeEvent<PointerEvent>) => {
          if (e.faceIndex == null || e.faceIndex === lastFace.current) return;
          lastFace.current = e.faceIndex;
          onHover?.(e.faceIndex);
        }}
        onPointerOut={() => { lastFace.current = -1; onHover?.(-1); }}
        onPointerDown={(e: ThreeEvent<PointerEvent>) => { down.current = { x: e.clientX, y: e.clientY }; }}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          // ignore the click that ends an orbit drag
          const d = down.current;
          if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
          e.stopPropagation();
          if (e.faceIndex != null) onPick?.(e.faceIndex, e.point.clone());
        }}
      />
      {showEdges && display.edges && <lineSegments geometry={display.edges.geometry} material={lineMat} raycast={() => null} />}
    </group>
  );
}

const TONE: Record<Marker['tone'], string> = {
  max: 'border-[var(--bad)] text-[var(--bad)]',
  min: 'border-[var(--cyan)] text-[var(--cyan)]',
  probe: 'border-[var(--line-strong)] text-[var(--ink)]',
};

export default function AnalysisViewport(props: ViewportProps) {
  return (
    <div className={`relative h-full w-full ${props.pickCursor ? 'cursor-crosshair' : ''}`}>
      <ViewportGuard>
        <Canvas frameloop="demand" dpr={[1, 2]} camera={{ fov: 40, position: [200, 160, 260] }} gl={{ antialias: true, alpha: true, preserveDrawingBuffer: false }}>
          <ContextLossWatcher />
          <RedrawOnResize />
          <ambientLight intensity={0.55} />
          <hemisphereLight args={['#ffffff', '#445566', 0.45]} />
          <directionalLight position={[3, 5, 4]} intensity={1.1} />
          <directionalLight position={[-4, -2, -3]} intensity={0.35} />
          <Model {...props} />
          {props.glyphs.map((g) => <Arrow key={g.key} g={g} />)}
          {props.markers.map((m) => (
            <Html key={m.key} position={m.position} center={false} zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
              <div className="-translate-x-1/2 -translate-y-full pb-1.5">
                <div className={`whitespace-nowrap rounded-[var(--radius-s)] border bg-[var(--bg-1)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums shadow-[var(--shadow-1)] ${TONE[m.tone]}`}>
                  {m.label}
                </div>
                <div className={`mx-auto mt-0.5 h-1.5 w-1.5 rounded-full border-2 bg-[var(--bg-1)] ${TONE[m.tone]}`} />
              </div>
            </Html>
          ))}
          <OrbitControls makeDefault enableDamping={false} />
          <CameraFit display={props.display} fitKey={props.fitKey} />
        </Canvas>
      </ViewportGuard>
    </div>
  );
}
