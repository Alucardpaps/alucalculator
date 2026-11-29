'use client';

/**
 * FEA ← parameter bus. Forces, torques and pressures published by other modules
 * (shaft design, cylinder design, AeGiS) become one-click, prefilled loads; the user
 * still picks the faces. Unit conversion is explicit: N·m → N·mm for remote moments.
 */

import React, { useSyncExternalStore } from 'react';
import { Cable, Plus } from 'lucide-react';
import { parameterBusStore, consume, type BusParam, type BusState } from '@/system/parameterBus';
import { t12 } from '@/locales/t12';

export type BusLoadRequest =
  | { kind: 'force'; force: [number, number, number] }
  | { kind: 'remote'; moment: [number, number, number]; force: [number, number, number] }
  | { kind: 'pressure'; pressure: number };

const EMPTY: BusState = { params: {}, links: {} };

/** Map a bus value to an FEA load. Shaft parts lie along X (see ShaftDesign/transferTo3D). */
export function busParamToLoad(p: BusParam): BusLoadRequest | null {
  if (typeof p.value !== 'number') return null;
  if (p.unit === 'force_n') return { kind: 'force', force: [0, -p.value, 0] };
  if (p.unit === 'torque_nm') return { kind: 'remote', moment: [p.value * 1000, 0, 0], force: [0, 0, 0] }; // N·m → N·mm
  if (p.unit === 'pressure_mpa') return { kind: 'pressure', pressure: p.value };
  return null;
}

export function BusLoadsStrip({ language, disabled, onAdd }: { language: string; disabled?: boolean; onAdd: (req: BusLoadRequest, label: string) => void }) {
  const s = useSyncExternalStore(parameterBusStore.subscribe, parameterBusStore.getState, () => EMPTY);
  const lang = language === 'tr' ? 'tr' : 'en';
  const usable = Object.values(s.params).filter((p) => busParamToLoad(p) && !/reaction|min_sf/.test(p.key));
  if (!usable.length) return null;
  return (
    <div className="mt-2 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-2" data-testid="fea-bus-loads">
      <div className="mb-1 flex items-center gap-1.5 text-[10.5px] text-[var(--alu-dim)]">
        <Cable size={11} className="text-[var(--cyan)]" />
        {t12(language, 'From the parameter bus', 'Parametre veriyolundan')}
      </div>
      <div className="flex flex-col gap-1">
        {usable.map((p) => (
          <button
            key={p.key}
            type="button"
            disabled={disabled}
            onClick={() => {
              const req = busParamToLoad(p);
              if (!req) return;
              consume(p.key, p.unit, 'fea', { en: 'FEA load', tr: 'FEA yükü' });
              onAdd(req, p.label[lang]);
            }}
            className="flex items-center gap-1.5 rounded-[var(--radius-s)] px-1.5 py-1 text-left text-[11px] text-[var(--ink)] hover:bg-[var(--hover)] disabled:opacity-50 focus-visible:[box-shadow:var(--focus-ring)]"
          >
            <Plus size={11} className="text-[var(--muted)]" />
            <span className="flex-1 truncate">{p.label[lang]}</span>
            <span className="font-mono text-[var(--alu)]">
              {+Number(p.value).toPrecision(5)} {p.unit === 'force_n' ? 'N' : p.unit === 'torque_nm' ? 'N·m' : 'MPa'}
            </span>
            <span className="text-[9.5px] text-[var(--std)]">{p.source}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
