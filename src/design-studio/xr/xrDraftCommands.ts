/**
 * One-tap drawing commands for the VR drafting table, reusing the desktop 2D CAD code:
 *  - auto-dimension: geometry/autoDimension.ts planAutoDimensions (ISO 129-1 plan) → reference DIMENSION /
 *    LEADER entities, exactly as the desktop DIMENSION_AUTO tool;
 *  - centre marks: geometry/centerLines.ts centerMark / arcCenterMarks on every circle and arc, drawn on the
 *    CENTER layer (as the desktop CM tool);
 *  - DXF export: cad/dxf/DxfGenerator.ts generateDXF of the whole document;
 *  - clear: the store's clearEntities (one undo step).
 * Each command is one undo step in the 2D CAD store. Loaded only with the drafting board.
 */

import { useCadStore } from '@/cad/store/cadStore';
import { createLeaderEntity, createLineEntity, type CadEntity, type DimensionGeometry, type Point } from '@/cad/kernel/types';
import { dimensionSystem } from '@/cad/kernel/DimensionSystem';
import { planAutoDimensions } from '@/cad/geometry/autoDimension';
import { arcCenterMarks, centerMark, featuresOf } from '@/cad/geometry/centerLines';
import { centreLayerIds } from '@/cad/commands/tools/AutoDimensionTool';
import { ensureCenterLayer } from '@/cad/commands/tools/CenterLineTool';
import { generateDXF } from '@/cad/dxf/DxfGenerator';
import { isEntityShown } from '@/cad/kernel/layers';

const ANNOTATION = new Set(['DIMENSION', 'LEADER', 'TEXT', 'SURFACE_FINISH', 'HATCH']);

function geometryPool(): CadEntity[] {
  return useCadStore.getState().entities.filter((e) => isEntityShown(e) && !ANNOTATION.has(e.geometry.type));
}

/** Adds the ISO 129-1 reference dimension set for the whole drawing. Returns how many were added. */
export function autoDimensionAll(): number {
  const st = useCadStore.getState();
  const specs = planAutoDimensions(geometryPool(), { referenceLayerIds: centreLayerIds() });
  if (!specs.length) return 0;
  const layer = st.activeLayerId;
  const created = specs.map((s) => {
    if (s.kind === 'leader') return createLeaderEntity(s.start, s.end, s.text, layer, '#ffcc00');
    const e = dimensionSystem.createLinearDimension(s.start as Point, s.end as Point, s.textPoint, layer);
    const g = e.geometry as DimensionGeometry;
    g.text = s.text;
    g.value = s.value;
    e.color = '#ffcc00';
    return e;
  });
  st.addEntities(created);
  return created.length;
}

/** Centre marks on every circle and arc (CENTER layer). Returns how many marks were drawn. */
export function centreMarksAll(): number {
  const skip = centreLayerIds();
  const f = featuresOf(geometryPool(), skip);
  const segs = [...f.circles.flatMap((c) => centerMark(c.c, c.r).segs), ...arcCenterMarks(f.arcs).segs];
  if (!segs.length) return 0;
  const layer = ensureCenterLayer();
  useCadStore.getState().addEntities(segs.map((s) => createLineEntity(s.a, s.b, layer, '#9aa3b0')));
  return f.circles.length + f.arcs.length;
}

/** Downloads the drawing as DXF (AutoCAD 2000 / AC1015, mm). Returns false for an empty drawing. */
export function exportDrawingDxf(fileName = 'alucad-vr-drawing.dxf'): boolean {
  const st = useCadStore.getState();
  if (!st.entities.length) return false;
  const text = generateDXF(st.entities, st.layers);
  const url = URL.createObjectURL(new Blob([text], { type: 'application/dxf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return true;
}

export function clearDrawing(): void {
  useCadStore.getState().clearEntities();
}
