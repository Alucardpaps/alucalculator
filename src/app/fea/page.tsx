import { Metadata } from 'next';
import { FeaClient } from './FeaClient';

export const metadata: Metadata = {
  title: 'Solid FEA in the browser — linear static stress analysis of your parts',
  description:
    'Mesh a real part (studio model, STL or STEP) into Tet10 elements, fix faces, apply forces, pressure, gravity or bolt loads and solve linear-static stresses in your browser. Verified against NAFEMS LE10.',
  alternates: {
    canonical: 'https://www.alucalculator.com/fea/',
  },
  openGraph: {
    title: 'Solid FEA in the browser — linear static stress analysis of your parts',
    description:
      'Tet10 solid finite elements for studio, STL and STEP parts: supports, loads, von Mises, displacement and safety factor. Verified against NAFEMS LE10.',
    url: 'https://www.alucalculator.com/fea/',
    type: 'website',
  },
};

export default function FeaPage() {
  return <FeaClient />;
}
