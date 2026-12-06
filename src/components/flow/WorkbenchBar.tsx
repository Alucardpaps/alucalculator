'use client';

/** Floating canvas action bar: edit history, layout, grouping, what-if, files, report, help. */

import React, { useState } from 'react';
import { useReactFlow } from 'reactflow';
import {
    Undo2, Redo2, Network, AlignLeft, AlignStartVertical, AlignCenterHorizontal, AlignCenterVertical, AlignHorizontalSpaceAround, AlignVerticalSpaceAround,
    Group, LineChart, Link2, Save, FolderOpen, FileDown, HelpCircle, Maximize, ScanSearch, Trash2, ChevronDown,
} from 'lucide-react';
import { useFlowStore } from '@/store/flowStore';
import { NODE_REGISTRY } from '@/flow/nodes/Registry';
import { autoLayout, alignNodes, type AlignMode } from '@/flow/core/layout';
import { encodeShareHash, SHARE_HASH_KEY } from '@/flow/core/graphSerialization';
import { buildFlowReport, finalizeFlowReport, keyOutputPort } from '@/flow/core/nodeInsight';
import { getSchema } from '@/flow/nodes/Registry';
import { listSavedFlows, saveFlow, deleteSavedFlow, type StoredFlow } from '@/lib/flow/flowLibraryStorage';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

function Btn({ title, onClick, children, disabled }: { title: string; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
    return (
        <button
            type="button"
            title={title}
            aria-label={title}
            disabled={disabled}
            onClick={onClick}
            className="flex h-7 min-w-7 items-center justify-center gap-1 rounded-[var(--radius-s)] px-1.5 text-[11px] text-[var(--alu)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:[box-shadow:var(--focus-ring)] disabled:opacity-35"
        >
            {children}
        </button>
    );
}

const Sep = () => <span className="mx-0.5 h-4 w-px bg-[var(--line)]" />;

export function useWorkbenchActions() {
    const rf = useReactFlow();
    const language = useI18nStore((s) => s.language);
    const store = useFlowStore.getState;

    const layout = () => {
        const { nodes, edges } = store();
        const top = nodes.filter((n) => !n.parentNode && !n.hidden);
        const origin = top.length ? { x: Math.min(...top.map((n) => n.position.x)), y: Math.min(...top.map((n) => n.position.y)) } : { x: 0, y: 0 };
        store().applyPositions(autoLayout(top, edges, { origin, columnGap: 90, rowGap: 36 }));
        setTimeout(() => rf.fitView({ padding: 0.15, duration: 300 }), 40);
    };
    const align = (mode: AlignMode) => {
        const sel = store().nodes.filter((n) => n.selected && !n.parentNode);
        if (sel.length < 2) return store().notify('info', t12(language, 'Select two or more nodes to align.', 'Hizalamak için iki veya daha fazla düğüm seçin.'));
        store().applyPositions(alignNodes(sel, mode));
    };
    const zoomSelection = () => {
        const sel = store().nodes.filter((n) => n.selected);
        if (!sel.length) return rf.fitView({ padding: 0.15, duration: 300 });
        rf.fitView({ nodes: sel.map((n) => ({ id: n.id })), padding: 0.3, duration: 300, maxZoom: 1.4 });
    };
    const share = async () => {
        const payload = encodeShareHash(store().toGraphFile());
        if (!payload) return store().notify('warn', t12(language, 'Graph too large for a link — use Download (.aluflow) instead.', 'Grafik bağlantı için çok büyük — İndir (.aluflow) kullanın.'));
        const url = `${window.location.origin}${window.location.pathname}#${SHARE_HASH_KEY}=${payload}`;
        try {
            await navigator.clipboard.writeText(url);
            store().notify('ok', t12(language, `Share link copied (${url.length} chars). The graph is inside the link — nothing is uploaded.`, `Paylaşım bağlantısı kopyalandı (${url.length} karakter). Grafik bağlantının içinde — hiçbir şey yüklenmez.`));
        } catch {
            window.history.replaceState(null, '', url);
            store().notify('info', t12(language, 'Share link placed in the address bar.', 'Paylaşım bağlantısı adres çubuğuna yazıldı.'));
        }
    };
    const save = () => {
        const ok = saveFlow(store().toGraphFile());
        store().notify(ok ? 'ok' : 'error', ok ? t12(language, `Saved “${store().flowName}” in this browser.`, `“${store().flowName}” bu tarayıcıya kaydedildi.`) : t12(language, 'Browser storage unavailable.', 'Tarayıcı depolaması kullanılamıyor.'));
    };
    const report = async () => {
        const { nodes, edges, flowName } = store();
        const draft = buildFlowReport(nodes as never, edges, NODE_REGISTRY, flowName);
        if (!draft.entries.length) return store().notify('info', t12(language, 'No engineering nodes to report.', 'Raporlanacak mühendislik düğümü yok.'));
        try {
            const rep = await finalizeFlowReport(draft);
            const { downloadFlowReportPdf } = await import('./flowReportPdf');
            await downloadFlowReportPdf(
                rep,
                {
                    title: t12(language, 'Flow calculation report', 'Akış hesap raporu'),
                    summary: t12(language, 'Summary', 'Özet'),
                    inputs: t12(language, 'Inputs', 'Girdiler'),
                    results: t12(language, 'Results', 'Sonuçlar'),
                    formula: t12(language, 'Formula', 'Formül'),
                    method: t12(language, 'Method', 'Yöntem'),
                    warnings: t12(language, 'Warnings', 'Uyarılar'),
                    metadata: 'EngineMetadata',
                    wired: t12(language, 'from wire', 'bağlantıdan'),
                    pass: t12(language, 'PASS', 'GEÇER'),
                    warn: t12(language, 'LOW', 'SINIRDA'),
                    fail: t12(language, 'FAIL', 'KALIR'),
                },
                `${flowName.replace(/[ğĞ]/g, 'g').replace(/[şŞ]/g, 's').replace(/[ıİ]/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').slice(0, 60) || 'flow'}-report.pdf`,
            );
            store().notify('ok', t12(language, `Report exported · hash ${rep.metadata.calculationHash.slice(0, 12)}…`, `Rapor indirildi · özet ${rep.metadata.calculationHash.slice(0, 12)}…`));
        } catch (e) {
            store().notify('error', `PDF: ${e instanceof Error ? e.message : String(e)}`);
        }
    };
    const whatIf = () => {
        const sel = store().nodes.find((n) => n.selected && n.data.type === 'engineering');
        const vp = rf.getViewport();
        const pos = sel ? { x: sel.position.x + (sel.width ?? 300) + 60, y: sel.position.y } : { x: (-vp.x + 200) / vp.zoom, y: (-vp.y + 120) / vp.zoom };
        const schema = sel ? getSchema((sel.data as { schemaId: string }).schemaId) : undefined;
        const key = schema ? keyOutputPort(schema) : undefined;
        store().addWhatIfNode(pos, sel && key ? { outputNodeId: sel.id, outputPortId: key.id } : undefined);
    };
    return { layout, align, zoomSelection, share, save, report, whatIf, fit: () => rf.fitView({ padding: 0.15, duration: 300 }) };
}

export function WorkbenchBar({ onHelp }: { onHelp: () => void }) {
    const language = useI18nStore((s) => s.language);
    const canUndo = useFlowStore((s) => s.history.past.length > 0);
    const canRedo = useFlowStore((s) => s.history.future.length > 0);
    const flowName = useFlowStore((s) => s.flowName);
    const { undo, redo, groupSelection, setFlowName, loadGraphFile } = useFlowStore.getState();
    const a = useWorkbenchActions();
    const [alignOpen, setAlignOpen] = useState(false);
    const [openList, setOpenList] = useState<StoredFlow[] | null>(null);

    const aligns: [AlignMode, React.ReactNode, string, string][] = [
        ['left', <AlignLeft key="l" size={13} />, 'Align left', 'Sola hizala'],
        ['top', <AlignStartVertical key="t" size={13} className="rotate-90" />, 'Align top', 'Üste hizala'],
        ['hcenter', <AlignCenterVertical key="hc" size={13} />, 'Centre horizontally', 'Yatay ortala'],
        ['vcenter', <AlignCenterHorizontal key="vc" size={13} />, 'Centre vertically', 'Dikey ortala'],
        ['hdistribute', <AlignHorizontalSpaceAround key="hd" size={13} />, 'Distribute horizontally', 'Yatay dağıt'],
        ['vdistribute', <AlignVerticalSpaceAround key="vd" size={13} />, 'Distribute vertically', 'Dikey dağıt'],
    ];

    return (
        <div className="relative flex items-center gap-0.5 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] px-1 py-0.5 shadow-[var(--shadow-1)]">
            <input
                value={flowName}
                onChange={(e) => setFlowName(e.target.value)}
                className="h-7 w-[170px] truncate rounded-[var(--radius-s)] bg-transparent px-1.5 text-[12px] font-medium text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:[box-shadow:var(--focus-ring)]"
                aria-label={t12(language, 'Flow name', 'Akış adı')}
                title={t12(language, 'Flow name (used for saves, links and the report)', 'Akış adı (kayıt, bağlantı ve raporda kullanılır)')}
            />
            <Sep />
            <Btn title={t12(language, 'Undo (Ctrl+Z)', 'Geri al (Ctrl+Z)')} onClick={undo} disabled={!canUndo}><Undo2 size={14} /></Btn>
            <Btn title={t12(language, 'Redo (Ctrl+Y)', 'Yinele (Ctrl+Y)')} onClick={redo} disabled={!canRedo}><Redo2 size={14} /></Btn>
            <Sep />
            <Btn title={t12(language, 'Auto-layout (L)', 'Otomatik yerleşim (L)')} onClick={a.layout}><Network size={14} /></Btn>
            <div className="relative">
                <Btn title={t12(language, 'Align selection', 'Seçimi hizala')} onClick={() => setAlignOpen((v) => !v)}><AlignLeft size={14} /><ChevronDown size={10} /></Btn>
                {alignOpen && (
                    <div className="absolute left-0 top-8 z-50 flex flex-col rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-1 shadow-[var(--shadow-2)]" onMouseLeave={() => setAlignOpen(false)}>
                        {aligns.map(([mode, icon, en, tr]) => (
                            <button key={mode} type="button" onClick={() => { a.align(mode); setAlignOpen(false); }} className="flex items-center gap-2 whitespace-nowrap rounded-[var(--radius-s)] px-2 py-1 text-[11.5px] text-[var(--alu)] hover:bg-[var(--hover)]">
                                {icon} {t12(language, en, tr)}
                            </button>
                        ))}
                    </div>
                )}
            </div>
            <Btn title={t12(language, 'Group selection (Ctrl+G)', 'Seçimi grupla (Ctrl+G)')} onClick={() => groupSelection(t12(language, 'Group', 'Grup'))}><Group size={14} /></Btn>
            <Sep />
            <Btn title={t12(language, 'Fit view (F)', 'Ekrana sığdır (F)')} onClick={a.fit}><Maximize size={14} /></Btn>
            <Btn title={t12(language, 'Zoom to selection (Z)', 'Seçime yakınlaş (Z)')} onClick={a.zoomSelection}><ScanSearch size={14} /></Btn>
            <Sep />
            <Btn title={t12(language, 'Add what-if node (sweep / goal seek)', 'Ne olur düğümü ekle (tarama / hedef arama)')} onClick={a.whatIf}><LineChart size={14} /><span className="hidden xl:inline">{t12(language, 'What-if', 'Ne olur')}</span></Btn>
            <Sep />
            <Btn title={t12(language, 'Save in this browser (Ctrl+S)', 'Bu tarayıcıya kaydet (Ctrl+S)')} onClick={a.save}><Save size={14} /></Btn>
            <div className="relative">
                <Btn title={t12(language, 'Open a saved flow', 'Kayıtlı akışı aç')} onClick={() => setOpenList((l) => (l ? null : listSavedFlows()))}><FolderOpen size={14} /></Btn>
                {openList && (
                    <div className="absolute left-0 top-8 z-50 w-[260px] rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-1 shadow-[var(--shadow-2)]" onMouseLeave={() => setOpenList(null)}>
                        {openList.length === 0 && <div className="px-2 py-2 text-[11.5px] text-[var(--muted)]">{t12(language, 'No saved flows in this browser yet.', 'Bu tarayıcıda henüz kayıtlı akış yok.')}</div>}
                        {openList.map((f) => (
                            <div key={f.id} className="group flex items-center gap-1 rounded-[var(--radius-s)] px-2 py-1 hover:bg-[var(--hover)]">
                                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { loadGraphFile(f.file); setOpenList(null); }}>
                                    <div className="truncate text-[12px] text-[var(--ink)]">{f.name}</div>
                                    <div className="font-mono text-[10px] text-[var(--muted)]">{new Date(f.savedAt).toLocaleString()} · {f.nodeCount}</div>
                                </button>
                                <button type="button" onClick={() => { deleteSavedFlow(f.id); setOpenList(listSavedFlows()); }} className="hidden text-[var(--muted)] hover:text-[var(--bad)] group-hover:block" aria-label="delete"><Trash2 size={12} /></button>
                            </div>
                        ))}
                    </div>
                )}
            </div>
            <Btn title={t12(language, 'Copy share link (graph encoded in the URL)', 'Paylaşım bağlantısını kopyala (grafik URL içinde)')} onClick={a.share}><Link2 size={14} /></Btn>
            <Btn title={t12(language, 'Export calculation report (PDF)', 'Hesap raporunu dışa aktar (PDF)')} onClick={a.report}><FileDown size={14} /><span className="hidden xl:inline">PDF</span></Btn>
            <Sep />
            <Btn title={t12(language, 'Keyboard shortcuts (?)', 'Klavye kısayolları (?)')} onClick={onHelp}><HelpCircle size={14} /></Btn>
        </div>
    );
}
