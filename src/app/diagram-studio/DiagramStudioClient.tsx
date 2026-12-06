'use client';

import dynamic from 'next/dynamic';
import { Loader2 } from 'lucide-react';

const DiagramStudio = dynamic(() => import('@/modules/engineering/DiagramStudio'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center bg-[var(--bg-0)]">
      <Loader2 className="w-6 h-6 animate-spin text-[var(--cyan)]" />
    </div>
  ),
});

export function DiagramStudioClient() {
  return (
    <div className="w-full h-full min-h-0 flex-1 flex flex-col overflow-hidden bg-[var(--bg-0)]">
      <DiagramStudio />
    </div>
  );
}
