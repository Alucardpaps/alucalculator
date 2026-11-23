'use client';

/**
 * Dedicated FEA Stress Simulator Client Component
 * Route: /fea
 */

import React from 'react';
import dynamic from 'next/dynamic';
import { Activity, ShieldCheck, Cpu } from 'lucide-react';

const SimulationFEAModule = dynamic(
  () => import('@/components/modules/mechanical/SimulationFEAModule').then((m) => m.SimulationFEAModule as any),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-full min-h-[500px] flex flex-col items-center justify-center bg-[var(--bg-0)] px-4 text-center">
        <div className="max-w-md w-full p-6 rounded-2xl bg-[var(--bg-1)] border border-cyan-500/20 shadow-2xl space-y-4">
          <div className="w-12 h-12 rounded-xl bg-[var(--cyan-glow)] border border-[var(--cyan)]/40 flex items-center justify-center mx-auto text-[var(--cyan)]">
            <Activity className="w-6 h-6 animate-pulse" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white tracking-tight flex items-center justify-center gap-2">
              <span>Analytical Stress Templates</span>
              <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-[var(--bg-3)] text-[var(--alu)] border border-[var(--line)]">beam theory</span>
            </h2>
            <p className="text-xs text-slate-400 mt-1 font-mono">Loading closed-form beam / plate templates (not FEA) & WebGL canvas...</p>
          </div>
          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/5 text-[11px] font-mono text-slate-300">
            <div className="p-2 rounded-lg bg-white/5 border border-white/5 flex flex-col items-center gap-1">
              <Cpu size={14} className="text-cyan-400" />
              <span>von Mises</span>
            </div>
            <div className="p-2 rounded-lg bg-white/5 border border-white/5 flex flex-col items-center gap-1">
              <Activity size={14} className="text-emerald-400" />
              <span>Displacements</span>
            </div>
            <div className="p-2 rounded-lg bg-white/5 border border-white/5 flex flex-col items-center gap-1">
              <ShieldCheck size={14} className="text-purple-400" />
              <span>Safety Factor</span>
            </div>
          </div>
        </div>
      </div>
    ),
  }
);

export function FeaClient() {
  return (
    <div className="w-full h-full overflow-hidden bg-[var(--bg-0)] select-none">
      <SimulationFEAModule />
    </div>
  );
}

export default FeaClient;
