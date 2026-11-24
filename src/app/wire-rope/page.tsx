import React from 'react';
import { Metadata } from 'next';
import WireRopeModule from '@/modules/mechanical/WireRope';

const TITLE = 'Wire Rope Calculator — Hoist Rope Selection & Rope Slings (FEM 1.001 / ISO 4308-1)';
const DESCRIPTION =
  'Hoist rope pull with reeving losses, minimum breaking force and safety factor Zp, minimum drum and pulley diameters per FEM 1.001 / ISO 4308-1; rope sling working load limit with EN 13414-1 mode factors.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: 'https://www.alucalculator.com/wire-rope/' },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: 'https://www.alucalculator.com/wire-rope/',
    type: 'website',
  },
};

export default function WireRopePage() {
  return (
    <div className="module-page-frame flex min-h-screen flex-col bg-[var(--bg-0)] text-[var(--ink)]">
      <WireRopeModule />
    </div>
  );
}
