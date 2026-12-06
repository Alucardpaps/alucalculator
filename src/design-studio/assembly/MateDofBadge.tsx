'use client';
/**
 * Viewport badge: remaining degrees of freedom of the selected mated part, and — while it is
 * dragged — the live value of each range (limit) mate against its bounds.
 */
import React, { useMemo } from 'react';
import { useDesignStore } from '../designStore';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { useMateDragReadout, readoutForPart } from './mateDragReadout';

export function MateDofBadge() {
  const language = useI18nStore((s) => s.language);
  const live = useMateDragReadout((s) => s.readout);
  const selectedId = useDesignStore((s) => s.selectedId);
  const parts = useDesignStore((s) => s.parts);
  const mates = useDesignStore((s) => s.mates);
  const idle = useMemo(() => {
    if (live || !selectedId) return null;
    const mated = (mates || []).some((m) => m.active !== false && !m.suppressed && (m.partAId === selectedId || m.partBId === selectedId));
    return mated ? readoutForPart(parts, mates, selectedId) : null;
  }, [live, selectedId, parts, mates]);
  const r = live ?? idle;
  if (!r) return null;
  const fmt = (v: number) => (Math.abs(v) < 1e-6 ? '0' : v.toFixed(Math.abs(v) >= 100 ? 1 : 2));
  return (
    <div data-testid="mate-dof-badge" className="pointer-events-none absolute left-3 top-3 z-30 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] px-2 py-1 font-mono text-[11px] text-[var(--ink)] shadow-lg">
      <div>
        {t12(language, 'Degrees of freedom', 'Serbestlik')}: <span className={r.dof === 0 ? 'text-[var(--ok)]' : 'text-[var(--cyan)]'}>{r.dof}</span>
      </div>
      {r.limits.map((l) => (
        <div key={l.mateId} className={l.atBound ? 'text-[var(--warn)]' : 'text-[var(--alu)]'}>
          {l.label}: {fmt(l.value)} {l.unit} [{l.min !== undefined ? fmt(l.min) : '−∞'} … {l.max !== undefined ? fmt(l.max) : '∞'}]
        </div>
      ))}
    </div>
  );
}

export default MateDofBadge;
