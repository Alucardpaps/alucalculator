'use client';

/**
 * Engine results attached to an AeGiS message: every row is a value a deterministic
 * engine produced, with unit, standard and pass/fail. Inputs and assumptions are shown
 * below so the user can see what the engine was fed.
 */

import React from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Cpu } from 'lucide-react';
import type { Fact } from '@/lib/ai/tools/facts';
import { fmt } from '@/lib/ai/tools/facts';
import { t12 } from '@/locales/t12';

export interface AegisFactsPayload {
  facts: Fact[];
  assumptions: string[];
  planSource: 'llm' | 'llm-repaired' | 'router';
  tools: string[];
}

const ICON = {
  pass: <CheckCircle2 size={11} className="text-[var(--ok)]" />,
  warn: <AlertTriangle size={11} className="text-[var(--warn)]" />,
  fail: <XCircle size={11} className="text-[var(--bad)]" />,
};

export function AegisFactsCard({ data, language }: { data: AegisFactsPayload; language: string }) {
  const lang = language === 'tr' ? 'tr' : 'en';
  const outputs = data.facts.filter((f) => !f.input);
  const inputs = data.facts.filter((f) => f.input);
  if (!outputs.length) return null;
  const src =
    data.planSource === 'router'
      ? t12(language, 'deterministic router', 'deterministik yönlendirici')
      : data.planSource === 'llm-repaired'
        ? t12(language, 'AI plan (repaired)', 'AI planı (onarıldı)')
        : t12(language, 'AI plan', 'AI planı');
  return (
    <div className="mt-2 overflow-hidden rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] font-sans" data-testid="aegis-facts">
      <div className="flex items-center gap-1.5 border-b border-[var(--line)] px-2 py-1 text-[10px] text-[var(--alu-dim)]">
        <Cpu size={11} className="text-[var(--cyan)]" />
        <span className="font-semibold text-[var(--ink)]">{t12(language, 'Engine-verified results', 'Motor doğrulamalı sonuçlar')}</span>
        <span className="ml-auto truncate">{src}</span>
      </div>
      <table className="w-full text-[10.5px]">
        <tbody>
          {outputs.map((f) => (
            <tr key={f.key} className="border-b border-[var(--line)] last:border-0">
              <td className="px-2 py-0.5 text-[var(--alu)]">{f.label[lang]}</td>
              <td className="whitespace-nowrap px-2 py-0.5 text-right font-mono text-[var(--ink)]">
                {fmt(f.value)}
                {f.unit && f.unit !== '-' ? <span className="ml-0.5 text-[var(--muted)]">{f.unit}</span> : null}
              </td>
              <td className="w-4 px-1">{f.status ? ICON[f.status] : null}</td>
              <td className="hidden max-w-[80px] truncate px-1.5 py-0.5 text-[9.5px] text-[var(--std)] sm:table-cell" title={f.standard}>
                {f.standard ?? ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {(inputs.length > 0 || data.assumptions.length > 0) && (
        <div className="border-t border-[var(--line)] px-2 py-1 text-[9.5px] leading-snug text-[var(--muted)]">
          {inputs.length > 0 && (
            <div>
              {t12(language, 'From your request', 'İsteğinizden')}: {inputs.map((f) => `${f.label[lang]} ${fmt(f.value)}${f.unit && f.unit !== '-' ? ` ${f.unit}` : ''}`).join(' · ')}
            </div>
          )}
          {data.assumptions.length > 0 && (
            <div>
              {t12(language, 'Assumed', 'Varsayılan')}: {data.assumptions.slice(0, 6).join(' · ')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
