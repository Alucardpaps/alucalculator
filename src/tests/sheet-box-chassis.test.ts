import { describe, expect, it } from 'vitest';
import { parseDXF } from '@/cad/dxf/DxfParser';
import { buildChassis, CHASSIS_TEMPLATES } from '@/design-studio/weldments/chassis/chassisTemplates';
import { rolledSection, sectionLabel, sectionProps } from '@/design-studio/weldments/chassis/frameKernel';
import { cutBlank, offsetLoop, sheetBlanksDxf } from '@/design-studio/weldments/chassis/sheetParts';
import { drawChassisFromConfig } from '@/engines/cad/Aegis2DLocalGenerators';
import { findOverlaps } from '@/design-studio/weldments/chassis/frameKernel';

const box = (params: Record<string, number> = {}) => buildChassis({ templateId: 'sheet-box', params });

describe('sheet box base', () => {
  it('is made of plates only, with an interlocking rib grid', () => {
    const d = box({ length: 1200, width: 800, height: 300, crossRibs: 3, longRibs: 1 });
    const names = d.sheets.map((b) => b.names[0]);
    for (const n of ['Üst sac', 'Alt sac', 'Yan duvar', 'Alın duvarı', 'Boyuna feder', 'Çapraz feder']) expect(names).toContain(n);
    expect(d.cutList).toEqual([]);
    expect(d.sheets.find((b) => b.names[0] === 'Çapraz feder')!.qty).toBe(3);
    // Long ribs carry one slot per cross rib: 4 points each, plus 8 for the four snipes
    const long = d.sheets.find((b) => b.names[0] === 'Boyuna feder')!;
    expect(long.outline.length).toBe(8 + 3 * 4);
    expect(long.holes.length).toBe(4);
    expect(d.issues).toEqual([]);
    expect(d.check?.ok).toBe(true);
  });

  it('adds the machining allowance to the faces machined after welding', () => {
    const d = box({ height: 300, topT: 25, bottomT: 15, machining: 5, machineBottom: 1 });
    expect(d.size[1]).toBe(310);
    expect(d.sheets.find((b) => b.names[0] === 'Üst sac')!.tMm).toBe(30);
    expect(d.sheets.find((b) => b.names[0] === 'Alt sac')!.tMm).toBe(20);
    expect(d.sheets.find((b) => b.names[0] === 'Üst sac')!.note).toContain('5 mm işlenir');
  });

  it('parts touch but do not run through each other', () => {
    const d = box({ crossRibs: 4, longRibs: 2 });
    // The rib grid is only checked by its boxes, which cross at the slots
    const outer = d.solids.filter((q) => !/feder|rib/i.test(d.parts.find((p) => p.id === q.id)?.name ?? ''));
    expect(findOverlaps(outer)).toEqual([]);
  });

  it('gives a production drawing with part cells and the welded height', () => {
    const r = drawChassisFromConfig({ templateId: 'sheet-box', params: { machining: 5 }, cut: { process: 'plasma', allowanceMm: 3 } });
    const texts = r.entities.filter((e) => e.geometry.type === 'TEXT').map((e) => (e.geometry as { content: string }).content).join('|');
    expect(texts).toContain('PARÇA RESİMLERİ');
    expect(texts).toContain('Kaynak yüksekliği 305 mm');
    expect(texts).toContain('plazma');
  });
});

describe('cutting allowance', () => {
  it('grows outlines, shrinks openings and holes, marks small holes', () => {
    const sq = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }];
    expect(offsetLoop(sq, 3)).toEqual([{ x: -3, y: -3 }, { x: 103, y: -3 }, { x: 103, y: 53 }, { x: -3, y: 53 }]);
    expect(offsetLoop([...sq].reverse(), 3)[0]).toEqual({ x: -3, y: 53 });
    const b = { kind: 'plate' as const, label: 'x', names: ['x'], tMm: 10, widthMm: 100, lengthMm: 50, bends: 0, qty: 1, massKg: 1, outline: sq, bendLines: [], brakeTon: 0,
      holes: [{ x: 20, y: 25, d: 40 }, { x: 80, y: 25, d: 14 }], openings: [[{ x: 40, y: 10 }, { x: 60, y: 10 }, { x: 60, y: 40 }, { x: 40, y: 40 }]] };
    const c = cutBlank(b, { process: 'plasma', allowanceMm: 3 });
    expect(c.widthMm).toBe(106);
    expect(c.holes).toEqual([{ x: 20, y: 25, d: 34 }]);
    expect(c.marked).toEqual([{ x: 80, y: 25 }]);
    expect(c.openings![0][0]).toEqual({ x: 43, y: 13 });
    expect(cutBlank(b, { process: 'laser', allowanceMm: 3 }).outline).toBe(sq);
    const raw = sheetBlanksDxf([b], 'S235', { process: 'plasma', allowanceMm: 3 });
    expect(raw).toMatch(/\r?\n8\r?\nMARK\r?\n/);
    expect(parseDXF(raw).entities.length).toBeGreaterThan(3);
  });
});

describe('rolled sections', () => {
  it('picks catalogue sizes at least as stiff as the tube', () => {
    const tube = { h: 100, b: 50, t: 4 };
    for (const f of ['upn', 'ipe'] as const) {
      const r = rolledSection(f, tube);
      expect(sectionProps(r).IyMm4).toBeGreaterThanOrEqual(sectionProps(tube).IyMm4 * 0.98);
      expect(rolledSection(f, r)).toEqual(r);
    }
    expect(sectionLabel(rolledSection('upn', tube))).toMatch(/^UPN \d+$/);
    expect(sectionLabel(rolledSection('angle', { h: 50, b: 50, t: 5 }))).toBe('L 50x50x5');
  });

  it('builds ladder, table and skid frames from UPN, IPE and angles', () => {
    for (const form of ['upn', 'ipe', 'angle'] as const) {
      for (const templateId of ['ladder-chassis', 'machine-table', 'equipment-skid'] as const) {
        const d = buildChassis({ templateId, form });
        expect(d.issues, `${templateId} ${form}`).toEqual([]);
        expect(d.cutList.length, `${templateId} ${form}`).toBeGreaterThan(0);
        expect(d.cutList.every((l) => l.section !== ''), `${templateId} ${form}`).toBe(true);
      }
    }
    expect(buildChassis({ templateId: 'ladder-chassis', form: 'upn' }).cutList[0].section).toMatch(/^UPN/);
  });
});

describe('prompt', () => {
  it('reads a sheet box, rolled sections and plasma cutting', async () => {
    const { parseChassisPrompt } = await import('@/design-studio/weldments/chassis/chassisTemplates');
    const c = parseChassisPrompt('1600x900x350 sac kutu kaide, 4 çapraz feder, 2 boyuna feder, plazma kesim, 5 mm işleme payı')!;
    expect(c.templateId).toBe('sheet-box');
    expect(c.params).toMatchObject({ length: 1600, width: 900, height: 350, crossRibs: 4, longRibs: 2, machining: 5 });
    expect(c.cut).toEqual({ process: 'plasma', allowanceMm: 3 });
    expect(parseChassisPrompt('UPN profil şase 3 m')!.form).toBe('upn');
    expect(parseChassisPrompt('IPE makine sehpası')!.form).toBe('ipe');
    expect(parseChassisPrompt('köşebent şase')!.form).toBe('angle');
    expect(parseChassisPrompt('bükümlü U profil şase')!.form).toBe('channel');
    const rack = parseChassisPrompt('UPN profil raf çerçeve, kenarı bükümlü 3 mm sac raflı, 3 katlı')!;
    expect([rack.templateId, rack.form, rack.deck?.type, rack.params.levels]).toEqual(['storage-rack', 'upn', 'tray', 3]);
  });
});

describe('every template with every section form', () => {
  it('has no parts running through each other and nothing loose', () => {
    const forms = ['tube', 'channel', 'box', 'upn', 'ipe', 'angle'] as const;
    for (const t of CHASSIS_TEMPLATES) for (const size of ['min', 'max'] as const) for (const form of forms) for (const deck of [null, { type: 'tray' as const, t: 3 }]) {
      if (t.id === 'sheet-box' && (form !== 'tube' || deck)) continue;
      if (deck && !t.deck) continue;
      const params = Object.fromEntries(t.params.map((p) => [p.key, p[size]]));
      const d = buildChassis({ templateId: t.id, params, form, deck });
      const tag = `${t.id} ${size} ${form} ${deck?.type ?? ''}`;
      expect(d.issues, tag).toEqual([]);
      expect(findOverlaps(d.solids), tag).toEqual([]);
    }
  }, 120000);
});
