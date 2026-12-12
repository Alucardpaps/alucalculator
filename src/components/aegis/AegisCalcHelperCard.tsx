'use client';

/**
 * AeGiS calc companion (docs/assets/aegis/ui_calc_xp_helper_concept.png): the mascot stands up
 * beside the calculator with a speech bubble — the engine's verdict, the governing formula and
 * its warnings. "Detail in chat" hands the case to the one AeGiS conversation.
 */

import React, { useEffect, useState } from 'react';
import { MessageSquare, Settings2, Volume2, VolumeX, X } from 'lucide-react';
import { AegisVoiceSettings } from './AegisVoiceSettings';
import { AegisMiniMascot } from './AegisMiniMascot';
import { useAegisMascotStore } from '@/store/aegisMascotStore';
import { openAegis } from '@/store/aegisStore';
import { useAegisVoice } from '@/hooks/useAegisVoice';
import { t12 } from '@/locales/t12';
import { MathFormula } from '@/components/ui/MathFormula';

const TONE = {
  safe: 'border-[var(--ok)]/50 text-[var(--ok)]',
  warning: 'border-[var(--warn)]/50 text-[var(--warn)]',
  critical: 'border-[var(--bad)]/50 text-[var(--bad)]',
  neutral: 'border-[var(--line)] text-[var(--alu)]',
} as const;

export function AegisCalcHelperCard({ language }: { language: string }) {
  const ctx = useAegisMascotStore((s) => s.calcContext);
  const activity = useAegisMascotStore((s) => s.activity);
  const muted = useAegisMascotStore((s) => s.isMuted);
  const close = useAegisMascotStore((s) => s.closeCalcHelper);
  const toggleMute = useAegisMascotStore((s) => s.toggleMute);
  const { speak, stop } = useAegisVoice(language);
  const [showVoice, setShowVoice] = useState(false);
  const tr = language === 'tr';

  // read the verdict once when the card opens (muted: text only)
  useEffect(() => {
    if (ctx) speak(tr ? ctx.summaryMessage.tr : ctx.summaryMessage.en);
    return () => stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx]);

  // Esc closes
  useEffect(() => {
    if (!ctx) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ctx, close]);

  if (!ctx) return null;
  const detail = () => {
    const sf = ctx.safetyFactor != null ? `${ctx.safetyLabel} = ${ctx.safetyFactor.toPrecision(3)}` : '';
    openAegis(
      tr
        ? `${ctx.calculatorName} sonucumu açıkla${sf ? ` (${sf})` : ''}${ctx.standard ? `, ${ctx.standard}` : ''}. Hangi girdi sonucu en çok etkiliyor, emniyet için ne değiştirmeliyim?`
        : `Explain my ${ctx.calculatorName} result${sf ? ` (${sf})` : ''}${ctx.standard ? `, ${ctx.standard}` : ''}. Which input drives it most, and what should I change for safety?`,
      true,
    );
    close();
  };

  return (
    <aside
      role="dialog"
      aria-label={t12(language, 'AeGiS calculation companion', 'AeGiS hesap yardımcısı')}
      data-testid="aegis-calc-helper"
      data-status={ctx.status}
      className="fixed bottom-4 right-4 z-[60] flex max-w-[min(440px,calc(100vw-2rem))] items-end gap-2"
    >
      <div className="relative mb-16 min-w-0 flex-1 rounded-lg border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[12px] text-[var(--ink)] shadow-lg">
        {/* bubble tail towards the mascot */}
        <span aria-hidden className="absolute -right-[7px] bottom-6 h-3 w-3 rotate-45 border-r border-t border-[var(--line)] bg-[var(--bg-1)]" />
        <div className="mb-1.5 flex items-start justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--alu-dim)]">AeGiS · {ctx.calculatorName}</span>
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" onClick={() => setShowVoice((v) => !v)} aria-pressed={showVoice} title={t12(language, 'Voice settings', 'Ses ayarları')} className={`rounded p-0.5 hover:text-[var(--ink)] ${showVoice ? 'text-[var(--cyan)]' : 'text-[var(--muted)]'}`}>
              <Settings2 size={13} />
            </button>
            <button type="button" onClick={toggleMute} title={muted ? t12(language, 'Unmute voice', 'Sesi aç') : t12(language, 'Mute voice', 'Sesi kapat')} className="rounded p-0.5 text-[var(--muted)] hover:text-[var(--ink)]">
              {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
            </button>
            <button type="button" onClick={close} title={t12(language, 'Close', 'Kapat')} className="rounded p-0.5 text-[var(--muted)] hover:text-[var(--ink)]">
              <X size={13} />
            </button>
          </div>
        </div>
        {showVoice && <div className="mb-2 border-b border-[var(--line)] pb-2"><AegisVoiceSettings language={language} /></div>}
        <p className="leading-snug" data-testid="aegis-calc-helper-summary">{tr ? ctx.summaryMessage.tr : ctx.summaryMessage.en}</p>
        {(ctx.formulaHint || ctx.safetyFactor != null) && (
          <div className={`mt-2 rounded border bg-[var(--bg-0)] px-2 py-1.5 ${TONE[ctx.status]}`}>
            {ctx.formulaHint && (
              <div className="max-h-28 overflow-auto text-[11px] text-[var(--ink)]">
                {/\\[a-zA-Z]|[_^]\{/.test(ctx.formulaHint)
                  ? <MathFormula formula={ctx.formulaHint} displayMode={false} />
                  : <code className="block break-words font-mono">{ctx.formulaHint}</code>}
              </div>
            )}
            {ctx.safetyFactor != null && (
              <span className="mt-0.5 block font-mono text-[11px] font-bold">{ctx.safetyLabel} = {ctx.safetyFactor.toPrecision(3)}</span>
            )}
            {ctx.standard && <span className="mt-0.5 block text-[10px] text-[var(--muted)]">{ctx.standard}</span>}
          </div>
        )}
        {ctx.warnings.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-[11px] text-[var(--warn)]">
            {ctx.warnings.map((w, i) => <li key={i}>• {w}</li>)}
          </ul>
        )}
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <button type="button" onClick={close} className="rounded bg-[var(--cyan)] px-2.5 py-1 text-[11px] font-bold text-[var(--accent-ink)] hover:brightness-110">
            {t12(language, 'OK', 'Tamam')}
          </button>
          <button type="button" onClick={detail} className="flex items-center gap-1 rounded border border-[var(--line)] px-2.5 py-1 text-[11px] font-bold text-[var(--ink)] hover:border-[var(--cyan)]">
            <MessageSquare size={12} /> {t12(language, 'Detail in chat', 'Sohbette detaylandır')}
          </button>
        </div>
      </div>
      <AegisMiniMascot form="quadruped" activity={activity} size={130} title="AeGiS Mini" />
    </aside>
  );
}

export default AegisCalcHelperCard;
