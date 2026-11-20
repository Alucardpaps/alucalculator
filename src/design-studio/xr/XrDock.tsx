'use client';

/**
 * Quick-access dock: eight big buttons that are always at hand, so common actions take one press.
 * Controllers: under the off-hand controller, tilted toward the face. Hands: on the back of the
 * off-hand wrist (the palm shows the palette, the back of the hand shows the dock).
 * Draw → brings the 2D drafting table in front of you with the Line tool ready.
 */

import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { useDesignStore } from '@/design-studio/designStore';
import { t12 } from '@/locales/t12';
import { useXrScene } from './xrContext';
import { useXrUiStore } from './xrUiStore';
import { useXrSettings } from './xrSettingsStore';
import { XrPanel, type XrPanelButton } from './XrCanvasUi';
import { summonPose } from './xrStations';
import { useCadUndoBridge } from './xrDraftBridge';

export function QuickDock({ position, rotation }: { position: [number, number, number]; rotation: [number, number, number] }) {
  const lang = useXrScene().language;
  const camera = useThree((s) => s.camera);
  const tool = useXrUiStore((s) => s.tool);
  const section = useXrUiStore((s) => s.section);
  const active = useXrUiStore((s) => s.activeStationId);
  const helpOpen = useXrUiStore((s) => s.helpOpen);
  const settingsOpen = useXrSettings((s) => s.panelOpen);
  const uiScale = useXrSettings((s) => s.uiScale);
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

  const buttons: XrPanelButton[] = [
    { label: t12(lang, 'Draw'), active: drafting, onSelect: draw },
    { label: t12(lang, 'Grab'), active: tool === 'grab', onSelect: () => ui().setTool('grab') },
    { label: t12(lang, 'Measure'), active: tool === 'measure', onSelect: () => ui().setTool('measure') },
    { label: t12(lang, 'Section'), active: section !== 'off', onSelect: () => ui().setSection(section === 'off' ? 'hand' : section === 'hand' ? 'fixed' : 'off') },
    { label: t12(lang, 'Undo'), onSelect: () => (drafting ? cad.undo() : useDesignStore.getState().undo()) },
    { label: t12(lang, 'Redo', 'Yinele'), onSelect: () => (drafting ? cad.redo() : useDesignStore.getState().redo()) },
    { label: t12(lang, 'VR settings'), active: settingsOpen, onSelect: () => useXrSettings.getState().setPanelOpen(!useXrSettings.getState().panelOpen) },
    { label: t12(lang, 'Help'), active: helpOpen, onSelect: () => ui().setHelp(!ui().helpOpen) },
  ];
  return (
    <group position={position} rotation={rotation} scale={uiScale}>
      <XrPanel name="xr-quick-dock" widthM={0.17} rowHeightM={0.024} cols={4} buttons={buttons} />
    </group>
  );
}
