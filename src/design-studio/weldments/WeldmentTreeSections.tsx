'use client';

/**
 * Weld Studio's own tree sections for the active weldment: its mates, its post-weld feature
 * history (Part Studio features after the welds) and its cut list. UI only — data comes from
 * the design store and weldmentFeatures.
 */

import React, { useMemo } from 'react';
import { Link2, Scissors, Trash2, ListOrdered, Pencil, EyeOff, Eye } from 'lucide-react';
import { useDesignStore } from '../designStore';
import { t12 } from '@/locales/t12';
import type { Language } from '@/store/i18nStore';
import { dependents, type Feature } from '@/cad/part/features';
import { WELDMENT_RIGID_NAME } from './weldmentAssembly';
import { postWeldFeatures } from './weldmentFeatures';
import { calculateWeldProperties } from './weldmentEngine';

const box = 'rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] p-2';
const head = 'flex items-center justify-between pb-1 mb-1 border-b border-[var(--line)] font-bold uppercase tracking-wider';

const FEATURE_LABEL: Record<string, [string, string]> = {
  sketch: ['Sketch', 'Çizim'],
  extrude: ['Extrude', 'Ekstrüzyon'],
  revolve: ['Revolve', 'Döndürme'],
  hole: ['Hole', 'Delik'],
  thread: ['Thread', 'Diş'],
  fillet: ['Fillet / chamfer', 'Radyüs / pah'],
  draft: ['Draft', 'Koniklik'],
  shell: ['Shell', 'Kabuk'],
  linearPattern: ['Linear pattern', 'Doğrusal dizi'],
  circularPattern: ['Circular pattern', 'Dairesel dizi'],
  mirror: ['Mirror', 'Ayna'],
  split: ['Split', 'Böl'],
  combine: ['Combine', 'Birleştir'],
};

export function WeldmentMatesSection({ weldmentId, language }: { weldmentId: string; language: Language }) {
  const parts = useDesignStore((s) => s.parts);
  const mates = useDesignStore((s) => s.mates);
  const removeMate = useDesignStore((s) => s.removeMate);
  const own = useMemo(() => {
    const ids = new Set(parts.filter((p) => p.subAssemblyId === weldmentId).map((p) => p.id));
    return mates.filter((m) => m.name !== WELDMENT_RIGID_NAME && ids.has(m.partAId) && ids.has(m.partBId));
  }, [parts, mates, weldmentId]);
  const nameOf = (id: string) => parts.find((p) => p.id === id)?.name ?? '?';
  return (
    <div className={box} data-testid="weldment-mates">
      <div className={`${head} text-[var(--cyan)]`}>
        <span className="flex items-center gap-1">
          <Link2 size={10} />
          <span>{t12(language, 'MATES', 'İLİŞKİLER (MATE)')}</span>
        </span>
        <span className="text-[8px] text-[var(--muted)]">({own.length})</span>
      </div>
      {own.length === 0 ? (
        <div className="py-1 text-[9px] text-[var(--muted)]">{t12(language, 'Position the members with Mate', 'Parçaları İlişki (Mate) ile konumlayın')}</div>
      ) : (
        <div className="space-y-0.5">
          {own.map((m) => (
            <div key={m.id} className="group flex items-center justify-between px-1.5 py-0.5 rounded hover:bg-[var(--bg-2)] text-[var(--alu)]">
              <span className="truncate">
                <span className="text-[var(--cyan)] font-bold">{m.kind}</span> · {nameOf(m.partAId)} ↔ {nameOf(m.partBId)}
              </span>
              <button
                type="button"
                onClick={() => removeMate(m.id)}
                className="p-0.5 text-[var(--muted)] hover:text-[var(--bad)] cursor-pointer opacity-60 group-hover:opacity-100"
                title={t12(language, 'Delete mate', 'İlişkiyi sil')}
              >
                <Trash2 size={9} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function WeldmentPostWeldSection({
  weldmentId,
  language,
  onEditFeature,
}: {
  weldmentId: string;
  language: Language;
  onEditFeature: (featureId: string | null) => void;
}) {
  const sa = useDesignStore((s) => s.subAssemblies.find((x) => x.id === weldmentId));
  const setWeldmentDoc = useDesignStore((s) => s.setWeldmentDoc);
  const features = postWeldFeatures(sa?.weldmentDoc);
  const doc = sa?.weldmentDoc;
  const remove = (f: Feature) => {
    if (!doc) return;
    const kill = new Set([f.id, ...dependents(doc, f.id).map((d) => d.id)]);
    setWeldmentDoc(weldmentId, { ...doc, features: doc.features.filter((x) => !kill.has(x.id)) });
  };
  const toggle = (f: Feature) => {
    if (!doc || f.type === 'sketch') return;
    setWeldmentDoc(weldmentId, { ...doc, features: doc.features.map((x) => (x.id === f.id && x.type !== 'sketch' ? { ...x, suppressed: !x.suppressed } : x)) });
  };
  return (
    <div className={box} data-testid="weldment-postweld">
      <div className={`${head} text-[var(--bad)]`}>
        <span className="flex items-center gap-1">
          <Scissors size={10} />
          <span>{t12(language, 'POST-WELD FEATURES', 'KAYNAK SONRASI İŞLEMLER')}</span>
        </span>
        <button
          type="button"
          data-testid="weldment-machining-open"
          onClick={() => onEditFeature(null)}
          className="px-1.5 py-0.5 rounded border border-[var(--line)] bg-[var(--bg-2)] text-[var(--ink)] hover:border-[var(--bad)] cursor-pointer normal-case tracking-normal"
          title={t12(language, 'Machine the weldment with the Part Modeler tools', 'Kaynaklı montajı Parça Modelleyici araçlarıyla işle')}
        >
          {t12(language, '+ Machine', '+ İşle')}
        </button>
      </div>
      {features.length === 0 ? (
        <div className="py-1 text-[9px] text-[var(--muted)]">
          {t12(language, 'Cuts, holes, fillets … on the whole weldment, after the welds', 'Kesim, delik, radyüs … tüm kaynaklı montaja, kaynaklardan sonra')}
        </div>
      ) : (
        <div className="space-y-0.5">
          {features.map((f, i) => {
            const label = FEATURE_LABEL[f.type];
            const off = f.type !== 'sketch' && (f as { suppressed?: boolean }).suppressed;
            return (
              <div
                key={f.id}
                data-testid={`postweld-${f.id}`}
                onDoubleClick={() => onEditFeature(f.id)}
                className={`group flex items-center justify-between px-1.5 py-0.5 rounded hover:bg-[var(--bg-2)] cursor-pointer ${off ? 'text-[var(--muted)] line-through' : 'text-[var(--alu)]'}`}
                title={t12(language, 'Double-click to edit', 'Düzenlemek için çift tıklayın')}
              >
                <span className="truncate">
                  <span className="text-[var(--alu-dim)]">{i + 1}.</span> {f.name}
                  <span className="text-[8px] text-[var(--alu-dim)]"> · {label ? t12(language, label[0], label[1]) : f.type}</span>
                </span>
                <div className="flex items-center opacity-60 group-hover:opacity-100">
                  <button type="button" onClick={() => onEditFeature(f.id)} className="p-0.5 text-[var(--muted)] hover:text-[var(--cyan)] cursor-pointer" title={t12(language, 'Edit', 'Düzenle')}>
                    <Pencil size={9} />
                  </button>
                  {f.type !== 'sketch' && (
                    <button type="button" onClick={() => toggle(f)} className="p-0.5 text-[var(--muted)] hover:text-[var(--warn)] cursor-pointer" title={t12(language, 'Suppress', 'Bastır')}>
                      {off ? <Eye size={9} /> : <EyeOff size={9} />}
                    </button>
                  )}
                  <button type="button" onClick={() => remove(f)} className="p-0.5 text-[var(--muted)] hover:text-[var(--bad)] cursor-pointer" title={t12(language, 'Delete', 'Sil')}>
                    <Trash2 size={9} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Cut list: one row per member (profile, length, count of identical members) plus the welds. */
export function WeldmentCutListSection({ weldmentId, language }: { weldmentId: string; language: Language }) {
  const parts = useDesignStore((s) => s.parts);
  const beads = useDesignStore((s) => s.weldBeads);
  const rows = useMemo(() => {
    const members = parts.filter((p) => p.subAssemblyId === weldmentId);
    const groups = new Map<string, { label: string; length: number; qty: number }>();
    for (const m of members) {
      const dims = Object.entries(m.params || {})
        .filter(([k, v]) => typeof v === 'number' && ['width', 'height', 'depth', 'length', 'diameter', 'thickness', 'wall'].includes(k))
        .map(([, v]) => v as number);
      const length = dims.length ? Math.max(...dims) : 0;
      const section = dims.length > 1 ? [...dims].sort((a, b) => b - a).slice(1).join('×') : '';
      const label = `${m.kind}${section ? ` ${section}` : ''}`;
      const key = `${label}|${length}`;
      const g = groups.get(key);
      if (g) g.qty++;
      else groups.set(key, { label, length, qty: 1 });
    }
    const ids = new Set(members.map((m) => m.id));
    const welds = beads.filter((b) => ids.has(b.partAId) && ids.has(b.partBId));
    const weldLen = welds.reduce((acc, b) => acc + calculateWeldProperties(b).totalLengthMm, 0);
    return { items: [...groups.values()], welds: welds.length, weldLen: Math.round(weldLen) };
  }, [parts, beads, weldmentId]);
  return (
    <div className={box} data-testid="weldment-cutlist">
      <div className={`${head} text-[var(--alu)]`}>
        <span className="flex items-center gap-1">
          <ListOrdered size={10} />
          <span>{t12(language, 'CUT LIST', 'KESİM LİSTESİ')}</span>
        </span>
      </div>
      <div className="grid grid-cols-[1fr_auto_auto] gap-x-2 gap-y-0.5 text-[9px]">
        <span className="text-[var(--alu-dim)]">{t12(language, 'Profile', 'Profil')}</span>
        <span className="text-[var(--alu-dim)] text-right">L (mm)</span>
        <span className="text-[var(--alu-dim)] text-right">{t12(language, 'Qty', 'Adet')}</span>
        {rows.items.map((r) => (
          <React.Fragment key={`${r.label}-${r.length}`}>
            <span className="truncate text-[var(--ink)]">{r.label}</span>
            <span className="text-right text-[var(--ink)]">{r.length}</span>
            <span className="text-right text-[var(--ink)]">{r.qty}</span>
          </React.Fragment>
        ))}
        <span className="truncate text-[var(--warn)]">{t12(language, 'Weld beads', 'Kaynak dikişleri')}</span>
        <span className="text-right text-[var(--warn)]">{rows.weldLen}</span>
        <span className="text-right text-[var(--warn)]">{rows.welds}</span>
      </div>
    </div>
  );
}
