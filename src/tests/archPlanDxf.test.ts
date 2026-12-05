import { describe, it, expect } from 'vitest';
import { generateDXF } from '@/cad/dxf/DxfGenerator';
import { parseDXF } from '@/cad/dxf/DxfParser';
import { generateDrawingFromBrief } from '@/engines/cad/Aegis2DCadEngine';
import { parseBriefFromText } from '@/engines/cad/archPlan';

/** Group-code / value pairs well formed, sections balanced, ends with EOF. */
function dxfStructure(dxf: string) {
  const lines = dxf.split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  expect(lines.length % 2).toBe(0);
  let open = 0;
  for (let i = 0; i < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    expect(Number.isInteger(code), `line ${i + 1}: group code "${lines[i]}"`).toBe(true);
    const v = lines[i + 1];
    if ((code >= 10 && code <= 59) || (code >= 110 && code <= 149) || (code >= 210 && code <= 239)) expect(Number.isFinite(Number(v)), `line ${i + 2}: real "${v}" for code ${code}`).toBe(true);
    if (code === 0 && v === 'SECTION') open++;
    if (code === 0 && v === 'ENDSEC') open--;
    expect(open).toBeGreaterThanOrEqual(0);
  }
  expect(open).toBe(0);
  expect(lines[lines.length - 1]).toBe('EOF');
}

describe('architectural sheet set → DXF', () => {
  for (const [name, text] of [
    ['residential', '6 katlı apartman, bodrum, her katta 4 daire, 110 m2, 2 banyo, 2 balkon, asansör, 2 yangın merdiveni'],
    ['hospital', '4 katlı hastane, 12 poliklinik, 4 ameliyathane, 2 yatak asansörü'],
  ] as const) {
    it(`${name}: exports a well-formed DXF with every layer that re-imports`, () => {
      const d = generateDrawingFromBrief(parseBriefFromText(text), { idPrefix: name });
      const dxf = generateDXF(d.entities, d.layers);
      dxfStructure(dxf);
      for (const l of ['A-WALL-EXT', 'A-WALL-INT', 'S-WALL', 'S-COLS', 'S-GRID', 'A-SHFT', 'A-FURN', 'A-SAN', 'A-SECT-MCUT', 'A-ELEV-OTLN']) expect(dxf).toContain(`\r\n${l}\r\n`);
      expect(dxf.length).toBeLessThan(8e6);
      const back = parseDXF(dxf);
      expect(back.entities.length).toBeGreaterThan(d.entities.length * 0.8);
    });
  }
});
