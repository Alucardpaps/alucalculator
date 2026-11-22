'use client';

/**
 * Floating "Comfort & quality" panel (palette → Settings). Placed once in front of the user when
 * opened. Laid out like an instrument's setup page: section headings, latching keys with a status LED
 * for on / off, detent sliders for stepped values (tap a detent to jump to it). Changes are saved in
 * this browser right away.
 */

import { useEffect, useState } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { useXR } from '@react-three/xr';
import { t12, t12f } from '@/locales/t12';
import { useXrScene } from './xrContext';
import { useXrSettings } from './xrSettingsStore';
import { XrPanel, type XrPanelButton } from './XrCanvasUi';
import {
  FOVEATION_STEPS,
  MOVE_SPEEDS,
  REFRESH_STEPS,
  RENDER_SCALES,
  TURN_STEPS,
  UI_SCALES,
  cycle,
  seatedOffsetFor,
} from './xrSettings';

export function SettingsPanel() {
  const ctx = useXrScene();
  const lang = ctx.language;
  const camera = useThree((s) => s.camera);
  const session = useXR((s) => s.session) as (XRSession & { frameRate?: number }) | null;
  const s = useXrSettings();
  const open = s.panelOpen;
  const [place, setPlace] = useState<{ pos: THREE.Vector3; rotY: number } | null>(null);
  const [calibrated, setCalibrated] = useState('');

  // place once when opened: 0.8 m ahead of the head, a little below eye level, facing the user
  useEffect(() => {
    if (!open) {
      setPlace(null);
      setCalibrated('');
      return;
    }
    const head = new THREE.Vector3();
    const dir = new THREE.Vector3();
    camera.getWorldPosition(head);
    camera.getWorldDirection(dir);
    dir.y = 0;
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
    dir.normalize();
    setPlace({ pos: head.clone().addScaledVector(dir, 0.8).add(new THREE.Vector3(0, -0.1, 0)), rotY: Math.atan2(-dir.x, -dir.z) });
  }, [open, camera]);

  if (!open || !place) return null;

  const set = s.set;
  const onOff = (v: boolean) => (v ? t12(lang, 'On') : t12(lang, 'Off'));
  const pct = (v: number) => `${Math.round(v * 100)} %`;
  const fov = (v: number) => (v === 0 ? t12(lang, 'Off') : v < 1 ? t12(lang, 'Medium') : t12(lang, 'High'));
  const hz = (v: number) => (v === 0 ? t12(lang, 'Highest') : `${v} Hz`);

  const calibrate = () => {
    const head = new THREE.Vector3();
    camera.getWorldPosition(head);
    const o = ctx.originRef.current;
    // eye height above the tracking floor = head y minus the current origin lift
    const local = head.y - (o?.position.y ?? 0);
    const off = seatedOffsetFor(local);
    set({ posture: 'seated', seatedOffsetM: off });
    setCalibrated(t12f(lang, 'Calibrated: eyes lifted by {cm} cm.', undefined, { cm: Math.round(off * 100) }));
  };

  const row = (label: string, value: string, onSelect: () => void, disabled = false): XrPanelButton[] => [
    { label, info: true, tone: disabled ? 'muted' : 'ink', kind: 'label' },
    { label: value, onSelect, disabled },
  ];
  /** On / Off as a latching key with a status LED. */
  const toggle = (label: string, on: boolean, onSelect: () => void): XrPanelButton[] => [
    { label, info: true, kind: 'label' },
    { label: onOff(on), kind: 'toggle', active: on, onSelect },
  ];
  /** A stepped value as a detent slider: tap a detent to jump there; the value flag shows it. */
  function slider<T>(label: string, list: readonly T[], current: T, show: (v: T) => string, apply: (v: T) => void, disabled = false): XrPanelButton[] {
    return [
      { label, info: true, tone: disabled ? 'muted' : 'ink', kind: 'label' },
      {
        label: show(current),
        kind: 'slider',
        detents: { count: list.length, index: Math.max(0, list.indexOf(current)) },
        disabled,
        onSelectIndex: (i) => apply(list[i]),
        onSelect: () => apply(cycle(list, current)),
      },
    ];
  }
  const heading = (label: string): XrPanelButton => ({ label, info: true, kind: 'heading', span: 2 });
  const turnLabel = (v: number) => (v === 0 ? t12(lang, 'Continuous') : `${v}°`);

  const buttons: XrPanelButton[] = [
    heading(t12(lang, 'Comfort')),
    ...row(t12(lang, 'Dominant hand'), s.handedness === 'right' ? t12(lang, 'Right') : t12(lang, 'Left'), () =>
      set({ handedness: s.handedness === 'right' ? 'left' : 'right' }),
    ),
    ...row(t12(lang, 'Posture'), s.posture === 'standing' ? t12(lang, 'Standing') : t12(lang, 'Seated'), () =>
      set({ posture: s.posture === 'standing' ? 'seated' : 'standing' }),
    ),
    { label: t12(lang, 'Calibrate seated height (sit upright, look ahead)'), span: 2, onSelect: calibrate },
    ...toggle(t12(lang, 'Comfort vignette'), s.vignette, () => set({ vignette: !s.vignette })),
    ...slider(t12(lang, 'Menu size'), UI_SCALES, s.uiScale, pct, (v) => set({ uiScale: v })),
    heading(t12(lang, 'Movement')),
    ...row(t12(lang, 'Mode'), s.locomotion === 'teleport' ? t12(lang, 'Teleport') : t12(lang, 'Continuous'), () =>
      set({ locomotion: s.locomotion === 'teleport' ? 'smooth' : 'teleport' }),
    ),
    ...slider(t12(lang, 'Turn style'), TURN_STEPS, s.turn, turnLabel, (v) => set({ turn: v })),
    ...slider(t12(lang, 'Move speed'), MOVE_SPEEDS, s.moveSpeed, (v) => `${v} m/s`, (v) => set({ moveSpeed: v }), s.locomotion !== 'smooth'),
    heading(t12(lang, 'Display')),
    ...slider(t12(lang, 'Refresh rate'), REFRESH_STEPS, s.refresh, hz, (v) => set({ refresh: v })),
    ...slider(t12(lang, 'Foveation'), FOVEATION_STEPS, s.foveation, fov, (v) => set({ foveation: v })),
    ...slider(`${t12(lang, 'Render scale')} *`, RENDER_SCALES, s.renderScale, pct, (v) => set({ renderScale: v })),
    ...toggle(t12(lang, 'Auto quality'), s.autoQuality, () => set({ autoQuality: !s.autoQuality })),
    ...toggle(`${t12(lang, 'Anti-aliasing (MSAA)')} *`, s.msaa, () => set({ msaa: !s.msaa })),
    ...toggle(t12(lang, 'Performance stats'), s.showStats, () => set({ showStats: !s.showStats })),
    { label: t12(lang, 'Reset'), onSelect: () => s.reset() },
    { label: t12(lang, 'Close'), onSelect: () => s.setPanelOpen(false) },
  ];

  const lines = [
    {
      text: session?.frameRate
        ? t12f(lang, 'Headset refresh rate now: {hz} Hz', undefined, { hz: Math.round(session.frameRate) })
        : t12(lang, 'This headset does not report its refresh rate.'),
      tone: 'muted' as const,
    },
    { text: t12(lang, '* applied the next time you enter VR'), tone: 'muted' as const },
    ...(calibrated ? [{ text: calibrated, tone: 'ok' as const }] : []),
  ];

  return (
    <group position={place.pos} rotation={[0, place.rotY, 0]} scale={s.uiScale}>
      <XrPanel name="xr-settings-panel" widthM={0.56} rowHeightM={0.034} cols={2} title={t12(lang, 'Comfort & quality')} lines={lines} buttons={buttons} />
    </group>
  );
}
