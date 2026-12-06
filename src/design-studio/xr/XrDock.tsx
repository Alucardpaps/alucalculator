'use client';

/**
 * Hand wheels. The old quick-button block under the palette is gone (it overlapped the wheel and the
 * controller covered it); instead each hand carries its own radial wheel:
 *  - off hand: the navigation palette (XrPalette / usePaletteModel: Modules, Tools, Project, …),
 *  - main hand: the ACTION wheel built here (Undo, Redo, Section, Measure, Exploded view, Grab
 *    target, Draw, VR settings, Back to room; `actionWheelItems` in xrActions.ts).
 * `WheelMount` floats a wheel above its controller / palm, outside the hand, facing the head, and
 * keeps the two wheels apart (xrWheelLayout.ts).
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { useDesignStore } from '@/design-studio/designStore';
import { t12 } from '@/locales/t12';
import { useXrScene } from './xrContext';
import { useXrUiStore } from './xrUiStore';
import { useXrSettings } from './xrSettingsStore';
import { XrLabel, type XrPanelLine } from './XrCanvasUi';
import { summonPose } from './xrStations';
import { useCadUndoBridge } from './xrDraftBridge';
import { actionWheelItems, goBackToRoom } from './xrActions';
import { XrPalette, type PaletteModel } from './XrPalette';
import { placeFacingHead, separateWheel, wheelBase, wheelBases, type WheelSide } from './xrWheelLayout';

export const WHEEL_RADIUS_M = 0.11;

/** Builds the main hand's action wheel from the VR / studio / drafting stores. */
export function useActionWheelModel(): PaletteModel {
  const lang = useXrScene().language;
  const camera = useThree((s) => s.camera);
  const tool = useXrUiStore((s) => s.tool);
  const section = useXrUiStore((s) => s.section);
  const explode = useXrUiStore((s) => s.explode);
  const active = useXrUiStore((s) => s.activeStationId);
  const grabTarget = useXrUiStore((s) => s.grabTarget);
  const settingsOpen = useXrSettings((s) => s.panelOpen);
  const canUndo3d = useDesignStore((s) => s.historyPast.length > 0);
  const canRedo3d = useDesignStore((s) => s.historyFuture.length > 0);
  const cad = useCadUndoBridge();
  const ui = useXrUiStore.getState;
  const drafting = active === 'drafting';

  const draw = () => {
    const head = new THREE.Vector3();
    const dir = new THREE.Vector3();
    camera.getWorldPosition(head);
    camera.getWorldDirection(dir);
    ui().summon('drafting', summonPose(head, { x: dir.x, z: dir.z }, 1.0));
    ui().setDraftTool('line');
  };

  const items = actionWheelItems({
    drafting,
    tool,
    section,
    explode,
    settingsOpen,
    grabTarget,
    canUndo: drafting ? cad.canUndo : canUndo3d,
    canRedo: drafting ? cad.canRedo : canRedo3d,
    draw,
    undo: () => (drafting ? cad.undo() : useDesignStore.getState().undo()),
    redo: () => (drafting ? cad.redo() : useDesignStore.getState().redo()),
  }).map((a) => ({ icon: a.icon, label: t12(lang, a.labelKey, a.labelTr), active: a.active, disabled: a.disabled, onSelect: a.run }));
  const title = t12(lang, 'Actions');
  // the centre leaves the module view, like the palette root: never a dead press
  return { title, crumbs: title, items, centerLabel: '◎', onCenter: goBackToRoom };
}

/** The action wheel disc plus its own hover hint (the palette's status line stays with the palette). */
export function ActionWheel({ name }: { name: string }) {
  const model = useActionWheelModel();
  const [hint, setHint] = useState('');
  const lines = useMemo<XrPanelLine[]>(() => [{ text: hint ? `▸ ${hint}` : model.title, tone: hint ? 'cyan' : 'muted', bold: !!hint }], [hint, model.title]);
  return (
    <>
      <XrPalette model={model} radiusM={WHEEL_RADIUS_M} name={name} onHint={setHint} />
      <XrLabel lines={lines} position={[0, WHEEL_RADIUS_M + 0.025, 0]} widthM={0.2} rowHeightM={0.02} />
    </>
  );
}

const OTHER: Record<WheelSide, WheelSide> = { left: 'right', right: 'left' };

/**
 * Child of a tracked space (controller grip / hand wrist): floats its children above that space in
 * world terms, to the outside of the hand, facing the head, apart from the other hand's wheel.
 */
export function WheelMount({ side, children }: { side: WheelSide; children: ReactNode }) {
  const camera = useThree((s) => s.camera);
  const uiScale = useXrSettings((s) => s.uiScale);
  const ref = useRef<THREE.Group>(null);
  const tmp = useMemo(() => ({ anchor: new THREE.Vector3(), head: new THREE.Vector3(), dir: new THREE.Vector3() }), []);
  useEffect(
    () => () => {
      wheelBases[side] = null;
    },
    [side],
  );
  useFrame(() => {
    const g = ref.current;
    const parent = g?.parent;
    if (!g || !parent) return;
    parent.updateWorldMatrix(true, false);
    tmp.anchor.setFromMatrixPosition(parent.matrixWorld);
    camera.getWorldPosition(tmp.head);
    camera.getWorldDirection(tmp.dir);
    const base = wheelBase(tmp.anchor, tmp.head, tmp.dir, side, uiScale);
    wheelBases[side] = base;
    const centre = separateWheel(base, wheelBases[OTHER[side]], tmp.dir, side, WHEEL_RADIUS_M * uiScale);
    placeFacingHead(g, centre, tmp.head);
    g.scale.setScalar(uiScale);
    if (!g.visible) g.visible = true;
  });
  // hidden until the first placement, so it never flashes at the controller
  return (
    <group ref={ref} visible={false}>
      {children}
    </group>
  );
}
