'use client';

/**
 * AeGiS Mini in 2D workspaces (2D CAD): trots back and forth along the bottom edge of the
 * drawing area on four legs, stops now and then to look around, and opens the voice bubble
 * when clicked. Lightweight: the SVG figure, one rAF loop writing a transform (no React
 * renders per frame), paused while the tab is hidden or the visitor prefers reduced motion.
 * Only the figure takes pointer events, so drawing underneath is never blocked.
 */

import React, { useEffect, useRef, useState } from 'react';
import { AegisMiniMascot } from './AegisMiniMascot';
import { VoiceBubble } from './AegisVoiceBubble';
import { useAegisMascotStore } from '@/store/aegisMascotStore';

const SIZE = 78; // px wide

/** `lift`: Tailwind bottom offset of the walking strip (mobile 2D keeps it above the coordinate pills). */
export function AegisRoaming2D({ lift = 'bottom-2' }: { lift?: string } = {}) {
  const enabled = useAegisMascotStore((s) => s.isRoamingEnabled && s.interactionMode !== 'hidden');
  const mode = useAegisMascotStore((s) => s.interactionMode);
  const activity = useAegisMascotStore((s) => s.activity);
  const talking = mode === 'voice_chat';
  const box = useRef<HTMLDivElement>(null);
  const actor = useRef<HTMLDivElement>(null);
  const flip = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  const [bubbleLeft, setBubbleLeft] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const st = { x: 40, dir: 1, rest: 0, last: performance.now() };
    let raf = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - st.last) / 1000);
      st.last = now;
      const w = box.current?.clientWidth ?? 0;
      if (!actor.current || w < SIZE * 3 || document.hidden) return;
      const m = useAegisMascotStore.getState();
      const busy = m.interactionMode === 'voice_chat';
      if (!busy && !reduced) {
        if (st.rest > 0) {
          st.rest -= dt;
          if (st.rest <= 0) { m.setActivity('walking'); setPaused(false); }
        } else {
          st.x += st.dir * 46 * dt;
          if (st.x > w - SIZE - 12) { st.x = w - SIZE - 12; st.dir = -1; }
          if (st.x < 12) { st.x = 12; st.dir = 1; }
          // stop to look around now and then
          if (Math.random() < dt * 0.12) { st.rest = 2 + Math.random() * 2.5; m.setActivity('idle'); setPaused(true); }
        }
      }
      actor.current.style.transform = `translate3d(${st.x.toFixed(1)}px,0,0)`;
      // the SVG figure faces left: mirror it while walking right
      if (flip.current) flip.current.style.transform = st.dir > 0 ? 'scaleX(-1)' : 'none';
    };
    useAegisMascotStore.getState().setActivity('walking');
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [enabled]);

  if (!enabled) return null;
  return (
    <div ref={box} className={`pointer-events-none absolute inset-x-0 ${lift} z-20 h-[90px]`} data-testid="aegis-roaming-2d">
      <div ref={actor} className="absolute bottom-0 left-0" style={{ width: SIZE }}>
        {talking && (
          <div className="pointer-events-auto absolute bottom-full mb-2" style={{ left: bubbleLeft }}>
            <VoiceBubble />
          </div>
        )}
        <div ref={flip}>
          <AegisMiniMascot
            form="quadruped"
            activity={talking ? activity : paused ? 'idle' : activity}
            size={SIZE}
            className="pointer-events-auto"
            onClick={() => {
              const x = actor.current?.getBoundingClientRect().left ?? 0;
              const w = box.current?.getBoundingClientRect();
              // keep the 300 px bubble inside the drawing area
              setBubbleLeft(w ? Math.min(0, w.right - x - 310) : 0);
              useAegisMascotStore.getState().openVoiceBubble();
            }}
          />
        </div>
      </div>
    </div>
  );
}

export default AegisRoaming2D;
