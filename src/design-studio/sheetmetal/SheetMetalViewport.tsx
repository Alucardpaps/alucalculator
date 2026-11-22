'use client';

/**
 * 3D viewport of the direct sheet metal workspace: the folded part, hover-highlighted pickable
 * edges, flange creation by clicking an edge, drag handles (length arrow, angle ball, partial
 * width offsets) and cut-out placement by clicking a face. Geometry is built in useMemo; colours
 * come from the theme tokens.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html, Line, OrbitControls } from '@react-three/drei';
import { useFoldCollisions } from './useFoldCollisions';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildFoldedMesh, foldedEdgeSegments } from './foldMesh';
import { addFlange, flangeOf, foldPoint, regenerate, updateFeature, type SmFlange, type SmModel, type SmResult } from './model';
import { useSmStore } from './smStore';
import { ContextLossWatcher, ViewportGuard } from '../rendering/gpuGuard';
import { clickFlatPoint } from './smActions';
import type { V2 } from './geom2d';

/** Reads a CSS colour token and follows theme changes. */
export function useCssColor(token: string, fallback: string): string {
  const [c, setC] = useState(fallback);
  useEffect(() => {
    const read = () => {
      const v = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
      if (v) setC(v);
    };
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    return () => mo.disconnect();
  }, [token]);
  return c;
}

const w3 = (p: { x: number; y: number; z: number }): [number, number, number] => [p.x, p.y, p.z];

function useModelResult(model: SmModel | null): SmResult | null {
  return useMemo(() => (model ? regenerate(model) : null), [model]);
}

function FoldedPart({ model, res, onFacePick, accent, ink }: { model: SmModel; res: SmResult; onFacePick: (flat: V2, e: ThreeEvent<MouseEvent>) => void; accent: string; ink: string }) {
  const geom = useMemo(() => {
    const m = buildFoldedMesh(model, res);
    // welded, then smooth normals across the bend arcs and hard edges only at creases (tangent lines, sheet sides)
    const raw = new THREE.BufferGeometry();
    raw.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
    raw.setAttribute('flat', new THREE.BufferAttribute(m.flat, 2));
    const g = toCreasedNormals(mergeVertices(raw, 1e-4), Math.PI / 4);
    g.computeBoundingBox();
    return g;
  }, [model, res]);
  // outline and cut-out edges of the folded part (not the triangulation)
  const edgeGeom = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(foldedEdgeSegments(model, res), 3));
    return g;
  }, [model, res]);
  useEffect(() => () => { geom.dispose(); edgeGeom.dispose(); }, [geom, edgeGeom]);
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (!e.face) return;
    const pos = geom.attributes.position, fl = geom.attributes.flat;
    const [a, b, c] = [e.face.a, e.face.b, e.face.c];
    const va = new THREE.Vector3().fromBufferAttribute(pos, a), vb = new THREE.Vector3().fromBufferAttribute(pos, b), vc = new THREE.Vector3().fromBufferAttribute(pos, c);
    const bc = new THREE.Vector3();
    new THREE.Triangle(va, vb, vc).getBarycoord(e.point, bc);
    const x = fl.getX(a) * bc.x + fl.getX(b) * bc.y + fl.getX(c) * bc.z;
    const y = fl.getY(a) * bc.x + fl.getY(b) * bc.y + fl.getY(c) * bc.z;
    onFacePick({ x, y }, e);
  };
  return (
    <mesh geometry={geom} onClick={onClick}>
      <meshStandardMaterial color={accent} metalness={0.05} roughness={0.7} side={THREE.DoubleSide} />
      <lineSegments geometry={edgeGeom}>
        <lineBasicMaterial color={ink} />
      </lineSegments>
    </mesh>
  );
}

type DragKind = 'length' | 'angle' | 'start' | 'end';

function Handles({ model, res, accent, warn }: { model: SmModel; res: SmResult; accent: string; warn: string }) {
  const selectedId = useSmStore((s) => s.selectedId);
  const { gl, camera, controls } = useThree();
  const f = selectedId ? flangeOf(model, selectedId) : undefined;
  const el = f && res.elements.find((e) => e.flangeId === f.id);
  const base = f && f.parent.kind === 'base' && el;
  const [drag, setDrag] = useState<DragKind | null>(null);
  const modelRef = useRef(model);
  modelRef.current = model;
  const geoRef = useRef<typeof geo>(null);

  const geo = useMemo(() => {
    if (!base || !el || !f) return null;
    const t = res.settings.thickness;
    const M: V2 = { x: el.frame.origin.x + el.frame.t.x * ((el.lo + el.hi) / 2), y: el.frame.origin.y + el.frame.t.y * ((el.lo + el.hi) / 2) };
    const pt = (d: number, h: number): [number, number, number] => [M.x + el.frame.n.x * d, h, -(M.y + el.frame.n.y * d)];
    const th = (f.angle * Math.PI) / 180;
    const S = { d: el.X, h: f.angle >= 0 ? 0 : t };
    const R = Math.max(10, Math.min(28, f.length * 0.55));
    const tip = { d: S.d + f.length * Math.cos(th), h: S.h + f.length * Math.sin(th) };
    const ang = { d: S.d + R * Math.cos(th), h: S.h + R * Math.sin(th) };
    const arc: [number, number, number][] = [];
    const steps = 24;
    for (let i = 0; i <= steps; i++) { const a = (th * i) / steps; arc.push(pt(S.d + R * Math.cos(a), S.h + R * Math.sin(a))); }
    const M3 = new THREE.Vector3(M.x, 0, -M.y);
    const t3 = new THREE.Vector3(el.frame.t.x, 0, -el.frame.t.y);
    const n3 = new THREE.Vector3(el.frame.n.x, 0, -el.frame.n.y);
    const O3 = new THREE.Vector3(el.frame.origin.x, 0, -el.frame.origin.y);
    const startPt = O3.clone().addScaledVector(t3, el.lo).addScaledVector(n3, tip.d);
    const endPt = O3.clone().addScaledVector(t3, el.hi).addScaledVector(n3, tip.d);
    return { S, tip, ang, arc, pt, M3, t3, n3, O3, th, tipPos: pt(tip.d, tip.h), angPos: pt(ang.d, ang.h), startPos: [startPt.x, tip.h, startPt.z] as [number, number, number], endPos: [endPt.x, tip.h, endPt.z] as [number, number, number], sharp: pt(S.d, S.h) };
  }, [base, el, f, res]);

  geoRef.current = geo;
  const ndcRay = useCallback((ev: PointerEvent) => {
    const r = gl.domElement.getBoundingClientRect();
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), camera);
    return rc.ray;
  }, [gl, camera]);

  useEffect(() => {
    if (!drag || !geoRef.current || !f) return;
    const geo = geoRef.current;
    const ctl = controls as unknown as { enabled: boolean } | null;
    if (ctl) ctl.enabled = false;
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(geo.t3, geo.M3);
    const onMove = (ev: PointerEvent) => {
      const ray = ndcRay(ev);
      const m0 = modelRef.current;
      const fl = flangeOf(m0, f.id);
      if (!fl) return;
      if (drag === 'length' || drag === 'angle') {
        const P = new THREE.Vector3();
        if (!ray.intersectPlane(plane, P)) return;
        const d = P.clone().sub(geo.M3).dot(geo.n3), h = P.y;
        const vx = d - geo.S.d, vy = h - geo.S.h;
        if (drag === 'length') {
          const th = (fl.angle * Math.PI) / 180;
          const L = Math.max(1, vx * Math.cos(th) + vy * Math.sin(th));
          useSmStore.getState().live(updateFeature<SmFlange>(m0, fl.id, { length: Math.round(L * 10) / 10 }));
        } else {
          let a = (Math.atan2(vy, vx) * 180) / Math.PI;
          a = Math.max(-175, Math.min(175, a));
          const snap = Math.round(a / 15) * 15;
          if (!ev.shiftKey && Math.abs(a - snap) < 2.5) a = snap;
          if (Math.abs(a) < 1) a = a >= 0 ? 1 : -1;
          useSmStore.getState().live(updateFeature<SmFlange>(m0, fl.id, { angle: Math.round(a * 10) / 10 }));
        }
      } else {
        // closest point of the pointer ray on the tip line (along the edge)
        const p0 = geo.O3.clone().addScaledVector(geo.n3, geo.tip.d); p0.y = geo.tip.h;
        const w0 = new THREE.Vector3().subVectors(ray.origin, p0);
        const b = ray.direction.dot(geo.t3), dd = ray.direction.dot(w0), e2 = geo.t3.dot(w0);
        const den = 1 - b * b;
        const s = Math.abs(den) < 1e-6 ? e2 : (e2 - b * dd) / den;
        const edgeLen = fl.parent.kind === 'base' ? edgeLength(m0, fl.parent.edge) : 0;
        const v = Math.round(Math.max(0, Math.min(edgeLen, s)) * 2) / 2;
        const cur0 = fl.start ?? 0, cur1 = fl.end ?? edgeLen;
        if (drag === 'start') useSmStore.getState().live(updateFeature<SmFlange>(m0, fl.id, { start: v <= 0.5 ? null : Math.min(v, cur1 - 2) }));
        else useSmStore.getState().live(updateFeature<SmFlange>(m0, fl.id, { end: v >= edgeLen - 0.5 ? null : Math.max(v, cur0 + 2) }));
      }
    };
    const onUp = () => { setDrag(null); if (ctl) ctl.enabled = true; };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); if (ctl) ctl.enabled = true; };
  }, [drag]); // eslint-disable-line react-hooks/exhaustive-deps

  if (process.env.NODE_ENV !== 'production' && geo) (window as unknown as Record<string, unknown>).__smHandles = { tip: geo.tipPos, ang: geo.angPos, start: geo.startPos, end: geo.endPos, camera };
  if (!geo || !f) return null;
  const start = (k: DragKind) => (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); useSmStore.getState().begin(); setDrag(k); };
  return (
    <group>
      <Line points={geo.arc} color={accent} lineWidth={2} depthTest={false} />
      <mesh position={geo.tipPos} onPointerDown={start('length')} data-handle="length">
        <coneGeometry args={[2.6, 7, 14]} />
        <meshBasicMaterial color={drag === 'length' ? warn : accent} depthTest={false} />
      </mesh>
      <mesh position={geo.angPos} onPointerDown={start('angle')} data-handle="angle">
        <sphereGeometry args={[2.4, 14, 14]} />
        <meshBasicMaterial color={drag === 'angle' ? warn : accent} depthTest={false} />
      </mesh>
      <mesh position={geo.startPos} onPointerDown={start('start')} data-handle="start">
        <boxGeometry args={[3, 3, 3]} />
        <meshBasicMaterial color={drag === 'start' ? warn : accent} depthTest={false} />
      </mesh>
      <mesh position={geo.endPos} onPointerDown={start('end')} data-handle="end">
        <boxGeometry args={[3, 3, 3]} />
        <meshBasicMaterial color={drag === 'end' ? warn : accent} depthTest={false} />
      </mesh>
    </group>
  );
}

function edgeLength(m: SmModel, i: number): number {
  const c = m.base.contour, a = c[i], b = c[(i + 1) % c.length];
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Red marker at the worst point of every colliding pair, drawn through the part. */
function CollisionMarks({ model, t }: { model: SmModel; t: number }) {
  const col = useFoldCollisions(model);
  const bad = useCssColor('--bad', '#ef4444');
  const size = Math.max(1.5, 1.2 * t);
  const language = useI18nStore((s) => s.language);
  const name = (id: string) => (id === 'base' ? t12(language, 'Base flange', 'Taban flanşı') : flangeOf(model, id)?.name ?? id);
  return (
    <>
      {col.map((c, i) => (
        <group key={`${c.a}|${c.b}|${i}`} position={c.at}>
          <mesh renderOrder={5}>
            <sphereGeometry args={[size, 16, 12]} />
            <meshBasicMaterial color={bad} transparent opacity={0.85} depthTest={false} />
          </mesh>
          <Html position={[size * 1.4, size * 1.4, 0]} zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
            <div data-testid="sm-collision-marker" className="whitespace-nowrap rounded border border-[var(--line)] bg-[var(--bg-1)] px-1 font-mono text-[10px] text-[var(--bad)]">{name(c.a)} ↔ {name(c.b)}</div>
          </Html>
        </group>
      ))}
    </>
  );
}

function Scene({ model, res }: { model: SmModel; res: SmResult }) {
  const tool = useSmStore((s) => s.tool);
  const hover = useSmStore((s) => s.hoverEdge);
  // sheet colour: a fixed steel grey so the part stays lit and readable in every theme (--alu is near black in the light themes)
  const accent = '#aab4bf';
  const ink = useCssColor('--ink', '#222222');
  const cyan = useCssColor('--cyan', '#22d3ee');
  const warn = useCssColor('--warn', '#f59e0b');
  const lineC = useCssColor('--line', '#444444');
  const t = model.settings.thickness;

  const edges = useMemo(() => res.edges.map((e) => {
    const tipEdge = e.kind === 'flange-tip';
    const dx = tipEdge ? -1e-4 : 0;
    const A = tipEdge ? foldPoint(model, res, { x: e.a.x + e.n.x * dx, y: e.a.y + e.n.y * dx }, 0) : { x: e.a.x, y: t, z: -e.a.y };
    const B = tipEdge ? foldPoint(model, res, { x: e.b.x + e.n.x * dx, y: e.b.y + e.n.y * dx }, 0) : { x: e.b.x, y: t, z: -e.b.y };
    return { ref: e, pts: [w3(A), w3(B)] as [[number, number, number], [number, number, number]] };
  }), [res, model, t]);

  const onEdgeClick = (ref: (typeof edges)[number]['ref']) => {
    const st = useSmStore.getState();
    if (st.tool !== 'flange' || !st.model) return;
    const parent = ref.kind === 'base' ? { kind: 'base' as const, edge: ref.edge! } : { kind: 'flange' as const, id: ref.flangeId! };
    const r = addFlange(st.model, parent, { radius: undefined });
    st.commit(r.model);
    st.set({ selectedId: r.id, tool: 'select', hoverEdge: null });
  };

  const onFace = (p: V2) => clickFlatPoint(p);

  // screen-space edge picking: nearest edge within a few pixels of the pointer
  const { gl, camera } = useThree();
  useEffect(() => {
    if (tool !== 'flange') return;
    const el = gl.domElement;
    const nearest = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const mx = ev.clientX - r.left, my = ev.clientY - r.top;
      const toScreen = (p: [number, number, number]) => { const v = new THREE.Vector3(...p).project(camera); return { x: ((v.x + 1) / 2) * r.width, y: ((1 - v.y) / 2) * r.height }; };
      let best: { id: string; d: number } | null = null;
      for (const e of edges) {
        const a = toScreen(e.pts[0]), b = toScreen(e.pts[1]);
        const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
        const t = l2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((mx - a.x) * dx + (my - a.y) * dy) / l2));
        const d = Math.hypot(mx - a.x - t * dx, my - a.y - t * dy);
        if (d < 12 && (!best || d < best.d)) best = { id: e.ref.id, d };
      }
      return best?.id ?? null;
    };
    let down: [number, number] | null = null;
    const onMove = (ev: PointerEvent) => { const id = nearest(ev); if (useSmStore.getState().hoverEdge !== id) useSmStore.getState().set({ hoverEdge: id }); };
    const onDown = (ev: PointerEvent) => { down = [ev.clientX, ev.clientY]; };
    const onUp = (ev: PointerEvent) => {
      if (!down || Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) > 4) return;
      const id = nearest(ev);
      const e = edges.find((x) => x.ref.id === id);
      if (e) onEdgeClick(e.ref);
    };
    el.addEventListener('pointermove', onMove); el.addEventListener('pointerdown', onDown); el.addEventListener('pointerup', onUp);
    return () => { el.removeEventListener('pointermove', onMove); el.removeEventListener('pointerdown', onDown); el.removeEventListener('pointerup', onUp); };
  }); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <hemisphereLight args={['#ffffff', '#8a97a6', 1.4]} />
      <directionalLight position={[200, 300, 150]} intensity={1.6} />
      <directionalLight position={[-150, 120, -200]} intensity={0.9} />
      <FoldedPart model={model} res={res} onFacePick={onFace} accent={accent} ink={ink} />
      {tool === 'flange' && edges.map(({ ref, pts }) => (
        <Line
          key={ref.id}
          points={pts}
          color={hover === ref.id ? warn : cyan}
          lineWidth={hover === ref.id ? 6 : 4}
          depthTest={false}
        />
      ))}
      <Handles model={model} res={res} accent={cyan} warn={warn} />
      <CollisionMarks model={model} t={t} />
      <gridHelper args={[Math.max(400, 3 * Math.max(res.bounds.x1 - res.bounds.x0, res.bounds.y1 - res.bounds.y0)), 24, lineC, lineC]} position={[(res.bounds.x0 + res.bounds.x1) / 2, -0.6, -(res.bounds.y0 + res.bounds.y1) / 2]} />
    </>
  );
}

function Fit({ res }: { res: SmResult }) {
  const { camera, controls } = useThree();
  const done = useRef(false);
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') (window as unknown as Record<string, unknown>).__smView = { camera, controls };
  });
  useEffect(() => {
    if (done.current || !controls) return;
    done.current = true;
    const cx = (res.bounds.x0 + res.bounds.x1) / 2, cz = -(res.bounds.y0 + res.bounds.y1) / 2;
    const span = Math.max(res.bounds.x1 - res.bounds.x0, res.bounds.y1 - res.bounds.y0, 60);
    camera.position.set(cx + span * 0.9, span * 0.9, cz + span * 1.1);
    camera.lookAt(cx, 10, cz);
    const c = controls as unknown as { target?: THREE.Vector3; update?: () => void } | null;
    c?.target?.set(cx, 10, cz);
    c?.update?.();
  }, [camera, controls, res]);
  return null;
}

/**
 * The shell lays this viewport out after the canvas has mounted, and the canvas measures its box once;
 * a size change is therefore forwarded as a window resize so the renderer re-fits (black viewport otherwise).
 */
function useRefitOnResize(ref: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fire = () => window.dispatchEvent(new Event('resize'));
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fire) : null;
    ro?.observe(el);
    const timers = [60, 300, 900].map((ms) => window.setTimeout(fire, ms));
    return () => { ro?.disconnect(); timers.forEach((t) => window.clearTimeout(t)); };
  }, [ref]);
}

export function SheetMetalViewport() {
  const box = useRef<HTMLDivElement>(null);
  useRefitOnResize(box);
  const model = useSmStore((s) => s.model);
  const res = useModelResult(model);
  const tool = useSmStore((s) => s.tool);
  if (!model || !res) return null;
  return (
    <div ref={box} className="absolute inset-0" data-testid="sm-viewport" data-tool={tool} style={{ cursor: tool === 'select' ? 'default' : 'crosshair' }}>
      <ViewportGuard>
      <Canvas camera={{ position: [200, 200, 200], fov: 40, near: 1, far: 8000 }} raycaster={{ params: { Line2: { threshold: 8 } } as never }} gl={{ antialias: true }}>
        <ContextLossWatcher />
        <Scene model={model} res={res} />
        <Fit res={res} />
        <OrbitControls makeDefault enableDamping dampingFactor={0.08} />
      </Canvas>
      </ViewportGuard>
    </div>
  );
}
