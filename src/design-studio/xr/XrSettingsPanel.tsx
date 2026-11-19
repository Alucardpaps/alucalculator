'use client';

/**
 * Floating "Comfort & quality" panel (palette → Settings). Placed once in front of the user when
 * opened. Every value is a tap-to-cycle button; changes are saved in this browser right away.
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
    { label, info: true, tone: disabled ? 'muted' : 'ink' },
    { label: value, onSelect, disabled },
  ];

  const buttons: XrPanelButton[] = [
    ...row(t12(lang, 'Dominant hand'), s.handedness === 'right' ? t12(lang, 'Right') : t12(lang, 'Left'), () =>
      set({ handedness: s.handedness === 'right' ? 'left' : 'right' }),
    ),
    ...row(t12(lang, 'Posture'), s.posture === 'standing' ? t12(lang, 'Standing') : t12(lang, 'Seated'), () =>
      set({ posture: s.posture === 'standing' ? 'seated' : 'standing' }),
    ),
    { label: t12(lang, 'Calibrate seated height (sit upright, look ahead)'), span: 2, onSelect: calibrate },
    ...row(t12(lang, 'Turn style'), s.turn === 0 ? t12(lang, 'Continuous') : `${t12(lang, 'Snap')} ${s.turn}°`, () => set({ turn: cycle(TURN_STEPS, s.turn) })),
    ...row(t12(lang, 'Movement'), s.locomotion === 'teleport' ? t12(lang, 'Teleport') : t12(lang, 'Continuous'), () =>
      set({ locomotion: s.locomotion === 'teleport' ? 'smooth' : 'teleport' }),
    ),
    ...row(t12(lang, 'Move speed'), `${s.moveSpeed} m/s`, () => set({ moveSpeed: cycle(MOVE_SPEEDS, s.moveSpeed) }), s.locomotion !== 'smooth'),
    ...row(t12(lang, 'Comfort vignette'), onOff(s.vignette), () => set({ vignette: !s.vignette })),
    ...row(t12(lang, 'Menu size'), pct(s.uiScale), () => set({ uiScale: cycle(UI_SCALES, s.uiScale) })),
    ...row(t12(lang, 'Refresh rate'), hz(s.refresh), () => set({ refresh: cycle(REFRESH_STEPS, s.refresh) })),
    ...row(t12(lang, 'Foveation'), fov(s.foveation), () => set({ foveation: cycle(FOVEATION_STEPS, s.foveation) })),
    ...row(t12(lang, 'Auto quality'), onOff(s.autoQuality), () => set({ autoQuality: !s.autoQuality })),
    ...row(`${t12(lang, 'Anti-aliasing (MSAA)')} *`, onOff(s.msaa), () => set({ msaa: !s.msaa })),
    ...row(`${t12(lang, 'Render scale')} *`, pct(s.renderScale), () => set({ renderScale: cycle(RENDER_SCALES, s.renderScale) })),
    ...row(t12(lang, 'Performance stats'), onOff(s.showStats), () => set({ showStats: !s.showStats })),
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
