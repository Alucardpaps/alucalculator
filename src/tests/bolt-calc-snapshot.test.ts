/** The drawing text comes from the snapshot stored at send time, never from a solver call. */
import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createBoltCalcSnapshot, withBoltSnapshot } from '@/lib/fastener/boltCalcSnapshot';
import { fastenerSheetNotes } from '@/lib/fastener/fastenerSheetNotes';

const meta = { methodologyType: 'normative' as const, standardReference: 'VDI 2230 Blatt 1:2015', methodologyCitation: 'VDI 2230 Blatt 1:2015 §5.4', engineVersion: '1.0.0', calculationHash: 'abc123' };
const fastener = { kind: 'bolt' as const, designation: 'M12×1.75 × 50 ISO 4762-10.9', threadMajor: 12, pitch: 1.75 };
const sent = new Date('2026-11-14T08:30:00Z');

describe('bolt calculation snapshot at send time', () => {
  it('drawing text is the stored values even if the solver would now return something else', () => {
    // fake solver: the value the calculator had when the user pressed "send"
    const solver = vi.fn(() => ({ MA: 84.3, Fm_max: 37.8, SF: 1.62 }));
    const snap = createBoltCalcSnapshot({ results: solver(), inputs: { d: 12, grade: '10.9' }, designation: fastener.designation, muThread: 0.14, muHead: 0.14, metadata: meta, now: sent });
    expect(solver).toHaveBeenCalledTimes(1);

    // calculator state moves on: the solver would now answer differently
    solver.mockImplementation(() => ({ MA: 999, Fm_max: 1, SF: 0.1 }));

    const overrides = withBoltSnapshot({ notes: [] as any[] }, fastener, snap);
    const text = fastenerSheetNotes(overrides.fastener!, 'en', { x: 0, y: 0 }).map((n) => n.text).join('\n');
    expect(text).toContain('MA = 84.3 N·m');
    expect(text).toContain('FM,max = 37.8 kN');
    expect(text).toContain('S_F = 1.62');
    expect(text).not.toContain('999');
    expect(text).toContain('normative · VDI 2230 Blatt 1:2015 §5.4');
    expect(text).toContain('2026-11-14 08:30');
    // generating the drawing text did not call the solver again
    expect(solver).toHaveBeenCalledTimes(1);
  });

  it('snapshot is immutable and records inputs, tier/source and the caller-supplied time', () => {
    const results = { MA: 10, Fm_max: 5 };
    const snap = createBoltCalcSnapshot({ results, inputs: { d: 8 }, designation: 'M8', muThread: 0.12, muHead: 0.12, metadata: meta, now: sent });
    results.MA = 77; // later mutation of the live result object must not leak in
    expect(snap.torqueNm).toBe(10);
    expect(snap.inputs).toEqual({ d: 8 });
    expect(snap.engine).toMatchObject({ tier: 'normative', engineVersion: '1.0.0', calculationHash: 'abc123' });
    expect(snap.storedAt).toBe('2026-11-14T08:30:00.000Z');
    expect(Object.isFrozen(snap)).toBe(true);
    expect(() => { (snap as any).torqueNm = 1; }).toThrow();
    expect(() => { (snap.inputs as any).d = 1; }).toThrow();
  });

  it('a second send replaces the first snapshot', () => {
    const a = createBoltCalcSnapshot({ results: { MA: 1, Fm_max: 1 }, inputs: {}, designation: 'M8', muThread: 0.1, muHead: 0.1, metadata: meta, now: sent });
    const b = createBoltCalcSnapshot({ results: { MA: 2, Fm_max: 2 }, inputs: {}, designation: 'M8', muThread: 0.1, muHead: 0.1, metadata: meta, now: sent });
    const o = withBoltSnapshot(withBoltSnapshot({}, fastener, a), fastener, b);
    expect(o.fastener!.calc!.torqueNm).toBe(2);
  });

  it('drawing-side modules import no solver (static check)', () => {
    const root = path.resolve(__dirname, '..');
    for (const f of ['lib/fastener/fastenerSheetNotes.ts', 'lib/fastener/boltCalcSnapshot.ts', 'design-studio/technicalDrawingGenerator.ts']) {
      const src = fs.readFileSync(path.join(root, f), 'utf8');
      const imports = src.split(/\r?\n/).filter((l) => /^\s*import\b/.test(l)).join('\n');
      expect(imports, f).not.toMatch(/calculations\/|vdi2230|Vdi2230|boltTorque|sharedEngine/i);
    }
  });
});
