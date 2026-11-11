'use client';

/**
 * R3F overlay of the assembly tools: interference / clearance highlights, measure picking and
 * markers, named-view capture / restore and the motion playback clock. Geometry is built in
 * useMemo; positions are in scene units (cm = mm / 10).
 */
import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import { useAssemblyToolsStore } from './assemblyToolsStore';
import { useDesignStore } from '../../designStore';
import { measureEntities, type MeasureEntity, type V3 } from './measure';
import { detectMeshFeature } from '../mateGeometry';

export const VIEW_CAPTURE_EVENT = 'alu-view-capture';
export const VIEW_APPLY_EVENT = 'alu-view-apply';

const cm = (v: V3): [number, number, number] => [v[0] / 10, v[1] / 10, v[2] / 10];
const RED = '#ef4444';
const CYAN = '#22d3ee';

/** Pick an entity of the requested kind from a raycast hit; world values in mm. */
function entityFromHit(hit: THREE.Intersection, kind: MeasureEntity['kind']): MeasureEntity | null {
  const obj = hit.object as THREE.Mesh;
  const p = hit.point.clone().multiplyScalar(10);
  if (kind === 'point') return { kind: 'point', p: p.toArray() as V3 };
  const geo = obj.geometry as THREE.BufferGeometry | undefined;
  if (!geo || hit.faceIndex == null) return null;
  if (kind === 'face') {
    const n = hit.face ? hit.face.normal.clone().transformDirection(obj.matrixWorld) : null;
    return n ? { kind: 'face', origin: p.toArray() as V3, normal: n.toArray() as V3 } : null;
  }
  if (kind === 'axis') {
    const f = detectMeshFeature(geo, hit.faceIndex, 'measure');
    if (!f || f.kind !== 'hole-axis') return null;
    const c = new THREE.Vector3(f.center.x, f.center.y, f.center.z).multiplyScalar(0.1).applyMatrix4(obj.matrixWorld).multiplyScalar(10);
    const d = new THREE.Vector3(f.axis.x, f.axis.y, f.axis.z).transformDirection(obj.matrixWorld);
    return { kind: 'axis', origin: c.toArray() as V3, dir: d.toArray() as V3 };
  }
  // edge: the triangle edge closest to the hit point
  const idx = geo.getIndex(), pos = geo.attributes.position;
  const t = hit.faceIndex;
  const vs = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(pos, idx ? idx.getX(t * 3 + k) : t * 3 + k).applyMatrix4(obj.matrixWorld).multiplyScalar(10));
  let best: [THREE.Vector3, THREE.Vector3] = [vs[0], vs[1]], bd = Infinity;
  for (let k = 0; k < 3; k++) {
    const a = vs[k], b = vs[(k + 1) % 3];
    const d = new THREE.Line3(a, b).closestPointToPoint(p, true, new THREE.Vector3()).distanceTo(p);
    if (d < bd) { bd = d; best = [a, b]; }
  }
  return { kind: 'edge', a: best[0].toArray() as V3, b: best[1].toArray() as V3 };
}

function entityLines(e: MeasureEntity): { pts: [number, number, number][]; point?: [number, number, number] } {
  if (e.kind === 'point') return { pts: [], point: cm(e.p) };
  if (e.kind === 'edge') return { pts: [cm(e.a), cm(e.b)] };
  if (e.kind === 'axis') {
    const o = new THREE.Vector3(...e.origin), d = new THREE.Vector3(...e.dir).normalize().multiplyScalar(150);
    return { pts: [cm(o.clone().sub(d).toArray() as V3), cm(o.clone().add(d).toArray() as V3)] };
  }
  return { pts: [], point: cm(e.origin) };
}

export function AssemblyToolsOverlay() {
  const { gl, scene, camera, controls } = useThree();
  const interference = useAssemblyToolsStore((s) => s.interference);
  const clearance = useAssemblyToolsStore((s) => s.clearance);
  const picks = useAssemblyToolsStore((s) => s.measurePicks);
  const result = useAssemblyToolsStore((s) => s.measureResult);
  const measureActive = useAssemblyToolsStore((s) => s.measureActive);
  const measureType = useAssemblyToolsStore((s) => s.measureType);
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const kindRef = useRef(measureType);
  kindRef.current = measureType;

  // measure picking on the canvas
  useEffect(() => {
    if (!measureActive) return;
    const el = gl.domElement;
    let down: [number, number] | null = null;
    const onDown = (ev: PointerEvent) => { down = [ev.clientX, ev.clientY]; };
    const onUp = (ev: PointerEvent) => {
      if (!down || ev.button !== 0 || Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) > 4) return;
      const r = el.getBoundingClientRect();
      raycaster.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), camera);
      const hits = raycaster.intersectObjects(scene.children, true).filter((h) => (h.object as THREE.Mesh).isMesh && h.object.visible && h.faceIndex != null);
      for (const h of hits) {
        const ent = entityFromHit(h, kindRef.current);
        if (!ent) continue;
        const st = useAssemblyToolsStore.getState();
        const next = st.measurePicks.length >= 2 ? [ent] : [...st.measurePicks, ent];
        st.set({ measurePicks: next, measureResult: next.length === 2 ? measureEntities(next[0], next[1]) : null });
        return;
      }
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointerup', onUp);
    return () => { el.removeEventListener('pointerdown', onDown); el.removeEventListener('pointerup', onUp); };
  }, [measureActive, gl, scene, camera, raycaster]);

  // named views
  useEffect(() => {
    const cap = (ev: Event) => {
      const name = (ev as CustomEvent<{ name: string }>).detail?.name || 'View';
      const t = (controls as unknown as { target?: THREE.Vector3 } | null)?.target ?? new THREE.Vector3();
      const hidden = useDesignStore.getState().parts.filter((p) => p.visible === false).map((p) => p.id);
      const st = useAssemblyToolsStore.getState();
      st.set({ namedViews: [...st.namedViews, { id: `nv-${Date.now().toString(36)}`, name, position: camera.position.toArray() as [number, number, number], target: t.toArray() as [number, number, number], hidden }] });
    };
    const apply = (ev: Event) => {
      const v = (ev as CustomEvent<{ position: [number, number, number]; target: [number, number, number]; hidden: string[] }>).detail;
      if (!v) return;
      camera.position.set(...v.position);
      const c = controls as unknown as { target?: THREE.Vector3; update?: () => void } | null;
      c?.target?.set(...v.target);
      c?.update?.();
      const hide = new Set(v.hidden);
      useDesignStore.setState((s) => ({ parts: s.parts.map((p) => (p.visible === !hide.has(p.id) ? p : { ...p, visible: !hide.has(p.id) })) }));
    };
    window.addEventListener(VIEW_CAPTURE_EVENT, cap);
    window.addEventListener(VIEW_APPLY_EVENT, apply);
    return () => { window.removeEventListener(VIEW_CAPTURE_EVENT, cap); window.removeEventListener(VIEW_APPLY_EVENT, apply); };
  }, [camera, controls]);

  // motion playback of the recorded frames (non-destructive pose override)
  useFrame((_, dt) => {
    const st = useAssemblyToolsStore.getState();
    if (!st.motionPlaying || !st.motionRun?.frames.length) return;
    const frames = st.motionRun.frames;
    const end = frames[frames.length - 1].t;
    let t = st.motionTime + dt;
    let playing = true;
    if (t >= end) { if (st.motion.loop && end > 0) t %= end; else { t = end; playing = false; } }
    let f = frames[0];
    for (const fr of frames) if (fr.t <= t) f = fr;
    st.set({ motionTime: t, motionPlaying: playing, poseOverride: f.poses });
  });

  const boxes = useMemo(() => (interference || []).map((h) => {
    const min = new THREE.Vector3(...h.box.min).multiplyScalar(0.1), max = new THREE.Vector3(...h.box.max).multiplyScalar(0.1);
    const size = max.clone().sub(min), c = min.clone().add(max).multiplyScalar(0.5);
    return { key: `${h.aId}-${h.bId}`, size: size.toArray() as [number, number, number], pos: c.toArray() as [number, number, number] };
  }), [interference]);

  const pickLines = useMemo(() => picks.map(entityLines), [picks]);
  const closest = useMemo(() => (result ? [cm(result.pointA), cm(result.pointB)] as [number, number, number][] : null), [result]);

  return (
    <group>
      {boxes.map((b) => (
        <mesh key={b.key} position={b.pos}>
          <boxGeometry args={[Math.max(b.size[0], 0.05), Math.max(b.size[1], 0.05), Math.max(b.size[2], 0.05)]} />
          <meshBasicMaterial color={RED} transparent opacity={0.55} depthTest={false} />
        </mesh>
      ))}
      {clearance && (
        <Line points={[cm(clearance.pointA), cm(clearance.pointB)]} color={clearance.touching ? RED : CYAN} lineWidth={2} depthTest={false} />
      )}
      {pickLines.map((e, i) => (
        <group key={i}>
          {e.pts.length === 2 && <Line points={e.pts} color={CYAN} lineWidth={2} depthTest={false} />}
          {e.point && (
            <mesh position={e.point}><sphereGeometry args={[0.18, 12, 12]} /><meshBasicMaterial color={CYAN} depthTest={false} /></mesh>
          )}
        </group>
      ))}
      {closest && result && result.distanceMm > 1e-6 && <Line points={closest} color="#facc15" lineWidth={2} dashed dashSize={0.3} gapSize={0.2} depthTest={false} />}
    </group>
  );
}
