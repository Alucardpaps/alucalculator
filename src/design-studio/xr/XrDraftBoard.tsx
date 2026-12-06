'use client';

/**
 * VR drafting board: draws into the existing 2D CAD document (useCadStore) with the kernel's own
 * entity creators, and renders the document through the kernel's entityPrimitives(). Every stroke is
 * one undo step (store pushHistory via addEntity / removeEntity). The store's auto-save writes the
 * project to IndexedDB, and /cad-editor offers to restore that session, so the drawing opens there.
 *
 * Loaded lazily (React.lazy) only when a board is opened: it pulls in the 2D CAD kernel.
 *
 * Tools: line, circle, arc (drag centre → start, then point the end), rectangle, aligned dimension,
 * erase. Points snap with the desktop OSNAP engine (end, mid, intersection, centre, quadrant, on-curve),
 * strokes lock to 15° steps, else the 5 mm × scale grid (xrDraftSnap.ts); the header shows the active snap
 * and the live length / radius. One-tap auto-dimension, centre marks, clear and DXF export (xrDraftCommands.ts).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { useCadStore } from '@/cad/store/cadStore';
import {
  createLineEntity,
  createCircleEntity,
  createArcEntity,
  createRectangleEntity,
  type CadEntity,
} from '@/cad/kernel/types';
import { entityPrimitives } from '@/cad/kernel/primitives';
import { computeEntityBBox, spatialIndex } from '@/cad/geometry/SpatialIndex';
import { loadAutoSaveFromIndexedDb } from '@/cad/persistence/cadIndexedDb';
import { t12, t12f } from '@/locales/t12';
import { DRAFT_SCALES, useXrUiStore } from './xrUiStore';
import { XR_UI, XrPanel, type XrPanelButton } from './XrCanvasUi';
import { beginStroke, endStroke, moveStroke, uvToBoardLocal } from './xrDraftStroke';
import type { XrIcon } from './xrIcons';
import type { DraftTool } from './xrUiStore';

const noRaycastFn = () => null;
import { useDraftBridge, draftActions } from './xrDraftBridge';
import { goBackToRoom } from './xrActions';
import { SNAP_LABEL, snapDraft, strokeReadout, type DraftSnap } from './xrDraftSnap';
import { autoDimensionAll, centreMarksAll, clearDrawing, exportDrawingDxf } from './xrDraftCommands';
import { applySize, sizeFields, type SizeKey } from './xrDraftExact';
import { keypadPress, parseKeypadValue, type KeypadKey } from './xrKeypad';
import {
  type BoardView,
  type DraftPrim,
  type P2,
  dimensionTextPoint,
  fitView,
  gridStepMm,
  mmToUv,
  nearestEntity,
  uvToMm,
} from './xrDraftMath';

const BOARD_W = 1.2;
const BOARD_H = 0.8;
const CW = 2048;
const CH = Math.round((CW * BOARD_H) / BOARD_W);
const PREVIEW_POINTS = 65;
const ENTITY_COLOR = '#ffffff';
const noRaycast = () => null;

type Prim = DraftPrim & { kind: string; [k: string]: unknown };

function primsOf(e: CadEntity): Prim[] {
  try {
    return entityPrimitives(e) as unknown as Prim[];
  } catch {
    return [];
  }
}

/** Draws grid + entities of the document on the board canvas (only when the drawing or view changes). */
function drawBoard(g: CanvasRenderingContext2D, entities: CadEntity[], view: BoardView) {
  const toPx = (p: P2) => {
    const uv = mmToUv(p, view);
    return { x: uv.x * CW, y: (1 - uv.y) * CH };
  };
  const pxPerMm = CW / (BOARD_W * 1000 * view.scale);
  g.fillStyle = '#0f1318';
  g.fillRect(0, 0, CW, CH);
  // grid: minor = 2 × snap step, major every 5 minor lines
  const step = gridStepMm(view.scale) * 2;
  const tl = uvToMm(0, 1, view);
  const br = uvToMm(1, 0, view);
  for (let x = Math.ceil(tl.x / step) * step, i = 0; x <= br.x && i < 400; x += step, i++) {
    const p = toPx({ x, y: 0 });
    g.strokeStyle = Math.round(x / step) % 5 === 0 ? '#2a323d' : '#1a2028';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(p.x, 0);
    g.lineTo(p.x, CH);
    g.stroke();
  }
  for (let y = Math.ceil(br.y / step) * step, i = 0; y <= tl.y && i < 400; y += step, i++) {
    const p = toPx({ x: 0, y });
    g.strokeStyle = Math.round(y / step) % 5 === 0 ? '#2a323d' : '#1a2028';
    g.beginPath();
    g.moveTo(0, p.y);
    g.lineTo(CW, p.y);
    g.stroke();
  }
  // origin axes
  const o = toPx({ x: 0, y: 0 });
  g.strokeStyle = '#3a4452';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(o.x, 0);
  g.lineTo(o.x, CH);
  g.moveTo(0, o.y);
  g.lineTo(CW, o.y);
  g.stroke();

  for (const e of entities) {
    if (e.isVisible === false) continue;
    g.strokeStyle = e.color || ENTITY_COLOR;
    g.fillStyle = e.color || ENTITY_COLOR;
    for (const pr of primsOf(e)) {
      g.lineWidth = pr.style === 'thin' ? 2 : 4;
      g.setLineDash(pr.style === 'center' ? [24, 8, 4, 8] : pr.style === 'hidden' || pr.style === 'dashed' ? [14, 10] : []);
      g.beginPath();
      if (pr.kind === 'line') {
        const a = toPx(pr.a as P2);
        const b = toPx(pr.b as P2);
        g.moveTo(a.x, a.y);
        g.lineTo(b.x, b.y);
        g.stroke();
      } else if (pr.kind === 'circle') {
        const c = toPx(pr.c as P2);
        g.arc(c.x, c.y, (pr.r as number) * pxPerMm, 0, Math.PI * 2);
        g.stroke();
      } else if (pr.kind === 'arc') {
        const c = toPx(pr.c as P2);
        // y is flipped on the canvas: a CCW drawing arc is a CW canvas arc
        g.arc(c.x, c.y, (pr.r as number) * pxPerMm, -(pr.start as number), -(pr.end as number), true);
        g.stroke();
      } else if (pr.kind === 'polyline' || pr.kind === 'spline') {
        const pts = (pr.points as P2[]).map(toPx);
        pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
        if (pr.closed) g.closePath();
        g.stroke();
      } else if (pr.kind === 'ellipse') {
        const c = toPx(pr.c as P2);
        g.ellipse(c.x, c.y, (pr.rx as number) * pxPerMm, (pr.ry as number) * pxPerMm, -(pr.rotation as number), -(pr.start as number), -((pr.start as number) + (pr.sweep as number)), true);
        g.stroke();
      } else if (pr.kind === 'point') {
        const p = toPx(pr.p as P2);
        g.arc(p.x, p.y, 5, 0, Math.PI * 2);
        g.fill();
      } else if (pr.kind === 'text') {
        const p = toPx(pr.position as P2);
        const h = Math.max(14, (pr.height as number) * pxPerMm);
        g.save();
        g.translate(p.x, p.y);
        g.rotate(-((pr.rotation as number) || 0)); // radians, CCW in the drawing
        g.font = `500 ${h}px ${XR_UI.font}`;
        g.textAlign = pr.align === 'center' ? 'center' : pr.align === 'right' ? 'right' : 'left';
        g.textBaseline = 'top'; // AluCAD text is anchored at its top edge
        g.fillText(String(pr.content), 0, 0);
        g.restore();
      }
    }
  }
  g.setLineDash([]);
}

interface Stroke {
  pointerId: number;
  start: P2;
  now: P2;
}

export default function XrDraftBoard({ language }: { language: string }) {
  const entities = useCadStore((s) => s.entities);
  const scaleIdx = useXrUiStore((s) => s.draftScaleIdx);
  const tool = useXrUiStore((s) => s.draftTool);
  const canUndo = useDraftBridge((s) => s.canUndo);
  const canRedo = useDraftBridge((s) => s.canRedo);
  const [center, setCenter] = useState<P2>({ x: 0, y: 0 });
  const [loaded, setLoaded] = useState(false);
  const [arcBase, setArcBase] = useState<{ c: P2; r: number; start: number } | null>(null);
  const [snapInfo, setSnapInfo] = useState<{ kind: string; readout: string }>({ kind: '', readout: '' });
  const [msg, setMsg] = useState<{ text: string; tone: 'muted' | 'ok' | 'warn' } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  /** Last shape drawn on this board (exact-size panel) and the size being typed. */
  const [lastId, setLastId] = useState<string | null>(null);
  const [sizePad, setSizePad] = useState<{ key: SizeKey; buffer: string } | null>(null);
  const stroke = useRef<Stroke | null>(null);
  const view: BoardView = useMemo(
    () => ({ cx: center.x, cy: center.y, widthM: BOARD_W, heightM: BOARD_H, scale: DRAFT_SCALES[scaleIdx] }),
    [center, scaleIdx],
  );

  // Never overwrite an earlier 2D drawing: this page starts with an empty 2D store, so the last
  // auto-saved 2D document is loaded first (no undo step), then strokes are added to it.
  useEffect(() => {
    let alive = true;
    // never block drawing for long: after 2 s the board accepts strokes even if the auto-save
    // read has not answered (it then cannot overwrite anything either: the read only fills an empty store)
    const giveUp = setTimeout(() => alive && setLoaded(true), 2000);
    (async () => {
      if (useCadStore.getState().entities.length === 0) {
        try {
          const rec = await loadAutoSaveFromIndexedDb();
          const cad = rec?.project?.cad2d;
          if (alive && cad?.entities?.length && useCadStore.getState().entities.length === 0) {
            useCadStore.setState({ entities: cad.entities, ...(cad.layers?.length ? { layers: cad.layers } : {}) } as never);
            spatialIndex.rebuild(cad.entities);
          }
        } catch {
          /* no auto-save yet */
        }
      }
      if (alive) {
        clearTimeout(giveUp);
        setLoaded(true);
        fit();
      }
    })();
    return () => {
      clearTimeout(giveUp);
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fit = () => {
    const boxes = useCadStore
      .getState()
      .entities.map((e) => computeEntityBBox(e))
      .filter((b): b is NonNullable<typeof b> => !!b)
      .map((b) => ({ minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY }));
    const f = fitView(boxes, BOARD_W, BOARD_H, DRAFT_SCALES);
    setCenter({ x: f.cx, y: f.cy });
    useXrUiStore.getState().setDraftScaleIdx(f.scaleIdx);
  };

  // palette bridge: undo / redo / fit
  useEffect(() => {
    draftActions.fit = fit;
    const sync = () => {
      const s = useCadStore.getState();
      useDraftBridge.setState({ canUndo: s.undoStack.length > 0, canRedo: s.redoStack.length > 0, undo: s.undo, redo: s.redo });
    };
    sync();
    const unsub = useCadStore.subscribe(sync);
    return () => {
      unsub();
      draftActions.fit = undefined;
      useDraftBridge.setState({ canUndo: false, canRedo: false, undo: () => {}, redo: () => {} });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const primLists = useMemo(() => entities.map(primsOf), [entities]);

  // board texture: redrawn when the drawing or the view changes, never per frame
  const canvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = CW;
    c.height = CH;
    return c;
  }, []);
  const texture = useMemo(() => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }, [canvas]);
  useEffect(() => () => texture.dispose(), [texture]);
  useEffect(() => {
    const g = canvas.getContext('2d');
    if (!g) return;
    drawBoard(g, entities, view);
    texture.needsUpdate = true;
  }, [entities, view, canvas, texture]);

  const geometry = useMemo(() => new THREE.PlaneGeometry(BOARD_W, BOARD_H), []);
  useEffect(() => () => geometry.dispose(), [geometry]);

  // live preview (one small line buffer, updated in place)
  const preview = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PREVIEW_POINTS * 3), 3));
    g.setDrawRange(0, 0);
    const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: '#22d3ee' }));
    l.frustumCulled = false;
    l.raycast = noRaycast as never;
    l.renderOrder = 5;
    return l;
  }, []);
  useEffect(() => () => {
    preview.geometry.dispose();
    (preview.material as THREE.Material).dispose();
  }, [preview]);

  const setPreview = (pts: P2[]) => {
    const attr = preview.geometry.getAttribute('position') as THREE.BufferAttribute;
    const n = Math.min(PREVIEW_POINTS, pts.length);
    for (let i = 0; i < n; i++) {
      const uv = mmToUv(pts[i], view);
      attr.setXYZ(i, (uv.x - 0.5) * BOARD_W, (uv.y - 0.5) * BOARD_H, 0.003);
    }
    attr.needsUpdate = true;
    preview.geometry.setDrawRange(0, n);
  };
  const circlePts = (c: P2, r: number, a0 = 0, a1 = Math.PI * 2) =>
    Array.from({ length: PREVIEW_POINTS }, (_, i) => {
      const a = a0 + ((a1 - a0) * i) / (PREVIEW_POINTS - 1);
      return { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) };
    });
  const previewFor = (a: P2, b: P2): P2[] => {
    switch (tool) {
      case 'line':
      case 'dim':
        return [a, b];
      case 'circle':
        return circlePts(a, Math.hypot(b.x - a.x, b.y - a.y));
      case 'rect':
        return [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }, a];
      case 'arc':
        return [a, b];
      default:
        return [];
    }
  };

  /** Snapped point under the pointer; also moves the cursor there and updates the snap / measure readout. */
  const snapAt = (e: ThreeEvent<PointerEvent>, from?: P2): DraftSnap | null => {
    if (!e.uv) return null;
    const s = snapDraft(uvToMm(e.uv.x, e.uv.y, view), entities, view.scale, from);
    const c = cursor.current;
    if (c) {
      const uv = mmToUv(s.p, view);
      const q = uvToBoardLocal(uv.x, uv.y, BOARD_W, BOARD_H);
      c.position.set(q.x, q.y, 0.003);
      c.scale.setScalar(s.kind === 'GRID' ? 1 : 1.7);
      c.visible = true;
    }
    const readout = from ? strokeReadout(tool, from, s.p) : '';
    if (s.kind !== snapInfo.kind || readout !== snapInfo.readout) setSnapInfo({ kind: s.kind, readout });
    return s;
  };
  /** Stroke tools measured from their start point get the angle lock (not circles / arcs: radius only). */
  const lockFrom = (start: P2) => (tool === 'circle' || tool === 'arc' ? undefined : start);
  const pointAt = (e: ThreeEvent<PointerEvent>, from?: P2): P2 | null => snapAt(e, from)?.p ?? null;

  const onDown = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const p = pointAt(e);
    if (!p || !loaded) return;
    const cad = useCadStore.getState();
    if (tool === 'erase') {
      const raw = e.uv ? uvToMm(e.uv.x, e.uv.y, view) : p;
      const i = nearestEntity(raw, primLists, 10 * view.scale);
      if (i >= 0) cad.removeEntity(entities[i].id); // one undo step
      return;
    }
    if (tool === 'arc' && arcBase) {
      // second step of the arc: this point sets the end angle
      const end = Math.atan2(p.y - arcBase.c.y, p.x - arcBase.c.x);
      const arc = createArcEntity(arcBase.c, arcBase.r, arcBase.start, end, 'layer-0', ENTITY_COLOR);
      cad.addEntity(arc);
      setLastId(arc.id);
      setSizePad(null);
      setArcBase(null);
      setPreview([]);
      return;
    }
    stroke.current = beginStroke(tool, e.pointerId, p);
    if (!stroke.current) return;
    useXrUiStore.getState().setGrabbing(true);
    (e.target as unknown as { setPointerCapture?: (id: number) => void })?.setPointerCapture?.(e.pointerId);
    setPreview(previewFor(p, p));
  };

  const onMove = (e: ThreeEvent<PointerEvent>) => {
    const s = stroke.current;
    if (arcBase && !s) {
      const p = pointAt(e);
      if (p) {
        const end = Math.atan2(p.y - arcBase.c.y, p.x - arcBase.c.x);
        let sweep = end - arcBase.start;
        if (sweep <= 0) sweep += Math.PI * 2;
        setPreview(circlePts(arcBase.c, arcBase.r, arcBase.start, arcBase.start + sweep));
      }
      return;
    }
    if (!s || s.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const p = pointAt(e, lockFrom(s.start));
    if (!p) return;
    stroke.current = moveStroke(s, e.pointerId, p);
    setPreview(previewFor(s.start, p));
  };

  const onUp = (e: ThreeEvent<PointerEvent>) => {
    const s = stroke.current;
    if (!s || s.pointerId !== e.pointerId) return;
    e.stopPropagation();
    stroke.current = null;
    useXrUiStore.getState().setGrabbing(false);
    (e.target as unknown as { releasePointerCapture?: (id: number) => void })?.releasePointerCapture?.(e.pointerId);
    const r = endStroke(tool, s, e.pointerId, pointAt(e, lockFrom(s.start)) ?? undefined);
    setSnapInfo({ kind: '', readout: '' });
    setPreview([]);
    if (!r) return; // a tap is not a stroke
    const cad = useCadStore.getState();
    const made =
      r.kind === 'line'
        ? createLineEntity(r.a, r.b, 'layer-0', ENTITY_COLOR)
        : r.kind === 'circle'
          ? createCircleEntity(r.c, r.r, 'layer-0', ENTITY_COLOR)
          : r.kind === 'rect'
            ? createRectangleEntity(r.c, r.w, r.h, 'layer-0', ENTITY_COLOR)
            : null;
    if (made) {
      cad.addEntity(made);
      setLastId(made.id);
      setSizePad(null);
    }
    else if (r.kind === 'dim') {
      const { a, b, value } = r;
      const ent: CadEntity = {
        id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `ent_${Math.random().toString(36).slice(2, 9)}`,
        layerId: 'layer-0',
        color: '#ffcc00',
        isVisible: true,
        isSelected: false,
        geometry: { type: 'DIMENSION', start: a, end: b, textPoint: dimensionTextPoint(a, b, 6 * view.scale), value, text: `${value.toFixed(2)} mm`, offset: 6 * view.scale },
      } as CadEntity;
      cad.addEntity(ent);
    } else if (r.kind === 'arc-base') {
      setArcBase({ c: r.c, r: r.r, start: r.start });
    }
  };

  // pen cursor: follows the ray / fingertip on the board
  const cursor = useRef<THREE.Mesh>(null);
  const tools: [DraftTool, string, XrIcon][] = [
    ['line', 'Line', 'draft'],
    ['circle', 'Circle', 'material'],
    ['arc', 'Arc', 'angle'],
    ['rect', 'Rectangle', 'modules'],
    ['dim', 'Dimension', 'measure'],
    ['erase', 'Erase', 'delete'],
  ];
  const say = (text: string, tone: 'muted' | 'ok' | 'warn' = 'ok') => setMsg({ text, tone });
  const scaleBy = (d: number) => useXrUiStore.getState().setDraftScaleIdx(Math.max(0, Math.min(DRAFT_SCALES.length - 1, scaleIdx + d)));
  const strip: XrPanelButton[] = [
    ...tools.map(([id, label, icon]) => ({ label: t12(language, label), icon, active: tool === id, onSelect: () => (useXrUiStore.getState().setDraftTool(id), setArcBase(null), setPreview([])) })),
    { label: t12(language, 'Undo'), icon: 'undo', disabled: !canUndo, onSelect: () => useDraftBridge.getState().undo() },
    { label: t12(language, 'Redo'), icon: 'redo', disabled: !canRedo, onSelect: () => useDraftBridge.getState().redo() },
    { label: t12(language, 'Zoom out'), disabled: scaleIdx >= DRAFT_SCALES.length - 1, onSelect: () => scaleBy(1) },
    { label: t12(language, 'Zoom in'), disabled: scaleIdx <= 0, onSelect: () => scaleBy(-1) },
    { label: t12(language, 'Fit'), onSelect: () => fit() },
    {
      label: t12(language, 'Auto-dimension'),
      disabled: !entities.length,
      onSelect: () => {
        const n = autoDimensionAll();
        say(n ? t12f(language, '{n} reference dimensions added', undefined, { n }) : t12(language, 'Nothing to dimension: draw lines, arcs or circles first.'), n ? 'ok' : 'warn');
      },
    },
    {
      label: t12(language, 'Centre marks'),
      disabled: !entities.length,
      onSelect: () => {
        const n = centreMarksAll();
        say(n ? t12f(language, 'Centre marks on {n} circles / arcs', undefined, { n }) : t12(language, 'No circles or arcs to mark.'), n ? 'ok' : 'warn');
      },
    },
    {
      label: t12(language, 'Export DXF'),
      icon: 'save',
      disabled: !entities.length,
      onSelect: () => say(exportDrawingDxf() ? t12(language, 'DXF downloaded (alucad-vr-drawing.dxf)') : t12(language, 'The drawing is empty.'), 'ok'),
    },
    {
      label: confirmClear ? t12(language, 'Confirm clear?') : t12(language, 'Clear'),
      tone: confirmClear ? 'bad' : undefined,
      active: confirmClear,
      disabled: !entities.length,
      onSelect: () => {
        if (!confirmClear) {
          setConfirmClear(true);
          setTimeout(() => setConfirmClear(false), 4000);
          return;
        }
        setConfirmClear(false);
        clearDrawing();
        say(t12(language, 'Drawing cleared (Undo brings it back)'), 'muted');
      },
    },
    { label: t12(language, 'Back to room'), icon: 'hub', span: 1, onSelect: goBackToRoom },
  ];

  const toolLabel: Record<string, string> = { line: 'Line', circle: 'Circle', arc: 'Arc', rect: 'Rectangle', dim: 'Dimension', erase: 'Erase' };

  // ---- exact size of the last shape: readouts → keypad → one undo step
  const last = lastId ? entities.find((e) => e.id === lastId) : undefined;
  const fields = sizeFields(last);
  const sizeLabel: Record<SizeKey, string> = { length: 'Length', angle: 'Angle', radius: 'Radius', width: 'Width', height: 'Height' };
  const applyPad = () => {
    if (!last || !sizePad) return;
    const f = fields.find((x) => x.key === sizePad.key);
    const n = parseKeypadValue(sizePad.buffer, { min: f?.min, max: f?.max });
    if (n === null) return;
    const g = applySize(last, sizePad.key, n);
    if (!g) return;
    const cad = useCadStore.getState();
    cad.pushHistory('Exact size');
    cad.updateEntity(last.id, { geometry: g });
    setSizePad(null);
  };
  const KEYS: KeypadKey[] = ['7', '8', '9', '⌫', '4', '5', '6', 'C', '1', '2', '3', '.'];
  const sizePanel =
    fields.length > 0 ? (
      sizePad ? (
        <XrPanel
          name="xr-draft-size"
          widthM={0.34}
          rowHeightM={0.052}
          cols={4}
          title={t12(language, sizeLabel[sizePad.key])}
          lines={[{ text: `${sizePad.buffer || fields.find((f) => f.key === sizePad.key)?.value} ${fields.find((f) => f.key === sizePad.key)?.unit ?? ''}`, tone: 'cyan', bold: true }]}
          buttons={[
            ...KEYS.map((k) => ({ label: k, onSelect: () => setSizePad({ ...sizePad, buffer: keypadPress(sizePad.buffer, k) }) })),
            { label: '0', span: 2, onSelect: () => setSizePad({ ...sizePad, buffer: keypadPress(sizePad.buffer, '0') }) },
            { label: '±', onSelect: () => setSizePad({ ...sizePad, buffer: keypadPress(sizePad.buffer, '±') }) },
            { label: '', info: true },
            { label: t12(language, 'Cancel'), span: 2, onSelect: () => setSizePad(null) },
            { label: 'OK', span: 2, active: true, disabled: parseKeypadValue(sizePad.buffer) === null, onSelect: applyPad },
          ]}
          position={[BOARD_W / 2 + 0.2, 0, 0.01]}
        />
      ) : (
        <XrPanel
          name="xr-draft-size"
          widthM={0.34}
          rowHeightM={0.05}
          cols={1}
          title={t12(language, 'Exact size')}
          lines={[{ text: t12(language, 'Tap a size to type it'), tone: 'muted' }]}
          buttons={fields.map((f) => ({
            label: `${t12(language, sizeLabel[f.key])} ${Number(f.value.toFixed(2))} ${f.unit}`,
            onSelect: () => setSizePad({ key: f.key, buffer: '' }),
          }))}
          position={[BOARD_W / 2 + 0.2, 0.2, 0.01]}
        />
      )
    ) : null;

  return (
    <group name="xr-draft-board">
      <mesh
        name="xr-draft-surface"
        geometry={geometry}
        pointerEventsType={{ deny: 'grab' }}
        onPointerDown={onDown}
        onPointerMove={(e) => {
          if (!stroke.current && !arcBase) snapAt(e);
          onMove(e);
        }}
        onPointerLeave={() => {
          if (cursor.current) cursor.current.visible = false;
        }}
        onPointerUp={onUp}
        onPointerCancel={() => {
          stroke.current = null;
          useXrUiStore.getState().setGrabbing(false);
          setPreview([]);
        }}
      >
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
      <primitive object={preview} />
      <mesh ref={cursor} visible={false} raycast={noRaycastFn} renderOrder={6} name="xr-draft-cursor">
        <ringGeometry args={[0.006, 0.011, 20]} />
        <meshBasicMaterial color="#22d3ee" toneMapped={false} depthTest={false} />
      </mesh>
      {/* big tool strip on the board itself (also in the palette) */}
      <XrPanel name="xr-draft-tools" widthM={BOARD_W} rowHeightM={0.05} cols={8} buttons={strip} position={[0, -BOARD_H / 2 - 0.05, 0.01]} />
      {sizePanel}
      <XrPanel
        widthM={BOARD_W}
        rowHeightM={0.035}
        position={[0, BOARD_H / 2 + 0.07, 0]}
        lines={[
          {
            text: `${t12(language, '2D drafting table')} · 1:${view.scale} · ${t12(language, toolLabel[tool])}${arcBase ? ` · ${t12(language, 'Point the arc end')}` : ''}${snapInfo.kind ? ` · ${t12(language, SNAP_LABEL[snapInfo.kind as keyof typeof SNAP_LABEL] ?? snapInfo.kind)}` : ''}${snapInfo.readout ? ` · ${snapInfo.readout}` : ''}`,
            bold: true,
            tone: 'cyan',
          },
          msg
            ? { text: msg.text, tone: msg.tone }
            : {
                text: t12f(language, '{n} entities · opens in /cad-editor (restore the auto-saved session)', undefined, { n: entities.length }),
                tone: 'muted',
              },
        ]}
      />
    </group>
  );
}
