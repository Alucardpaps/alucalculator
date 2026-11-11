/**
 * Assembly BOM with quantity roll-up by identical part (same kind, parameters, profile,
 * holes, cuts, material), with material, mass from the part mesh and drawing number.
 * Exports CSV (Excel-friendly) and a minimal XLSX workbook (zipped OOXML via fflate).
 */
import { strToU8, zipSync } from 'fflate';
import type { DesignPart } from '../../designStore';
import { partWorldGeometry } from './partMesh';
import { meshMoments, partDensity } from './massProps';

export interface BomRollupLine {
  itemNo: number;
  name: string;
  qty: number;
  material: string;
  /** mass of one piece, kg */
  unitMassKg: number;
  totalMassKg: number;
  drawingNumber: string;
  partIds: string[];
  key: string;
}

/** Drawing number stored on the part (`params.drawingNumber`); `overrides` is keyed by line key. */
export function drawingNumberOf(part: DesignPart): string {
  const p = part as unknown as { drawingNumber?: string; params?: Record<string, unknown> };
  return String(p.drawingNumber ?? p.params?.drawingNumber ?? '');
}

/** Identity of a part for the roll-up: everything that shapes the solid, not its pose or name. */
export function partIdentityKey(p: DesignPart): string {
  const s = p.scale || { x: 1, y: 1, z: 1 };
  const params = { ...(p.params || {}) };
  delete params.drawingNumber;
  return JSON.stringify([p.kind, params, p.outer || null, p.inner || null, p.holes || null, p.cuts || null, p.solidOp || null,
    p.materialId || null, Math.abs(s.x), Math.abs(s.y), Math.abs(s.z), p.modelUrl || null,
    p.customGeometry ? `g${(p.customGeometry as { uuid?: string }).uuid || ''}` : null]);
}

function meshMassKg(p: DesignPart): number {
  const g = partWorldGeometry(p);
  if (!g) return 0;
  const v = Math.abs(meshMoments(g).volume);
  return v * partDensity(p).density * 1e-6;
}

export function buildBomRollup(parts: DesignPart[], overrides: Record<string, string> = {}): { lines: BomRollupLine[]; totalMassKg: number; totalQty: number } {
  const groups = new Map<string, { sample: DesignPart; ids: string[]; unit: number }>();
  for (const p of parts) {
    if (p.visible === false) continue;
    const key = partIdentityKey(p);
    const g = groups.get(key);
    if (g) g.ids.push(p.id);
    else groups.set(key, { sample: p, ids: [p.id], unit: meshMassKg(p) });
  }
  const lines: BomRollupLine[] = [];
  let no = 1;
  for (const [key, g] of groups) {
    const qty = g.ids.length;
    lines.push({
      itemNo: no++, name: g.sample.name.replace(/<.*>$/, '').trim() || g.sample.name, qty,
      material: partDensity(g.sample).name,
      unitMassKg: round(g.unit, 4), totalMassKg: round(g.unit * qty, 4),
      drawingNumber: overrides[key] ?? drawingNumberOf(g.sample),
      partIds: g.ids, key,
    });
  }
  return {
    lines,
    totalMassKg: round(lines.reduce((a, l) => a + l.totalMassKg, 0), 4),
    totalQty: lines.reduce((a, l) => a + l.qty, 0),
  };
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

export interface BomColumnLabels { itemNo: string; name: string; qty: string; material: string; unitMass: string; totalMass: string; drawingNumber: string }
export const BOM_LABELS_EN: BomColumnLabels = { itemNo: 'Item', name: 'Part name', qty: 'Qty', material: 'Material', unitMass: 'Unit mass (kg)', totalMass: 'Total mass (kg)', drawingNumber: 'Drawing no.' };

const rowsOf = (lines: BomRollupLine[], L: BomColumnLabels): string[][] => [
  [L.itemNo, L.name, L.qty, L.material, L.unitMass, L.totalMass, L.drawingNumber],
  ...lines.map((l) => [String(l.itemNo), l.name, String(l.qty), l.material, String(l.unitMassKg), String(l.totalMassKg), l.drawingNumber]),
];

export function bomToCsv(lines: BomRollupLine[], labels: BomColumnLabels = BOM_LABELS_EN, sep = ';'): string {
  const esc = (v: string) => (/[";\r\n,]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return '﻿' + rowsOf(lines, labels).map((r) => r.map(esc).join(sep)).join('\r\n');
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colName = (i: number) => String.fromCharCode(65 + i);

/** Minimal single-sheet XLSX (numbers stay numeric, text as inline strings). */
export function bomToXlsx(lines: BomRollupLine[], labels: BomColumnLabels = BOM_LABELS_EN, sheetName = 'BOM'): Uint8Array {
  const numeric = new Set([0, 2, 4, 5]);
  const rows = rowsOf(lines, labels);
  const sheetRows = rows.map((r, ri) => {
    const cells = r.map((v, ci) => {
      const ref = `${colName(ci)}${ri + 1}`;
      return ri > 0 && numeric.has(ci) && v !== '' && !Number.isNaN(Number(v))
        ? `<c r="${ref}"><v>${Number(v)}</v></c>`
        : `<c r="${ref}" t="inlineStr"><is><t>${xml(v)}</t></is></c>`;
    });
    return `<row r="${ri + 1}">${cells.join('')}</row>`;
  });
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xml(sheetName.slice(0, 31))}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows.join('')}</sheetData></worksheet>`),
  };
  return zipSync(files);
}

