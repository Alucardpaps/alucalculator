import { Metadata } from 'next';
import { DiagramStudioClient } from './DiagramStudioClient';

export const metadata: Metadata = {
  title: 'Engineering Diagram Studio — P&ID, Hydraulic, Single-Line, HVAC, Fault Tree',
  description:
    'Mühendislik diyagramları hesap yapar: P&ID boru kaybı ve pompa (Darcy–Weisbach, Colebrook), ISO 1219 hidrolik devre, IEC 60364 tek hat şeması gerilim düşümü ve IEC 60909 kısa devre, HVAC kanal, hata ağacı (IEC 61025), FMEA, CPM. AeGiS ile anlat → diyagram.',
  alternates: {
    canonical: 'https://www.alucalculator.com/diagram-studio/',
  },
  openGraph: {
    title: 'Engineering Diagram Studio',
    description: 'Diagrams that calculate: P&ID, hydraulics, single-line, HVAC, fault trees, CPM — with AeGiS.',
    url: 'https://www.alucalculator.com/diagram-studio/',
    type: 'website',
  },
};

export default function DiagramStudioPage() {
  return <DiagramStudioClient />;
}
