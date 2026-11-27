'use client';

/**
 * /fea — solid FE analysis of real parts (default) and the analytical beam/plate templates.
 * Both are heavy (Three.js, mesher, solver) and load on demand.
 */

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import { Activity, Loader2 } from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

function Loading({ label }: { label: string }) {
  return (
    <div className="flex h-full min-h-[500px] w-full items-center justify-center bg-[var(--bg-0)] px-4 text-center">
      <div className="flex items-center gap-2 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] px-4 py-3 text-[12px] text-[var(--alu)]">
        <Loader2 size={14} className="animate-spin text-[var(--cyan)]" />
        {label}
      </div>
    </div>
  );
}

const StudioAnalysis = dynamic(() => import('@/design-studio/analysis/StudioAnalysis'), {
  ssr: false,
  loading: () => <Loading label="Loading solid FEA…" />,
});

const SimulationFEAModule = dynamic(
  () => import('@/components/modules/mechanical/SimulationFEAModule').then((m) => m.SimulationFEAModule as any),
  { ssr: false, loading: () => <Loading label="Loading analytical templates (beam theory, not FEA)…" /> },
);

export function FeaClient() {
  const { language } = useI18nStore();
  const [tab, setTab] = useState<'solid' | 'templates'>('solid');
  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-0)]">
      <nav className="flex shrink-0 items-center gap-1 border-b border-[var(--line)] bg-[var(--bg-1)] px-3 py-1.5">
        <Activity size={14} className="mr-1 text-[var(--cyan)]" />
        {([
          ['solid', t12(language, 'Solid FEA (your parts)', 'Katı FEA (parçalarınız)')],
          ['templates', t12(language, 'Analytical templates', 'Analitik şablonlar')],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-[var(--radius-s)] px-2.5 py-1 text-[12px] focus-visible:[box-shadow:var(--focus-ring)] ${tab === id ? 'bg-[var(--accent-soft)] text-[var(--cyan)]' : 'text-[var(--alu-dim)] hover:bg-[var(--hover)] hover:text-[var(--ink)]'}`}
          >
            {label}
          </button>
        ))}
      </nav>
      <div className="min-h-0 flex-1 overflow-auto">
        {tab === 'solid'
          ? <div className="h-full min-h-[640px]"><StudioAnalysis withSamples allowImport title={t12(language, 'Solid FEA — linear static', 'Katı FEA — doğrusal statik')} /></div>
          : <SimulationFEAModule />}
      </div>
    </div>
  );
}

export default FeaClient;
