/**
 * Diagram template registry and the single solve entry point.
 */

import type { DiagramDoc, DiagramSolution, DiagramTemplate, TemplateCategory } from './schema';
import { tx } from './schema';
import { pidTemplate } from './templates/pid';
import { hydraulicTemplate } from './templates/hydraulic';
import { singleLineTemplate } from './templates/electrical';
import { apartmentTemplate } from './templates/apartment';
import { servicesTemplate } from './templates/services';
import { hvacTemplate } from './templates/hvac';
import { powerTrainTemplate } from './templates/powerTrain';
import { faultTreeTemplate, fmeaTemplate } from './templates/reliability';
import { cpmTemplate } from './templates/project';
import { flowchartTemplate, mindMapTemplate, orgChartTemplate } from './templates/business';
import { emptySolution, finish } from './templates/common';

export const DIAGRAM_TEMPLATES: DiagramTemplate[] = [
  pidTemplate,
  hydraulicTemplate,
  singleLineTemplate,
  apartmentTemplate,
  servicesTemplate,
  hvacTemplate,
  powerTrainTemplate,
  faultTreeTemplate,
  fmeaTemplate,
  cpmTemplate,
  flowchartTemplate,
  orgChartTemplate,
  mindMapTemplate,
];

export const CATEGORY_LABEL: Record<TemplateCategory, { en: string; tr: string }> = {
  process: tx('Process & piping', 'Proses & boru'),
  'fluid-power': tx('Hydraulics & pneumatics', 'Hidrolik & pnömatik'),
  electrical: tx('Electrical', 'Elektrik'),
  hvac: tx('HVAC', 'HVAC'),
  mechanical: tx('Mechanical', 'Mekanik'),
  reliability: tx('Reliability & safety', 'Güvenilirlik & emniyet'),
  project: tx('Project', 'Proje'),
  business: tx('Business & general', 'İş & genel'),
};

/** Templates still waiting for a standard document from the user (shown as locked cards). */
export const PENDING_TEMPLATES = [
  { id: 'plumbing', title: tx('Plumbing (loading units → pipe size)', 'Tesisat (yük birimi → boru çapı)'), needs: tx('EN 806-3 loading-unit tables', 'EN 806-3 yük birimi tabloları') },
  { id: 'structural-load-path', title: tx('Structural load path', 'Taşıyıcı yük yolu'), needs: tx('EN 1990 partial / combination factors (national annex)', 'EN 1990 kısmi / kombinasyon katsayıları (ulusal ek)') },
];

export function getTemplate(id: string): DiagramTemplate | undefined {
  return DIAGRAM_TEMPLATES.find((t) => t.id === id);
}

export function solveDiagram(doc: DiagramDoc): DiagramSolution | null {
  const tpl = getTemplate(doc.templateId);
  if (!tpl) return null;
  try {
    return tpl.solve(doc);
  } catch (err) {
    const sol = emptySolution();
    sol.checks.push({ id: 'engine', ok: false, message: tx(`Engine error: ${(err as Error).message}`, `Motor hatası: ${(err as Error).message}`) });
    return finish(tpl, doc, sol, [], [`ERROR: ${(err as Error).message}`]);
  }
}
