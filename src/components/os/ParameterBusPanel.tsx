'use client';

/**
 * "Connections" panel — shows every value on the typed parameter bus, where it came
 * from (module, standard, engine-verified) and which modules consume it.
 */

import React, { useMemo, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { Cable, ShieldCheck, ShieldAlert, Trash2, ArrowRight } from 'lucide-react';
import { parameterBusStore, clearBus, type BusState } from '@/system/parameterBus';
import { unitOfPort } from '@/lib/ai/capabilities/sources';
import { t12 } from '@/locales/t12';

const EMPTY: BusState = { params: {}, links: {} };

export function useBusState(): BusState {
  return useSyncExternalStore(parameterBusStore.subscribe, parameterBusStore.getState, () => EMPTY);
}

const fmt = (v: unknown) => (typeof v === 'number' ? String(+v.toPrecision(5)) : String(v));

export function ParameterBusPanel({ language, compact = false }: { language: string; compact?: boolean }) {
  const lang = language === 'tr' ? 'tr' : 'en';
  const s = useBusState();
  const params = useMemo(() => Object.values(s.params).sort((a, b) => a.key.localeCompare(b.key)), [s.params]);
  const linksByKey = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const l of Object.values(s.links)) m.set(l.key, [...(m.get(l.key) ?? []), l.consumerLabel[lang]]);
    return m;
  }, [s.links, lang]);

  return (
    <div className="flex flex-col gap-1.5 text-[11px] text-[var(--ink)]" data-testid="bus-panel">
      <div className="flex items-center gap-1.5">
        <Cable size={13} className="text-[var(--cyan)]" />
        <span className="font-semibold">{t12(language, 'Connections — parameter bus', 'Bağlantılar — parametre veriyolu')}</span>
        <span className="ml-auto text-[10px] text-[var(--muted)]">
          {params.length} {t12(language, 'values', 'değer')} · {Object.keys(s.links).length} {t12(language, 'links', 'bağ')}
        </span>
        {params.length > 0 && (
          <button type="button" onClick={clearBus} title={t12(language, 'Clear the bus', 'Veriyolunu temizle')} className="rounded-[var(--radius-s)] p-1 text-[var(--alu-dim)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:[box-shadow:var(--focus-ring)]">
            <Trash2 size={12} />
          </button>
        )}
      </div>
      {params.length === 0 ? (
        <p className="rounded-[var(--radius-s)] border border-dashed border-[var(--line)] px-2 py-2 text-[10.5px] text-[var(--muted)]">
          {t12(language, 'No values yet. Solve a shaft in /shafts or a cylinder in /cylinders, or ask AeGiS — results appear here and feed the 3D studio, FEA and Flow.', 'Henüz değer yok. /shafts’ta bir mil veya /cylinders’ta bir silindir çözün ya da AeGiS’e sorun — sonuçlar burada görünür ve 3D stüdyo, FEA ve Flow’u besler.')}
        </p>
      ) : (
        <div className={`overflow-auto rounded-[var(--radius-s)] border border-[var(--line)] ${compact ? 'max-h-56' : 'max-h-[60vh]'}`}>
          <table className="w-full text-[10.5px]">
            <tbody>
              {params.map((p) => {
                const users = linksByKey.get(p.key) ?? [];
                return (
                  <tr key={p.key} className="border-b border-[var(--line)] align-top last:border-0">
                    <td className="px-1.5 py-1">
                      <div className="font-mono text-[10px] text-[var(--alu)]">{p.key}</div>
                      <div className="text-[var(--muted)]">{p.label[lang]}</div>
                    </td>
                    <td className="whitespace-nowrap px-1.5 py-1 text-right font-mono">
                      {fmt(p.value)} <span className="text-[var(--muted)]">{unitOfPort(p.unit) === '-' ? '' : unitOfPort(p.unit)}</span>
                    </td>
                    <td className="px-1.5 py-1">
                      <div className="flex items-center gap-1">
                        {p.verified ? <ShieldCheck size={11} className="text-[var(--ok)]" /> : <ShieldAlert size={11} className="text-[var(--warn)]" />}
                        {p.route ? (
                          <Link href={p.route} prefetch={false} className="text-[var(--cyan)] hover:underline">{p.source}</Link>
                        ) : (
                          <span>{p.source}</span>
                        )}
                      </div>
                      {p.standard && <div className="text-[9.5px] text-[var(--std)]">{p.standard}</div>}
                    </td>
                    <td className="px-1.5 py-1 text-[10px]">
                      {users.length ? (
                        <span className="flex flex-wrap items-center gap-0.5 text-[var(--alu)]">
                          <ArrowRight size={10} className="text-[var(--cyan)]" />
                          {users.join(', ')}
                        </span>
                      ) : (
                        <span className="text-[var(--muted)]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
