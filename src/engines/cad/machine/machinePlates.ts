/**
 * Flat plates of a machine project for the laser cutter: contour, holes and a
 * label per part list line. Heuristic tier: a made part counts as a plate when
 * it is at most 40 mm thick and clearly wider than thick. No formulas.
 */

import type { DesignPart } from '@/design-studio/designStore';
import { ISO_METRIC_HOLES } from '@/design-studio/holeStandards';
import { sheetBlanksDxf, type P2, type SheetBlank } from '@/design-studio/weldments/chassis/sheetParts';
import type { MachineDesign } from './machineTypes';

const T_MAX = 40;

const rectangle = (w: number, l: number): P2[] => [{ x: -w / 2, y: -l / 2 }, { x: w / 2, y: -l / 2 }, { x: w / 2, y: l / 2 }, { x: -w / 2, y: l / 2 }];

export interface FlatPart { outline: P2[]; t: number; holes: (SheetBlank['holes'][number] & { tap?: string })[]; openings: P2[][] }

/** Largest face of a box or extruded plate with its holes; null for other solids. */
export function flatPart(p: DesignPart): FlatPart | null {
  const q = p.params as Record<string, number | undefined>;
  if (p.kind === 'box') {
    const [w, h, d] = [q.width ?? 0, q.height ?? 0, q.depth ?? 0];
    const t = Math.min(w, h, d);
    const [a, b] = t === h ? [w, d] : t === w ? [d, h] : [w, h];
    // Only what lies on this face: top for flat, right for X, front for Z plates
    const face = t === h ? 'top' : t === w ? 'right' : 'front';
    const here = (p.cuts ?? []).filter((k) => k.face === face);
    const holes = [
      ...(p.holes ?? []).filter((k) => (k.face ?? 'top') === face).map((k) => {
        const std = ISO_METRIC_HOLES.find((m) => m.size === k.size);
        return { x: k.x, y: k.y, d: k.diameter ?? (k.type === 'tap' ? std?.tapDrillDiameter : std?.clearanceMedium) ?? 0, tap: k.type === 'tap' ? k.size : undefined };
      }),
      ...here.filter((k) => k.type === 'circle').map((k) => ({ x: k.x, y: k.y, d: k.diameter ?? 0 })),
    ].filter((k) => k.d > 0);
    const openings = here.filter((k) => k.type === 'rect').map((k) => rectangle(k.width ?? 0, k.length ?? 0).map((q) => ({ x: q.x + k.x, y: q.y + k.y })));
    return { outline: rectangle(a, b), t, holes, openings };
  }
  if (p.kind === 'profile' && p.solidOp === 'extrude' && p.outer && !p.inner) {
    const [w, h, d] = [q.width ?? 0, q.height ?? 0, q.depth ?? q.extrudeDepth ?? q.length ?? 0];
    const box = p.outer.length === 4 && p.outer.every((k) => Math.abs(Math.abs(k.x) - w / 2) < 0.1 && Math.abs(Math.abs(k.y) - h / 2) < 0.1);
    // A flat bar extruded along its length is cut from sheet like any other plate
    if (box && d > Math.min(w, h)) return { outline: rectangle(Math.max(w, h), d), t: Math.min(w, h), holes: [], openings: [] };
  }
  if (p.kind === 'profile' && p.solidOp === 'extrude' && p.outer && !p.inner) return { outline: p.outer, t: q.depth ?? q.extrudeDepth ?? q.length ?? 0, holes: [], openings: [] };
  return null;
}

export function machinePlates(d: MachineDesign): SheetBlank[] {
  const byId = new Map(d.parts.map((p) => [p.id, p]));
  return d.bom.flatMap((line): SheetBlank[] => {
    const part = line.bought || !line.partId ? undefined : byId.get(line.partId);
    const f = part && flatPart(part);
    if (!f) return [];
    const xs = f.outline.map((p) => p.x);
    const ys = f.outline.map((p) => p.y);
    const [w, l] = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    if (f.t > T_MAX || f.t <= 0 || Math.min(w, l) < 1.5 * f.t) return [];
    return [{
      kind: 'plate', label: `${line.item} ${line.name}`, names: [line.name], material: line.material, tMm: f.t, widthMm: w, lengthMm: l,
      bends: 0, qty: line.qty, massKg: line.massKg ?? 0, outline: f.outline, bendLines: [], holes: f.holes, openings: f.openings, note: line.note, brakeTon: 0,
    }];
  });
}

export const machinePlatesDxf = (d: MachineDesign): string => sheetBlanksDxf(machinePlates(d));
