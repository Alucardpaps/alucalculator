'use client';
/**
 * Freeform viewport: subdivision-surface display, cage overlay, element picking with hover,
 * box / loop / ring selection, modal G / R / S transforms (axis lock, numeric entry, snapping,
 * proportional editing), translate / rotate / scale gizmo, loop cut preview and sculpt brushes.
 *
 * Mouse: left = select / box / brush, right = orbit, middle = pan, wheel = zoom.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, TransformControls, Line } from '@react-three/drei';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import { usePartColors } from '@/cad/part/theme';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import {
  type FMesh, type V3, mirror as mirrorMesh, triangulate, triangleFaces, topology, parseEdge, edgeKey, faceCentroid, faceNormal,
  edgeRing, extrudeFaces, add, sub, mul, norm,
} from './mesh';
import { subdivide } from './subdivide';
import { softWeights, applyTransform, rotationMatrix, scaleMatrix, IDENTITY, brush, type Mat3 } from './sculpt';
import { useFreeformStore, present, selectedVerts, type CageState } from './freeformStore';

// BVH-accelerated picking on the cage triangles (installed once)
const bvhGeometry = THREE.BufferGeometry.prototype as unknown as { computeBoundsTree: unknown; disposeBoundsTree: unknown };
if (!bvhGeometry.computeBoundsTree) {
  bvhGeometry.computeBoundsTree = computeBoundsTree;
  bvhGeometry.disposeBoundsTree = disposeBoundsTree;
  THREE.Mesh.prototype.raycast = acceleratedRaycast;
}

/** final display mesh of a cage: mirror modifiers, then subdivision */
export function displayMesh(s: CageState): FMesh {
  let m = s.mesh;
  for (const a of s.mirror) m = mirrorMesh(m, a);
  return subdivide(m, s.subdiv);
}

export function meshToGeometry(m: FMesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(triangulate(m), 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

type Hover = { kind: 'vertex'; id: number } | { kind: 'edge'; id: string } | { kind: 'face'; id: number } | null;

interface Modal {
  op: 'G' | 'R' | 'S';
  base: CageState;
  w: Float32Array;
  pivot: V3;
  start: { x: number; y: number };
  axis: V3 | null;
  /** extrude grab: locked to this direction, Esc keeps the extrusion at zero */
  num: string;
}

const AXES: V3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

function CameraGrab({ onCamera }: { onCamera: (c: THREE.Camera, controls: { target: THREE.Vector3; update: () => void } | null) => void }) {
  const { camera, controls } = useThree();
  useEffect(() => { onCamera(camera, controls as unknown as { target: THREE.Vector3; update: () => void } | null); }, [camera, controls, onCamera]);
  return null;
}

export function FreeformViewport() {
  const colors = usePartColors();
  const language = useI18nStore((s) => s.language);
  const st = useFreeformStore();
  const cage = present(st);
  const { mesh } = cage;
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const camRef = useRef<THREE.Camera | null>(null);
  const ctrlRef = useRef<{ target: THREE.Vector3; update: () => void } | null>(null);
  /** frame the displayed surface (F / Fit) */
  const frame = () => {
    const cam = camRef.current as THREE.PerspectiveCamera | null;
    const ctl = ctrlRef.current;
    if (!cam || !ctl) return;
    surface.computeBoundingSphere();
    const bs = surface.boundingSphere!;
    const dir = cam.position.clone().sub(ctl.target).normalize();
    // fit the sphere in the narrower of the vertical and horizontal fields of view
    const vfov = ((cam.fov || 40) * Math.PI) / 180;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * (cam.aspect || 1));
    const dist = (bs.radius / Math.sin(Math.min(vfov, hfov) / 2)) * 1.15;
    ctl.target.copy(bs.center);
    cam.position.copy(bs.center).addScaledVector(dir, dist);
    ctl.update();
  };
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const [hover, setHover] = useState<Hover>(null);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [modal, setModal] = useState<Modal | null>(null);
  const cutArmed = st.cutArmed;
  const setCutArmed = (v: boolean | ((x: boolean) => boolean)) => { const s = useFreeformStore.getState(); s.set({ cutArmed: typeof v === 'function' ? v(s.cutArmed) : v }); };
  const [gizmoMode, setGizmoMode] = useState<'translate' | 'rotate' | 'scale'>('translate');
  const modalRef = useRef<Modal | null>(null);
  modalRef.current = modal;
  const mouse = useRef({ x: 0, y: 0 });
  const down = useRef<{ x: number; y: number; button: number } | null>(null);
  const strokeBase = useRef<CageState | null>(null);
  const lastHit = useRef<V3 | null>(null);

  const baseName = st.baseName;
  const partId = st.partId;
  // ── geometry (memoised on the cage) ──
  const surface = useMemo(() => meshToGeometry(displayMesh(cage)), [cage]);
  // frame a newly loaded cage (primitive / converted part / reopened part)
  useEffect(() => { const id = window.setTimeout(() => frameRef.current(), 60); return () => window.clearTimeout(id); }, [baseName, partId]);
  const pickGeom = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(triangulate(mesh), 3));
    (g as unknown as { computeBoundsTree: () => void }).computeBoundsTree();
    return g;
  }, [mesh]);
  useEffect(() => () => { (pickGeom as unknown as { disposeBoundsTree?: () => void }).disposeBoundsTree?.(); }, [pickGeom]);
  const triFace = useMemo(() => triangleFaces(mesh), [mesh]);
  // the BVH reorders triangles through an index buffer: map a hit back to the original triangle
  const faceOfHit = (faceIndex: number) => {
    const idx = pickGeom.index;
    return triFace[idx ? Math.floor(idx.getX(faceIndex * 3) / 3) : faceIndex];
  };
  const pickMesh = useMemo(() => new THREE.Mesh(pickGeom, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })), [pickGeom]);
  const topo = useMemo(() => topology(mesh), [mesh]);
  const edgeList = useMemo(() => [...topo.edges.keys()], [topo]);
  const wire = useMemo(() => {
    const p = new Float32Array(edgeList.length * 6);
    edgeList.forEach((k, i) => { const [a, b] = parseEdge(k); p.set(mesh.v[a], i * 6); p.set(mesh.v[b], i * 6 + 3); });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    return g;
  }, [edgeList, mesh]);
  const creased = useMemo(() => edgeList.filter((k) => (mesh.crease[k] || 0) > 0), [edgeList, mesh]);
  const points = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(mesh.v.flat()), 3));
    return g;
  }, [mesh]);
  const selFacesGeom = useMemo(() => {
    const faces = st.mode === 'face' ? st.sel.faces : [];
    if (!faces.length) return null;
    return meshToGeometry({ v: mesh.v, f: faces.map((i) => mesh.f[i]).filter(Boolean), crease: {} });
  }, [st.sel, st.mode, mesh]);
  const hoverFaceGeom = useMemo(() => (hover?.kind === 'face' && mesh.f[hover.id] ? meshToGeometry({ v: mesh.v, f: [mesh.f[hover.id]], crease: {} }) : null), [hover, mesh]);
  const ringPreview = useMemo(() => {
    if (!cutArmed || hover?.kind !== 'edge') return null;
    const r = edgeRing(mesh, hover.id);
    return r.edges.map(([a, b]) => mul(add(mesh.v[a], mesh.v[b]), 0.5));
  }, [cutArmed, hover, mesh]);
  const selVerts = useMemo(() => selectedVerts(mesh, st.sel, st.mode), [mesh, st.sel, st.mode]);
  const pivot = useMemo<V3 | null>(() => {
    if (!selVerts.length) return null;
    let c: V3 = [0, 0, 0];
    for (const i of selVerts) c = add(c, mesh.v[i]);
    return mul(c, 1 / selVerts.length);
  }, [selVerts, mesh]);

  // ── screen helpers ──
  const rect = () => wrapRef.current!.getBoundingClientRect();
  const project = (p: V3) => {
    const r = rect();
    const v = new THREE.Vector3(...p).project(camRef.current!);
    return { x: (v.x * 0.5 + 0.5) * r.width, y: (-v.y * 0.5 + 0.5) * r.height, z: v.z };
  };
  const rayAt = (x: number, y: number) => {
    const r = rect();
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((x / r.width) * 2 - 1, -(y / r.height) * 2 + 1), camRef.current!);
    return rc;
  };
  const worldOnViewPlane = (x: number, y: number, through: V3): V3 => {
    const rc = rayAt(x, y);
    const n = new THREE.Vector3();
    camRef.current!.getWorldDirection(n);
    const pl = new THREE.Plane().setFromNormalAndCoplanarPoint(n, new THREE.Vector3(...through));
    const hit = new THREE.Vector3();
    return rc.ray.intersectPlane(pl, hit) ? [hit.x, hit.y, hit.z] : through;
  };
  const camDist = (p: V3) => camRef.current!.position.distanceTo(new THREE.Vector3(...p));

  /** element under the cursor in the active mode (front-most only) */
  const pick = (x: number, y: number): Hover => {
    if (!camRef.current || !wrapRef.current) return null;
    const hits = rayAt(x, y).intersectObject(pickMesh, false);
    const faceHit = hits[0];
    const front = faceHit ? faceHit.distance : Infinity;
    const tol = (front === Infinity ? 1e9 : front * 0.03);
    if (st.mode === 'face' && !cutArmed) return faceHit && faceHit.faceIndex != null ? { kind: 'face', id: faceOfHit(faceHit.faceIndex) } : null;
    if (st.mode === 'vertex' && !cutArmed) {
      let best = -1, bd = 12;
      mesh.v.forEach((p, i) => {
        const s = project(p);
        if (s.z > 1) return;
        const d = Math.hypot(s.x - x, s.y - y);
        if (d < bd && camDist(p) <= front + tol) { bd = d; best = i; }
      });
      return best >= 0 ? { kind: 'vertex', id: best } : null;
    }
    let best: string | null = null, bd = 10;
    for (const k of edgeList) {
      const [a, b] = parseEdge(k);
      const A = project(mesh.v[a]), B = project(mesh.v[b]);
      if (A.z > 1 || B.z > 1) continue;
      const dx = B.x - A.x, dy = B.y - A.y, L2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - A.x) * dx + (y - A.y) * dy) / L2));
      const d = Math.hypot(A.x + t * dx - x, A.y + t * dy - y);
      // visibility judged at the point of the edge under the cursor, not at its midpoint
      if (d < bd && camDist(add(mesh.v[a], mul(sub(mesh.v[b], mesh.v[a]), t))) <= front + tol) { bd = d; best = k; }
    }
    return best ? { kind: 'edge', id: best } : null;
  };

  // ── modal transforms ──
  const beginModal = (op: Modal['op'], axis: V3 | null = null, base?: CageState) => {
    const s = useFreeformStore.getState();
    const b = base ?? present(s);
    const verts = selectedVerts(b.mesh, s.sel, s.mode);
    if (!verts.length) return;
    let c: V3 = [0, 0, 0];
    for (const i of verts) c = add(c, b.mesh.v[i]);
    const w = softWeights(b.mesh, verts, s.proportional.on ? s.proportional.radius : 0, s.proportional.falloff);
    setModal({ op, base: b, w, pivot: mul(c, 1 / verts.length), start: { ...mouse.current }, axis, num: '' });
  };

  const modalResult = (md: Modal, x: number, y: number): CageState => {
    const s = useFreeformStore.getState();
    const numeric = md.num !== '' && md.num !== '-' ? Number(md.num) : null;
    let M: Mat3 = IDENTITY, t: V3 = [0, 0, 0];
    if (md.op === 'G') {
      let d = sub(worldOnViewPlane(x, y, md.pivot), worldOnViewPlane(md.start.x, md.start.y, md.pivot));
      if (md.axis) d = mul(md.axis, numeric ?? (d[0] * md.axis[0] + d[1] * md.axis[1] + d[2] * md.axis[2]));
      else if (numeric !== null) d = [numeric, 0, 0];
      // Ctrl: snap the pivot onto the vertex under the cursor
      if (ctrlHeld.current && hover?.kind === 'vertex' && !selVerts.includes(hover.id)) d = sub(md.base.mesh.v[hover.id], md.pivot);
      else if (s.snap.on && s.snap.step > 0) d = d.map((x) => Math.round(x / s.snap.step) * s.snap.step) as V3;
      t = d;
    } else if (md.op === 'R') {
      const c = project(md.pivot);
      let ang = Math.atan2(y - c.y, x - c.x) - Math.atan2(md.start.y - c.y, md.start.x - c.x);
      if (numeric !== null) ang = (numeric * Math.PI) / 180;
      else if (s.snap.on) ang = Math.round(ang / (Math.PI / 36)) * (Math.PI / 36); // 5° steps
      const view = new THREE.Vector3();
      camRef.current!.getWorldDirection(view);
      M = rotationMatrix(md.axis ?? [-view.x, -view.y, -view.z], -ang);
    } else {
      const c = project(md.pivot);
      let k = Math.hypot(x - c.x, y - c.y) / Math.max(1, Math.hypot(md.start.x - c.x, md.start.y - c.y));
      if (numeric !== null) k = numeric;
      else if (s.snap.on) k = Math.round(k * 10) / 10;
      M = scaleMatrix(md.axis ? [md.axis[0] ? k : 1, md.axis[1] ? k : 1, md.axis[2] ? k : 1] : [k, k, k]);
    }
    return { ...md.base, mesh: { ...md.base.mesh, v: applyTransform(md.base.mesh.v, md.w, md.pivot, M, t) } };
  };

  const ctrlHeld = useRef(false);

  // keep the live preview in sync with the modal (mouse move / numeric / axis changes)
  useEffect(() => {
    if (!modal) return;
    useFreeformStore.getState().setLive(modalResult(modal, mouse.current.x, mouse.current.y));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modal]);

  const confirmModal = () => { useFreeformStore.getState().commitLive(); setModal(null); };
  const cancelModal = () => { useFreeformStore.getState().setLive(null); setModal(null); };

  // ── keyboard ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      ctrlHeld.current = e.ctrlKey || e.metaKey;
      const tgt = e.target as HTMLElement;
      if (tgt?.closest?.('input,textarea,select,[contenteditable=true]')) return;
      if (!wrapRef.current || wrapRef.current.offsetParent === null) return;
      const s = useFreeformStore.getState();
      const k = e.key.toLowerCase();
      const md = modalRef.current;
      // keys this workspace uses never reach the studio shell (its Esc leaves the mode, W/E/R pick tools)
      const mine = (e.ctrlKey || e.metaKey) ? ['z', 'y', 'r', 'b', 'l', '+', '=', '-'].includes(k) : /^(escape|enter|[0-9.,-]|decimal|g|r|s|e|i|f|m|x|y|z|a|o|d|l|n|p|\[|\]|delete|home|backspace)$/.test(k);
      if (mine) e.stopImmediatePropagation();
      if (md) {
        e.preventDefault();
        if (k === 'escape') return cancelModal();
        if (k === 'enter') return confirmModal();
        if (k === 'x' || k === 'y' || k === 'z') { const ax = AXES['xyz'.indexOf(k)]; setModal({ ...md, axis: md.axis === ax ? null : ax }); return; }
        // decimal point from '.', ',' (Turkish keyboards) or the keypad
        if (/^[0-9]$/.test(e.key)) { setModal({ ...md, num: md.num + e.key }); return; }
        if ((e.key === '.' || e.key === ',' || e.key === 'Decimal' || e.code === 'Period' || e.code === 'NumpadDecimal' || e.code === 'Comma') && !md.num.includes('.')) { setModal({ ...md, num: (md.num || '0') + '.' }); return; }
        if (e.key === '-') { setModal({ ...md, num: md.num.startsWith('-') ? md.num.slice(1) : '-' + md.num }); return; }
        if (k === 'backspace') { setModal({ ...md, num: md.num.slice(0, -1) }); return; }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); if (e.shiftKey) s.redo(); else s.undo(); return; }
      if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); s.redo(); return; }
      if ((e.ctrlKey || e.metaKey) && k === 'r') { e.preventDefault(); setCutArmed((v) => !v); return; }
      if ((e.ctrlKey || e.metaKey) && k === 'b') { e.preventDefault(); if (!s.bevel()) s.set({ status: t12(language, 'Bevel needs a closed edge loop on quads (Alt+click an edge)', 'Pah için dörtgenler üzerinde kapalı kenar döngüsü gerekir (kenara Alt+tık)') }); return; }
      if ((e.ctrlKey || e.metaKey) && (k === '+' || k === '=' || k === '-')) { e.preventDefault(); s.grow(k === '-' ? -1 : 1); return; }
      if ((e.ctrlKey || e.metaKey) && k === 'l') { e.preventDefault(); s.selectLinked(); return; }
      if (e.ctrlKey || e.metaKey) return;
      // Blender: Shift+D duplicate then grab, L linked, Alt+N flip, Shift+S smooth, Shift+P poke
      if (e.shiftKey && k === 'd') {
        if (!s.duplicate()) { s.set({ status: t12(language, 'Duplicate works on selected faces', 'Çoğaltma seçili yüzlerde çalışır') }); return; }
        beginModal('G');
        return;
      }
      if (k === 'l' && !e.shiftKey) { s.selectLinked(); return; }
      if (e.altKey && k === 'n') { e.preventDefault(); s.flip(); return; }
      if (e.shiftKey && k === 's') { s.smooth(); return; }
      if (e.shiftKey && k === 'p') { s.poke(); return; }
      if (k === 'escape') { if (cutArmed) setCutArmed(false); else s.selectNone(); return; }
      if (k === '1') s.setMode('vertex');
      else if (k === '2') s.setMode('edge');
      else if (k === '3') s.setMode('face');
      else if (k === 'g' || k === 'r' || k === 's') beginModal(k.toUpperCase() as Modal['op']);
      else if (k === 'e') {
        // extrude, then grab along the region normal
        if (s.mode !== 'face' || !s.sel.faces.length) return;
        const m = present(s).mesh;
        let n: V3 = [0, 0, 0];
        for (const fi of s.sel.faces) n = add(n, faceNormal(m, fi));
        const r = extrudeFaces(m, s.sel.faces, 0);
        s.commit({ mesh: r.mesh }, { verts: [], edges: [], faces: r.faces });
        beginModal('G', norm(n), { ...present(useFreeformStore.getState()) });
      } else if (k === 'i') s.inset();
      else if (k === 'f') { if (s.mode === 'face' && s.sel.faces.length === 2) s.bridge(); else s.fill(); }
      else if (k === 'm') s.merge();
      else if (k === 'delete' || k === 'x') s.remove();
      else if (k === 'a') { if (e.altKey) s.selectNone(); else s.selectAll(); }
      else if (k === 'home') frameRef.current();
      else if (k === 'o') s.set({ proportional: { ...s.proportional, on: !s.proportional.on } });
      else if (k === '[' || k === ']') s.set({ proportional: { ...s.proportional, radius: Math.max(0.5, s.proportional.radius * (k === ']' ? 1.2 : 1 / 1.2)) } });
    };
    const onUp = (e: KeyboardEvent) => { ctrlHeld.current = e.ctrlKey || e.metaKey; };
    // capture phase, so the workspace sees its keys before the shell's handlers
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onUp);
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('keyup', onUp); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cutArmed, language]);

  // ── pointer ──
  const local = (e: React.PointerEvent) => { const r = rect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const onPointerDown = (e: React.PointerEvent) => {
    const p = local(e);
    mouse.current = p;
    if (modal) {
      if (e.button === 0) confirmModal(); else cancelModal();
      return;
    }
    if (e.button !== 0) return;
    down.current = { ...p, button: 0 };
    const s = useFreeformStore.getState();
    if (s.sculpt.on) {
      strokeBase.current = present(s);
      lastHit.current = null;
      dabAt(p.x, p.y, e.ctrlKey);
    }
  };
  const dabAt = (x: number, y: number, invert: boolean) => {
    const s = useFreeformStore.getState();
    const hit = rayAt(x, y).intersectObject(pickMesh, false)[0];
    if (!hit) return;
    const centre: V3 = [hit.point.x, hit.point.y, hit.point.z];
    const curState = present(s);
    const drag = lastHit.current ? sub(centre, lastHit.current) : undefined;
    if (s.sculpt.brush === 'grab' && !drag) { lastHit.current = centre; return; }
    const v = brush(curState.mesh, {
      kind: s.sculpt.brush, centre: s.sculpt.brush === 'grab' ? lastHit.current! : centre, radius: s.sculpt.radius, strength: s.sculpt.strength,
      drag, invert, symmetry: s.sculpt.symmetry,
    });
    lastHit.current = centre;
    s.setLive({ ...curState, mesh: { ...curState.mesh, v } });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const p = local(e);
    mouse.current = p;
    if (modal) { useFreeformStore.getState().setLive(modalResult(modal, p.x, p.y)); return; }
    const s = useFreeformStore.getState();
    if (down.current && s.sculpt.on) { dabAt(p.x, p.y, e.ctrlKey); return; }
    if (down.current && Math.hypot(p.x - down.current.x, p.y - down.current.y) > 5) {
      setBox({ x0: down.current.x, y0: down.current.y, x1: p.x, y1: p.y });
      return;
    }
    setHover(pick(p.x, p.y));
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const s = useFreeformStore.getState();
    const d = down.current;
    down.current = null;
    if (!d) return;
    if (s.sculpt.on) { s.commitLive(); strokeBase.current = null; return; }
    if (box) {
      const x0 = Math.min(box.x0, box.x1), x1 = Math.max(box.x0, box.x1), y0 = Math.min(box.y0, box.y1), y1 = Math.max(box.y0, box.y1);
      const inside = (p: V3) => { const q = project(p); return q.z <= 1 && q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1; };
      const add_ = e.shiftKey;
      const sel = { verts: add_ ? s.sel.verts : [], edges: add_ ? s.sel.edges : [], faces: add_ ? s.sel.faces : [] };
      if (s.mode === 'vertex') sel.verts = [...new Set([...sel.verts, ...mesh.v.map((p, i) => (inside(p) ? i : -1)).filter((i) => i >= 0)])];
      else if (s.mode === 'edge') sel.edges = [...new Set([...sel.edges, ...edgeList.filter((k) => parseEdge(k).every((i) => inside(mesh.v[i])))])];
      else sel.faces = [...new Set([...sel.faces, ...mesh.f.map((_, i) => (inside(faceCentroid(mesh, i)) ? i : -1)).filter((i) => i >= 0)])];
      s.setSel(sel);
      setBox(null);
      return;
    }
    const h = pick(local(e).x, local(e).y);
    if (cutArmed) {
      if (h?.kind === 'edge') { s.cutLoop(h.id); setCutArmed(false); }
      return;
    }
    if (!h) { if (!e.shiftKey) s.selectNone(); return; }
    if (h.kind === 'edge' && e.altKey) { if (e.ctrlKey) s.selectRing(h.id, e.shiftKey); else s.selectLoop(h.id, e.shiftKey); return; }
    if (h.kind === 'face' && e.altKey) {
      // face loop through the face edge nearest the cursor
      const f = mesh.f[h.id];
      const cur = local(e);
      let bestK = '', bd = Infinity;
      for (let i = 0; i < f.length; i++) {
        const A = project(mesh.v[f[i]]), B = project(mesh.v[f[(i + 1) % f.length]]);
        const d = Math.hypot((A.x + B.x) / 2 - cur.x, (A.y + B.y) / 2 - cur.y);
        if (d < bd) { bd = d; bestK = edgeKey(f[i], f[(i + 1) % f.length]); }
      }
      // the ring crossing the edge opposite the nearest one runs along the cursor direction
      if (bestK) s.selectLoop(bestK, e.shiftKey);
      return;
    }
    s.toggle(h.kind === 'vertex' ? 'verts' : h.kind === 'edge' ? 'edges' : 'faces', h.id, e.shiftKey);
  };

  // ── gizmo ──
  const gizmoObj = useMemo(() => new THREE.Object3D(), []);
  const gizmoStart = useRef<{ base: CageState; w: Float32Array; pivot: V3 } | null>(null);
  useEffect(() => { if (pivot && !gizmoStart.current) { gizmoObj.position.set(...pivot); gizmoObj.quaternion.identity(); gizmoObj.scale.set(1, 1, 1); } }, [pivot, gizmoObj]);
  const onGizmoChange = () => {
    const g = gizmoStart.current;
    if (!g) return;
    let M: Mat3 = IDENTITY, t: V3 = [0, 0, 0];
    const s = useFreeformStore.getState();
    if (gizmoMode === 'translate') {
      t = sub([gizmoObj.position.x, gizmoObj.position.y, gizmoObj.position.z], g.pivot);
      if (s.snap.on && s.snap.step > 0) t = t.map((x) => Math.round(x / s.snap.step) * s.snap.step) as V3;
    } else if (gizmoMode === 'rotate') {
      const e = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(gizmoObj.quaternion)).elements;
      M = [e[0], e[3], e[6], e[1], e[4], e[7], e[2], e[5], e[8]];
    } else M = scaleMatrix([gizmoObj.scale.x, gizmoObj.scale.y, gizmoObj.scale.z]);
    s.setLive({ ...g.base, mesh: { ...g.base.mesh, v: applyTransform(g.base.mesh.v, g.w, g.pivot, M, t) } });
  };

  const showGizmo = !!pivot && !modal && !st.sculpt.on && !cutArmed;
  const axisLabel = modal?.axis ? (modal.axis === AXES[0] ? 'X' : modal.axis === AXES[1] ? 'Y' : modal.axis === AXES[2] ? 'Z' : 'N') : '';

  return (
    <div ref={wrapRef} className="relative h-full w-full select-none" style={{ background: colors.bg }}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
      onPointerLeave={() => setHover(null)} onContextMenu={(e) => e.preventDefault()}>
      <Canvas camera={{ position: [55, 45, 65], fov: 40, near: 0.1, far: 5000 }} dpr={[1, 2]} gl={{ antialias: true, preserveDrawingBuffer: true }}>
        <CameraGrab onCamera={(c, ctl) => { camRef.current = c; ctrlRef.current = ctl; }} />
        <ambientLight intensity={0.55} />
        <hemisphereLight args={['#ffffff', '#444444', 0.45]} />
        <directionalLight position={[60, 90, 70]} intensity={1.0} />
        <directionalLight position={[-70, -30, -50]} intensity={0.35} />
        <OrbitControls makeDefault enableDamping={false} mouseButtons={{ LEFT: undefined as unknown as THREE.MOUSE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE }} />
        <gridHelper args={[200, 40, colors.line, colors.line]} position={[0, -0.01, 0]} />
        <mesh geometry={surface}>
          <meshStandardMaterial color={colors.body} metalness={0.15} roughness={0.55} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={1} polygonOffsetUnits={1} />
        </mesh>
        <lineSegments geometry={wire}>
          <lineBasicMaterial color={colors.ink} transparent opacity={0.55} />
        </lineSegments>
        {creased.map((k) => { const [a, b] = parseEdge(k); return <Line key={k} points={[mesh.v[a], mesh.v[b]]} color={colors.bad} lineWidth={2.5} />; })}
        {st.mode === 'vertex' && (
          <points geometry={points}>
            <pointsMaterial color={colors.ink} size={5} sizeAttenuation={false} />
          </points>
        )}
        {st.mode === 'vertex' && st.sel.verts.map((i) => mesh.v[i] && (
          <mesh key={i} position={mesh.v[i]}><sphereGeometry args={[0.6, 8, 6]} /><meshBasicMaterial color={colors.warn} depthTest={false} /></mesh>
        ))}
        {st.mode === 'edge' && st.sel.edges.map((k) => { const [a, b] = parseEdge(k); return mesh.v[a] && mesh.v[b] ? <Line key={k} points={[mesh.v[a], mesh.v[b]]} color={colors.warn} lineWidth={3.5} depthTest={false} /> : null; })}
        {selFacesGeom && (
          <mesh geometry={selFacesGeom} renderOrder={2}>
            <meshBasicMaterial color={colors.warn} transparent opacity={0.45} side={THREE.DoubleSide} depthWrite={false} polygonOffset polygonOffsetFactor={-1} />
          </mesh>
        )}
        {hover?.kind === 'vertex' && mesh.v[hover.id] && <mesh position={mesh.v[hover.id]}><sphereGeometry args={[0.8, 10, 8]} /><meshBasicMaterial color={colors.cyan} depthTest={false} /></mesh>}
        {hover?.kind === 'edge' && (() => { const [a, b] = parseEdge(hover.id); return mesh.v[a] && mesh.v[b] ? <Line points={[mesh.v[a], mesh.v[b]]} color={colors.cyan} lineWidth={4} depthTest={false} /> : null; })()}
        {hoverFaceGeom && (
          <mesh geometry={hoverFaceGeom} renderOrder={3}>
            <meshBasicMaterial color={colors.cyan} transparent opacity={0.35} side={THREE.DoubleSide} depthWrite={false} polygonOffset polygonOffsetFactor={-2} />
          </mesh>
        )}
        {ringPreview && ringPreview.length > 1 && <Line points={[...ringPreview, ringPreview[0]]} color={colors.cyan} lineWidth={2} dashed dashSize={1.5} gapSize={1} depthTest={false} />}
        <primitive object={gizmoObj} />
        {showGizmo && (
          <TransformControls object={gizmoObj} mode={gizmoMode} size={0.8}
            onMouseDown={() => {
              const s = useFreeformStore.getState();
              const b = present(s);
              const verts = selectedVerts(b.mesh, s.sel, s.mode);
              gizmoStart.current = { base: b, w: softWeights(b.mesh, verts, s.proportional.on ? s.proportional.radius : 0, s.proportional.falloff), pivot: pivot! };
            }}
            onObjectChange={onGizmoChange}
            onMouseUp={() => { useFreeformStore.getState().commitLive(); gizmoStart.current = null; }}
          />
        )}
      </Canvas>

      <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => frameRef.current()}
        className="absolute right-2 top-2 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] px-2 py-0.5 font-mono text-[10px] text-[var(--alu)] hover:text-[var(--ink)]">
        {t12(language, 'Fit (Home)', 'Sığdır (Home)')}
      </button>
      {box && (
        <div className="pointer-events-none absolute border border-[var(--cyan)] bg-[var(--cyan)]/10"
          style={{ left: Math.min(box.x0, box.x1), top: Math.min(box.y0, box.y1), width: Math.abs(box.x1 - box.x0), height: Math.abs(box.y1 - box.y0) }} />
      )}
      <div className="pointer-events-none absolute left-2 top-2 flex flex-col gap-1 font-mono text-[11px]">
        {modal && (
          <div className="rounded-[var(--radius-s)] border border-[var(--cyan)] bg-[var(--bg-1)] px-2 py-1 text-[var(--ink)]">
            {modal.op === 'G' ? t12(language, 'Move', 'Taşı') : modal.op === 'R' ? t12(language, 'Rotate', 'Döndür') : t12(language, 'Scale', 'Ölçekle')}
            {axisLabel && ` · ${axisLabel}`}{modal.num && ` · ${modal.num}`}
            <span className="text-[var(--muted)]"> — X/Y/Z {t12(language, 'axis', 'eksen')} · {t12(language, 'type a value', 'değer yazın')} · Enter / Esc</span>
          </div>
        )}
        {cutArmed && <div className="rounded-[var(--radius-s)] border border-[var(--cyan)] bg-[var(--bg-1)] px-2 py-1 text-[var(--ink)]">{t12(language, 'Loop cut: click an edge (Esc cancels)', 'Döngü kesme: bir kenara tıklayın (Esc iptal)')}</div>}
        {st.status && <div className="rounded-[var(--radius-s)] border border-[var(--warn)] bg-[var(--bg-1)] px-2 py-1 text-[var(--warn)]">{st.status}</div>}
      </div>
      {showGizmo && (
        <div className="absolute bottom-2 left-2 flex gap-1 font-mono text-[10px]" onPointerDown={(e) => e.stopPropagation()}>
          {(['translate', 'rotate', 'scale'] as const).map((m) => (
            <button key={m} type="button" onClick={() => setGizmoMode(m)}
              className={`rounded-[var(--radius-s)] border px-2 py-0.5 ${gizmoMode === m ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 text-[var(--cyan)]' : 'border-[var(--line)] bg-[var(--bg-1)] text-[var(--alu)]'}`}>
              {m === 'translate' ? 'G' : m === 'rotate' ? 'R' : 'S'}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default FreeformViewport;
