'use client';

/**
 * Calculation sheet, part list and revision box of a generated design.
 * Shared by the 2D and the 3D AeGiS windows.
 */

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { Calculator, CheckCircle2, Download, History, ListOrdered, Loader2, PencilRuler, Sparkles, XCircle } from 'lucide-react';
import type { DesignSource } from '@/engines/cad/designRevision';
import type { MachineDesign } from '@/engines/cad/machine/machineTypes';
import { machineCsv } from '@/engines/cad/machine/machineProject';
import { machinePlates, machinePlatesDxf } from '@/engines/cad/machine/machinePlates';
import { downloadFile } from '@/design-studio/exporter';
import { t12 } from '@/locales/t12';
import { useI18nStore } from '@/store/i18nStore';

type Text = { tr: string; en: string };
export interface PanelRevision { applied: boolean; changes: Text[]; note?: Text }

interface Props {
  source: DesignSource;
  machine?: MachineDesign;
  aiReady: boolean;
  /** Revision by the program; runs at once. */
  onRevise: (text: string) => PanelRevision;
  /** Revision by the connected AI. */
  onReviseWithAI: (text: string) => Promise<void>;
}

const HINTS: Record<DesignSource['type'], Text> = {
  machine: { tr: 'Örn: uzunluğu 15 m yap, kapasiteyi %20 artır', en: 'e.g. make it 15 m long, increase capacity by 20%' },
  chassis: { tr: 'Örn: genişliği 1200 yap, profil 80x80x4, 6 travers', en: 'e.g. width 1200, section 80x80x4, 6 cross-members' },
  part: { tr: 'Örn: kalınlık 12 olsun, delikler M10 olsun', en: 'e.g. thickness 12, holes M10' },
  ai: { tr: 'Örn: tabanı 50 mm uzat, iki delik daha ekle', en: 'e.g. extend the base by 50 mm, add two holes' },
};

const cell = 'px-2 py-1 border-b border-[var(--line)] align-top';

export function DesignProjectPanel({ source, machine, aiReady, onRevise, onReviseWithAI }: Props) {
  const { language } = useI18nStore();
  const tx = (en: string, tr: string) => t12(language, en, tr);
  const pick = (q: Text) => (language === 'tr' ? q.tr : q.en);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PanelRevision | null>(null);
  const [tab, setTab] = useState<'calc' | 'bom'>('calc');
  const onlyAi = source.type === 'ai';
  const plates = useMemo(() => (machine ? machinePlates(machine).length : 0), [machine]);
  const fileName = machine?.title.tr.replace(/[^\p{L}\p{N}_-]+/gu, '_');

  const runLocal = () => {
    if (!text.trim()) return;
    const r = onRevise(text);
    setResult(r);
    if (r.applied && !r.note) setText('');
  };
  const runAi = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setResult(null);
    try {
      await onReviseWithAI(text);
      setResult({ applied: true, changes: [{ tr: `AI revizesi uygulandı: ${text.trim()}`, en: `AI revision applied: ${text.trim()}` }] });
      setText('');
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err);
      setResult({ applied: false, changes: [], note: { tr: m, en: m } });
    } finally {
      setBusy(false);
    }
  };

  const tabButton = (id: 'calc' | 'bom', icon: React.ReactNode, label: string) => (
    <button
      type="button"
      onClick={() => setTab(id)}
      className={`flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] font-bold cursor-pointer ${
        tab === id ? 'border-[var(--cyan)] text-[var(--ink)] bg-[var(--cyan)]/15' : 'border-[var(--line)] text-[var(--alu)] hover:border-[var(--cyan)]/50'
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );

  return (
    <div className="space-y-3">
      {machine && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {tabButton('calc', <Calculator size={12} />, tx(`Calculation (${machine.calc.length})`, `Hesap (${machine.calc.length})`))}
            {tabButton('bom', <ListOrdered size={12} />, tx(`Part list (${machine.bom.length})`, `Parça listesi (${machine.bom.length})`))}
            <button
              type="button"
              onClick={() => downloadFile(machineCsv(machine), `${fileName}.csv`, 'text/csv;charset=utf-8')}
              className="ml-auto flex items-center gap-1.5 px-2.5 py-1 rounded border border-[var(--line)] text-[11px] font-bold text-[var(--ink)] hover:border-[var(--cyan)]/50 cursor-pointer"
            >
              <Download size={12} />
              <span>CSV</span>
            </button>
            {plates > 0 && (
              <button
                type="button"
                onClick={() => downloadFile(machinePlatesDxf(machine), `${fileName}_lazer.dxf`, 'application/dxf')}
                title={tx('Contours, holes and labels with material, thickness and quantity', 'Kontur, delik ve malzeme, kalınlık, adet etiketleri')}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-[var(--line)] text-[11px] font-bold text-[var(--ink)] hover:border-[var(--cyan)]/50 cursor-pointer"
              >
                <Download size={12} />
                <span>{tx(`Laser DXF (${plates})`, `Lazer DXF (${plates})`)}</span>
              </button>
            )}
          </div>
          <div className="max-h-64 overflow-auto rounded border border-[var(--line)] bg-[var(--bg-0)]">
            {tab === 'calc' ? (
              <table className="w-full min-w-[560px] text-[10.5px] text-[var(--ink)]">
                <thead className="sticky top-0 bg-[var(--bg-2)] text-left text-[var(--alu)]">
                  <tr>
                    <th className={cell}>{tx('Quantity', 'Büyüklük')}</th>
                    <th className={cell}>{tx('Formula and inputs', 'Formül ve girdiler')}</th>
                    <th className={`${cell} text-right`}>{tx('Result', 'Sonuç')}</th>
                    <th className={`${cell} text-right`}>{tx('Limit', 'Sınır')}</th>
                    <th className={cell}>{tx('Source', 'Kaynak')}</th>
                  </tr>
                </thead>
                <tbody>
                  {machine.calc.map((r, i) => (
                    <tr key={i}>
                      <td className={cell}>
                        <span className="flex items-start gap-1">
                          {r.ok != null && (r.ok
                            ? <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-[var(--ok)]" aria-label={tx('passed', 'uygun')} />
                            : <XCircle size={12} className="mt-0.5 shrink-0 text-[var(--bad)]" aria-label={tx('failed', 'yetersiz')} />)}
                          <span>{pick(r)}</span>
                        </span>
                      </td>
                      <td className={`${cell} text-[var(--alu)]`}>{r.symbol}{r.expr && ` = ${r.expr}`}</td>
                      <td className={`${cell} text-right whitespace-nowrap font-bold`}>{r.value} {r.unit}</td>
                      <td className={`${cell} text-right whitespace-nowrap`}>{r.limit != null && `${r.limit} ${r.unit}`}</td>
                      <td className={`${cell} text-[var(--alu)]`}>{r.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="w-full min-w-[480px] text-[10.5px] text-[var(--ink)]">
                <thead className="sticky top-0 bg-[var(--bg-2)] text-left text-[var(--alu)]">
                  <tr>
                    {['#', tx('Qty', 'Adet'), tx('Part', 'Parça'), tx('Size', 'Ölçü'), tx('Material', 'Malzeme'), 'kg'].map((h) => <th key={h} className={cell}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {machine.bom.map((l) => (
                    <tr key={l.item}>
                      {[l.item, l.qty, l.name, l.size, l.material, l.massKg ?? '–'].map((v, i) => <td key={i} className={cell}>{v}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      <div className="rounded border border-[var(--cyan)]/40 bg-[var(--bg-0)] p-2.5 space-y-2">
        <label className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--ink)]" htmlFor="design-revision">
          <PencilRuler size={13} className="text-[var(--cyan)]" />
          <span>{tx('Revise this design', 'Bu tasarımı revize et')}</span>
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id="design-revision"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              if (onlyAi) void runAi();
              else runLocal();
            }}
            disabled={busy}
            placeholder={pick(HINTS[source.type])}
            className="min-w-[200px] flex-1 rounded border border-[var(--line)] bg-[var(--bg-1)] px-2.5 py-1.5 text-xs text-[var(--ink)] placeholder-[var(--muted)] outline-none focus:border-[var(--cyan)]"
          />
          {!onlyAi && (
            <button
              type="button"
              onClick={runLocal}
              disabled={busy || !text.trim()}
              className="rounded bg-[var(--cyan)] px-3 py-1.5 text-xs font-bold text-[var(--accent-ink)] hover:brightness-110 disabled:opacity-40 cursor-pointer"
            >
              {tx('Revise', 'Revize Et')}
            </button>
          )}
          {aiReady ? (
            <button
              type="button"
              onClick={() => void runAi()}
              disabled={busy || !text.trim()}
              className="flex items-center gap-1.5 rounded border border-[var(--cyan)]/50 px-3 py-1.5 text-xs font-bold text-[var(--ink)] hover:bg-[var(--cyan)]/15 disabled:opacity-40 cursor-pointer"
            >
              {busy ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
              <span>{tx('Revise with AI', 'AI ile Revize Et')}</span>
            </button>
          ) : onlyAi && (
            <Link href="/ai-connect/" className="rounded border border-[var(--line)] px-3 py-1.5 text-xs font-bold text-[var(--ink)] hover:border-[var(--cyan)]">
              {tx('Connect an AI', 'AI Bağla')}
            </Link>
          )}
        </div>
        {result && (
          <div className="space-y-1 text-[11px]" role="status">
            {result.changes.map((c, i) => (
              <div key={i} className="flex items-start gap-1.5 text-[var(--ink)]">
                <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-[var(--ok)]" />
                <span>{pick(c)}</span>
              </div>
            ))}
            {result.note && <div className="text-[var(--warn)]">{pick(result.note)}</div>}
          </div>
        )}
        {source.log.length > 0 && (
          <div className="flex items-start gap-1.5 text-[10.5px] text-[var(--alu)]">
            <History size={12} className="mt-0.5 shrink-0" />
            <span>{source.log.map((l, i) => `${String.fromCharCode(65 + (i % 26))}) ${l}`).join('  ')}</span>
          </div>
        )}
      </div>
    </div>
  );
}
