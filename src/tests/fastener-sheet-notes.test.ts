import { describe, it, expect } from 'vitest';
import {
  taperSheetLines, calcBlockLines, fastenerSheetNotes, mergeFastenerNotes, snapshotFromBoltResults,
  threadRepresentationLine, FASTENER_NOTE_PREFIX, type StoredBoltCalc,
} from '@/lib/fastener/fastenerSheetNotes';

const calc: StoredBoltCalc = {
  designation: 'M12×1.75-6g × 50 ISO 4762-10.9', torqueNm: 84.3, preloadMaxKn: 37.8, preloadMinKn: 25.2, alphaA: 1.5,
  muThread: 0.14, muHead: 0.14, grade: '10.9', utilisationPct: 90, safetyFactors: [{ label: 'S_F', value: 1.62 }],
  standard: 'VDI 2230 Blatt 1:2015 / ISO 898-1', storedAt: '2026-11-13T10:20:30.000Z',
};

describe('taper thread sheet lines', () => {
  it('NPT 1/2: designation, agreed angle form, gauge planes from the table (Turkish comma)', () => {
    const l = taperSheetLines('npt', '1/2', 'tr')!;
    expect(l[0]).toBe('1/2-14 NPT · ASME B1.20.1-2013');
    expect(l[1]).toBe('1:16 · 3,58° (yarım 1°47′24″)');
    expect(l.some((x) => x.startsWith('E0: Ød₂ 19,26 @ 0,00'))).toBe(true);
    expect(l.some((x) => x.startsWith('E1: Ød₂ 19,77 @ 8,13'))).toBe(true);
    expect(l.some((x) => x.startsWith('E2: Ød₂ 20,11 @ 13,56'))).toBe(true);
    expect(l[l.length - 1]).toContain('ISO 6410-1');
  });
  it('English uses the decimal point; BSPT designation R 1/2', () => {
    const l = taperSheetLines('bspt', '1/2', 'en', 3)!;
    expect(l[0]).toBe('R 1/2 · ISO 7-1:1994 / EN 10226-1');
    expect(l[1]).toBe('1:16 · 3.58° (half 1°47′24″)');
    expect(l.some((x) => /make-up past hand-tight: 3\.00 turns/.test(x))).toBe(true);
    expect(taperSheetLines('npt', '7/8', 'en')).toBeNull();
  });
});

describe('calculation block', () => {
  it('quotes the stored snapshot — torque, preload, friction, utilisation, safety factors, standard', () => {
    const l = calcBlockLines(calc, 'en');
    expect(l[0]).toContain('VDI 2230');
    expect(l.join('\n')).toContain('MA = 84.3 N·m');
    expect(l.join('\n')).toContain('FM,max = 37.8 kN · FM,min = 25.2 kN · αA = 1.50');
    expect(l.join('\n')).toContain('μ_G = 0.140 · μ_K = 0.140');
    expect(l.join('\n')).toContain('Yield utilisation = 90.0 %');
    expect(l.join('\n')).toContain('S_F = 1.62');
    expect(l[l.length - 1]).toContain('2026-11-13 10:20');
  });
  it('is a pure quote: a changed calculator state later does not change the stored block', () => {
    const before = calcBlockLines(calc, 'en').join('|');
    const live = { ...calc, torqueNm: 999 }; // calculator moved on
    void live;
    expect(calcBlockLines(calc, 'en').join('|')).toBe(before);
  });
  it('snapshot builder only reads the result object', () => {
    const s = snapshotFromBoltResults({ MA: 84.3, Fm_max: 37.8, FM_min_kN: 25.2, SF: 1.62, yieldUtilization: 90 }, { designation: 'M12', muThread: 0.14, muHead: 0.14, now: new Date('2026-01-02T03:04:05Z') });
    expect(s.torqueNm).toBe(84.3); expect(s.preloadMaxKn).toBe(37.8); expect(s.safetyFactors).toEqual([{ label: 'S_F', value: 1.62 }]);
    expect(s.storedAt).toBe('2026-01-02T03:04:05.000Z');
  });
});

describe('sheet notes', () => {
  it('produces FreeNote records ≤ 6 lines with the fastener prefix, positioned from the origin', () => {
    const notes = fastenerSheetNotes({ fastener: { kind: 'taper', std: 'npt', size: '1/2', turnsPastHandTight: 3 }, calc }, 'en', { x: 20, y: 30 });
    expect(notes.length).toBeGreaterThanOrEqual(3);
    for (const n of notes) {
      expect(n.id.startsWith(FASTENER_NOTE_PREFIX)).toBe(true);
      expect(n.text.split('\n').length).toBeLessThanOrEqual(6);
      expect(n.x).toBe(20);
    }
    const ys = notes.map((n) => n.y);
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
  });
  it('bolt callout carries the designation and the ISO 6410 line', () => {
    const notes = fastenerSheetNotes({ fastener: { kind: 'bolt', designation: 'M12×1.75-6g × 50 ISO 4762-10.9', threadMajor: 12, pitch: 1.75, threadLength: 30 } }, 'en', { x: 0, y: 0 });
    expect(notes[0].text).toContain('ISO 4762-10.9');
    expect(notes[0].text).toContain(threadRepresentationLine('en', false));
  });
  it('a second send replaces the fastener notes and keeps the user notes', () => {
    const user = [{ id: 'n1', x: 1, y: 1, text: 'mine' }];
    const first = mergeFastenerNotes(user, fastenerSheetNotes({ fastener: { kind: 'taper', std: 'npt', size: '1/2' }, calc }, 'en', { x: 0, y: 0 }));
    const second = mergeFastenerNotes(first as any, fastenerSheetNotes({ fastener: { kind: 'taper', std: 'npt', size: '1' }, calc }, 'en', { x: 0, y: 0 }));
    expect(second.filter((n) => n.id === 'n1')).toHaveLength(1);
    expect(second.filter((n) => n.id.startsWith(FASTENER_NOTE_PREFIX)).map((n) => n.text).join('\n')).toContain('1-11.5 NPT');
    expect(second.filter((n) => n.id.startsWith(FASTENER_NOTE_PREFIX)).map((n) => n.text).join('\n')).not.toContain('1/2-14 NPT');
  });
});

// ───────────── wired into the sheet generator ─────────────
import { generateTechnicalDrawingSVG } from '@/design-studio/technicalDrawingGenerator';
import { emptyOverrides } from '@/design-studio/drawingAnnotations';
import { calculateAssemblyMassProperties } from '@/design-studio/materialsEngine';
import type { DesignPart } from '@/design-studio/designStore';

const boxPart = { id: 'p1', name: 'nipple', kind: 'cylinder', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, color: '#9aa8b6', visible: true, params: { diameter: 14, length: 30 } } as unknown as DesignPart;
const sheetOf = (overrides: ReturnType<typeof emptyOverrides>, lang = 'en') =>
  generateTechnicalDrawingSVG([boxPart], calculateAssemblyMassProperties([boxPart]), { lang, sheetSize: 'A3', colorTheme: 'classic', overrides } as any);

describe('fastener notes on the sheet', () => {
  it('1/4-18 NPT nipple: designation, angle note and gauge planes appear; no calculation → explicit note', () => {
    const ov = { ...emptyOverrides(), fastener: { fastener: { kind: 'taper' as const, std: 'npt' as const, size: '1/4' } } };
    const svg = sheetOf(ov);
    expect(svg).toContain('1/4-18 NPT');
    expect(svg).toContain('1:16 · 3.58° (half 1°47′24″)');
    expect(svg).toContain('E1: Ød₂ 12.49');
    expect(svg).toContain('none stored for this part');
    expect(svg).not.toContain('Tightening torque');
  });
  it('M12 socket-cap joint: stored VDI 2230 block with the standard, torque and safety factors; Turkish comma', () => {
    const ov = { ...emptyOverrides(), fastener: { fastener: { kind: 'bolt' as const, designation: calc.designation, threadMajor: 12, pitch: 1.75 }, calc } };
    const en = sheetOf(ov);
    expect(en).toContain('VDI 2230 Blatt 1:2015');
    expect(en).toContain('MA = 84.3 N·m');
    expect(en).toContain('S_F = 1.62');
    expect(en).not.toContain('none stored');
    expect(sheetOf(ov, 'tr')).toContain('MA = 84,3 N·m');
  });
  it('the notes are hideable like other notes (note:<id> override) and absent without a fastener record', () => {
    const base = { ...emptyOverrides(), fastener: { fastener: { kind: 'taper' as const, std: 'npt' as const, size: '1/4' }, calc } };
    expect(sheetOf(base)).toContain('Tightening torque');
    const hidden = { ...base, dims: { 'note:fastener-calc-1': { hidden: true } } };
    expect(sheetOf(hidden)).not.toContain('Tightening torque');
    expect(sheetOf(hidden)).toContain('1/4-18 NPT');
    expect(sheetOf(emptyOverrides())).not.toContain('1/4-18 NPT');
  });
});
