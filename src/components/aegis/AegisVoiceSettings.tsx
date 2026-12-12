'use client';
/**
 * AeGiS voice choice: the browser's own voice (instant) or the Supertonic 3 natural voice,
 * synthesised on this device after a one-time download the visitor agrees to.
 * OpenRAIL-M: credits the model, links its licence and says the voice is machine generated.
 */
import React, { useEffect, useState } from 'react';
import { useAegisMascotStore } from '@/store/aegisMascotStore';
import { t12 } from '@/locales/t12';

const STYLES: [string, string, string][] = [
  ['F2', 'Bright (recommended)', 'Parlak (önerilen)'],
  ['F1', 'Calm', 'Sakin'],
  ['F4', 'Warm', 'Sıcak'],
  ['M1', 'Male, light', 'Erkek, hafif'],
  ['M3', 'Male, deep', 'Erkek, tok'],
];

export function AegisVoiceSettings({ language }: { language: string }) {
  const engine = useAegisMascotStore((s) => s.voiceEngine);
  const style = useAegisMascotStore((s) => s.voiceStyle);
  const setEngine = useAegisMascotStore((s) => s.setVoiceEngine);
  const setStyle = useAegisMascotStore((s) => s.setVoiceStyle);
  const [progress, setProgress] = useState<number | null>(null);
  const [cached, setCached] = useState(false);
  const [err, setErr] = useState(false);
  const T = (en: string, tr: string) => t12(language, en, tr);

  useEffect(() => {
    void import('@/lib/voice/supertonicTts').then((m) => m.supertonicCached()).then(setCached).catch(() => undefined);
  }, []);

  const enableNatural = async () => {
    setErr(false);
    setProgress(0);
    try {
      const m = await import('@/lib/voice/supertonicTts');
      await m.loadSupertonic((f) => setProgress(f));
      setEngine('natural');
      setCached(true);
    } catch {
      setErr(true);
    }
    setProgress(null);
  };

  return (
    <div data-testid="aegis-voice-settings" className="flex flex-col gap-1.5 text-[10.5px]">
      <div role="radiogroup" aria-label={T('Voice', 'Ses')} className="flex gap-1">
        <button type="button" role="radio" aria-checked={engine === 'browser'} onClick={() => setEngine('browser')}
          className={`flex-1 rounded-[var(--radius-s)] border px-2 py-1 font-bold cursor-pointer ${engine === 'browser' ? 'border-[var(--cyan)] text-[var(--cyan)]' : 'border-[var(--line)] text-[var(--alu)]'}`}>
          {T('Browser voice', 'Tarayıcı sesi')}
        </button>
        <button type="button" role="radio" aria-checked={engine === 'natural'} disabled={progress != null}
          onClick={() => (cached || engine === 'natural' ? setEngine('natural') : void enableNatural())}
          className={`flex-1 rounded-[var(--radius-s)] border px-2 py-1 font-bold cursor-pointer disabled:opacity-60 ${engine === 'natural' ? 'border-[var(--cyan)] text-[var(--cyan)]' : 'border-[var(--line)] text-[var(--alu)]'}`}>
          {T('Natural voice', 'Doğal ses')}
        </button>
      </div>
      {progress != null && (
        <div className="flex items-center gap-2" aria-live="polite">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-3)]"><div className="h-full bg-[var(--cyan)]" style={{ width: `${Math.round(progress * 100)}%` }} /></div>
          <span className="tabular-nums text-[var(--muted)]">{Math.round(progress * 100)}%</span>
        </div>
      )}
      {!cached && engine !== 'natural' && progress == null && (
        <p className="text-[var(--muted)]">{T('Natural voice downloads ~400 MB once and then runs on this device.', 'Doğal ses bir kez ~400 MB indirir, sonra bu cihazda çalışır.')}</p>
      )}
      {err && <p className="text-[var(--bad)]">{T('Could not load the natural voice; the browser voice is used.', 'Doğal ses yüklenemedi; tarayıcı sesi kullanılıyor.')}</p>}
      {engine === 'natural' && (
        <select value={style} onChange={(e) => setStyle(e.target.value)} aria-label={T('Voice style', 'Ses tonu')}
          className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] px-1.5 py-1 text-[var(--ink)]">
          {STYLES.map(([id, en, tr]) => <option key={id} value={id}>{T(en, tr)}</option>)}
        </select>
      )}
      <p className="text-[9.5px] leading-snug text-[var(--muted)]">
        {T('AI-generated voice.', 'Yapay zekâ ile üretilmiş ses.')}{' '}
        {engine === 'natural' && (
          <>Supertonic 3 © Supertone Inc. · <a href="https://huggingface.co/Supertone/supertonic-3" target="_blank" rel="noreferrer" className="underline">OpenRAIL-M</a></>
        )}
      </p>
    </div>
  );
}
