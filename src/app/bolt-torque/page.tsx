import React from 'react';
import { Metadata } from 'next';
import FastenerAssemblyModule from '@/components/modules/mechanical/FastenerAssemblyModule';
import { ModulePageSeoShell } from '@/components/seo/ModulePageSeoShell';
import { ModuleMethodologySection } from '@/components/seo/ModuleMethodologySection';
import { ModuleGuideSection } from '@/components/seo/ModuleGuideSection';
import { getModuleSeo } from '@/config/seo';
import { getModuleMethod } from '@/data/moduleMethodology';
import { StaticWorkedExample } from '@/components/solvers/StaticWorkedExample';
import { MathFormula } from '@/components/ui/MathFormula';
import Link from 'next/link';
import { ToolSections } from '@/components/modules/mechanical/paketA/ToolSections';

const TITLE = 'Bolt Torque Calculator — Preload & Tightening Torque (VDI 2230)';
const DESCRIPTION =
  'Free bolt torque calculator per VDI 2230: tightening torque, preload, thread and head friction split, and yield utilisation for metric and imperial bolts in all property classes.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: 'https://www.alucalculator.com/bolt-torque/' },
  openGraph: { title: TITLE, description: DESCRIPTION, url: 'https://www.alucalculator.com/bolt-torque/', type: 'website' },
};

export default function BoltTorquePage() {
  const seo = getModuleSeo('bolt-torque');

  return (
    <div className="module-page-frame bg-[var(--bg-0)] text-[var(--ink)]">
      <ModulePageSeoShell slug="bolt-torque" seo={seo} />

      <div className="module-page-frame__body w-full p-3 sm:p-4 lg:p-6">
        <ToolSections tool="bolt-torque">
          <FastenerAssemblyModule />
        </ToolSections>
      </div>

      <ModuleMethodologySection slug="bolt-torque" title={seo.title.split('|')[0].trim()} />
      <ModuleGuideSection slug="bolt-torque" seo={seo} />
    </div>
  );
}
