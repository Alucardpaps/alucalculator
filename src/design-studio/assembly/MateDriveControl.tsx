'use client';

/**
 * Motion control for a drivable mate (hinge / screw angle, slider travel): slider + value field,
 * "free" to release the degree of freedom, and a ping-pong animation for a quick motion study.
 * Gear and rack-pinion mates follow automatically because they read the driven part's rotation.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, Unlock } from 'lucide-react';
import { useDesignStore } from '../designStore';
import type { MateConstraint } from './mateTypes';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { DRIVABLE_MATES } from './mateTypes';

export function MateDriveControl({ mate }: { mate: MateConstraint; isTr?: boolean }) {
  const { language } = useI18nStore();
  const updateMateParams = useDesignStore((s) => s.updateMateParams);
  const [playing, setPlaying] = useState(false);
  const raf = useRef<number | null>(null);
  const isAngle = mate.kind !== 'slider';
  const min = isAngle ? (mate.kind === 'screw' ? -1080 : -180) : -200;
  const max = -min;
  const unit = isAngle ? '°' : 'mm';
  const value = mate.drive ?? 0;

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let v = mate.drive ?? 0;
    let dir = 1;
    const speed = isAngle ? 90 : 40; // per second
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      v += dir * speed * dt;
      if (v > max) { v = max; dir = -1; }
      if (v < min) { v = min; dir = 1; }
      updateMateParams(mate.id, { drive: Math.round(v * 100) / 100 });
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => { if (raf.current !== null) cancelAnimationFrame(raf.current); };
    // the animation owns `drive` while playing; restarting on every value change would stutter
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, mate.id]);

  if (!DRIVABLE_MATES.includes(mate.kind)) return null;
  const label = mate.kind === 'slider' ? t12(language, 'Travel', 'Konum') : t12(language, 'Angle', 'Açı');

  return (
    <div className="mt-1 space-y-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] p-1.5 text-[8.5px] text-[var(--ink)]" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center justify-between gap-1">
        <span className="text-[var(--muted)]">{label}{mate.drive === undefined ? ` · ${t12(language, 'free', 'serbest')}` : ''}</span>
        <div className="flex items-center gap-1">
          <input
            type="number"
            value={Number(value.toFixed(2))}
            onChange={(e) => updateMateParams(mate.id, { drive: parseFloat(e.target.value) || 0 })}
            className="w-14 rounded border border-[var(--line)] bg-[var(--bg-2)] px-1 py-0.5 text-right text-[var(--ink)] outline-none focus:border-[var(--cyan)]"
          />
          <span className="text-[var(--muted)]">{unit}</span>
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={isAngle ? 1 : 0.5}
        value={value}
        onChange={(e) => updateMateParams(mate.id, { drive: parseFloat(e.target.value) })}
        className="w-full accent-[var(--cyan)]"
      />
      <div className="flex gap-1">
        <button type="button" onClick={() => setPlaying((p) => !p)}
          className="flex flex-1 items-center justify-center gap-1 rounded border border-[var(--line)] px-1 py-0.5 hover:bg-[var(--bg-2)]">
          {playing ? <Pause size={10} /> : <Play size={10} />}
          {playing ? t12(language, 'Stop', 'Durdur') : t12(language, 'Animate', 'Oynat')}
        </button>
        <button type="button" onClick={() => { setPlaying(false); updateMateParams(mate.id, { drive: undefined }); }}
          className="flex flex-1 items-center justify-center gap-1 rounded border border-[var(--line)] px-1 py-0.5 hover:bg-[var(--bg-2)]"
          title={t12(language, 'Release (not driven)', 'Serbest bırak (sürme yok)')}>
          <Unlock size={10} /> {t12(language, 'Free', 'Serbest')}
        </button>
      </div>
    </div>
  );
}
