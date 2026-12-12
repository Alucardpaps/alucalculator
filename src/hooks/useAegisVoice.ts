'use client';
/**
 * AeGiS voice line (docs/assets/aegis/PLAN.md §3.3.2): browser speech recognition in, speech
 * synthesis out, both on the visitor's own device (Web Speech API; no server, no key).
 * What is heard goes to the ONE AeGiS conversation (aegisStore.send), and the answer that
 * comes back is read aloud unless muted. Without a microphone or permission the caller
 * falls back to the typed chat.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useAegisStore } from '@/store/aegisStore';
import { useAegisMascotStore } from '@/store/aegisMascotStore';

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  abort: () => void;
};

const recognitionCtor = (): (new () => Recognition) | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

/** Best installed browser voice: neural/"Natural"/Google voices first, then any voice of the language. */
export function pickBrowserVoice(voices: SpeechSynthesisVoice[], locale: string): SpeechSynthesisVoice | null {
  const base = locale.slice(0, 2).toLowerCase();
  const same = voices.filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith(base));
  const score = (v: SpeechSynthesisVoice) =>
    (/natural|neural|online/i.test(v.name) ? 4 : 0) + (/google/i.test(v.name) ? 2 : 0) + (v.lang.toLowerCase() === locale.toLowerCase() ? 1 : 0) + (/female|emel|zira|jenny|aria/i.test(v.name) ? 0.5 : 0);
  return same.sort((a, b) => score(b) - score(a))[0] ?? null;
}

const LOCALE: Record<string, string> = { tr: 'tr-TR', en: 'en-US', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', it: 'it-IT', pt: 'pt-PT', ru: 'ru-RU', zh: 'zh-CN', ja: 'ja-JP', ko: 'ko-KR', ar: 'ar-SA' };

/** Markdown and emoji read badly aloud. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>|]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
}

export function useAegisVoice(language: string) {
  const pathname = usePathname() || '/';
  const rec = useRef<Recognition | null>(null);
  const awaitingReply = useRef<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canListen = !!recognitionCtor();
  const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const lang = LOCALE[language] ?? 'en-US';

  const playing = useRef<{ stopped: boolean } | null>(null);

  const speakBrowser = useCallback(
    (clean: string) => {
      if (!canSpeak) return;
      const m = useAegisMascotStore.getState();
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(clean);
      u.lang = lang;
      const v = pickBrowserVoice(window.speechSynthesis.getVoices(), lang);
      if (v) u.voice = v;
      // a neural voice already sounds natural; only lift a robotic default voice a little
      u.rate = 1.0;
      u.pitch = v && /natural|neural|online|google/i.test(v.name) ? 1.0 : 1.1;
      u.onstart = () => { m.setVoiceState('speaking'); m.setActivity('speaking'); };
      u.onend = () => { useAegisMascotStore.getState().setVoiceState('idle'); useAegisMascotStore.getState().setActivity('idle'); };
      window.speechSynthesis.speak(u);
    },
    [canSpeak, lang],
  );

  const speak = useCallback(
    (text: string) => {
      const m = useAegisMascotStore.getState();
      const clean = speakable(text);
      if (!clean) return;
      m.setBubbleText(text);
      if (m.isMuted) return;
      if (playing.current) playing.current.stopped = true;
      if (canSpeak) window.speechSynthesis.cancel();
      if (m.voiceEngine !== 'natural') { speakBrowser(clean); return; }
      // Supertonic 3 on the device; falls back to the browser voice if it cannot load
      const token = { stopped: false };
      playing.current = token;
      m.setVoiceState('processing');
      void (async () => {
        try {
          const st = await import('@/lib/voice/supertonicTts');
          const eng = await st.loadSupertonic();
          const voice = (st.SUPERTONIC_VOICES as readonly string[]).includes(m.voiceStyle) ? (m.voiceStyle as (typeof st.SUPERTONIC_VOICES)[number]) : 'F2';
          const pcm = await eng.synthesize(clean, language, voice, { steps: 8, speed: 1.05 });
          if (token.stopped) return;
          const s = useAegisMascotStore.getState();
          s.setVoiceState('speaking'); s.setActivity('speaking');
          await st.playPcm(pcm, eng.sampleRate, token);
        } catch {
          if (!token.stopped) speakBrowser(clean);
          return;
        }
        const s = useAegisMascotStore.getState();
        s.setVoiceState('idle'); s.setActivity('idle');
      })();
    },
    [canSpeak, language, speakBrowser],
  );

  const stop = useCallback(() => {
    rec.current?.abort();
    rec.current = null;
    if (playing.current) playing.current.stopped = true;
    if (canSpeak) window.speechSynthesis.cancel();
    useAegisMascotStore.getState().setVoiceState('idle');
  }, [canSpeak]);

  /** Send typed or heard text to the AeGiS conversation; the reply is voiced when it lands. */
  const ask = useCallback(
    (text: string) => {
      const t = text.trim();
      if (!t) return;
      const m = useAegisMascotStore.getState();
      m.setVoiceState('processing');
      m.setActivity('thinking');
      m.setBubbleText(null);
      awaitingReply.current = useAegisStore.getState().messages.length + 1;
      void useAegisStore.getState().send(t, { language, pathname });
    },
    [language, pathname],
  );

  const listen = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) { setError('unsupported'); return false; }
    setError(null);
    stop();
    const r = new Ctor();
    r.lang = lang;
    r.interimResults = false;
    r.continuous = false;
    r.onresult = (e) => {
      const said = Array.from(e.results).map((x) => x[0]?.transcript ?? '').join(' ');
      ask(said);
    };
    r.onerror = (e) => { setError(e.error); useAegisMascotStore.getState().setVoiceState('idle'); };
    r.onend = () => { if (useAegisMascotStore.getState().voiceState === 'listening') useAegisMascotStore.getState().setVoiceState('idle'); };
    rec.current = r;
    useAegisMascotStore.getState().setVoiceState('listening');
    useAegisMascotStore.getState().setActivity('listening');
    try { r.start(); } catch { setError('start'); return false; }
    return true;
  }, [ask, lang, stop]);

  // voice the first finished AI answer after a question asked here (streamed answers: once the text rests 1.2 s)
  useEffect(() => {
    let timer: number | null = null;
    const unsub = useAegisStore.subscribe((s) => {
      const want = awaitingReply.current;
      if (want == null) return;
      const last = s.messages[s.messages.length - 1];
      if (timer != null) window.clearTimeout(timer);
      if (s.isThinking || s.messages.length <= want || !last || last.sender !== 'ai') return;
      timer = window.setTimeout(() => {
        awaitingReply.current = null;
        speak(useAegisStore.getState().messages.at(-1)?.text ?? last.text);
      }, 1200);
    });
    return () => { unsub(); if (timer != null) window.clearTimeout(timer); };
  }, [speak]);

  useEffect(() => () => stop(), [stop]);

  return { canListen, canSpeak, listen, stop, speak, ask, error };
}
