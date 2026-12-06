/** Handler path of the bolt-torque "Send to drawing" button: the real drawing store receives a frozen snapshot. */
import { describe, it, expect, vi } from 'vitest';
import { sendBoltToDrawing } from '@/lib/fastener/sendBoltToDrawing';
import { useDrawingDetailsStore, drawingSheetKey, sheetOverrides } from '@/design-studio/v2/drawingDetailsStore';
import { buildEngineMetadata } from '@/lib/calculations/engineTrace';
import { fastenerSheetNotes } from '@/lib/fastener/fastenerSheetNotes';

describe('send bolt calculation to drawing', () => {
  it('stores a frozen snapshot with metadata in the sheet overrides; drawing text reads only it', () => {
    const solver = vi.fn(() => ({ MA: 84.3, Fm_max: 37.8, SF: 1.62 }));
    const results = solver();
    const inputs = { size: 'M12', grade: '10.9', length: 50 };
    const metadata = buildEngineMetadata({ moduleName: 'bolt-torque', engineVersion: 't1', tier: 'Normative', standardReference: 'VDI 2230 Blatt 1:2015', methodologyCitation: 'VDI 2230 §5.4', assumptions: [], input: inputs, result: results });
    const key = drawingSheetKey('testproj', 'all');
    const now = new Date('2026-11-14T09:00:00Z');
    const fastener = { kind: 'bolt' as const, designation: 'M12×1.75 × 50 ISO 4014-10.9', threadMajor: 12, pitch: 1.75 };

    sendBoltToDrawing(useDrawingDetailsStore.getState(), key, fastener, { results, inputs, designation: fastener.designation, muThread: 0.14, muHead: 0.14, alphaA: 1.6, grade: '10.9', metadata, now });

    const ov = sheetOverrides(useDrawingDetailsStore.getState().byKey[key]);
    const calc = ov.fastener!.calc!;
    expect(Object.isFrozen(calc)).toBe(true);
    expect(calc.storedAt).toBe(now.toISOString());
    expect(calc.engine).toMatchObject({ tier: 'normative', calculationHash: metadata.calculationHash });
    expect(calc.engine!.source).toContain('Normative tier');
    expect(calc.inputs).toEqual(inputs);

    solver.mockImplementation(() => ({ MA: 999, Fm_max: 1, SF: 0.1 }));
    const text = fastenerSheetNotes(ov.fastener!, 'en', { x: 0, y: 0 }).map((n) => n.text).join('\n');
    expect(text).toContain('MA = 84.3 N·m');
    expect(text).not.toContain('999');
    expect(solver).toHaveBeenCalledTimes(1);

    // other sheets untouched, second send replaces
    expect(useDrawingDetailsStore.getState().byKey[drawingSheetKey('testproj', 'p1')]).toBeUndefined();
    sendBoltToDrawing(useDrawingDetailsStore.getState(), key, fastener, { results: { MA: 5, Fm_max: 2 }, inputs, designation: fastener.designation, muThread: 0.1, muHead: 0.1, metadata, now });
    expect(sheetOverrides(useDrawingDetailsStore.getState().byKey[key]).fastener!.calc!.torqueNm).toBe(5);
  });
});
