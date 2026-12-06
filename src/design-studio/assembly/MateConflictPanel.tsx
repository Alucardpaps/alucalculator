'use client';
/**
 * Over-constraint handling for assembly mates.
 *
 * - MateConflictDialog: shown when a new mate would over-constrain the assembly. The mate is not
 *   added until the user decides: cancel, add it suppressed, or suppress the mates it fights.
 * - MateConflictSummary: tree banner listing every mate that cannot be satisfied, grouped by the
 *   part pair, with select / suppress per mate and one-click auto-fix (newest conflicts first) —
 *   so large assemblies don't need a hunt through the whole mate list.
 */
import React from 'react';
import { AlertTriangle, EyeOff, Wand2, X, Check } from 'lucide-react';
import { useDesignStore } from '../designStore';
import { useI18nStore } from '@/store/i18nStore';
import { t12, t12f } from '@/locales/t12';

const btn =
  'inline-flex items-center gap-1 rounded-[var(--radius-s)] border px-2 py-1 text-[10px] font-bold cursor-pointer focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]';

function useMateLabel() {
  const parts = useDesignStore((s) => s.parts);
  const mates = useDesignStore((s) => s.mates);
  return (id: string) => {
    const m = mates.find((x) => x.id === id);
    if (!m) return id;
    const a = parts.find((p) => p.id === m.partAId)?.name || '?';
    const b = parts.find((p) => p.id === m.partBId)?.name || '?';
    return `${m.kind.toUpperCase()} · ${a} ↔ ${b}`;
  };
}

export function MateConflictDialog() {
  const { language } = useI18nStore();
  const conflict = useDesignStore((s) => s.mateConflict);
  const resolve = useDesignStore((s) => s.resolveMateConflict);
  const parts = useDesignStore((s) => s.parts);
  const label = useMateLabel();
  if (!conflict) return null;
  const { mate, conflicting } = conflict;
  const a = parts.find((p) => p.id === mate.partAId)?.name || '?';
  const b = parts.find((p) => p.id === mate.partBId)?.name || '?';

  return (
    <div role="alertdialog" aria-live="assertive" className="space-y-2 rounded-[var(--radius-s)] border border-[var(--bad)] bg-[var(--bg-0)] p-2.5">
      <div className="flex items-start gap-2">
        <AlertTriangle size={15} className="mt-0.5 shrink-0 text-[var(--bad)]" />
        <div className="min-w-0 space-y-1">
          <div className="text-[11px] font-bold text-[var(--ink)]">
            {t12(language, 'This mate over-constrains the assembly', 'Bu ilişki montajı aşırı kısıtlıyor')}
          </div>
          <div className="text-[10px] text-[var(--alu-dim)]">
            {t12f(
              language,
              '{kind} between {a} and {b} cannot be satisfied together with the existing mates. It was not added.',
              '{a} ile {b} arasındaki {kind} ilişkisi mevcut ilişkilerle birlikte sağlanamıyor. Eklenmedi.',
              { kind: mate.kind.toUpperCase(), a, b },
            )}
          </div>
        </div>
      </div>
      {conflicting.length > 0 && (
        <div className="space-y-0.5">
          <div className="text-[9px] font-bold uppercase tracking-wider text-[var(--muted)]">
            {t12(language, 'It conflicts with', 'Çakıştığı ilişkiler')}
          </div>
          {conflicting.map((id) => (
            <div key={id} className="truncate font-mono text-[10px] text-[var(--warn)]">• {label(id)}</div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={`${btn} border-[var(--line)] bg-[var(--bg-2)] text-[var(--alu)] hover:text-[var(--ink)]`} onClick={() => resolve('cancel')}>
          <X size={12} /> {t12(language, 'Discard it', 'Vazgeç')}
        </button>
        {conflicting.length > 0 && (
          <button type="button" className={`${btn} border-[var(--warn)] bg-[var(--bg-2)] text-[var(--warn)]`} onClick={() => resolve('replace')}>
            <Check size={12} /> {t12(language, 'Use it, suppress the conflicting ones', 'Bunu kullan, çakışanları bastır')}
          </button>
        )}
        <button type="button" className={`${btn} border-[var(--line)] bg-[var(--bg-2)] text-[var(--alu-dim)] hover:text-[var(--ink)]`} onClick={() => resolve('keep-suppressed')}>
          <EyeOff size={12} /> {t12(language, 'Keep it suppressed', 'Bastırılmış olarak ekle')}
        </button>
      </div>
    </div>
  );
}

export function MateConflictSummary() {
  const { language } = useI18nStore();
  const result = useDesignStore((s) => s.lastMateResult);
  const mates = useDesignStore((s) => s.mates);
  const setSelectedMateId = useDesignStore((s) => s.setSelectedMateId);
  const toggleMateSuppressed = useDesignStore((s) => s.toggleMateSuppressed);
  const autoFix = useDesignStore((s) => s.autoFixMateConflicts);
  const label = useMateLabel();
  const bad = (result?.overconstrainedMates || []).filter((id) => mates.some((m) => m.id === id && !m.suppressed));
  if (!bad.length) return null;

  return (
    <div role="status" className="m-1 space-y-1.5 rounded-[var(--radius-s)] border border-[var(--bad)] bg-[var(--bg-0)] p-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[10px] font-bold text-[var(--bad)]">
          <AlertTriangle size={13} />
          {t12f(language, '{n} mate(s) cannot be satisfied', '{n} ilişki sağlanamıyor (aşırı kısıt)', { n: bad.length })}
        </div>
        <button
          type="button"
          className={`${btn} border-[var(--cyan)] bg-[var(--bg-2)] text-[var(--cyan)]`}
          title={t12(language, 'Suppress the newest conflicting mates until everything solves (undo restores them)', 'Her şey çözülene kadar en yeni çakışan ilişkileri bastırır (Geri Al ile döner)')}
          onClick={() => autoFix()}
        >
          <Wand2 size={12} /> {t12(language, 'Auto-fix', 'Otomatik düzelt')}
        </button>
      </div>
      {bad.map((id) => (
        <div key={id} className="flex items-center justify-between gap-1.5">
          <button type="button" className="min-w-0 truncate text-left font-mono text-[9.5px] text-[var(--warn)] hover:text-[var(--ink)] cursor-pointer" onClick={() => setSelectedMateId(id)}>
            {label(id)}
          </button>
          <button type="button" className={`${btn} shrink-0 border-[var(--line)] bg-[var(--bg-2)] text-[var(--alu-dim)] hover:text-[var(--ink)]`} onClick={() => toggleMateSuppressed(id)}>
            <EyeOff size={11} /> {t12(language, 'Suppress', 'Bastır')}
          </button>
        </div>
      ))}
    </div>
  );
}
