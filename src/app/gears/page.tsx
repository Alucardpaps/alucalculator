import React from 'react';
import { Metadata } from 'next';
import { GearsModule } from '@/components/modules/mechanical/GearsModule';
import { ModulePageSeoShell } from '@/components/seo/ModulePageSeoShell';
import { ModuleMethodologySection } from '@/components/seo/ModuleMethodologySection';
import { ModuleGuideSection } from '@/components/seo/ModuleGuideSection';
import { getModuleSeo } from '@/config/seo';
import { SolverTransparencyDrawer } from '@/components/solvers/SolverTransparencyDrawer';
import { StaticWorkedExample } from '@/components/solvers/StaticWorkedExample';
import { MathFormula } from '@/components/ui/MathFormula';
import Link from 'next/link';
import { ToolSections } from '@/components/modules/mechanical/paketA/ToolSections';
import { ExactGeometryWorkbench } from '@/components/modules/mechanical/gearExact/ExactGeometryWorkbench';

const TITLE = 'Gear Calculator — Ratio, Module & ISO 6336 Strength';
const DESCRIPTION =
  'Free spur and helical gear calculator: gear ratio, module, centre distance, plus ISO 6336 contact (pitting) and tooth-root bending safety factors.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: 'https://www.alucalculator.com/gears/' },
  openGraph: { title: TITLE, description: DESCRIPTION, url: 'https://www.alucalculator.com/gears/', type: 'website' },
};

export default function GearsPage() {
  const seo = getModuleSeo('gears');

  return (
    <div className="module-page-frame min-h-screen flex flex-col justify-between bg-[var(--bg-0)] text-[var(--ink)]">
      <ModulePageSeoShell slug="gears" seo={seo} />

      <div className="flex-1 w-full p-1 sm:p-2 lg:p-3">
        <ToolSections tool="gears">
          <GearsModule />
        </ToolSections>
        <ExactGeometryWorkbench />
      </div>

      <SolverTransparencyDrawer solverId="gears" />
      <ModuleMethodologySection slug="gears" title={seo.title.split('|')[0].trim()} defaultOpen />
      <ModuleGuideSection slug="gears" seo={seo} />
    </div>
  );
}
