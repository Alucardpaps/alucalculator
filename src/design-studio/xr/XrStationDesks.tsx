'use client';

/**
 * Stations: one desk per module group, shown two ways with the same components —
 *  - the hub room: the drafting table in the drafting zone, calculator desks on the calculator
 *    wing's arc (walk / teleport to them; poses from xrStations hubStationPoses),
 *  - summoned: picked from the palette's Modules ring, the station appears in front of the user
 *    (pin keeps it there, close sends it back).
 * The 3D studio station is entered by stepping onto its floor pad (or from the palette).
 */

import { lazy, Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { useXR } from '@react-three/xr';
import { t12, t12f } from '@/locales/t12';
import { useXrScene } from './xrContext';
import { useXrUiStore, type SummonedStation } from './xrUiStore';
import { XrPanel, type XrPanelButton } from './XrCanvasUi';
import { DESK_DEPTH_M, deskWidth, hubStationPoses, stationTotals, summonPose, type Station } from './xrStations';
import { getStations } from './XrPalette';
import { XrSign } from './XrSigns';
import { roomLayout } from './xrMedia';
import { XrCalcStation } from './XrCalcStation';
import { Workbench } from './XrFurniture';
import { stationHeaderButtons } from './xrActions';
import { drawIcon } from './xrIcons';
import { XR_UI } from './xrPanelStyle';

// the 2D CAD kernel loads only when a drafting board is opened
const XrDraftBoard = lazy(() => import(/* webpackChunkName: "alucad-xr-draft" */ './XrDraftBoard'));

const noRaycast = () => null;
const DESK_H = 0.78;
/** Desk width per station kind (also used by the hub layout). */
export { deskWidth };

function StationContent({ station, summoned }: { station: Station; summoned: boolean }) {
  const ctx = useXrScene();
  const lang = ctx.language;
  void summoned;
  if (station.kind === 'studio') {
    return (
      <XrPanel
        widthM={0.6}
        rowHeightM={0.035}
        position={[0, DESK_H + 0.28, -0.1]}
        rotation={[-0.35, 0, 0]}
        lines={[{ text: t12(lang, 'Step onto the floor mat, or press Enter, to work on the 3D model.', 'Zemindeki paspasa basın veya Gir’e basarak 3B model üzerinde çalışın.'), tone: 'muted' }]}
        buttons={[{ label: t12(lang, 'Enter 3D studio'), span: 2, onSelect: () => useXrUiStore.getState().setMode('studio') }]}
      />
    );
  }
  if (station.kind === 'drafting') {
    return (
      // raised and leaned back ~26° so the board and its tool strip clear the desk and face a standing user
      <group position={[0, DESK_H + 0.55, -0.05]} rotation={[-0.45, 0, 0]}>
        <Suspense fallback={<XrPanel widthM={0.6} lines={[{ text: t12(lang, 'Loading…'), tone: 'muted' }]} />}>
          <XrDraftBoard language={lang} />
        </Suspense>
      </group>
    );
  }
  return (
    <group position={[0, DESK_H + 0.4, -0.08]} rotation={[-0.3, 0, 0]}>
      <XrCalcStation station={station} language={lang} />
    </group>
  );
}

/** A station at a floor pose: desk, header (title + bring / pin / close) and its content. */
function StationShell({ station, pose, summoned }: { station: Station; pose: { x: number; y?: number; z: number; rotY: number }; summoned?: SummonedStation }) {
  const ctx = useXrScene();
  const lang = ctx.language;
  const camera = useThree((s) => s.camera);
  const ui = useXrUiStore.getState;
  const passthrough = useXR((s) => s.mode) === 'immersive-ar';
  // summoned desks are raised / lowered to the user's height (y = desk top)
  const lift = summoned ? summoned.y - DESK_H : 0;
  const bring = () => {
    const head = new THREE.Vector3();
    const dir = new THREE.Vector3();
    camera.getWorldPosition(head);
    camera.getWorldDirection(dir);
    ui().summon(station.id, summonPose(head, { x: dir.x, z: dir.z }, station.kind === 'drafting' ? 1.0 : 0.85));
  };
  const header: XrPanelButton[] = stationHeaderButtons(station, summoned, bring).map((b) => ({ label: t12(lang, b.labelKey), active: b.active, span: b.span, onSelect: b.run }));
  const count = station.entries.length;
  return (
    <group
      name={`xr-station:${station.id}`}
      position={[pose.x, lift, pose.z]}
      rotation={[0, pose.rotY, 0]}
      // touching / pointing at a station makes its tools the palette's tools (event bubbles up, not stopped)
      onPointerDown={() => ui().setActiveStation(station.id)}
    >
      <Workbench width={deskWidth(station)} depth={DESK_DEPTH_M} height={DESK_H} kind={station.kind} />
      {station.kind !== 'studio' && !passthrough && (
        <XrSign
          name={`xr-sign:${station.id}`}
          icon={station.kind === 'drafting' ? 'draft' : 'calc'}
          title={t12(lang, station.label)}
          desc={
            station.kind === 'drafting'
              ? t12(lang, 'Draw 2D lines, circles and dimensions with the ray or your finger')
              : t12(lang, 'Pick a calculator, enter values, read the result and safety checks')
          }
          position={[0, DESK_H + (station.kind === 'drafting' ? 1.62 : 1.29), -0.25]}
          widthM={0.6}
        />
      )}
      <XrPanel
        widthM={0.6}
        rowHeightM={0.034}
        cols={2}
        // drafting: above the raised board and its title
        position={[0, DESK_H + (station.kind === 'drafting' ? 1.27 : 0.95), -0.25]}
        title={t12(lang, station.label)}
        lines={count ? [{ text: t12f(lang, '{n} tools', undefined, { n: count }), tone: 'muted' }] : []}
        buttons={header}
      />
      <StationContent station={station} summoned={!!summoned} />
    </group>
  );
}

/** Anti-fatigue mat texture: ribbed rubber, aluminium border, a lit "stand here" bar and the studio icon. */
function makeMatTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 320;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = '#9aa1a9';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#14171b';
    g.fillRect(10, 10, w - 20, h - 20);
    g.fillStyle = '#1c2025';
    for (let y = 22; y < h - 20; y += 12) g.fillRect(18, y, w - 36, 5);
    g.fillStyle = XR_UI.cyan;
    g.fillRect(w / 2 - 70, h - 26, 140, 6);
    drawIcon(g, 'studio', w / 2, h / 2 - 6, 110, XR_UI.muted, 6);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Floor mat in front of the work table: stepping onto it (head above it) enters the 3D studio. */
function StudioPad({ x, z }: { x: number; z: number }) {
  const camera = useThree((s) => s.camera);
  const head = useMemo(() => new THREE.Vector3(), []);
  const inside = useRef(false);
  const tex = useMemo(() => makeMatTexture(), []);
  useEffect(() => () => tex.dispose(), [tex]);
  useFrame(() => {
    camera.getWorldPosition(head);
    const d = Math.hypot(head.x - x, head.z - z);
    if (d < 0.45 && !inside.current) {
      inside.current = true;
      useXrUiStore.getState().setMode('studio');
    } else if (d > 0.7) inside.current = false;
  });
  return (
    <mesh name="xr-studio-mat" position={[x, 0.003, z]} rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast}>
      <planeGeometry args={[0.8, 0.5]} />
      <meshStandardMaterial map={tex} roughness={0.9} metalness={0} />
    </mesh>
  );
}

/**
 * Hub room furniture: the 3D studio is the central holo-table (XrRoom) with its floor pad and label;
 * every other station stands on the arc (unless summoned), plus a headline with derived totals.
 */
export function HubRoom() {
  const ctx = useXrScene();
  const stations = getStations();
  const summoned = useXrUiStore((s) => s.summoned);
  const onFloor = useMemo(() => stations.filter((st) => st.kind !== 'studio'), [stations]);
  const L = useMemo(() => roomLayout(), []);
  // drafting table in the drafting zone, calculator desks on the calculator wing's arc, spaced from
  // the real desk widths with a walkway between desks (no overlaps; src/tests/xrLayout.test.ts)
  const poses = useMemo(() => hubStationPoses(onFloor, L), [onFloor, L]);
  const totals = useMemo(() => stationTotals(stations), [stations]);
  // passthrough: only the desk in use (summoned stations) stays; no arc desks, pad, label, headline or signs
  const passthrough = useXR((s) => s.mode) === 'immersive-ar';
  if (passthrough) return <group name="xr-hub" />;
  return (
    <group name="xr-hub">
      <XrPanel
        widthM={1.1}
        rowHeightM={0.05}
        // above and behind the middle calculator desk, in front of the live data wall
        position={[L.calcArc.x, 2.35, L.calcArc.z - L.calcArc.radius - 0.6]}
        title="AluCAD VR"
        lines={[
          {
            text: t12f(ctx.language, '{s} stations · {t} tools · {v} run in VR', undefined, { s: totals.stations, t: totals.tools, v: totals.vrTools }),
            tone: 'muted',
          },
          { text: t12(ctx.language, 'Walk or teleport to a desk, or summon one with the palette in your hand.'), tone: 'muted' },
        ]}
      />
      {onFloor.map((st) => {
        const pose = poses.get(st.id);
        return summoned[st.id] || !pose ? null : <StationShell key={st.id} station={st} pose={pose} />;
      })}
      {/* 3D studio = the holo-table: step onto its pad, or press Enter on its label */}
      <StudioPad x={L.pad.x} z={L.pad.z} />
      <XrPanel
        name="xr-holo-label"
        widthM={0.62}
        rowHeightM={0.034}
        position={[L.holo.x, L.holo.height + 0.9, L.holo.z + L.holo.radius * 0.2]}
        title={t12(ctx.language, '3D Studio')}
        lines={[{ text: t12(ctx.language, 'Step onto the floor mat, or press Enter, to work on the 3D model.', 'Zemindeki paspasa basın veya Gir’e basarak 3B model üzerinde çalışın.'), tone: 'muted' }]}
        buttons={[{ label: t12(ctx.language, 'Enter 3D studio'), span: 2, onSelect: () => useXrUiStore.getState().setMode('studio') }]}
      />
    </group>
  );
}

/** Stations summoned with the palette (visible in hub and studio mode). */
export function SummonedStations() {
  const stations = getStations();
  const summoned = useXrUiStore((s) => s.summoned);
  return (
    <group name="xr-summoned">
      {Object.entries(summoned).map(([id, pose]) => {
        const st = stations.find((s) => s.id === id);
        return st ? <StationShell key={id} station={st} pose={pose} summoned={pose} /> : null;
      })}
    </group>
  );
}
