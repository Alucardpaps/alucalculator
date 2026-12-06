import React from 'react';
import { Metadata } from 'next';
import { BearingsModule } from '@/components/modules/mechanical/BearingsModule';
import { ModulePageSeoShell } from '@/components/seo/ModulePageSeoShell';
import { getModuleSeo } from '@/config/seo';
import { getModuleMethod } from '@/data/moduleMethodology';
import { SolverTransparencyDrawer } from '@/components/solvers/SolverTransparencyDrawer';
import { StaticWorkedExample } from '@/components/solvers/StaticWorkedExample';
import { MathFormula } from '@/components/ui/MathFormula';
import Link from 'next/link';
import { ToolSections } from '@/components/modules/mechanical/paketA/ToolSections';

export const metadata: Metadata = {
  title: 'Bearing Life Calculator (ISO 281 / L10h)',
  description:
    'Calculate rolling element bearing life (L10 rating life in millions of revolutions and L10h operating hours) according to ISO 281 and DIN ISO 281 standards.',
  alternates: {
    canonical: 'https://www.alucalculator.com/bearings/',
  },
};

export default function BearingsPage() {
  const seo = getModuleSeo('bearings');
  const method = getModuleMethod('bearings');

  return (
    <div className="module-page-frame min-h-screen flex flex-col justify-between bg-[var(--bg-0)] text-[var(--ink)]">
      <ModulePageSeoShell slug="bearings" seo={seo} />
      
      <div className="flex-1 w-full p-3 sm:p-4 lg:p-6">
        <ToolSections tool="bearings">
          <BearingsModule />
        </ToolSections>
      </div>

      <SolverTransparencyDrawer solverId="bearings" />

      <section className="shrink-0 border-t border-[var(--line)] bg-[var(--bg-1)]" aria-label="Calculation methodology">
        <details open className="mx-auto max-w-[1400px] px-3 py-2 sm:px-4">
          <summary className="cursor-pointer list-none text-[10px] font-semibold uppercase tracking-wider text-[var(--alu-dim)]/50 hover:text-[var(--alu-dim)] [&::-webkit-details-marker]:hidden font-mono">
            <span className="inline-flex items-center gap-2">
              <span className="text-[var(--alu-dim)]/40">▸</span>
              <span lang="en">Formula · assumptions · worked example</span>
              <span className="font-mono font-normal normal-case tracking-normal text-[var(--alu-dim)]/50">
                ({method.standards.slice(0, 3).join(' · ')})
              </span>
            </span>
          </summary>
          <div className="mt-3 grid gap-3 border-t border-[var(--line)] pt-3 pb-2 sm:grid-cols-2 lg:grid-cols-3 font-mono">
            <div className="work-panel rounded-[var(--radius-s)] p-3 bg-[var(--bg-2)] border border-[var(--line)]">
              <h2 className="work-label !mb-1.5 text-xs font-bold uppercase text-[var(--cyan)]">Formula</h2>
              <div className="overflow-x-auto">
                <MathFormula formula={method.formula} />
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--alu-dim)] font-sans">{method.formulaNote}</p>
            </div>
            <div className="work-panel rounded-[var(--radius-s)] p-3 bg-[var(--bg-2)] border border-[var(--line)]">
              <h2 lang="en" className="work-label !mb-1.5 text-xs font-bold uppercase text-[var(--ok)]">Assumptions</h2>
              <ul className="space-y-1">
                {method.assumptions.map((a) => (
                  <li key={a} className="text-[11px] leading-snug text-[var(--alu-dim)] font-sans">· {a}</li>
                ))}
              </ul>
              {method.academyHref && (
                <Link href={method.academyHref} className="mt-2 inline-block text-[11px] text-[var(--cyan)] hover:text-[var(--cyan-dim)] font-mono">
                  {method.academyLabel} →
                </Link>
              )}
            </div>
            <div className="work-panel rounded-[var(--radius-s)] p-3.5 sm:col-span-2 lg:col-span-3 bg-[var(--bg-2)] border border-[var(--line)]">
              <StaticWorkedExample method={method} defaultTitle={seo.title.split('|')[0].trim()} />
            </div>
          </div>
        </details>
      </section>
    </div>
  );
}
