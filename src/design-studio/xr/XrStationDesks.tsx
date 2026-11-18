'use client';

/**
 * Stations: one desk per module group, shown two ways with the same components —
 *  - the hub room: all stations on an arc in front of the start position (walk / teleport to them),
 *  - summoned: picked from the palette's Modules ring, the station appears in front of the user
 *    (pin keeps it there, close sends it back).
 * The 3D studio station is entered by stepping onto its floor pad (or from the palette).
 */

import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { t12, t12f } from '@/locales/t12';
import { useXrScene } from './xrContext';
import { useXrUiStore, type SummonedStation } from './xrUiStore';
import { XrPanel, type XrPanelButton } from './XrCanvasUi';
import { arcLayout, stationTotals, summonPose, type Station } from './xrStations';
import { getStations } from './XrPalette';
import { roomLayout } from './xrMedia';
import { XrCalcStation } from './XrCalcStation';

// the 2D CAD kernel loads only when a drafting board is opened
const XrDraftBoard = lazy(() => import(/* webpackChunkName: "alucad-xr-draft" */ './XrDraftBoard'));

const noRaycast = () => null;
const DESK_H = 0.78;
const HUB_RADIUS = 3.2;

function Desk({ width = 0.9, depth = 0.55, height = DESK_H }: { width?: number; depth?: number; height?: number }) {
  return (
    <group>
      <mesh position={[0, height - 0.02, 0]} raycast={noRaycast}>
        <boxGeometry args={[width, 0.04, depth]} />
        <meshStandardMaterial color="#2a323d" roughness={0.7} metalness={0.15} />
      </mesh>
      <mesh position={[0, (height - 0.04) / 2, -depth / 2 + 0.04]} raycast={noRaycast}>
        <boxGeometry args={[width * 0.9, height - 0.04, 0.03]} />
        <meshStandardMaterial color="#1c222b" roughness={0.8} metalness={0.1} />
      </mesh>
    </group>
  );
}

function StationContent({ station, summoned }: { station: Station; summoned: boolean }) {
  const ctx = useXrScene();
  const lang = ctx.language;
  const [boardOpen, setBoardOpen] = useState(summoned);
  if (station.kind === 'studio') {
    return (
      <XrPanel
        widthM={0.6}
        rowHeightM={0.035}
        position={[0, DESK_H + 0.28, -0.1]}
        rotation={[-0.35, 0, 0]}
        lines={[{ text: t12(lang, 'Step onto the glowing pad, or press Enter, to work on the 3D model.'), tone: 'muted' }]}
        buttons={[{ label: t12(lang, 'Enter 3D studio'), span: 2, onSelect: () => useXrUiStore.getState().setMode('studio') }]}
      />
    );
  }
  if (station.kind === 'drafting') {
    if (!boardOpen) {
      return (
        <XrPanel
          widthM={0.6}
          rowHeightM={0.035}
          position={[0, DESK_H + 0.28, -0.1]}
          rotation={[-0.35, 0, 0]}
          lines={[{ text: t12(lang, 'Draw lines, circles, arcs, rectangles and dimensions into the 2D drawing.'), tone: 'muted' }]}
          buttons={[{ label: t12(lang, 'Open drafting board'), span: 2, onSelect: () => setBoardOpen(true) }]}
        />
      );
    }
    return (
      <group position={[0, DESK_H + 0.42, -0.05]} rotation={[-0.55, 0, 0]}>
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
  // summoned desks are raised / lowered to the user's height (y = desk top)
  const lift = summoned ? summoned.y - DESK_H : 0;
  const bring = () => {
    const head = new THREE.Vector3();
    const dir = new THREE.Vector3();
    camera.getWorldPosition(head);
    camera.getWorldDirection(dir);
    ui().summon(station.id, summonPose(head, { x: dir.x, z: dir.z }, station.kind === 'drafting' ? 1.0 : 0.85));
  };
  const header: XrPanelButton[] = summoned
    ? [
        { label: summoned.pinned ? t12(lang, 'Unpin') : t12(lang, 'Pin'), active: summoned.pinned, onSelect: () => ui().togglePin(station.id) },
        { label: t12(lang, 'Close'), onSelect: () => ui().dismiss(station.id) },
      ]
    : station.kind === 'studio'
      ? []
      : [{ label: t12(lang, 'Bring here'), span: 2, onSelect: bring }];
  const count = station.entries.length;
  return (
    <group
      name={`xr-station:${station.id}`}
      position={[pose.x, lift, pose.z]}
      rotation={[0, pose.rotY, 0]}
      // touching / pointing at a station makes its tools the palette's tools (event bubbles up, not stopped)
      onPointerDown={() => ui().setActiveStation(station.id)}
    >
      <Desk width={station.kind === 'drafting' ? 1.3 : 0.9} />
      <XrPanel
        widthM={0.6}
        rowHeightM={0.034}
        cols={2}
        position={[0, DESK_H + (station.kind === 'drafting' ? 1.0 : 0.95), -0.25]}
        title={t12(lang, station.label)}
        lines={count ? [{ text: t12f(lang, '{n} tools', undefined, { n: count }), tone: 'muted' }] : []}
        buttons={header}
      />
      <StationContent station={station} summoned={!!summoned} />
    </group>
  );
}

/** Glowing floor pad: stepping onto it (head above it) enters the 3D studio. */
function StudioPad({ x, z }: { x: number; z: number }) {
  const camera = useThree((s) => s.camera);
  const head = useMemo(() => new THREE.Vector3(), []);
  const inside = useRef(false);
  const mat = useRef<THREE.MeshBasicMaterial>(null);
  useFrame((state) => {
    camera.getWorldPosition(head);
    const d = Math.hypot(head.x - x, head.z - z);
    if (mat.current) mat.current.opacity = 0.35 + 0.25 * Math.sin(state.clock.elapsedTime * 3);
    if (d < 0.45 && !inside.current) {
      inside.current = true;
      useXrUiStore.getState().setMode('studio');
    } else if (d > 0.7) inside.current = false;
  });
  return (
    <mesh position={[x, 0.003, z]} rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast}>
      <ringGeometry args={[0.3, 0.42, 48]} />
      <meshBasicMaterial ref={mat} color="#22d3ee" transparent opacity={0.5} side={THREE.DoubleSide} />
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
  const onArc = useMemo(() => stations.filter((st) => st.kind !== 'studio'), [stations]);
  const slots = useMemo(() => arcLayout(onArc.length, HUB_RADIUS), [onArc.length]);
  const totals = useMemo(() => stationTotals(stations), [stations]);
  const L = useMemo(() => roomLayout(), []);
  return (
    <group name="xr-hub">
      <XrPanel
        widthM={1.1}
        rowHeightM={0.05}
        position={[0, 2.35, -HUB_RADIUS - 0.6]}
        title="AluCAD VR"
        lines={[
          {
            text: t12f(ctx.language, '{s} stations · {t} tools · {v} run in VR', undefined, { s: totals.stations, t: totals.tools, v: totals.vrTools }),
            tone: 'muted',
          },
          { text: t12(ctx.language, 'Walk or teleport to a desk, or summon one with the palette in your hand.'), tone: 'muted' },
        ]}
      />
      {onArc.map((st, i) =>
        summoned[st.id] ? null : <StationShell key={st.id} station={st} pose={slots[i]} />,
      )}
      {/* 3D studio = the holo-table: step onto its pad, or press Enter on its label */}
      <StudioPad x={L.pad.x} z={L.pad.z} />
      <XrPanel
        name="xr-holo-label"
        widthM={0.62}
        rowHeightM={0.034}
        position={[L.holo.x, L.holo.height + 0.9, L.holo.z + L.holo.radius * 0.2]}
        title={t12(ctx.language, '3D Studio')}
        lines={[{ text: t12(ctx.language, 'Step onto the glowing pad, or press Enter, to work on the 3D model.'), tone: 'muted' }]}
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
