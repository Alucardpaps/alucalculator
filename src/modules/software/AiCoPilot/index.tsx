'use client';

/**
 * modules/software/AiCoPilot/index.tsx
 *
 * OS window `ai-copilot`. Real client-side AI only: every answer comes from the
 * user's own connected provider through askCopilot() (src/lib/ai). With no
 * provider connected it shows an honest empty state linking to /ai-connect —
 * it never produces a canned or fabricated answer.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Bot, Send, Sparkles, Square, PlugZap } from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { askCopilot, CopilotNotConnectedError } from '@/lib/ai/copilotEngine';
import { useAIReady } from '@/lib/ai/aiSettingsStore';

interface Msg {
    role: 'user' | 'assistant';
    text: string;
    actionUrl?: string | null;
    actionLabel?: string | null;
    error?: boolean;
    pending?: boolean;
}

export default function AiCoPilotModule() {
    const { language } = useI18nStore();
    const ready = useAIReady();
    const [messages, setMessages] = useState<Msg[]>([]);
    const [input, setInput] = useState('');
    const [busy, setBusy] = useState(false);
    const endRef = useRef<HTMLDivElement>(null);
    const abortRef = useRef<AbortController | null>(null);

    useEffect(() => {
        endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages]);

    useEffect(() => () => abortRef.current?.abort(), []);

    const send = useCallback(async (raw: string) => {
        const text = raw.trim();
        if (!text || busy || !ready) return;
        const history = messages
            .filter((m) => !m.error && !m.pending && m.text)
            .map((m) => ({ role: m.role, content: m.text }));
        setMessages((p) => [...p, { role: 'user', text }, { role: 'assistant', text: '', pending: true }]);
        setInput('');
        setBusy(true);
        const ac = new AbortController();
        abortRef.current = ac;
        const patchLast = (patch: Partial<Msg>) =>
            setMessages((p) => p.map((m, i) => (i === p.length - 1 ? { ...m, ...patch } : m)));
        try {
            const ans = await askCopilot({
                query: text,
                history,
                language,
                pathname: typeof window !== 'undefined' ? window.location.pathname : '/',
                signal: ac.signal,
                onDelta: (partial) => patchLast({ text: partial }),
            });
            patchLast({ text: ans.answer, actionUrl: ans.actionUrl, actionLabel: ans.actionLabel, pending: false });
        } catch (e: unknown) {
            if ((e as { name?: string })?.name === 'AbortError') {
                patchLast({ pending: false });
            } else {
                const notConnected = e instanceof CopilotNotConnectedError;
                patchLast({
                    pending: false,
                    error: true,
                    text: notConnected
                        ? t12(language, 'No AI provider is connected.', 'Bağlı bir yapay zekâ sağlayıcısı yok.')
                        : t12(language, 'The AI request failed: ', 'Yapay zekâ isteği başarısız oldu: ') + ((e as Error)?.message || String(e)),
                });
            }
        } finally {
            setBusy(false);
            abortRef.current = null;
        }
    }, [busy, ready, messages, language]);

    return (
        <div className="flex flex-col h-full bg-[var(--bg-1)] text-[var(--ink)] overflow-hidden">
            <div className="p-4 border-b border-[var(--line)] bg-[var(--bg-2)] flex items-center gap-3">
                <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-[var(--bg-3)] border border-[var(--line)]">
                    <Bot className="w-5 h-5 text-[var(--alu)]" />
                </div>
                <div className="min-w-0">
                    <h3 className="font-semibold tracking-tight">{t12(language, 'Copilot', 'Yardımcı')}</h3>
                    <p className="text-[11px] text-[var(--muted)]">
                        {ready
                            ? t12(language, 'Answers come from your connected AI provider.', 'Yanıtlar bağladığınız yapay zekâ sağlayıcısından gelir.')
                            : t12(language, 'Not connected', 'Bağlı değil')}
                    </p>
                </div>
            </div>

            {!ready ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8 text-center" data-testid="copilot-empty-state">
                    <PlugZap className="w-8 h-8 text-[var(--muted)]" />
                    <p className="text-sm text-[var(--muted)] max-w-sm">
                        {t12(
                            language,
                            'The copilot runs on your own AI connection. Connect a provider to ask questions — no answer is shown until one is connected.',
                            'Yardımcı kendi yapay zekâ bağlantınızla çalışır. Soru sormak için bir sağlayıcı bağlayın — bağlanana kadar hiçbir yanıt gösterilmez.',
                        )}
                    </p>
                    <Link
                        href="/ai-connect"
                        className="px-4 py-2 rounded-lg bg-[var(--alu)] text-[var(--accent-ink)] text-sm font-medium"
                    >
                        {t12(language, 'Connect AI', 'Yapay zekâyı bağla')}
                    </Link>
                </div>
            ) : (
                <>
                    <div className="flex-1 p-4 overflow-y-auto space-y-4">
                        {messages.length === 0 && (
                            <p className="text-sm text-[var(--muted)] text-center mt-8">
                                {t12(language, 'Ask about a calculation, a standard or how to use a tool.', 'Bir hesap, bir standart ya da bir aracın kullanımı hakkında sorun.')}
                            </p>
                        )}
                        {messages.map((m, i) => (
                            <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                                <div
                                    className={`max-w-[85%] p-3 text-sm leading-relaxed rounded-xl border flex flex-col gap-2 ${
                                        m.role === 'user'
                                            ? 'bg-[var(--bg-3)] border-[var(--line)]'
                                            : m.error
                                                ? 'bg-[var(--bg-2)] border-[var(--bad)] text-[var(--bad)]'
                                                : 'bg-[var(--bg-2)] border-[var(--line)]'
                                    }`}
                                >
                                    <div className="whitespace-pre-wrap">{m.text || (m.pending ? '…' : '')}</div>
                                    {m.actionUrl && (
                                        <Link
                                            href={m.actionUrl}
                                            className="w-fit inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[var(--alu)] text-[var(--accent-ink)] text-xs font-medium"
                                        >
                                            <Sparkles size={12} />
                                            {m.actionLabel || m.actionUrl}
                                        </Link>
                                    )}
                                </div>
                            </div>
                        ))}
                        <div ref={endRef} />
                    </div>

                    <div className="p-3 border-t border-[var(--line)] bg-[var(--bg-2)] flex items-end gap-2">
                        <textarea
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault();
                                    void send(input);
                                }
                            }}
                            placeholder={t12(language, 'Message the copilot (Enter to send)…', 'Yardımcıya yaz (göndermek için Enter)…')}
                            className="flex-1 bg-[var(--bg-1)] border border-[var(--line)] rounded-lg text-sm resize-none outline-none max-h-32 min-h-[40px] px-3 py-2 placeholder:text-[var(--muted)]"
                            rows={1}
                        />
                        {busy ? (
                            <button
                                onClick={() => abortRef.current?.abort()}
                                className="p-2.5 rounded-lg bg-[var(--bg-3)] border border-[var(--line)]"
                                aria-label={t12(language, 'Stop', 'Durdur')}
                            >
                                <Square className="w-4 h-4" />
                            </button>
                        ) : (
                            <button
                                onClick={() => void send(input)}
                                disabled={!input.trim()}
                                className="p-2.5 rounded-lg bg-[var(--alu)] text-[var(--accent-ink)] disabled:opacity-40"
                                aria-label={t12(language, 'Send', 'Gönder')}
                            >
                                <Send className="w-4 h-4" />
                            </button>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
