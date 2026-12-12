import React from 'react';
import Link from 'next/link';
import { getModuleMethod } from '@/data/moduleMethodology';
import { StaticWorkedExample } from '@/components/solvers/StaticWorkedExample';
import { MathFormula } from '@/components/ui/MathFormula';

/**
 * Collapsible "Formula · assumptions · worked example" strip shown under a solver.
 * Single shared implementation (previously copied into four pages, two of which
 * used hard-coded white classes instead of theme tokens).
 */
export function ModuleMethodologySection({
  slug,
  title,
  defaultOpen = false,
}: {
  slug: string;
  title: string;
  defaultOpen?: boolean;
}) {
  const method = getModuleMethod(slug);

  return (
    <section lang="en" className="shrink-0 border-t border-[var(--line)] bg-[var(--bg-1)]" aria-label="Calculation methodology">
      <details open={defaultOpen} className="mx-auto max-w-[1400px] px-3 py-2 sm:px-4">
        <summary className="cursor-pointer list-none font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--alu-dim)] hover:text-[var(--ink)] focus-visible:[box-shadow:var(--focus-ring)] focus-visible:outline-none [&::-webkit-details-marker]:hidden">
          <span className="inline-flex items-center gap-2">
            <span aria-hidden className="text-[var(--muted)]">▸</span>
            Formula · assumptions · worked example
            <span className="font-normal normal-case tracking-normal text-[var(--muted)]">
              ({method.standards.slice(0, 3).join(' · ')})
            </span>
          </span>
        </summary>
        <div className="mt-3 grid gap-3 border-t border-[var(--line)] pt-3 pb-2 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-3">
            <h2 className="work-label !mb-1.5 font-mono text-xs font-bold uppercase text-[var(--cyan)]">Formula</h2>
            <div className="overflow-x-auto">
              <MathFormula formula={method.formula} />
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--alu-dim)]">{method.formulaNote}</p>
          </div>
          <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-3">
            <h2 className="work-label !mb-1.5 font-mono text-xs font-bold uppercase text-[var(--ok)]">Assumptions</h2>
            <ul className="space-y-1">
              {method.assumptions.map((a) => (
                <li key={a} className="text-[11px] leading-snug text-[var(--alu-dim)]">· {a}</li>
              ))}
            </ul>
            {method.academyHref && (
              <Link href={method.academyHref} className="mt-2 inline-block font-mono text-[11px] text-[var(--cyan)] hover:text-[var(--cyan-dim)]">
                {method.academyLabel} →
              </Link>
            )}
          </div>
          <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-3.5 sm:col-span-2 lg:col-span-3">
            <StaticWorkedExample method={method} defaultTitle={title} />
          </div>
        </div>
      </details>
    </section>
  );
}

export default ModuleMethodologySection;
