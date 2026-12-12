'use client';
/**
 * AeGiS voice bubble: type or speak to the one AeGiS conversation; the answer shows here and is
 * read aloud unless muted. Shared by the 3D studio actor and the 2D CAD walker (no Three.js here).
 */
import React, { useState } from 'react';
import { Mic, MicOff, Send, X, EyeOff, Settings2, MessageSquare } from 'lucide-react';
import { useAegisMascotStore } from '@/store/aegisMascotStore';
import { openAegis } from '@/store/aegisStore';
import { useAegisVoice } from '@/hooks/useAegisVoice';
import { AegisVoiceSettings } from './AegisVoiceSettings';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

export function VoiceBubble() {
  const language = useI18nStore((s) => s.language);
  const text = useAegisMascotStore((s) => s.bubbleText);
  const voice = useAegisMascotStore((s) => s.voiceState);
  const close = useAegisMascotStore((s) => s.closeVoiceBubble);
  const hide = useAegisMascotStore((s) => s.hideMascot);
  const { canListen, listen, stop, ask, error } = useAegisVoice(language);
  const [draft, setDraft] = useState('');
  const [showVoice, setShowVoice] = useState(false);
  const send = () => { ask(draft); setDraft(''); };
  return (
    <div
      data-testid="aegis-voice-bubble"
      className="w-[300px] rounded-lg border border-[var(--cyan)]/50 bg-[var(--bg-1)] p-2.5 text-[12px] text-[var(--ink)] shadow-lg"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--alu-dim)]">AeGiS · {t12(language, 'Voice assist', 'Sesli asistan')}</span>
        <div className="flex gap-1">
          <button type="button" title={t12(language, 'Voice settings', 'Ses ayarları')} aria-pressed={showVoice} onClick={() => setShowVoice((v) => !v)} className={`p-0.5 hover:text-[var(--ink)] ${showVoice ? 'text-[var(--cyan)]' : 'text-[var(--muted)]'}`}><Settings2 size={12} /></button>
          <button type="button" title={t12(language, 'Hide the mascot', 'Maskotu gizle')} onClick={hide} className="p-0.5 text-[var(--muted)] hover:text-[var(--ink)]"><EyeOff size={12} /></button>
          <button type="button" title={t12(language, 'Close', 'Kapat')} onClick={() => { stop(); close(); }} className="p-0.5 text-[var(--muted)] hover:text-[var(--ink)]"><X size={12} /></button>
        </div>
      </div>
      <p className="max-h-32 overflow-auto whitespace-pre-line leading-snug">
        {voice === 'processing'
          ? t12(language, 'Thinking…', 'Düşünüyorum…')
          : voice === 'listening'
            ? t12(language, 'Listening…', 'Dinliyorum…')
            : text ?? t12(language, 'Hello! I am AeGiS. Ask about this model, or tell me what to calculate.', 'Merhaba! Ben AeGiS. Bu modeli sor ya da ne hesaplayacağımı söyle.')}
      </p>
      {showVoice && <div className="mt-2 border-t border-[var(--line)] pt-2"><AegisVoiceSettings language={language} /></div>}
      {error && error !== 'aborted' && <p className="mt-1 text-[10px] text-[var(--warn)]">{t12(language, 'Microphone unavailable; type instead.', 'Mikrofon kullanılamıyor; yazarak sor.')}</p>}
      <div className="mt-2 flex items-center gap-1">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') send(); }}
          placeholder={t12(language, 'Type to AeGiS…', "AeGiS'e yaz…")}
          className="min-w-0 flex-1 rounded border border-[var(--line)] bg-[var(--bg-0)] px-2 py-1 text-[11px] outline-none focus:border-[var(--cyan)]"
        />
        <button type="button" onClick={send} title={t12(language, 'Send', 'Gönder')} className="rounded bg-[var(--cyan)] p-1.5 text-[var(--accent-ink)]"><Send size={12} /></button>
        {canListen && (
          <button type="button" onClick={() => (voice === 'listening' ? stop() : listen())} title={t12(language, 'Speak', 'Konuş')}
            className={`rounded border p-1.5 ${voice === 'listening' ? 'border-[var(--bad)] text-[var(--bad)]' : 'border-[var(--line)] text-[var(--ink)]'}`}>
            {voice === 'listening' ? <MicOff size={12} /> : <Mic size={12} />}
          </button>
        )}
        <button type="button" onClick={() => openAegis()} title={t12(language, 'Open the full chat', 'Tam sohbeti aç')} className="rounded border border-[var(--line)] p-1.5 text-[var(--ink)]"><MessageSquare size={12} /></button>
      </div>
    </div>
  );
}

