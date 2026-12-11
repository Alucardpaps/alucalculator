/**
 * Deterministic 2D drafting generators (used without an AI connection, and for
 * chassis layouts also with one), plus validation of AI-made entities.
 *
 * Single parts come from the local part library (src/engines/cad/local), so the
 * 2D drawing and the 3D solid of one prompt always have the same sizes.
 */

import type { CadEntity, Point } from '@/cad/kernel/types';
import type { Generated2DCadDrawing } from './Aegis2DCadEngine';
import { buildChassis, parseChassisPrompt, type ChassisConfig, type ChassisDesign } from '@/design-studio/weldments/chassis/chassisTemplates';
import { sectionLabel } from '@/design-studio/weldments/chassis/frameKernel';
import { generateSolidFromPrompt, solidFromSource, solidToParts } from './AegisGenerativeEngine';
import type { DesignSource } from './designRevision';
import { buildMachine, getMachine, parseMachinePrompt } from './machine/machineProject';
import { drawMachineSheet } from './machine/machineDrawing';
import { drawPartCells, type PartCell } from './machine/machinePartDrawings';
import { cutBlank, type CutSpec } from '@/design-studio/weldments/chassis/sheetParts';
import type { MachineDesign } from './machine/machineTypes';
import { INK, nextEntityId, Sheet, threeViews } from './local/draftSheet';
import { drawAssembly, drawLocalPart } from './local/localDrawing';
import { readLocalPart } from './local/localParts';

const done = (name: string, s: Sheet, standards: string[], tr: string, en: string, features: string[]): Generated2DCadDrawing =>
  ({ name, entities: s.entities, standards, explanation: { tr, en }, features });

// ─── Chassis: first-angle three-view layout ─────────────────────────────────

export function drawChassis(d: ChassisDesign, cut?: CutSpec): Generated2DCadDrawing {
  const s = new Sheet();
  // The frame stays visible through a sheet panel
  // A sheet box shows its inner rib grid through the plates
  const box = d.template.id === 'sheet-box';
  const { gap, sideX, fs, Z } = threeViews(s, d.solids.map((q) => ({ points: q.corners, seeThrough: box || q.type === 'panel' })));

  const tx = sideX;
  let ty = -gap * 0.6;
  const line = (t: string, bold = false) => { s.text(tx, ty, t, fs, bold); ty -= fs * 1.9; };
  line(box ? `${d.template.tr} · ${d.params.length}x${d.params.width}x${d.params.height} mm` : `${d.template.tr} · ${sectionLabel(d.section)}`, true);
  line(`${d.massKg} kg · kaynak ${(d.weldLengthMm / 1000).toFixed(2)} m`);
  d.cutList.forEach((l, i) => line(`${i + 1}. ${l.qty}x ${l.section}  L=${l.lengthMm}${l.angles[1] ? `  ${l.angles[0]}°/${l.angles[1]}°` : ''}`));
  d.sheets.filter((b) => b.kind !== 'plate' && b.kind !== 'gusset').forEach((b) =>
    line(`${b.qty}x ${b.label}${b.bends ? `  açınım ${b.widthMm}x${b.lengthMm}, ${b.bends} büküm` : ''}`));
  d.plateList.forEach((l) => line(`${l.qty}x PL ${l.sizeMm}`));
  if (box && d.params.machining > 0) {
    const allow = d.params.machining * (d.params.machineBottom ? 2 : 1);
    line(`Kaynak yüksekliği ${d.params.height + allow} mm; kaynak ve gerilim gidermeden sonra işlenerek ${d.params.height} mm`, true);
  }
  if (d.sheets.length) line(cut?.process === 'plasma' ? `Sac kesim: plazma, kenar başına ${cut.allowanceMm} mm pay; parçalar kesimden sonra işlenerek ölçüye getirilir` : 'Sac kesim: lazer, ölçüsünde', true);

  // Part drawings: every bar of the cut list and every sheet part with its finished sizes
  const cells: PartCell[] = [];
  d.cutList.forEach((l, i) => {
    const part = d.parts.find((p) => l.names.includes(p.name) && p.kind === 'profile' && Math.abs(Number(p.params.length) - l.lengthMm) < l.lengthMm);
    cells.push({ title: `P${i + 1}  ${l.names.join(' / ')}`, sub: `${l.qty} adet, ${l.section}, L=${l.lengthMm}`, part });
  });
  d.sheets.forEach((b, i) => {
    const c = cutBlank(b, cut);
    const size = cut?.process === 'plasma' ? `Kesim ölçüsü ${c.widthMm}x${c.lengthMm} mm (DXF), resimdeki ölçüler işlenmiş ölçülerdir.` : '';
    cells.push({
      title: `S${i + 1}  ${b.names.join(' / ')}`, sub: `${b.qty} adet, t=${b.tMm}${b.bends ? `, ${b.bends} büküm` : ''}`,
      flat: { outline: b.outline, t: b.tMm, holes: b.holes, openings: b.openings ?? [] },
      note: [size, b.note].filter(Boolean).join(' '),
    });
  });
  const top = Math.min(-gap - Z, ty) - gap * 0.6 - fs * 4;
  drawPartCells(s, cells, 0, top, fs, sideX + Z, !d.sheets.length ? 'Profil boyları uzun uçtan uzun uca.' : cut?.process === 'plasma' ? 'Sac konturları kesim payıyla birlikte DXF dosyasındadır.' : 'Sac konturları 1:1 olarak DXF dosyasındadır.');

  return done(`${d.template.tr} 2B Montaj Resmi`, s, ['ISO 128', ...(d.cutList.length ? ['EN 10219'] : []), ...(d.sheets.some((b) => b.bends) ? ['DIN 6935'] : []), 'ISO 2553'],
    `Ön, üst ve sol yan görünüş (birinci açı), ana ölçüler ve kesim listesi. Toplam ${d.massKg} kg.`,
    `Front, plan and left side views (first angle), overall dimensions and cut list. Total ${d.massKg} kg.`,
    ['Üç görünüş', 'Kesim listesi', sectionLabel(d.section), `${d.massKg} kg`]);
}

export const drawChassisFromConfig = (cfg: ChassisConfig) => drawChassis(buildChassis(cfg), cfg.cut);

/** General arrangement of a calculated machine: views, part list, calculation sheet. */
export function drawMachine(d: MachineDesign): Generated2DCadDrawing {
  const s = new Sheet();
  drawMachineSheet(s, d);
  return {
    ...done(`${d.title.tr} Genel Görünüş`, s, [...new Set(['ISO 128', ...d.standards])],
      `${d.summary.tr} Üç görünüş, ${d.bom.length} kalemlik parça listesi ve ${d.calc.length} satırlık hesap özeti. Varsaydıklarım: ${d.assumed.map((a) => a.tr).join('; ') || 'yok'}. Hesaplanmadı: ${d.notChecked.tr}.`,
      `${d.summary.en} Three views, a part list of ${d.bom.length} items and ${d.calc.length} calculation rows. Assumed: ${d.assumed.map((a) => a.en).join('; ') || 'nothing'}. Not calculated: ${d.notChecked.en}.`,
      ['Genel görünüş', 'Parça listesi', 'Hesap özeti', `${d.massKg} kg`]),
    reviewIssues: d.issues.length ? d.issues.map((i) => i.tr) : undefined,
    machine: d,
    source: { type: 'machine', machine: d.def.id, given: d.given, log: d.log },
  };
}

/** Draws a design again from its source, after a revision or for a design made in 3D. */
export function drawingFromSource(src: DesignSource): Generated2DCadDrawing | null {
  if (src.type === 'machine') {
    const def = getMachine(src.machine);
    return def ? { ...drawMachine(buildMachine(def, src.given, src.log)), source: src } : null;
  }
  if (src.type === 'chassis') return { ...drawChassisFromConfig(src.config), source: src };
  if (src.type === 'part') return { ...generateLocal2D(src.prompt), source: src };
  if (src.space === '2d') return null;
  const solid = solidFromSource(src);
  const parts = solid ? solidToParts(solid) : [];
  if (!solid || solid.unrecognized || !parts.length) return null;
  const s = new Sheet();
  drawAssembly(s, solid.name, parts);
  return { ...done(`${solid.name} 2B Montaj Resmi`, s, ['ISO 128'], 'Ön, üst ve sol yan görünüş, ana ölçüler ve parça listesi.', 'Front, plan and left side views, overall dimensions and part list.', ['Üç görünüş', 'Parça listesi']), source: src };
}

export function generateLocal2D(prompt: string): Generated2DCadDrawing {
  const machine = parseMachinePrompt(prompt);
  if (machine) return drawMachine(machine);
  const chassis = parseChassisPrompt(prompt);
  if (chassis) return { ...drawChassisFromConfig(chassis), source: { type: 'chassis', config: chassis, log: [] } };
  // Robot cells and offices are ready-made assemblies; everything else is a library part
  const solid = generateSolidFromPrompt(prompt);
  const part = solid.unrecognized ? null : readLocalPart(prompt);
  const s = new Sheet();
  if (part && part.name.tr === solid.name) {
    drawLocalPart(s, part, /kesit(?!siz)|cross.?section/i.test(prompt));
    return {
      ...done(solid.name, s, [...new Set([...part.standards, 'ISO 128'])], solid.explanation.tr, solid.explanation.en, part.features),
      reviewIssues: solid.reviewIssues,
      source: { type: 'part', prompt, log: [] },
    };
  }
  if (solid.assemblyParts) {
    drawAssembly(s, solid.name, solid.assemblyParts);
    return done(`${solid.name} 2B Montaj Resmi`, s, ['ISO 128'],
      `Ön, üst ve sol yan görünüş, ana ölçüler ve ${solid.assemblyParts.length} parçalık liste. Hazır yerleşimdir; yazıdaki ölçülere göre değişmez.`,
      `Front, plan and left side views, overall dimensions and a list of ${solid.assemblyParts.length} parts. Ready-made layout; it does not follow sizes in the text.`,
      ['Üç görünüş', 'Parça listesi']);
  }
  return { ...done(solid.name, s, [], solid.explanation.tr, solid.explanation.en, []), unrecognized: true, reviewIssues: solid.reviewIssues };
}

// ─── AI entity validation ───────────────────────────────────────────────────

const pt = (p: any): Point | null => {
  const q = { x: Number(p?.x), y: Number(p?.y) };
  return p != null && Number.isFinite(q.x) && Number.isFinite(q.y) ? q : null;
};

/**
 * Keeps only drawable entities and repairs what can be derived: arc angles are
 * converted from degrees (prompt contract) to radians, dimension values are
 * measured from their points.
 */
export function sanitize2DEntities(raw: any[]): { entities: CadEntity[]; issues: string[] } {
  const entities: CadEntity[] = [];
  const issues: string[] = [];
  raw.forEach((e, i) => {
    const g = e?.geometry || e || {};
    const type = String(g.type || '').toUpperCase();
    let geometry: any = null;
    const a = pt(g.start);
    const b = pt(g.end);
    const c = pt(g.center);
    const r = Number(g.radius);
    if (type === 'LINE' && a && b && Math.hypot(a.x - b.x, a.y - b.y) > 1e-6) geometry = { type, start: a, end: b };
    else if (type === 'CIRCLE' && c && r > 0) geometry = { type, center: c, radius: r };
    else if (type === 'ARC' && c && r > 0 && Number.isFinite(Number(g.startAngle)) && Number.isFinite(Number(g.endAngle))) {
      const rad = Math.PI / 180;
      geometry = { type, center: c, radius: r, startAngle: Number(g.startAngle) * rad, endAngle: Number(g.endAngle) * rad };
    } else if (type === 'RECTANGLE' && c && Number(g.width) > 0 && Number(g.height) > 0) {
      geometry = { type, center: c, width: Number(g.width), height: Number(g.height) };
    } else if (type === 'POLYLINE' && Array.isArray(g.vertices)) {
      const v = g.vertices.map(pt).filter(Boolean);
      if (v.length >= 2 && v.length === g.vertices.length) geometry = { type, vertices: v, closed: Boolean(g.closed) };
    } else if (type === 'TEXT' && pt(g.position) && g.content) {
      geometry = {
        type, position: pt(g.position), content: String(g.content), fontSize: Number(g.fontSize) > 0 ? Number(g.fontSize) : 5,
        fontFamily: 'JetBrains Mono, monospace', rotation: Number(g.rotation) || 0, justification: 'left', bold: false, italic: false,
      };
    } else if (type === 'DIMENSION' && a && b) {
      const value = Number(Math.hypot(a.x - b.x, a.y - b.y).toFixed(2));
      if (value > 0) {
        const text = g.text != null ? String(g.text) : '';
        const shown = Number(text.match(/\d+(?:[.,]\d+)?/)?.[0].replace(',', '.') ?? g.value);
        const agrees = !Number.isFinite(shown) || Math.abs(shown - value) <= Math.max(0.5, value * 0.01);
        if (!agrees) issues.push(`Dimension ${i + 1} says ${shown} but its points are ${value} mm apart.`);
        const prefix = /^\s*[øØ]/.test(text) ? 'Ø' : '';
        geometry = {
          type, start: a, end: b, value, text: agrees && text ? text : `${prefix}${value}`,
          textPoint: pt(g.textPoint) || { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + 15 },
        };
      }
    }
    if (!geometry) {
      issues.push(`Entity ${i + 1} (${type || 'no type'}) has missing or invalid geometry.`);
      return;
    }
    const layer = String(e.layerId || (type === 'DIMENSION' ? 'DIMENSIONS' : '0'));
    entities.push({
      id: nextEntityId('ai-ent'),
      layerId: layer,
      color: String(e.color || (type === 'DIMENSION' ? INK.dim : layer === 'CENTER' ? INK.center : type === 'TEXT' ? INK.text : INK.main)),
      geometry,
      isVisible: true,
      isSelected: false,
    } as CadEntity);
  });
  const has = (t: string) => entities.some((e) => e.geometry.type === t);
  if (entities.length && !has('DIMENSION')) issues.push('The drawing has no dimensions.');
  return { entities, issues: issues.slice(0, 12) };
}
