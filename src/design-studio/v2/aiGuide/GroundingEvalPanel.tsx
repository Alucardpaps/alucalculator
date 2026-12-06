'use client';

/**
 * "Eğitim & Veri" — the AeGiS grounding set (request → correct plan → expected results)
 * and its evaluation runner. Offline runs the deterministic router; "with my AI" runs the
 * user's own connection (e.g. a local Ollama gemma3) as the planner. Code is loaded only
 * when the user opens this section.
 */

import React, { useEffect, useState } from 'react';
import { Play, Loader2, CheckCircle2, XCircle, Database } from 'lucide-react';
import { t12 } from '@/locales/t12';
import type { GroundingExample } from '@/lib/ai/grounding/examples';
import type { EvalReport } from '@/lib/ai/grounding/evalRunner';

type SetId = 'curated' | 'holdout1' | 'holdout2';
interface Loaded {
  version: string;
  sets: Record<SetId, GroundingExample[]>;
}

const BTN =
  'inline-flex items-center gap-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-2.5 py-1.5 text-[11px] text-[var(--ink)] hover:bg-[var(--hover)] disabled:opacity-50 focus-visible:[box-shadow:var(--focus-ring)]';

export function GroundingEvalPanel({ language }: { language: string }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [reports, setReports] = useState<Partial<Record<SetId, EvalReport>>>({});
  const [running, setRunning] = useState<null | { mode: 'router' | 'llm'; done: number; total: number }>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void import('@/lib/ai/grounding/examples').then((m) =>
      setData({ version: m.GROUNDING_VERSION, sets: { curated: m.GROUNDING_EXAMPLES, holdout1: m.GROUNDING_HOLDOUT, holdout2: m.GROUNDING_HOLDOUT_2 } }),
    );
  }, []);

  const run = async (mode: 'router' | 'llm') => {
    if (!data) return;
    setError(null);
    setReports({});
    let llm = null;
    if (mode === 'llm') {
      const [{ getActiveConnection }, { streamChat }] = await Promise.all([import('@/lib/ai/aiSettingsStore'), import('@/lib/ai/providers')]);
      const conn = getActiveConnection();
      if (!conn.ready) {
        setError(t12(language, 'No AI connection — open /ai-connect first.', 'AI bağlantısı yok — önce /ai-connect sayfasından bağlanın.'));
        return;
      }
      llm = (messages: Parameters<typeof streamChat>[0]['messages'], o: { maxTokens: number; temperature: number }) =>
        streamChat({ ...conn, messages, maxTokens: o.maxTokens, temperature: o.temperature });
    }
    const { runGroundingEval } = await import('@/lib/ai/grounding/evalRunner');
    const total = Object.values(data.sets).reduce((s, x) => s + x.length, 0);
    let done = 0;
    setRunning({ mode, done, total });
    try {
      for (const id of ['curated', 'holdout2', 'holdout1'] as SetId[]) {
        const r = await runGroundingEval({ examples: data.sets[id], llm, onCase: () => setRunning({ mode, done: ++done, total }) });
        setReports((p) => ({ ...p, [id]: r }));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(null);
    }
  };

  if (!data) return <div className="text-[11px] text-[var(--muted)]"><Loader2 size={12} className="inline animate-spin" /></div>;
  const names: Record<SetId, string> = {
    curated: t12(language, 'Curated (few-shot)', 'Seçilmiş (few-shot)'),
    holdout2: t12(language, 'Held-out v2 (never tuned)', 'Ayrılmış v2 (hiç ayarlanmadı)'),
    holdout1: t12(language, 'Held-out v1 (tuned once)', 'Ayrılmış v1 (bir kez ayarlandı)'),
  };
  const domains = [...new Set(Object.values(data.sets).flat().map((e) => e.domain))];

  return (
    <div className="space-y-2 text-[11px] text-[var(--ink)]" data-testid="grounding-eval">
      <div className="flex flex-wrap items-center gap-2">
        <Database size={13} className="text-[var(--cyan)]" />
        <span className="font-semibold">{t12(language, 'AeGiS grounding set', 'AeGiS örnek seti')}</span>
        <span className="font-mono text-[10px] text-[var(--muted)]">v{data.version}</span>
        <span className="text-[10px] text-[var(--muted)]">
          {(['curated', 'holdout2', 'holdout1'] as SetId[]).map((id) => `${names[id]}: ${data.sets[id].length}`).join(' · ')} · {domains.length} {t12(language, 'domains', 'alan')}
        </span>
      </div>
      <p className="text-[10.5px] text-[var(--alu-dim)]">
        {t12(language, 'Each example is a request, the correct engine plan and the expected results. The AI uses them as few-shot examples; this runner checks that the right engine and arguments are chosen.', 'Her örnek bir istek, doğru motor planı ve beklenen sonuçtur. AI bunları örnek olarak kullanır; bu değerlendirme doğru motorun ve argümanların seçildiğini kontrol eder.')}
      </p>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={BTN} disabled={!!running} onClick={() => run('router')}>
          {running?.mode === 'router' ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
          {t12(language, 'Run offline (deterministic router)', 'Çevrimdışı çalıştır (deterministik yönlendirici)')}
        </button>
        <button type="button" className={BTN} disabled={!!running} onClick={() => run('llm')}>
          {running?.mode === 'llm' ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
          {t12(language, 'Run with my AI connection', 'AI bağlantımla çalıştır')}
        </button>
        {running && <span className="self-center font-mono text-[10px] text-[var(--muted)]">{running.done}/{running.total}</span>}
      </div>
      {error && <div className="text-[10.5px] text-[var(--bad)]">{error}</div>}
      {Object.keys(reports).length > 0 && (
        <table className="w-full text-[10.5px]">
          <tbody>
            {(['curated', 'holdout2', 'holdout1'] as SetId[]).filter((id) => reports[id]).map((id) => {
              const r = reports[id]!;
              const fails = r.cases.filter((c) => !(c.toolOk && c.argsOk && c.factsOk));
              return (
                <tr key={id} className="border-b border-[var(--line)] align-top last:border-0">
                  <td className="py-1 pr-2 text-[var(--alu)]">{names[id]}</td>
                  <td className="py-1 pr-2 font-mono">
                    {r.accuracy}% <span className="text-[var(--muted)]">({t12(language, 'tool', 'araç')} {r.toolAccuracy}%, {t12(language, 'args', 'arg.')} {r.argAccuracy}%)</span>
                  </td>
                  <td className="py-1">
                    {fails.length === 0 ? (
                      <CheckCircle2 size={12} className="text-[var(--ok)]" />
                    ) : (
                      fails.map((c) => (
                        <div key={c.id} className="flex items-start gap-1 text-[10px] text-[var(--muted)]">
                          <XCircle size={11} className="mt-0.5 shrink-0 text-[var(--bad)]" />
                          <span><span className="font-mono">{c.id}</span>: {c.detail.join(' | ')}</span>
                        </div>
                      ))
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <details className="text-[10.5px]">
        <summary className="cursor-pointer text-[var(--alu-dim)]">{t12(language, 'Show examples', 'Örnekleri göster')}</summary>
        <ul className="mt-1 max-h-64 space-y-0.5 overflow-auto">
          {data.sets.curated.map((e) => (
            <li key={e.id} className="flex gap-2">
              <span className="w-6 shrink-0 font-mono text-[var(--muted)]">{e.lang}</span>
              <span className="flex-1">{e.request}</span>
              <span className="font-mono text-[var(--cyan)]">{e.plan.map((s) => s.tool).join(' → ')}</span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
