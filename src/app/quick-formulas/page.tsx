import React from 'react';
import { Metadata } from 'next';
import { QuickFormulasClient } from './QuickFormulasClient';

const TITLE = 'Quick Formulas — Physics & Chemistry Reference Calculators';
const DESCRIPTION =
  "Hooke's law, kinetic energy, Newton's second law, centripetal force, ideal gas law, specific gravity, Reynolds number, rocket equation, radioactive decay and molarity in one reference tool with step-by-step substitution.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: 'https://www.alucalculator.com/quick-formulas/' },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: 'https://www.alucalculator.com/quick-formulas/',
    type: 'website',
  },
};

export default function QuickFormulasPage() {
  return (
    <div className="module-page-frame flex min-h-screen flex-col bg-[var(--bg-0)] text-[var(--ink)]">
      <div className="w-full flex-1 p-3 lg:p-6">
        <QuickFormulasClient />
      </div>
    </div>
  );
}
