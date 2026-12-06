'use client';

/**
 * Flat-pattern panel of the sheet metal studio: K-factor source (material table / generic DIN
 * table / manual override), bend reliefs of partial flanges, design checks as warnings and the
 * bend table CSV. Engine: sheetMetalFlatPattern.ts (pure).
 */
import React, { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, Download } from 'lucide-react';
import { t12 } from '@/locales/t12';
import type { SheetMetalSpec } from './sheetMetalEngine';
import {
  bendTable,
  bendTableToCsv,
  checkSheetMetal,
  kTableForMaterial,
  sheetMaterialFamily,
} from './sheetMetalFlatPattern';

interface Props {
  spec: SheetMetalSpec;
  language: string;
  onChange: (patch: Partial<SheetMetalSpec>) => void;
  onBendChange: (index: number, patch: Partial<SheetMetalSpec['bends'][number]>) => void;
}

type KMode = 'generic' | 'material' | 'manual';
const inputCls = 'w-full px-1.5 py-1 text-[10px] rounded border border-[var(--line)] bg-[var(--bg-0)] text-[var(--ink)]';

export function SheetMetalFlatPatternPanel({ spec, language, onChange, onBendChange }: Props) {
  const T = (en: string, tr: string) => t12(language as never, en, tr);
  const checks = useMemo(() => checkSheetMetal(spec), [spec]);
  const mode: KMode = !spec.kTable ? 'generic' : spec.kTable.length === 1 ? 'manual' : 'material';
  const manualK = spec.kTable?.length === 1 ? spec.kTable[0].k : 0.4;
  const family = sheetMaterialFamily(spec.materialName);

  const setMode = (m: KMode) => {
    if (m === 'generic') onChange({ kTable: undefined });
    else if (m === 'material') onChange({ kTable: kTableForMaterial(spec.materialName) });
    else onChange({ kTable: [{ rtMin: 0, rtMax: 1e9, k: manualK }] });
  };

  const downloadCsv = () => {
    const blob = new Blob([bendTableToCsv(bendTable(spec))], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${spec.name.replace(/\s+/g, '_').toLowerCase()}_bend_table.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const partials = spec.bends.map((b, i) => ({ b, i })).filter(({ b }) => b.widthMode === 'partial');

  return (
    <div className="rounded-lg border border-[var(--line)] bg-[var(--bg-1)] overflow-hidden" data-testid="flat-pattern-panel">
      <div className="px-2.5 py-1.5 border-b border-[var(--line)] text-[9.5px] font-bold text-[var(--muted)] uppercase">
        {T('Flat pattern: K-factor and checks', 'Düz açınım: K-faktör ve kontroller')}
      </div>
      <div className="p-2 space-y-2 text-[10px] text-[var(--ink)]">
        <div className="space-y-1">
          <label className="block text-[9px] uppercase text-[var(--muted)]">{T('K-factor source', 'K-faktör kaynağı')}</label>
          <select className={inputCls} value={mode} onChange={(e) => setMode(e.target.value as KMode)} data-testid="k-mode">
            <option value="generic">{T('Generic r/t table', 'Genel r/t tablosu')}</option>
            <option value="material">{T('Material table', 'Malzeme tablosu')} ({family})</option>
            <option value="manual">{T('Manual override', 'Elle değer')}</option>
          </select>
          {mode === 'manual' && (
            <input
              className={inputCls}
              type="number"
              min={0.1}
              max={0.5}
              step={0.01}
              value={manualK}
              data-testid="k-manual"
              onChange={(e) => onChange({ kTable: [{ rtMin: 0, rtMax: 1e9, k: Math.min(0.5, Math.max(0.1, +e.target.value || 0.4)) }] })}
            />
          )}
          <div className="text-[9px] text-[var(--muted)]">
            {T(
              'BA = π/180 · angle · (r + K·t). Flat length method: DIN 6935. K values are handbook values, not normative; confirm with a trial bend.',
              'BA = π/180 · açı · (r + K·t). Açınım yöntemi: DIN 6935. K değerleri el kitabı değerleridir, normatif değildir; deneme bükümüyle doğrulayın.',
            )}
          </div>
        </div>

        {partials.length > 0 && (
          <div className="space-y-1">
            <label className="block text-[9px] uppercase text-[var(--muted)]">{T('Bend reliefs (partial flanges)', 'Büküm boşaltmaları (kısmi flanş)')}</label>
            {partials.map(({ b, i }) => (
              <div key={b.id} className="grid grid-cols-[auto_1fr_52px_52px] gap-1 items-center">
                <span className="font-bold">B{i + 1}</span>
                <select className={inputCls} value={b.reliefType || 'rectangular'} data-testid={`relief-type-${i}`} onChange={(e) => onBendChange(i, { reliefType: e.target.value as never })}>
                  <option value="rectangular">{T('Rectangular', 'Dikdörtgen')}</option>
                  <option value="obround">{T('Obround', 'Oval')}</option>
                  <option value="tear">{T('Tear', 'Yırtma')}</option>
                  <option value="none">{T('None', 'Yok')}</option>
                </select>
                <input className={inputCls} type="number" min={0.5} step={0.5} title={T('Width mm', 'Genişlik mm')} value={b.reliefWidth ?? spec.thickness} onChange={(e) => onBendChange(i, { reliefWidth: +e.target.value })} />
                <input className={inputCls} type="number" min={0.5} step={0.5} title={T('Depth mm', 'Derinlik mm')} value={b.reliefDepth ?? +(b.radius + spec.thickness).toFixed(1)} onChange={(e) => onBendChange(i, { reliefDepth: +e.target.value })} />
              </div>
            ))}
          </div>
        )}

        <div className="space-y-1" data-testid="sheet-checks">
          <label className="block text-[9px] uppercase text-[var(--muted)]">{T('Design checks', 'Tasarım kontrolleri')}</label>
          {checks.length === 0 ? (
            <div className="flex items-center gap-1.5 text-[var(--ok)]">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              {T('No warnings.', 'Uyarı yok.')}
            </div>
          ) : (
            checks.map((c, i) => (
              <div key={`${c.code}-${i}`} className={`flex items-start gap-1.5 ${c.severity === 'error' ? 'text-[var(--bad)]' : 'text-[var(--warn)]'}`} data-check-code={c.code}>
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
                <span>{T(c.messageEn, c.messageTr)}</span>
              </div>
            ))
          )}
        </div>

        <button
          type="button"
          onClick={downloadCsv}
          className="px-2 py-1 rounded border border-[var(--line)] bg-[var(--bg-2)] hover:border-[var(--alu)] text-[10px] font-bold flex items-center gap-1.5"
        >
          <Download className="w-3 h-3" />
          {T('Bend table CSV', 'Büküm tablosu CSV')}
        </button>
      </div>
    </div>
  );
}
