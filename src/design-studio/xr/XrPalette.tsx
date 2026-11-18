'use client';

/**
 * The "paint palette": a radial menu held in the off hand (left controller grip, or the left palm
 * when hand tracking). Same pattern at every station: the ring shows the current page, the centre
 * goes back. Root page: Modules (summon a station in front of you), Tools of the active station,
 * Undo / Redo, Hub / 3D studio, AI, Exit VR.
 *
 * One disc = one draw call; sectors are hit-tested by angle from the hit UV, so the dominant hand's
 * ray, a poke with the index finger, or the off-hand thumbstick (XrControllers) all pick the same way.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { useXR } from '@react-three/xr';
import { useDesignStore, kindLabel } from '@/design-studio/designStore';
import { STUDIO_MATERIALS } from '@/design-studio/inspector/InspectorControls';
import { MODULE_REGISTRY } from '@/config/modules';
import { CALCULATOR_REGISTRY_V2 } from '@/calculators/registry-v2';
import { t12, t12f } from '@/locales/t12';
import { useXrScene } from './xrContext';
import { DRAFT_SCALES, useXrUiStore, type DraftTool } from './xrUiStore';
import { XR_UI, XrLabel, type XrPanelLine } from './XrCanvasUi';
import { buildStations, paletteSector, summonPose, type Station } from './xrStations';
import { spotInFrontMm } from './XrScene';
import { XR_PRIMITIVES } from './XrMenu';
import { pressFeedback } from './xrFeedback';
import { draftActions, useCadUndoBridge } from './xrDraftBridge';
import { useXrSettings } from './xrSettingsStore';
import { clearPendingOpen, pendingOpen, requestScreenshot, vrOpenPending, vrPickProject, vrSaveProject } from './xrProject';

let stationsCache: Station[] | null = null;
/** Stations derived from the module + calculator registries (computed once per session). */
export function getStations(): Station[] {
  stationsCache ??= buildStations(MODULE_REGISTRY as never, CALCULATOR_REGISTRY_V2 as never);
  return stationsCache;
}

export interface PaletteItem {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface PaletteModel {
  title: string;
  items: PaletteItem[];
  centerLabel: string;
  onCenter: () => void;
}

const MAX_RING = 12;
const EXPLODE_STEPS = [0, 0.25, 0.5, 1];

function fmtK(n: number): string {
  return n >= 10000 ? `${(n / 1000).toFixed(0)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

/** Builds the current palette page from the VR / studio / drafting stores. */
export function usePaletteModel(): PaletteModel {
  const ctx = useXrScene();
  const lang = ctx.language;
  const camera = useThree((s) => s.camera);
  const passthrough = useXR((s) => s.mode) === 'immersive-ar';
  const path = useXrUiStore((s) => s.palettePath);
  const mode = useXrUiStore((s) => s.mode);
  const activeId = useXrUiStore((s) => s.activeStationId);
  const tool = useXrUiStore((s) => s.tool);
  const moveSnap = useXrUiStore((s) => s.moveSnapMm);
  const angleSnap = useXrUiStore((s) => s.angleSnapDeg);
  const scaleMode = useXrUiStore((s) => s.scaleMode);
  const aiOpen = useXrUiStore((s) => s.aiOpen);
  const draftTool = useXrUiStore((s) => s.draftTool);
  const draftScaleIdx = useXrUiStore((s) => s.draftScaleIdx);
  const section = useXrUiStore((s) => s.section);
  const explode = useXrUiStore((s) => s.explode);
  const settingsOpen = useXrSettings((s) => s.panelOpen);
  const selected = useDesignStore((s) => (s.selectedId ? s.parts.find((p) => p.id === s.selectedId) ?? null : null));
  const canUndo3d = useDesignStore((s) => s.historyPast.length > 0);
  const canRedo3d = useDesignStore((s) => s.historyFuture.length > 0);
  const cad = useCadUndoBridge();
  const [pageOf, setPageOf] = useState<Record<string, number>>({});
  const ui = useXrUiStore.getState;
  const ds = useDesignStore.getState;
  const stations = getStations();
  const active = stations.find((s) => s.id === activeId) ?? stations[0];
  const page = path[path.length - 1] ?? 'root';
  const drafting = active.kind === 'drafting';

  const summonStation = (st: Station) => {
    if (st.kind === 'studio') {
      ui().setMode('studio');
      return;
    }
    const head = new THREE.Vector3();
    const dir = new THREE.Vector3();
    camera.getWorldPosition(head);
    camera.getWorldDirection(dir);
    const p = summonPose(head, { x: dir.x, z: dir.z }, st.kind === 'drafting' ? 1.0 : 0.85);
    ui().summon(st.id, p);
  };

  let title = '';
  let items: PaletteItem[] = [];
  if (page === 'root') {
    title = t12(lang, active.label);
    items = [
      { label: t12(lang, 'Modules'), onSelect: () => ui().pushPalette('modules') },
      { label: t12(lang, 'Tools'), onSelect: () => ui().pushPalette('tools') },
      {
        label: t12(lang, 'Undo'),
        disabled: drafting ? !cad.canUndo : !canUndo3d,
        onSelect: () => (drafting ? cad.undo() : ds().undo()),
      },
      {
        label: t12(lang, 'Redo'),
        disabled: drafting ? !cad.canRedo : !canRedo3d,
        onSelect: () => (drafting ? cad.redo() : ds().redo()),
      },
      mode === 'studio'
        ? { label: t12(lang, 'Hub'), onSelect: () => ui().setMode('hub') }
        : { label: t12(lang, '3D Studio'), onSelect: () => ui().setMode('studio') },
      { label: t12(lang, 'AI command'), active: aiOpen, onSelect: () => ui().setAiOpen(!ui().aiOpen) },
      { label: t12(lang, 'Project'), onSelect: () => ui().pushPalette('project') },
      { label: t12(lang, 'VR settings'), active: settingsOpen, onSelect: () => useXrSettings.getState().setPanelOpen(!useXrSettings.getState().panelOpen) },
      // passthrough mixed reality where the headset supports it (the session is restarted, work is kept)
      ...(ctx.arSupported
        ? [{ label: passthrough ? t12(lang, 'Full VR') : t12(lang, 'Mixed reality'), active: passthrough, onSelect: () => ctx.switchMode(passthrough ? 'immersive-vr' : 'immersive-ar') }]
        : []),
      { label: t12(lang, 'Exit VR'), onSelect: () => void ctx.store.getState().session?.end() },
    ];
  } else if (page === 'modules') {
    title = t12(lang, 'Modules');
    items = stations.map((st) => ({ label: t12(lang, st.label), active: st.id === activeId, onSelect: () => summonStation(st) }));
  } else if (page === 'tools') {
    title = t12(lang, active.label);
    if (active.kind === 'studio') {
      items = [
        { label: t12(lang, 'Grab'), active: tool === 'grab', onSelect: () => ui().setTool('grab') },
        { label: t12(lang, 'Measure'), active: tool === 'measure', onSelect: () => ui().setTool('measure') },
        { label: t12(lang, 'Measure angle'), active: tool === 'angle', onSelect: () => ui().setTool('angle') },
        {
          label: `${t12(lang, 'Section')}: ${section === 'off' ? t12(lang, 'Off') : section === 'hand' ? t12(lang, 'In hand') : t12(lang, 'Fixed')}`,
          active: section !== 'off',
          onSelect: () => ui().setSection(section === 'off' ? 'hand' : section === 'hand' ? 'fixed' : 'off'),
        },
        {
          label: `${t12(lang, 'Exploded view')}: ${Math.round(explode * 100)} %`,
          active: explode > 0,
          onSelect: () => ui().setExplode(EXPLODE_STEPS[(EXPLODE_STEPS.indexOf(explode) + 1) % EXPLODE_STEPS.length] ?? 0),
        },
        { label: t12(lang, 'Add part'), onSelect: () => ui().pushPalette('add') },
        { label: t12(lang, 'Material'), disabled: !selected, onSelect: () => ui().pushPalette('material') },
        { label: t12(lang, 'Delete'), disabled: !selected, onSelect: () => ds().deleteSelected() },
        { label: t12(lang, 'Deselect'), disabled: !selected, onSelect: () => ds().select(null) },
        { label: `${t12(lang, 'Move snap')}: ${moveSnap > 0 ? `${moveSnap} mm` : t12(lang, 'Off')}`, onSelect: () => ui().cycleMoveSnap() },
        { label: `${t12(lang, 'Angle snap')}: ${angleSnap > 0 ? `${angleSnap}°` : t12(lang, 'Off')}`, onSelect: () => ui().toggleAngleSnap() },
        {
          label: scaleMode === 'walk' ? t12(lang, 'Tabletop scale') : t12(lang, 'Walk 1:1'),
          disabled: mode !== 'studio',
          onSelect: () => ui().toggleScaleMode(),
        },
      ];
    } else if (active.kind === 'drafting') {
      const tools: [DraftTool, string][] = [
        ['line', 'Line'],
        ['circle', 'Circle'],
        ['arc', 'Arc'],
        ['rect', 'Rectangle'],
        ['dim', 'Dimension'],
        ['erase', 'Erase'],
      ];
      items = [
        ...tools.map(([id, label]) => ({ label: t12(lang, label), active: draftTool === id, onSelect: () => ui().setDraftTool(id) })),
        { label: `${t12(lang, 'Zoom in')} 1:${DRAFT_SCALES[Math.max(0, draftScaleIdx - 1)]}`, disabled: draftScaleIdx === 0, onSelect: () => ui().setDraftScaleIdx(draftScaleIdx - 1) },
        {
          label: `${t12(lang, 'Zoom out')} 1:${DRAFT_SCALES[Math.min(DRAFT_SCALES.length - 1, draftScaleIdx + 1)]}`,
          disabled: draftScaleIdx === DRAFT_SCALES.length - 1,
          onSelect: () => ui().setDraftScaleIdx(draftScaleIdx + 1),
        },
        { label: t12(lang, 'Fit'), onSelect: () => draftActions.fit?.() },
      ];
    } else {
      items = [
        { label: t12(lang, 'Calculator list'), onSelect: () => ui().setCalcSelection(active.id, null) },
        { label: t12(lang, 'Close'), onSelect: () => ui().dismiss(active.id) },
      ];
    }
  } else if (page === 'project') {
    title = t12(lang, 'Project');
    const fail = (err: { en: string; tr: string } | string) =>
      ui().setNotice(typeof err === 'string' ? err : t12(lang, err.en, err.tr));
    items = [
      {
        label: t12(lang, 'Save project'),
        onSelect: () =>
          void vrSaveProject().then((r) =>
            r.ok ? ui().setNotice(t12f(lang, 'Downloaded: {name}', undefined, { name: r.text })) : fail(r.error),
          ),
      },
      {
        label: t12(lang, 'Open file…'),
        onSelect: () =>
          void vrPickProject().then((f) => {
            if (f) ui().pushPalette('confirm-open');
            else ui().setNotice(t12(lang, 'No file chosen. If no file dialog appeared in the headset, open the project on the desktop.'));
          }),
      },
      {
        label: t12(lang, 'Screenshot'),
        onSelect: () =>
          void requestScreenshot().then(
            (name) => ui().setNotice(t12f(lang, 'Downloaded: {name}', undefined, { name })),
            () => ui().setNotice(t12(lang, 'The screenshot could not be taken.')),
          ),
      },
    ];
  } else if (page === 'confirm-open') {
    const f = pendingOpen();
    title = t12(lang, 'Replace the current scene?');
    items = [
      {
        label: f ? t12f(lang, 'Open {name}', undefined, { name: f.name }) : t12(lang, 'No file chosen'),
        disabled: !f,
        onSelect: () =>
          void vrOpenPending().then((r) => {
            ui().popPalette();
            if (r.ok) ui().setNotice(t12f(lang, 'Project opened: {name}', undefined, { name: r.text }));
            else fail(r.error);
          }),
      },
      {
        label: t12(lang, 'Cancel'),
        onSelect: () => {
          clearPendingOpen();
          ui().popPalette();
        },
      },
    ];
  } else if (page === 'add') {
    title = t12(lang, 'Add part');
    items = XR_PRIMITIVES.map((k) => ({
      label: t12(lang, kindLabel(k), kindLabel(k, true)),
      onSelect: () => {
        const id = ds().addPart(k); // one undo step
        const at = spotInFrontMm(camera, ctx.xformRef.current, ui().scaleMode === 'walk' && ui().mode === 'studio');
        const p = ds().parts.find((q) => q.id === id);
        if (p && at) ds().updatePart(id, { position: { x: Math.round(at.x), y: p.position.y, z: Math.round(at.z) } });
        ui().popPalette();
      },
    }));
  } else if (page === 'material') {
    title = t12(lang, 'Material');
    items = STUDIO_MATERIALS.map((m) => ({
      label: m.label.replace(/\s*\(.*\)\s*$/, ''),
      active: !!selected && selected.materialId === m.id,
      disabled: !selected,
      onSelect: () => {
        const sel = ds().getSelected();
        if (!sel) return;
        // same writes as the desktop material dropdown, plus one undo step
        ds().pushHistory();
        ds().setSelectedMaterialId(m.id);
        ds().updatePart(sel.id, { materialId: m.id });
        ds().setSelectedColor(m.color);
      },
    }));
  }

  // long rings are paged: the last sector becomes "More"
  const key = path.join('/');
  if (items.length > MAX_RING) {
    const per = MAX_RING - 1;
    const pages = Math.ceil(items.length / per);
    const pi = (pageOf[key] ?? 0) % pages;
    items = [
      ...items.slice(pi * per, pi * per + per),
      { label: `${t12(lang, 'More')} ${pi + 1}/${pages}`, onSelect: () => setPageOf((s) => ({ ...s, [key]: (pi + 1) % pages })) },
    ];
  }

  return {
    title,
    items,
    centerLabel: path.length ? t12(lang, 'Back') : '◎',
    onCenter: () => (path.length ? ui().popPalette() : undefined),
  };
}

/** Status above the palette: selection / notice / measure hint / render stats. */
export function PaletteStatus({ position }: { position: [number, number, number] }) {
  const lang = useXrScene().language;
  const notice = useXrUiStore((s) => s.notice);
  const stats = useXrUiStore((s) => s.stats);
  const tool = useXrUiStore((s) => s.tool);
  const mode = useXrUiStore((s) => s.mode);
  const selected = useDesignStore((s) => (s.selectedId ? s.parts.find((p) => p.id === s.selectedId)?.name ?? null : null));
  const lines = useMemo<XrPanelLine[]>(
    () => [
      ...(mode === 'studio' ? [{ text: selected ? `${t12(lang, 'Selected')}: ${selected}` : t12(lang, 'No part selected'), tone: selected ? ('ink' as const) : ('muted' as const) }] : []),
      ...(mode === 'studio' && tool === 'measure' ? [{ text: t12(lang, 'Point at two spots to measure'), tone: 'cyan' as const }] : []),
      ...(mode === 'studio' && tool === 'angle' ? [{ text: t12(lang, 'Pick a point on each arm and the corner between them (3 points)'), tone: 'cyan' as const }] : []),
      ...(notice ? [{ text: notice, tone: 'warn' as const }] : []),
      { text: `${t12(lang, 'Draw calls')} ${stats.calls} · ${t12(lang, 'Triangles')} ${fmtK(stats.triangles)} · ${stats.fps} fps`, tone: 'muted' as const },
    ],
    [mode, selected, tool, notice, stats, lang],
  );
  return <XrLabel lines={lines} position={position} widthM={0.22} rowHeightM={0.02} />;
}

export interface XrPaletteProps {
  model: PaletteModel;
  /** Sector highlighted by the thumbstick (−1 = centre, null = none). */
  highlight?: number | null;
  radiusM?: number;
  position?: [number, number, number];
  rotation?: [number, number, number];
  name?: string;
}

const PX = 1024;

/** Radial palette disc. Ray (trigger / pinch) and poke both press: pointer down + up on the same sector. */
export function XrPalette({ model, highlight = null, radiusM = 0.12, position, rotation, name = 'xr-palette' }: XrPaletteProps) {
  const innerFrac = 0.3;
  const n = Math.max(1, model.items.length);
  const [hover, setHover] = useState<number | null>(null);
  const [pressedIdx, setPressedIdx] = useState<number | null>(null);
  const pressed = useRef<{ pointerId: number; index: number | null } | null>(null);
  const canvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = PX;
    c.height = PX;
    return c;
  }, []);
  const texture = useMemo(() => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, [canvas]);
  useEffect(() => () => texture.dispose(), [texture]);
  const geometry = useMemo(() => new THREE.CircleGeometry(radiusM, 64), [radiusM]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const lit = hover ?? highlight;
  const key = JSON.stringify([model.title, model.centerLabel, model.items.map((i) => [i.label, i.active, i.disabled]), lit, pressedIdx]);
  useEffect(() => {
    const g = canvas.getContext('2d');
    if (!g) return;
    const c = PX / 2;
    const R = PX / 2 - 4;
    const r0 = R * innerFrac;
    g.clearRect(0, 0, PX, PX);
    const step = (Math.PI * 2) / n;
    for (let i = 0; i < n; i++) {
      const it = model.items[i];
      // sector i centred on 12 o'clock + i·step, clockwise (canvas angle 0 = 3 o'clock)
      const mid = -Math.PI / 2 + i * step;
      const a0 = mid - step / 2 + 0.012;
      const a1 = mid + step / 2 - 0.012;
      const sunk = pressedIdx === i && !it.disabled;
      const rin = r0 + (sunk ? 10 : 4);
      const rout = R - (sunk ? 10 : 0);
      g.beginPath();
      g.arc(c, c, rout, a0, a1);
      g.arc(c, c, rin, a1, a0, true);
      g.closePath();
      g.fillStyle = sunk ? XR_UI.bg : it.active ? XR_UI.cyan : lit === i && !it.disabled ? XR_UI.bg3 : XR_UI.bg2;
      g.fill();
      g.lineWidth = lit === i ? 6 : 3;
      g.strokeStyle = lit === i && !it.disabled ? XR_UI.cyan : XR_UI.line;
      g.stroke();
      // label: up to two lines at the sector's mid radius
      const rm = (rin + rout) / 2;
      const tx = c + Math.cos(mid) * rm;
      const ty = c + Math.sin(mid) * rm;
      const maxW = Math.min(rout - rin - 10, 2 * rm * Math.sin(step / 2) - 12);
      g.fillStyle = it.disabled ? XR_UI.muted : it.active ? XR_UI.accentInk : XR_UI.ink;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const words = it.label.split(' ');
      const linesOut: string[] = [];
      let size = n > 9 ? 34 : 40;
      g.font = `600 ${size}px ${XR_UI.font}`;
      if (g.measureText(it.label).width > maxW && words.length > 1) {
        const half = Math.ceil(words.length / 2);
        linesOut.push(words.slice(0, half).join(' '), words.slice(half).join(' '));
      } else linesOut.push(it.label);
      while (size > 18 && linesOut.some((l) => g.measureText(l).width > maxW)) {
        size -= 2;
        g.font = `600 ${size}px ${XR_UI.font}`;
      }
      linesOut.forEach((l, k) => g.fillText(l, tx, ty + (k - (linesOut.length - 1) / 2) * size * 1.1));
    }
    // centre button
    g.beginPath();
    g.arc(c, c, r0 - (pressedIdx === -1 ? 8 : 2), 0, Math.PI * 2);
    g.fillStyle = lit === -1 ? XR_UI.bg3 : XR_UI.bg;
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = XR_UI.cyan;
    g.stroke();
    g.fillStyle = XR_UI.cyan;
    g.font = `700 34px ${XR_UI.font}`;
    g.fillText(model.centerLabel, c, c - 18);
    g.fillStyle = XR_UI.muted;
    g.font = `500 24px ${XR_UI.font}`;
    const tt = model.title.length > 18 ? model.title.slice(0, 17) + '…' : model.title;
    g.fillText(tt, c, c + 22);
    texture.needsUpdate = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const hit = (e: ThreeEvent<PointerEvent>): number | null => {
    const uv = e.uv;
    if (!uv) return null;
    return paletteSector((uv.x - 0.5) * 2, (uv.y - 0.5) * 2, n, innerFrac, 1);
  };
  const select = (i: number | null) => {
    if (i === null) return;
    if (i === -1) {
      pressFeedback();
      model.onCenter();
      return;
    }
    const it = model.items[i];
    if (it && !it.disabled) {
      pressFeedback();
      it.onSelect();
    }
  };

  return (
    <mesh
      name={name}
      geometry={geometry}
      position={position}
      rotation={rotation}
      pointerEventsType={{ deny: 'grab' }}
      onPointerMove={(e) => {
        e.stopPropagation();
        const i = hit(e);
        if (i !== hover) setHover(i);
      }}
      onPointerLeave={() => {
        setHover(null);
        setPressedIdx(null);
        pressed.current = null;
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        const i = hit(e);
        pressed.current = { pointerId: e.pointerId, index: i };
        setPressedIdx(i);
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        const p = pressed.current;
        pressed.current = null;
        setPressedIdx(null);
        if (!p || p.pointerId !== e.pointerId) return;
        const i = hit(e);
        if (i === p.index) select(i);
      }}
    >
      <meshBasicMaterial map={texture} toneMapped={false} transparent />
    </mesh>
  );
}

/** Selects sector i of a model (used by the thumbstick path). */
export function selectPaletteIndex(model: PaletteModel, i: number | null) {
  if (i === null) return;
  if (i === -1) {
    pressFeedback();
    model.onCenter();
    return;
  }
  const it = model.items[i];
  if (it && !it.disabled) {
    pressFeedback();
    it.onSelect();
  }
}
