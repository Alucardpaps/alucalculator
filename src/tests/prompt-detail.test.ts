import { describe, expect, it } from 'vitest';
import { readPrompt } from '@/engines/cad/promptDetail';
import { parseMachinePrompt } from '@/engines/cad/machine/machineProject';

const FACTORY = 'bir 100x100 kutu profilden fabrika tasarla. 50x50metre yüksekliği 15metre. aralara u ve ı profiller ekle. gerektiğinde civatalı bağlantılar ile güçlendir. eli belindeler ile de.';

describe('free-written factory request', () => {
  it('is read as a calculated steel building with every wish', () => {
    const m = parseMachinePrompt(FACTORY)!;
    expect(m.def.id).toBe('steel-building');
    expect(m.given).toMatchObject({ span: 50000, length: 50000, height: 15000, colBox: 100, secondary: 2, knee: 1 });
    expect(m.values.spans).toBe(2);
    expect(m.issues).toEqual([]);
    // interior column row in the middle, IPE purlins, UPN girts, knee braces
    const cols = new Set(m.parts.filter((p) => /^(Kolon|İç kolon)$/.test(p.name)).map((p) => Math.round(p.position.x)));
    expect([...cols].sort((a, b) => a - b)).toEqual([-25000, 0, 25000]);
    expect(m.bom.some((l) => l.name === 'Aşık' && l.size.startsWith('IPE'))).toBe(true);
    expect(m.bom.some((l) => l.name === 'Cephe kuşağı' && l.size.startsWith('UPN'))).toBe(true);
    expect(m.parts.some((p) => p.name.startsWith('Köşe payandası'))).toBe(true);
    expect(new Set(m.parts.map((p) => p.id)).size).toBe(m.parts.length);
    // the requested box column is checked and its rejection explained
    expect(m.calc.some((r) => r.tr.startsWith('İstenen kolon 100x100'))).toBe(true);
    expect(m.assumed.some((a) => /kutu kolon .*yetersiz/.test(a.tr))).toBe(true);
  });

  it('does not read option sizes as building sizes', () => {
    const m = parseMachinePrompt('120x120 kutu profil kolonlu çelik hangar 20x40 m, yükseklik 6 m')!;
    expect(m.given).toMatchObject({ span: 20000, length: 40000, height: 6000, colBox: 120 });
  });
});

describe('AeGiS prompt reading', () => {
  it('lists what was read and rewrites it so that it reads back the same', () => {
    const r = readPrompt(FACTORY)!;
    expect(r.kind).toBe('machine');
    expect(r.given.map((q) => q.tr).join(' | ')).toMatch(/50000 mm.*15000 mm/);
    const again = parseMachinePrompt(r.detailed.tr)!;
    const first = parseMachinePrompt(FACTORY)!;
    for (const k of ['span', 'length', 'height', 'spans', 'colBox', 'secondary', 'knee']) expect(again.values[k], k).toBe(first.values[k]);
  });

  it('reads a chassis request and leaves unknown text alone', () => {
    expect(readPrompt('2500x1000 araç şasisi 80x40x3 profil')?.kind).toBe('chassis');
    expect(readPrompt('bir vazo modelle')).toBeNull();
    const b = readPrompt('3 katlı apartman, her katta 4 daire, her daire 120 m2, 2 banyo, 1 asansör')!;
    expect(b.kind).toBe('building');
    expect(b.given.map((q) => q.tr)).toEqual(expect.arrayContaining(['Kat sayısı: 3', 'Daire / kat: 4', 'Daire alanı: 120 m²']));
  });
});
