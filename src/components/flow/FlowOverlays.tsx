'use client';

/** Toast, keyboard-shortcut help and empty-state overlays for the Flow canvas. */

import React, { useEffect } from 'react';
import { X, LayoutTemplate, Sparkles, MousePointerClick, CheckCircle2, AlertTriangle, Info, XCircle } from 'lucide-react';
import { useFlowStore } from '@/store/flowStore';
import { FLOW_STARTER_TEMPLATES } from '@/flow/templates/starterChains';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

export function FlowToast() {
    const notice = useFlowStore((s) => s.notice);
    const clear = useFlowStore((s) => s.clearNotice);
    useEffect(() => {
        if (!notice) return;
        const t = setTimeout(clear, notice.kind === 'error' || notice.kind === 'warn' ? 6500 : 2800);
        return () => clearTimeout(t);
    }, [notice, clear]);
    if (!notice) return null;
    const tone = { ok: 'var(--ok)', info: 'var(--cyan)', warn: 'var(--warn)', error: 'var(--bad)' }[notice.kind];
    const Icon = { ok: CheckCircle2, info: Info, warn: AlertTriangle, error: XCircle }[notice.kind];
    return (
        <div role="status" aria-live="polite" className="pointer-events-auto absolute bottom-4 left-1/2 z-50 flex max-w-[560px] -translate-x-1/2 items-start gap-2 rounded-[var(--radius-m)] border bg-[var(--bg-1)] px-3 py-2 text-[12px] text-[var(--ink)] shadow-[var(--shadow-2)]" style={{ borderColor: tone }}>
            <Icon size={14} style={{ color: tone }} className="mt-0.5 shrink-0" />
            <span className="leading-snug">{notice.text}</span>
            <button type="button" onClick={clear} className="ml-1 shrink-0 text-[var(--muted)] hover:text-[var(--ink)]" aria-label="close"><X size={12} /></button>
        </div>
    );
}

export const SHORTCUTS: [string, string, string][] = [
    ['Space / Double-click', 'Quick add node at cursor', 'İmleçte hızlı düğüm ekle'],
    ['Drag wire to empty canvas', 'Add a compatible node, auto-wired', 'Uyumlu düğüm ekle, otomatik bağla'],
    ['Ctrl+Enter', 'Recompute graph', 'Grafiği yeniden hesapla'],
    ['Ctrl+Z / Ctrl+Y', 'Undo / redo', 'Geri al / yinele'],
    ['Ctrl+C / Ctrl+V', 'Copy / paste selection', 'Seçimi kopyala / yapıştır'],
    ['Ctrl+D', 'Duplicate selection', 'Seçimi çoğalt'],
    ['Ctrl+A', 'Select all', 'Tümünü seç'],
    ['Del / Backspace', 'Delete selection', 'Seçimi sil'],
    ['Shift+drag / Ctrl+click', 'Box select / add to selection', 'Kutu seçimi / seçime ekle'],
    ['Ctrl+G', 'Group selection (subflow)', 'Seçimi grupla (alt akış)'],
    ['L', 'Auto-layout', 'Otomatik yerleşim'],
    ['F', 'Fit view', 'Ekrana sığdır'],
    ['Z', 'Zoom to selection', 'Seçime yakınlaş'],
    ['Ctrl+S', 'Save in this browser', 'Bu tarayıcıya kaydet'],
    ['?', 'This help', 'Bu yardım'],
];

export function ShortcutHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
    const language = useI18nStore((s) => s.language);
    if (!open) return null;
    return (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-[var(--scrim)]" onMouseDown={onClose}>
            <div role="dialog" aria-label={t12(language, 'Keyboard shortcuts', 'Klavye kısayolları')} className="w-[520px] max-w-[92vw] rounded-[var(--radius-l)] border border-[var(--line-strong)] bg-[var(--bg-1)] p-4 shadow-[var(--shadow-2)]" onMouseDown={(e) => e.stopPropagation()}>
                <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-[14px] font-semibold text-[var(--ink)]">{t12(language, 'Keyboard shortcuts', 'Klavye kısayolları')}</h2>
                    <button type="button" onClick={onClose} className="rounded-[var(--radius-s)] p-1 text-[var(--alu-dim)] hover:bg-[var(--hover)]" aria-label="close"><X size={14} /></button>
                </div>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[12px]">
                    {SHORTCUTS.map(([k, en, tr]) => (
                        <React.Fragment key={k}>
                            <dt><kbd className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-3)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ink)]">{k}</kbd></dt>
                            <dd className="text-[var(--alu)]">{t12(language, en, tr)}</dd>
                        </React.Fragment>
                    ))}
                </dl>
                <p className="mt-3 text-[11px] text-[var(--muted)]">
                    {t12(language, 'Port colour = unit family. While wiring, compatible ports grow and the rest fade; ports never convert units implicitly.', 'Port rengi = birim ailesi. Bağlarken uyumlu portlar büyür, diğerleri soluklaşır; portlar birimleri asla örtük dönüştürmez.')}
                </p>
            </div>
        </div>
    );
}

export function EmptyState({ onLoadTemplate, onOpenAi, onOpenGallery, onQuickAdd }: { onLoadTemplate: (id: string) => void; onOpenAi: () => void; onOpenGallery: () => void; onQuickAdd: () => void }) {
    const language = useI18nStore((s) => s.language);
    const featured = FLOW_STARTER_TEMPLATES.slice(0, 3);
    return (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
            <div className="pointer-events-auto w-[640px] max-w-full rounded-[var(--radius-l)] border border-[var(--line)] bg-[var(--bg-1)] p-5 shadow-[var(--shadow-1)]">
                <h2 className="text-[15px] font-semibold text-[var(--ink)]">{t12(language, 'Start a calculation flow', 'Bir hesap akışı başlatın')}</h2>
                <p className="mt-1 text-[12px] text-[var(--alu-dim)]">
                    {t12(language, 'Chain standard-based nodes; every wire carries a typed unit and results recompute live.', 'Standart tabanlı düğümleri zincirleyin; her bağlantı tipli bir birim taşır ve sonuçlar canlı yeniden hesaplanır.')}
                </p>
                <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {featured.map((tpl) => (
                        <button
                            key={tpl.id}
                            type="button"
                            onClick={() => onLoadTemplate(tpl.id)}
                            className="flex flex-col gap-1 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-2)] p-3 text-left hover:border-[var(--cyan)] focus-visible:[box-shadow:var(--focus-ring)]"
                        >
                            <span className="text-[12.5px] font-medium text-[var(--ink)]">{language === 'tr' ? tpl.titleTr ?? tpl.title : t12(language, tpl.title, tpl.titleTr ?? tpl.title)}</span>
                            <span className="font-mono text-[10px] text-[var(--alu-dim)]">{tpl.standard}</span>
                            <span className="line-clamp-3 text-[11px] text-[var(--muted)]">{language === 'tr' ? tpl.descriptionTr ?? tpl.description : t12(language, tpl.description, tpl.descriptionTr ?? tpl.description)}</span>
                        </button>
                    ))}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={onOpenGallery} className="flex items-center gap-1.5 rounded-[var(--radius-m)] border border-[var(--line-strong)] px-3 py-1.5 text-[12px] text-[var(--ink)] hover:bg-[var(--hover)]">
                        <LayoutTemplate size={13} /> {t12(language, 'All templates', 'Tüm şablonlar')}
                    </button>
                    <button type="button" onClick={onOpenAi} className="flex items-center gap-1.5 rounded-[var(--radius-m)] bg-[var(--cyan)] px-3 py-1.5 text-[12px] font-semibold text-[var(--accent-ink)]">
                        <Sparkles size={13} /> {t12(language, 'Ask AeGiS to build it', "AeGiS'e kurdur")}
                    </button>
                    <button type="button" onClick={onQuickAdd} className="flex items-center gap-1.5 rounded-[var(--radius-m)] px-3 py-1.5 text-[12px] text-[var(--alu)] hover:bg-[var(--hover)]">
                        <MousePointerClick size={13} /> {t12(language, 'Add a node (Space)', 'Düğüm ekle (Boşluk)')}
                    </button>
                </div>
            </div>
        </div>
    );
}
