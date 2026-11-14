'use client';

/**
 * Quick formulas — one tool that hosts every single-formula calculator.
 *
 * The list of formulas is not typed here: it is FOLDED_FORMULA_REDIRECTS
 * (src/config/retiredModules.ts), the same map that redirects the old
 * per-formula URLs to `?f=<slug>` on this page.
 */

import React, { Suspense, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Sigma } from 'lucide-react';
import calculatorsDB from '@/data/seo-calculators/calculators.json';
import { HeadlessCalculatorWindow } from '@/components/os/HeadlessCalculatorWindow';
import { FOLDED_FORMULA_REDIRECTS, QUICK_FORMULAS_ROUTE } from '@/config/retiredModules';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

interface FormulaConfig {
  id: string;
  slug: string;
  title: string;
  seo: {
    intro: string;
    formula: string;
    variables: Record<string, string>;
    example?: string;
    checklist?: string[];
  };
}

const shortTitle = (title: string): string =>
  title.replace(/\s*Calculator.*$/i, '').replace(/\s*-\s*AluCalc.*$/i, '').trim();

function QuickFormulasContent() {
  const { language } = useI18nStore();
  const router = useRouter();
  const searchParams = useSearchParams();

  const formulas = useMemo<FormulaConfig[]>(() => {
    const db = calculatorsDB as unknown as FormulaConfig[];
    return Object.keys(FOLDED_FORMULA_REDIRECTS)
      .map((slug) => db.find((c) => c.slug === slug))
      .filter((c): c is FormulaConfig => Boolean(c));
  }, []);

  const requested = searchParams.get('f');
  const active = formulas.find((f) => f.slug === requested) ?? formulas[0];

  if (!active) return null;

  return (
    <div className="flex w-full flex-col gap-3 lg:flex-row lg:items-start">
      <nav
        aria-label={t12(language, 'Quick formulas', 'Hızlı formüller')}
        className="shrink-0 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] p-2 lg:sticky lg:top-3 lg:w-64"
      >
        <div className="mb-2 flex items-center gap-2 px-1.5 pt-1">
          <Sigma className="h-4 w-4 text-[var(--cyan)]" />
          <h1 className="text-sm font-bold text-[var(--ink)]">{t12(language, 'Quick formulas', 'Hızlı formüller')}</h1>
          <span className="ml-auto font-mono text-[10px] text-[var(--muted)]">{formulas.length}</span>
        </div>
        <p className="mb-2 px-1.5 text-[11px] leading-snug text-[var(--alu-dim)]">
          {t12(
            language,
            'Single closed-form relations. Textbook physics and chemistry — not a design standard.',
            'Tek kapalı formüllü bağıntılar. Ders kitabı fiziği ve kimyası — tasarım standardı değildir.',
          )}
        </p>
        <ul className="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
          {formulas.map((f) => {
            const isActive = f.slug === active.slug;
            return (
              <li key={f.slug} className="shrink-0">
                <button
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => router.replace(`${QUICK_FORMULAS_ROUTE}?f=${f.slug}`, { scroll: false })}
                  className={`w-full whitespace-nowrap rounded-[var(--radius-s)] border px-2.5 py-1.5 text-left text-xs transition-colors lg:whitespace-normal ${
                    isActive
                      ? 'border-[var(--cyan)] bg-[var(--bg-3)] font-semibold text-[var(--ink)]'
                      : 'border-transparent text-[var(--alu-dim)] hover:border-[var(--line)] hover:bg-[var(--bg-2)] hover:text-[var(--ink)]'
                  }`}
                >
                  {t12(language, shortTitle(f.title))}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="min-w-0 flex-1 overflow-hidden rounded-[var(--radius-s)] border border-[var(--line)]">
        <HeadlessCalculatorWindow key={active.slug} calculatorConfig={active} />
      </div>
    </div>
  );
}

export function QuickFormulasClient() {
  return (
    <Suspense fallback={<div className="min-h-[500px] w-full bg-[var(--bg-0)]" />}>
      <QuickFormulasContent />
    </Suspense>
  );
}

export default QuickFormulasClient;
