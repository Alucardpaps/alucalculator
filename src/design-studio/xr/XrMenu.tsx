'use client';

/**
 * The floating AI panel with a 3D keyboard and voice input, and the primitive list used by the palette.
 * (The phase-1 wrist menu was replaced by the radial palette, XrPalette.) Labels via t12 on canvas textures.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import type { DesignKind } from '@/design-studio/designStore';
import { t12, t12f } from '@/locales/t12';
import { useXrScene } from './xrContext';
import { useXrUiStore } from './xrUiStore';
import { useXrSettings } from './xrSettingsStore';
import { XrPanel, type XrPanelButton, type XrPanelLine } from './XrCanvasUi';
import { spotInFrontMm } from './XrScene';
import { detectVoiceInput, speechLangFor, type SpeechRecognitionLike } from './xrCapability';
import { runXrAiCommand } from './xrAi';

/** Primitive library offered in VR (the studio's own part kinds, created with addPart). */
export const XR_PRIMITIVES: DesignKind[] = [
  'box', 'cylinder', 'tube', 'cone', 'sphere', 'plate', 'L-bracket', 'U-channel', 'I-beam',
  'hex-bolt', 'hex-nut', 'washer', 'gear-blank', 'pulley', 'keyway-shaft',
];

const KEY_ROWS = ['1234567890.x', 'qwertyuıopğü', 'asdfghjklşi,', 'zxcvbnmöç-/'];

/** Floating AI panel in front of the user: prompt, voice / keyboard input, result and AI warnings. */
export function AiPanel() {
  const ctx = useXrScene();
  const lang = ctx.language;
  const camera = useThree((s) => s.camera);
  const open = useXrUiStore((s) => s.aiOpen);
  const status = useXrUiStore((s) => s.aiStatus);
  const text = useXrUiStore((s) => s.aiText);
  const resultLines = useXrUiStore((s) => s.aiLines);
  const uiScale = useXrSettings((s) => s.uiScale);
  const [place, setPlace] = useState<{ pos: THREE.Vector3; rotY: number } | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const setAi = useXrUiStore.getState().setAi;

  // place once when opened: 0.75 m ahead of the head, slightly below eye level, facing the user
  useEffect(() => {
    if (!open) {
      setPlace(null);
      return;
    }
    const head = new THREE.Vector3();
    const dir = new THREE.Vector3();
    camera.getWorldPosition(head);
    camera.getWorldDirection(dir);
    dir.y = 0;
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
    dir.normalize();
    setPlace({ pos: head.clone().addScaledVector(dir, 0.75).add(new THREE.Vector3(0, -0.12, 0)), rotY: Math.atan2(-dir.x, -dir.z) });
  }, [open, camera]);

  useEffect(() => () => recRef.current?.abort(), []);

  const startVoice = () => {
    const v = detectVoiceInput();
    if (!v.ok) {
      const msg =
        v.reason === 'mic-blocked-by-policy'
          ? t12(lang, "The microphone is blocked by this site's permissions policy. Use the keyboard or type the command on the desktop.")
          : v.reason === 'insecure'
            ? t12(lang, 'Voice input needs a secure (HTTPS) page. Use the keyboard or type the command on the desktop.')
            : t12(lang, 'Voice input is not available in this browser. Use the keyboard or type the command on the desktop.');
      setAi({ aiStatus: 'idle', aiLines: [{ text: msg, tone: 'warn' }] });
      return;
    }
    try {
      const rec = new v.ctor();
      rec.lang = speechLangFor(lang);
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      rec.onresult = (e) => {
        let s = '';
        for (let i = 0; i < e.results.length; i++) s += e.results[i][0]?.transcript ?? '';
        setAi({ aiText: s });
      };
      rec.onerror = (e) => {
        setAi({ aiStatus: 'idle', aiLines: [{ text: t12f(lang, 'Voice input stopped: {error}', undefined, { error: e.error ?? '?' }), tone: 'warn' }] });
      };
      rec.onend = () => {
        if (useXrUiStore.getState().aiStatus === 'listening') setAi({ aiStatus: 'idle' });
        recRef.current = null;
      };
      recRef.current = rec;
      setAi({ aiStatus: 'listening', aiLines: [] });
      rec.start();
    } catch (err) {
      setAi({ aiStatus: 'idle', aiLines: [{ text: t12f(lang, 'Voice input stopped: {error}', undefined, { error: (err as Error).message }), tone: 'warn' }] });
    }
  };

  const send = async () => {
    const s = useXrUiStore.getState();
    if (!s.aiText.trim() || s.aiStatus === 'busy') return;
    recRef.current?.stop();
    setAi({ aiStatus: 'busy', aiLines: [] });
    const at = spotInFrontMm(camera, ctx.xformRef.current, s.scaleMode === 'walk');
    const r = await runXrAiCommand(s.aiText, lang, at);
    setAi({ aiStatus: r.ok ? 'done' : 'error', aiLines: r.lines.slice(0, 7) });
  };

  const lines: XrPanelLine[] = [
    text ? { text, tone: 'cyan' as const, bold: true } : { text: t12(lang, 'Type with the keyboard, then Send.'), tone: 'muted' as const },
    ...(status === 'listening' ? [{ text: t12(lang, 'Listening…'), tone: 'cyan' as const }] : []),
    ...(status === 'busy' ? [{ text: t12(lang, 'Working…'), tone: 'cyan' as const }] : []),
    ...resultLines,
  ];
  const busy = status === 'busy';
  const buttons: XrPanelButton[] = [
    { label: status === 'listening' ? t12(lang, 'Listening…') : t12(lang, 'Speak'), active: status === 'listening', disabled: busy, onSelect: () => (status === 'listening' ? recRef.current?.stop() : startVoice()) },
    { label: t12(lang, 'Send'), disabled: busy || !text.trim(), onSelect: () => void send() },
    { label: t12(lang, 'Clear'), disabled: busy, onSelect: () => setAi({ aiText: '', aiLines: [], aiStatus: 'idle' }) },
    { label: t12(lang, 'Close'), onSelect: () => useXrUiStore.getState().setAiOpen(false) },
  ];

  const keys: XrPanelButton[] = useMemo(() => {
    const type = (ch: string) => () => {
      const s = useXrUiStore.getState();
      s.setAi({ aiText: s.aiText + ch });
    };
    const list: XrPanelButton[] = [];
    for (const row of KEY_ROWS) for (const ch of row) list.push({ label: ch, onSelect: type(ch) });
    list.push({ label: t12(lang, 'Space'), span: 8, onSelect: type(' ') });
    list.push({
      label: '⌫',
      span: 4,
      onSelect: () => {
        const s = useXrUiStore.getState();
        s.setAi({ aiText: s.aiText.slice(0, -1) });
      },
    });
    return list;
  }, [lang]);

  if (!open || !place) return null;
  return (
    <group name="xr-ai-panel" position={place.pos} rotation={[0, place.rotY, 0]} scale={uiScale}>
      <XrPanel widthM={0.5} rowHeightM={0.032} cols={4} title={t12(lang, 'AI command')} lines={lines} buttons={buttons} position={[0, 0.16, 0]} rotation={[0.15, 0, 0]} />
      <XrPanel name="xr-keyboard" widthM={0.5} rowHeightM={0.03} cols={12} buttons={busy ? keys.map((k) => ({ ...k, disabled: true })) : keys} position={[0, -0.12, 0.05]} rotation={[-0.45, 0, 0]} />
    </group>
  );
}
