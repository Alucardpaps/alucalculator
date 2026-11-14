import React from 'react';
import { Metadata } from 'next';
import LinearMotionModule from '@/modules/mechanical/LinearMotion';

const TITLE = 'Linear Motion Calculator — Power Screw, Ball Screw & Linear Guide';
const DESCRIPTION =
  'Power screw torque, efficiency, self-locking and thread stresses; ball screw drive torque, ISO 3408-5 rating life, critical speed and buckling; linear guide rating life per ISO 14728-1.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: 'https://www.alucalculator.com/linear-motion/' },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: 'https://www.alucalculator.com/linear-motion/',
    type: 'website',
  },
};

export default function LinearMotionPage() {
  return (
    <div className="module-page-frame flex min-h-screen flex-col bg-[var(--bg-0)] text-[var(--ink)]">
      <LinearMotionModule />
    </div>
  );
}
