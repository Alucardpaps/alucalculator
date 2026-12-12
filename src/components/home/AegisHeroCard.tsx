'use client';

/**
 * AeGiS stage on the home page: the 3D AeGiS Mini (components/aegis/AegisMini3D) on four legs.
 * The old 2D companion show (patrol, spin, jump, squash-and-stretch, drag-and-toss) is gone:
 * the 3D figure carries the life itself (gaze follows the pointer, blinks, ear twitches, tail).
 * Hover: it trots in place; click: a happy hop and a tip in the speech bubble.
 * Three.js loads after the first paint (dynamic, ssr: false); until then the SVG figure stands in.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Volume2, VolumeX } from 'lucide-react';
import { isMascotSoundEnabled, playMascotChirp, setMascotSoundEnabled, useReducedMotion, type AegisPose } from '@/components/copilot/AegisMascot';
import { AegisMiniMascot } from '@/components/aegis/AegisMiniMascot';
import type { MascotActivity } from '@/store/aegisMascotStore';
import { useI18nStore } from '@/store/i18nStore';

const AegisMini3DStage = dynamic(() => import('@/components/aegis/AegisMini3DStage'), {
  ssr: false,
  loading: () => <div className="flex h-full w-full items-center justify-center"><AegisMiniMascot form="quadruped" size={220} /></div>,
});

const COMPANION_REMARKS = [
  { tr: 'Bir cıvata, dişli ya da rulman yaz; standardıyla hesaplayayım.', en: 'Type a bolt, gear or bearing — I will run it against its standard.' },
  { tr: 'Sonuçları sohbette adım adım açıklayabilirim.', en: 'I can explain any result step by step in the chat.' },
  { tr: 'Fareni gezdir, seni gözlerimle takip ederim.', en: 'Move your pointer — I will follow it with my eyes.' },
  { tr: '3D stüdyoda parametrik bir parça tasarlayalım mı?', en: 'Shall we model a parametric part in the 3D studio?' },
  { tr: '2D ve 3D çizimde de yanındayım; bana tıklayıp sor.', en: 'I am in the 2D and 3D editors too — click me to ask.' },
];

const POSE_ACTIVITY: Partial<Record<AegisPose, MascotActivity>> = {
  thinking: 'thinking', calculation: 'thinking', blueprint: 'thinking', cad3d: 'thinking', newton: 'thinking', einstein: 'thinking', tesla: 'thinking',
  speaking: 'speaking', listening: 'listening', error: 'warning', laser: 'warning', celebrate: 'success', wave: 'success', walk: 'walking', quest: 'walking',
};

export interface AegisHeroCardProps {
  /**
   * Mascot size: a px number, or Tailwind width classes for a CSS-responsive size
   * (e.g. "w-[200px] sm:w-[280px]") — the latter avoids a layout shift after hydration.
   */
  size?: number | string;
  /** make the eyes look at a point (-1…1); null follows the pointer */
  lookAt?: { x: number; y: number } | null;
  /** wave hello once after mounting */
  greet?: boolean;
  /** when set, the page drives the pose and autonomous behaviour pauses */
  forcedPose?: AegisPose | null;
  /** persistent speech bubble text (click remarks replace it briefly) */
  message?: string | null;
  /** stand AeGiS on the 3D display pedestal (home page) */
  pedestal?: boolean;
  className?: string;
}

function AegisHeroCardImpl({ size = 260, greet = false, forcedPose = null, message = null, pedestal = false, className = '' }: AegisHeroCardProps) {
  const fluid = typeof size === 'string';
  const { language } = useI18nStore();
  const isTr = language === 'tr';
  const reduced = useReducedMotion();
  const timers = useRef<number[]>([]);
  const [activity, setActivity] = useState<MascotActivity>('idle');
  const [hovered, setHovered] = useState(false);
  const [remark, setRemark] = useState<string | null>(null);
  const [sound, setSound] = useState(true);

  const later = useCallback((fn: () => void, ms: number) => { timers.current.push(window.setTimeout(fn, ms)); }, []);
  useEffect(() => {
    setSound(isMascotSoundEnabled());
    const t = timers.current;
    return () => t.forEach((x) => clearTimeout(x));
  }, []);

  // hello: a happy hop once after mounting
  useEffect(() => {
    if (!greet || reduced) return;
    const a = window.setTimeout(() => setActivity('success'), 650);
    const b = window.setTimeout(() => setActivity((p) => (p === 'success' ? 'idle' : p)), 2200);
    return () => { clearTimeout(a); clearTimeout(b); };
  }, [greet, reduced]);

  const celebrate = useCallback(() => {
    setActivity('success');
    if (sound) playMascotChirp(980, 'solve');
    const next = COMPANION_REMARKS[Math.floor(Math.random() * COMPANION_REMARKS.length)];
    setRemark(isTr ? next.tr : next.en);
    later(() => setRemark(null), 3600);
    later(() => setActivity('idle'), 1400);
  }, [isTr, later, sound]);

  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    setMascotSoundEnabled(next);
    if (next) playMascotChirp(880, 'ping');
  };

  const bubble = remark ?? message;
  const shown: MascotActivity = forcedPose ? POSE_ACTIVITY[forcedPose] ?? 'idle' : activity;
  // fluid: the canvas fills the CSS-sized button (no fixed 300 px canvas inside a narrower box)
  const px: number | string = fluid ? '100%' : Math.round((size as number) * 1.15);

  return (
    <div
      data-tour="home-mascot"
      className={`relative flex w-full flex-col items-center justify-end select-none ${className}`}
      style={fluid ? undefined : { minHeight: (size as number) + 70 }}
    >
      {/* speech bubble; the mute toggle hangs off its right edge so it belongs to AeGiS's voice */}
      <div className="relative z-20 flex h-[64px] w-full items-end justify-center">
        <div className="relative max-w-[calc(100%-80px)]">
          {bubble && (
            <div
              key={bubble}
              role="status"
              aria-live="polite"
              className="relative max-w-[320px] rounded-[var(--radius-l)] border border-[var(--line-strong)] bg-[var(--bg-1)] px-4 py-2.5 text-center text-[13px] leading-snug text-[var(--ink)] shadow-[var(--shadow-2)] animate-in fade-in zoom-in-95 duration-200"
            >
              {bubble}
              <span
                aria-hidden
                className="absolute -bottom-[6px] left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 border-b border-r border-[var(--line-strong)] bg-[var(--bg-1)]"
              />
            </div>
          )}
          <button
            type="button"
            onClick={toggleSound}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--muted)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:[box-shadow:var(--focus-ring)] ${
              bubble ? 'absolute bottom-[3px] left-full ml-1.5' : ''
            }`}
            aria-label={sound ? (isTr ? 'Maskot seslerini kapat' : 'Mute mascot sounds') : isTr ? 'Maskot seslerini aç' : 'Unmute mascot sounds'}
            title={sound ? (isTr ? 'Sesleri kapat' : 'Mute') : isTr ? 'Sesleri aç' : 'Unmute'}
          >
            {sound ? <Volume2 size={14} /> : <VolumeX size={14} />}
          </button>
        </div>
      </div>

      <button
        type="button"
        onClick={celebrate}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        className={`relative z-10 mt-1 flex cursor-pointer items-center justify-center rounded-[var(--radius-l)] focus-visible:[box-shadow:var(--focus-ring)] ${fluid ? (size as string) : ''}`}
        title={isTr ? 'AeGiS — tıkla' : 'AeGiS — click me'}
        aria-label={isTr ? 'AeGiS — tıkla' : 'AeGiS — click me'}
      >
        <AegisMini3DStage size={px} pedestal={pedestal} activity={shown} walking={hovered && !reduced && shown === 'idle'} />
      </button>
    </div>
  );
}

/** memoised: the home page re-renders on every keystroke, AeGiS only when its props change */
export const AegisHeroCard = React.memo(AegisHeroCardImpl);

export default AegisHeroCard;
