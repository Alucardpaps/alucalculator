import React from 'react';
import { Metadata } from 'next';
import { CalculatorsDirectoryClient } from './CalculatorsDirectoryClient';
import { solverCount, standardReferencedCount } from '@/lib/registry/calculatorRegistry';

export const metadata: Metadata = {
  title: `Engineering Solvers & Calculators Directory (${solverCount} Tools)`,
  description: `Search and access ${solverCount} deterministic engineering tools, ${standardReferencedCount} of them referenced to ISO, DIN, VDI, ASME or IEC standards. Calculators for mechanical, structural, fluids, and manufacturing engineering.`,
  alternates: {
    canonical: 'https://www.alucalculator.com/calculators/',
  },
  openGraph: {
    title: `Engineering Solvers & Calculators Directory (${solverCount} Tools)`,
    description: `Search and access ${solverCount} deterministic engineering tools, ${standardReferencedCount} of them standard-referenced.`,
    url: 'https://www.alucalculator.com/calculators/',
    type: 'website',
  },
};

export default function CalculatorsPage() {
  return (
    <>
      <CalculatorsDirectoryClient />
    </>
  );
}
