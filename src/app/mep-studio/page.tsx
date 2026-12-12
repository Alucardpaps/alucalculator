import React from 'react';
import { Metadata } from 'next';
import MepStudioClient from './MepStudioClient';
import { ModulePageSeoShell } from '@/components/seo/ModulePageSeoShell';
import { getModuleSeo } from '@/config/seo';

export const metadata: Metadata = {
  title: 'MEP Studio — Bina Tesisat Tasarımı (HVAC, Sıhhi Tesisat, Elektrik, Sprinkler)',
  description:
    'EN 16798-1 havalandırma, EN 12831-1 ısı kaybı, DIN 1988-300 / EN 12056-2 sıhhi tesisat, IEC 60364-5-52 kablo ve EN 12845 sprinkler tasarımı; deterministik koordinasyon denetçisi ve 3D kolon görünümü.',
  alternates: {
    canonical: 'https://www.alucalculator.com/mep-studio/',
  },
};

export default function MepStudioPage() {
  const seo = getModuleSeo('mep-studio');
  return (
    <div className="w-full min-h-screen flex flex-col bg-[var(--bg-0)] text-[var(--ink)]">
      <ModulePageSeoShell slug="mep-studio" seo={seo} />
      <div className="flex-1 w-full">
        <MepStudioClient />
      </div>
    </div>
  );
}
