'use client';

/**
 * "What AeGiS read": shows how a free-written request is understood by the calculated
 * generators, and rewrites it in full, by the program or by the connected AI.
 * Shared by the 2D and the 3D AeGiS windows.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpenCheck, Loader2, Sparkles, Wand2 } from 'lucide-react';
import { detailPromptWithAI, readPrompt } from '@/engines/cad/promptDetail';
import { t12 } from '@/locales/t12';
import { useI18nStore } from '@/store/i18nStore';

interface Props {
  prompt: string;
  aiReady: boolean;
  /** Replaces the request text. */
  onReplace: (text: string) => void;
}

export function PromptReadingPanel({ prompt, aiReady, onReplace }: Props) {
  const { language } = useI18nStore();
  const lang = language === 'tr' ? 'tr' : 'en';
  const tx = (en: string, tr: string) => t12(language, en, tr);
  const [debounced, setDebounced] = useState(prompt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(prompt), 350);
    return () => window.clearTimeout(id);
  }, [prompt]);
  useEffect(() => () => abort.current?.abort(), []);

  const reading = useMemo(() => {
    try {
      return readPrompt(debounced);
    } catch {
      return null;
    }
  }, [debounced]);

  if (!prompt.trim()) return null;

  const runAi = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    abort.current = new AbortController();
    try {
      let text = '';
      const out = await detailPromptWithAI(prompt, lang, abort.current.signal, (d) => {
        text += d;
        onReplace(text);
      });
      if (out) onReplace(out);
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') setError((e as Error)?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] p-2 text-[11px] space-y-1.5" data-testid="aegis-prompt-reading">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="flex items-center gap-1.5 font-bold text-[var(--cyan)]">
          <BookOpenCheck size={12} />
          {reading
            ? `${tx('AeGiS reads this as', 'AeGiS bunu şöyle anladı')}: ${reading.title[lang]} (${tx('calculated', 'hesaplı')})`
            : tx('No calculated generator recognises this yet', 'Hesaplı üreticiler bunu henüz tanımıyor')}
        </span>
        <span className="flex items-center gap-1.5">
          {reading && (
            <button type="button" onClick={() => onReplace(reading.detailed[lang])}
              className="flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--line)] text-[var(--ink)] hover:border-[var(--cyan)]"
              title={tx('Rewrite the request with every value the calculation will use', 'İstemi, hesabın kullanacağı tüm değerlerle yeniden yaz')}>
              <Wand2 size={11} /> {tx('Write detailed request', 'Detaylı istemi yaz')}
            </button>
          )}
          <button type="button" onClick={runAi} disabled={!aiReady || busy}
            className="flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--line)] text-[var(--ink)] hover:border-[var(--cyan)] disabled:opacity-40 disabled:cursor-not-allowed"
            title={aiReady ? tx('The connected AI rewrites the request; it adds no sizes', 'Bağlı AI istemi yeniden yazar; ölçü eklemez') : tx('Connect an AI at /ai-connect', '/ai-connect ile bir AI bağlayın')}>
            {busy ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />} {tx('Detail with AeGiS', 'AeGiS ile detaylandır')}
          </button>
        </span>
      </div>
      {reading && (
        <>
          {reading.given.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {reading.given.map((g, i) => (
                <span key={i} className="px-1.5 py-0.5 rounded bg-[var(--bg-2)] text-[var(--ink)]">{g[lang]}</span>
              ))}
            </div>
          )}
          {reading.assumed.length > 0 && (
            <div className="text-[var(--muted)]">
              <span className="font-bold">{tx('Chosen by the program', 'Programın seçtikleri')}: </span>
              {reading.assumed.map((a) => a[lang]).join(' · ')}
            </div>
          )}
        </>
      )}
      {error && <div className="text-[var(--bad)]">{error}</div>}
    </div>
  );
}
