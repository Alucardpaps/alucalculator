import React from 'react';
import { Metadata } from 'next';
import { ModulePageSeoShell } from '@/components/seo/ModulePageSeoShell';
import { ModuleMethodologySection } from '@/components/seo/ModuleMethodologySection';
import { ModuleGuideSection } from '@/components/seo/ModuleGuideSection';
import { getModuleSeo } from '@/config/seo';
import { SolverTransparencyDrawer } from '@/components/solvers/SolverTransparencyDrawer';

import { FitsClient } from './FitsClient';

const TITLE = 'ISO 286 Fits & Tolerances Calculator — H7/g6, H7/p6 Limits';
const DESCRIPTION =
  'Free ISO 286 fit calculator: hole and shaft limit deviations, max/min clearance or interference, and clearance / transition / press fit classification for any size and tolerance class.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: 'https://www.alucalculator.com/fits/' },
  openGraph: { title: TITLE, description: DESCRIPTION, url: 'https://www.alucalculator.com/fits/', type: 'website' },
};

export default function FitsPage() {
  const seo = getModuleSeo('fits');

  return (
    <div className="module-page-frame min-h-screen flex flex-col justify-between bg-[var(--bg-0)] text-[var(--ink)]">
      <ModulePageSeoShell slug="fits" seo={seo} />

      <div className="flex-1 w-full p-4 lg:p-8">
        <FitsClient />
      </div>

      <SolverTransparencyDrawer solverId="fits" />
      <ModuleMethodologySection slug="fits" title={seo.title.split('|')[0].trim()} defaultOpen />
      <ModuleGuideSection slug="fits" seo={seo} />
    </div>
  );
}
