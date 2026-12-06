'use client';

/**
 * The "paint palette": the NAVIGATION wheel on the off hand (controller grip, or the palm when hand
 * tracking). Same pattern at every station: the ring shows the current page, the centre goes back.
 * Root page: Modules (summon a station in front of you), Tools of the active station, Project,
 * Hub / 3D studio, Help, More, Back to room. Edit actions (Undo / Redo / Section / …) live on the
 * main hand's action wheel (XrDock.tsx).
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
import { drawIcon, type XrIcon } from './xrIcons';
import { XR_WHEEL, drawSectorKey, fitText, keyInk, type KeyState } from './xrPanelStyle';
import { buildStations, vrStations, paletteSector, summonPose, type Station } from './xrStations';
import { spotInFrontMm } from './XrScene';
import { XR_PRIMITIVES } from './XrMenu';
import { pressFeedback } from './xrFeedback';
import { draftActions } from './xrDraftBridge';
import { useXrSettings } from './xrSettingsStore';
import { backToRoomItem, goBackToRoom, nextExplode, paletteRootItems } from './xrActions';
import { clearPendingOpen, pendingOpen, requestScreenshot, vrOpenPending, vrPickProject, vrSaveProject } from './xrProject';

let stationsCache: Station[] | null = null;
/** VR stations derived from the module + calculator registries (computed once per session); desktop-only tools are hidden. */
export function getStations(): Station[] {
  stationsCache ??= vrStations(buildStations(MODULE_REGISTRY as never, CALCULATOR_REGISTRY_V2 as never));
  return stationsCache;
}

export interface PaletteItem {
  label: string;
  icon?: XrIcon;
  active?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface PaletteModel {
  title: string;
  /** Where you are: "Modules › 2D drafting". */
  crumbs: string;
  items: PaletteItem[];
  centerLabel: string;
  onCenter: () => void;
}

const MAX_RING = 12;
const NO_STATS = { calls: 0, triangles: 0, fps: 0 };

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
  const helpOpen = useXrUiStore((s) => s.helpOpen);
  const selected = useDesignStore((s) => (s.selectedId ? s.parts.find((p) => p.id === s.selectedId) ?? null : null));
  const [pageOf, setPageOf] = useState<Record<string, number>>({});
  const ui = useXrUiStore.getState;
  const ds = useDesignStore.getState;
  const stations = getStations();
  const active = stations.find((s) => s.id === activeId) ?? stations[0];
  const page = path[path.length - 1] ?? 'root';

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
    items = paletteRootItems({ mode, helpOpen }).map((a) => ({ icon: a.icon, label: t12(lang, a.labelKey, a.labelTr), active: a.active, disabled: a.disabled, onSelect: a.run }));
  } else if (page === 'more') {
    title = t12(lang, 'More');
    items = [
      { icon: 'ai', label: t12(lang, 'AI command'), active: aiOpen, onSelect: () => ui().setAiOpen(!ui().aiOpen) },
      { icon: 'settings', label: t12(lang, 'VR settings'), active: settingsOpen, onSelect: () => useXrSettings.getState().setPanelOpen(!useXrSettings.getState().panelOpen) },
      // passthrough mixed reality where the headset supports it (the session is restarted, work is kept)
      ...(ctx.arSupported
        ? [{ icon: (passthrough ? 'vr' : 'mr') as XrIcon, label: passthrough ? t12(lang, 'Full VR') : t12(lang, 'Mixed reality'), active: passthrough, onSelect: () => ctx.switchMode(passthrough ? 'immersive-vr' : 'immersive-ar') }]
        : []),
      { icon: 'exit', label: t12(lang, 'Exit VR'), onSelect: () => void ctx.store.getState().session?.end() },
    ];
  } else if (page === 'modules') {
    title = t12(lang, 'Modules');
    items = stations.map((st) => ({ label: t12(lang, st.label), active: st.id === activeId, onSelect: () => summonStation(st) }));
  } else if (page === 'tools') {
    title = t12(lang, active.label);
    if (active.kind === 'studio') {
      items = [
        { icon: 'grab', label: t12(lang, 'Grab'), active: tool === 'grab', onSelect: () => ui().setTool('grab') },
        { icon: 'measure', label: t12(lang, 'Measure'), active: tool === 'measure', onSelect: () => ui().setTool('measure') },
        { icon: 'angle', label: t12(lang, 'Measure angle'), active: tool === 'angle', onSelect: () => ui().setTool('angle') },
        {
          icon: 'section',
          label: `${t12(lang, 'Section')}: ${section === 'off' ? t12(lang, 'Off') : section === 'hand' ? t12(lang, 'In hand') : t12(lang, 'Fixed')}`,
          active: section !== 'off',
          onSelect: () => ui().setSection(section === 'off' ? 'hand' : section === 'hand' ? 'fixed' : 'off'),
        },
        {
          icon: 'explode',
          label: `${t12(lang, 'Exploded view')}: ${Math.round(explode * 100)} %`,
          active: explode > 0,
          onSelect: () => ui().setExplode(nextExplode(explode)),
        },
        { icon: 'add', label: t12(lang, 'Add part'), onSelect: () => ui().pushPalette('add') },
        { icon: 'material', label: t12(lang, 'Material'), disabled: !selected, onSelect: () => ui().pushPalette('material') },
        // VR Part Studio: feature tree + parameter steppers of the selected part (XrPartEditor)
        { icon: 'tools', label: t12(lang, 'Part editor'), disabled: !selected, onSelect: () => selected && ui().setPartStudioPart(selected.id) },
        { icon: 'delete', label: t12(lang, 'Delete'), disabled: !selected, onSelect: () => ds().deleteSelected() },
        { icon: 'deselect', label: t12(lang, 'Deselect'), disabled: !selected, onSelect: () => ds().select(null) },
        { icon: 'snap', label: `${t12(lang, 'Move snap')}: ${moveSnap > 0 ? `${moveSnap} mm` : t12(lang, 'Off')}`, onSelect: () => ui().cycleMoveSnap() },
        { icon: 'angle', label: `${t12(lang, 'Angle snap')}: ${angleSnap > 0 ? `${angleSnap}°` : t12(lang, 'Off')}`, onSelect: () => ui().toggleAngleSnap() },
        {
          icon: 'scale',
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
        { icon: 'calc', label: t12(lang, 'Calculator list'), onSelect: () => ui().setCalcSelection(active.id, null) },
        { label: t12(lang, 'Close'), onSelect: () => ui().dismiss(active.id) },
      ];
    }
  } else if (page === 'project') {
    title = t12(lang, 'Project');
    const fail = (err: { en: string; tr: string } | string) =>
      ui().setNotice(typeof err === 'string' ? err : t12(lang, err.en, err.tr));
    items = [
      {
        icon: 'save',
        label: t12(lang, 'Save project'),
        onSelect: () =>
          void vrSaveProject().then((r) =>
            r.ok ? ui().setNotice(t12f(lang, 'Downloaded: {name}', undefined, { name: r.text })) : fail(r.error),
          ),
      },
      {
        icon: 'open',
        label: t12(lang, 'Open file…'),
        onSelect: () =>
          void vrPickProject().then((f) => {
            if (f) ui().pushPalette('confirm-open');
            else ui().setNotice(t12(lang, 'No file chosen. If no file dialog appeared in the headset, open the project on the desktop.'));
          }),
      },
      {
        icon: 'camera',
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

  // every sub-page starts with Back to room (kept on every page of a long ring)
  const roomItem: PaletteItem[] =
    page === 'root' ? [] : [{ icon: 'hub', label: t12(lang, backToRoomItem().labelKey), onSelect: goBackToRoom }];
  // long rings are paged: the last sector becomes "More"
  const key = path.join('/');
  if (items.length + roomItem.length > MAX_RING) {
    const per = MAX_RING - 1 - roomItem.length;
    const pages = Math.ceil(items.length / per);
    const pi = (pageOf[key] ?? 0) % pages;
    items = [
      ...roomItem,
      ...items.slice(pi * per, pi * per + per),
      { label: `${t12(lang, 'More')} ${pi + 1}/${pages}`, onSelect: () => setPageOf((s) => ({ ...s, [key]: (pi + 1) % pages })) },
    ];
  } else items = [...roomItem, ...items];

  const pageName: Record<string, string> = {
    modules: t12(lang, 'Modules'),
    tools: t12(lang, 'Tools'),
    add: t12(lang, 'Add part'),
    material: t12(lang, 'Material'),
    project: t12(lang, 'Project'),
    more: t12(lang, 'More'),
    'confirm-open': t12(lang, 'Open file…'),
  };
  const crumbs = [t12(lang, active.label), ...path.map((p) => pageName[p] ?? p)].join(' › ');
  return {
    title,
    crumbs,
    items,
    centerLabel: path.length ? t12(lang, 'Back') : '◎',
    // root: the centre leaves the module view too, never a dead press
    onCenter: () => (path.length ? ui().popPalette() : goBackToRoom()),
  };
}

/** Status above the palette: selection / notice / measure hint / render stats. */
export function PaletteStatus({ position, crumbs }: { position: [number, number, number]; crumbs?: string }) {
  const lang = useXrScene().language;
  const hint = useXrUiStore((s) => s.paletteHint);
  const notice = useXrUiStore((s) => s.notice);
  const showStats = useXrSettings((s) => s.showStats);
  // stats re-render the label only while shown
  const stats = useXrUiStore((s) => (showStats ? s.stats : NO_STATS));
  const tool = useXrUiStore((s) => s.tool);
  const mode = useXrUiStore((s) => s.mode);
  const selected = useDesignStore((s) => (s.selectedId ? s.parts.find((p) => p.id === s.selectedId)?.name ?? null : null));
  const lines = useMemo<XrPanelLine[]>(
    () => [
      ...(crumbs ? [{ text: crumbs, tone: 'muted' as const }] : []),
      ...(hint ? [{ text: `▸ ${hint}`, tone: 'cyan' as const, bold: true }] : []),
      ...(mode === 'studio' ? [{ text: selected ? `${t12(lang, 'Selected')}: ${selected}` : t12(lang, 'No part selected'), tone: selected ? ('ink' as const) : ('muted' as const) }] : []),
      ...(mode === 'studio' && tool === 'measure' ? [{ text: t12(lang, 'Point at two spots to measure'), tone: 'cyan' as const }] : []),
      ...(mode === 'studio' && tool === 'angle' ? [{ text: t12(lang, 'Pick a point on each arm and the corner between them (3 points)'), tone: 'cyan' as const }] : []),
      ...(notice ? [{ text: notice, tone: 'warn' as const }] : []),
      ...(showStats ? [{ text: `${t12(lang, 'Draw calls')} ${stats.calls} · ${t12(lang, 'Triangles')} ${fmtK(stats.triangles)} · ${stats.fps} fps`, tone: 'muted' as const }] : []),
    ],
    [mode, selected, tool, notice, stats, lang, showStats, crumbs, hint],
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
  /** Receives the hovered sector label (default: the palette status line, `paletteHint`). */
  onHint?: (label: string) => void;
}

const PX = 1024;

/**
 * Draws the whole wheel (sectors, icons, labels, centre button) on a PX×PX canvas. The only place
 * the wheel's look lives, so a restyle touches this function alone (colours via XR_UI, icons via drawIcon).
 */
export function drawWheel(
  g: CanvasRenderingContext2D,
  model: Pick<PaletteModel, 'items' | 'centerLabel' | 'title'>,
  st: { lit: number | null; pressedIdx: number | null; innerFrac: number },
): void {
  const { lit, pressedIdx, innerFrac } = st;
  const n = Math.max(1, model.items.length);
  const c = PX / 2;
  const R = PX / 2 - 4;
  const r0 = R * innerFrac;
  g.clearRect(0, 0, PX, PX);
  // housing: an anodised ring behind the keys, light on the upper rim, shadow on the lower
  g.beginPath();
  g.arc(c, c, R, 0, Math.PI * 2);
  g.arc(c, c, r0 - 2, 0, Math.PI * 2, true);
  g.fillStyle = XR_UI.bg;
  g.fill('evenodd');
  g.lineWidth = 3;
  g.beginPath();
  g.arc(c, c, R - 1.5, Math.PI * 1.05, Math.PI * 1.95);
  g.strokeStyle = 'rgba(255,255,255,0.12)';
  g.stroke();
  g.beginPath();
  g.arc(c, c, R - 1.5, Math.PI * 0.05, Math.PI * 0.95);
  g.strokeStyle = 'rgba(0,0,0,0.5)';
  g.stroke();
  const step = (Math.PI * 2) / n;
  for (let i = 0; i < n; i++) {
    const it = model.items[i];
    // sector i centred on 12 o'clock + i·step, clockwise (canvas angle 0 = 3 o'clock)
    const mid = -Math.PI / 2 + i * step;
    const ks: KeyState = {
      hover: lit === i && !it.disabled,
      pressed: pressedIdx === i && !it.disabled,
      active: !!it.active,
      disabled: !!it.disabled,
    };
    const rin = r0 + 4;
    const rout = R - 6;
    // a physical key: cap on a skirt, sinks when pressed, LED on the rim when active
    const at = drawSectorKey(g, c, c, rin, rout, mid - step / 2, mid + step / 2, ks);
    // legend: icon over up to two lines of text, all in the legend ink (state is shown by the LED)
    const rm = Math.hypot(at.x - c, at.y - c);
    const tx = at.x;
    const ty = at.y;
    const maxW = Math.min(rout - rin - 16, 2 * rm * Math.sin(step / 2) - 20);
    const ink = keyInk(ks);
    g.fillStyle = ink;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const iconSize = it.icon ? Math.round((rout - rin) * XR_WHEEL.iconFrac * (n > 9 ? 0.85 : 1)) : 0;
    if (it.icon) drawIcon(g, it.icon, tx, ty - iconSize * 0.55, iconSize, ink);
    const labelY = ty + (it.icon ? iconSize * 0.45 : 0);
    const words = it.label.split(' ');
    const linesOut: string[] = [];
    let size = n > 9 ? 30 : 36;
    g.font = `600 ${size}px ${XR_UI.font}`;
    if (g.measureText(it.label).width > maxW && words.length > 1) {
      const half = Math.ceil(words.length / 2);
      linesOut.push(words.slice(0, half).join(' '), words.slice(half).join(' '));
    } else linesOut.push(it.label);
    while (size > 18 && linesOut.some((l) => g.measureText(l).width > maxW)) {
      size -= 2;
      g.font = `600 ${size}px ${XR_UI.font}`;
    }
    linesOut.forEach((l, k) => g.fillText(l, tx, labelY + (k - (linesOut.length - 1) / 2) * size * 1.1));
  }
  // centre button: a round key in a recessed well (back / close), the page title engraved under it
  const hubPressed = pressedIdx === -1;
  const hubHover = lit === -1;
  g.beginPath();
  g.arc(c, c, r0 - 2, 0, Math.PI * 2);
  g.fillStyle = XR_UI.bg0;
  g.fill();
  const capR = r0 - (hubPressed ? 14 : 10);
  g.beginPath();
  g.arc(c, c + (hubPressed ? 3 : 0), capR, 0, Math.PI * 2);
  g.fillStyle = hubPressed ? '#1a1f26' : hubHover ? XR_UI.bg4 : XR_UI.bg3;
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = hubHover ? XR_UI.cyanDim : XR_UI.line;
  g.stroke();
  if (!hubPressed) {
    g.beginPath();
    g.arc(c, c, capR - 3, Math.PI * 1.1, Math.PI * 1.9);
    g.strokeStyle = 'rgba(255,255,255,0.14)';
    g.stroke();
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = XR_UI.ink;
  fitText(g, model.centerLabel, c, c - 16 + (hubPressed ? 3 : 0), capR * 1.6, 34, '650', 'center');
  g.fillStyle = XR_UI.muted;
  fitText(g, model.title, c, c + 24 + (hubPressed ? 3 : 0), capR * 1.6, 24, '500', 'center');
}

/** Radial palette disc. Ray (trigger / pinch) and poke both press: pointer down + up on the same sector. */
export function XrPalette({ model, highlight = null, radiusM = 0.12, position, rotation, name = 'xr-palette', onHint }: XrPaletteProps) {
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
  const key = JSON.stringify([model.title, model.centerLabel, model.items.map((i) => [i.label, i.icon, i.active, i.disabled]), lit, pressedIdx]);
  // hover hint line above the palette (store write only when the hovered sector changes)
  const hoverLabel = lit === -1 ? model.centerLabel : lit !== null ? (model.items[lit]?.label ?? '') : '';
  const hintRef = useRef(onHint);
  hintRef.current = onHint;
  useEffect(() => {
    if (hintRef.current) hintRef.current(hoverLabel);
    else useXrUiStore.getState().setPaletteHint(hoverLabel);
  }, [hoverLabel]);
  useEffect(() => {
    const g = canvas.getContext('2d');
    if (!g) return;
    drawWheel(g, model, { lit, pressedIdx, innerFrac });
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
