/**
 * Diagram Studio engine facade. The headless engine lives in src/engines/diagram/;
 * this module re-exports the entry points the UI, Flow and AeGiS use.
 */

export { DIAGRAM_TEMPLATES, PENDING_TEMPLATES, CATEGORY_LABEL, getTemplate, solveDiagram } from '@/engines/diagram/registry';
export { generateDiagramWithAI, parseDiagramJson, buildDiagramSystemPrompt } from '@/engines/diagram/ai';
export { diagramToCad } from '@/engines/diagram/toCadEntities';
export { autoLayout, edgeRoute, routeMidpoint, docBounds } from '@/engines/diagram/geometry';
export type * from '@/engines/diagram/schema';
export { apartmentSingleLine } from '@/engines/diagram/templates/apartment';
