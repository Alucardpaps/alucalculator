import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sensorReadout, hasSensorValue } from '@/lib/fieldSensors/readingDisplay';

const read = (f: string) => readFileSync(join(process.cwd(), 'src/components/os/mobile', f), 'utf8');

describe('field sensor readout: no number without a reading', () => {
    it('shows an em dash when there is no reading and no explicit simulation', () => {
        expect(hasSensorValue({ gotReading: false, simulated: false })).toBe(false);
        expect(sensorReadout(0, { gotReading: false, simulated: false }, 2)).toBe('—');
        expect(sensorReadout(0, { gotReading: false, simulated: false, error: true }, 1)).toBe('—');
    });
    it('formats real or explicitly simulated values', () => {
        expect(sensorReadout(3.14159, { gotReading: true, simulated: false }, 2)).toBe('3.14');
        expect(sensorReadout(25, { gotReading: false, simulated: true }, 1)).toBe('25.0');
    });
    it('a sensor error hides even a previous real value', () => {
        expect(sensorReadout(12, { gotReading: true, simulated: false, error: true }, 1)).toBe('—');
    });
    it('non-finite values are never shown', () => {
        expect(sensorReadout(Number.NaN, { gotReading: true, simulated: false }, 1)).toBe('—');
    });
});

describe('field modals use the guarded readout', () => {
    it('VibrationAnalyzerModal: velocity, frequency and ISO zone are guarded', () => {
        const src = read('VibrationAnalyzerModal.tsx');
        expect(src).not.toMatch(/\{velocityRMS\.toFixed\(2\)\}/);
        expect(src).not.toMatch(/\{vibrationFrequency\.toFixed\(0\)\}/);
        expect(src).toMatch(/sensorReadout\(velocityRMS/);
    });
    it('ClinometerModal: pitch and computed height are guarded', () => {
        const src = read('ClinometerModal.tsx');
        expect(src).not.toMatch(/\{computedHeight\.toFixed\(2\)\}/);
        expect(src).toMatch(/sensorReadout\(computedHeight/);
        expect(src).toMatch(/sensorReadout\(activePitch/);
    });
    it('BubbleLevelModal: tilt and level state need a reading', () => {
        const src = read('BubbleLevelModal.tsx');
        expect(src).toContain("setGotReading(true)");
        expect(src).toMatch(/const level = showValues &&/);
        expect(src).not.toContain("{currentX > 0 ? `+${currentX}` : currentX}");
    });
    it('no modal starts a simulation from a catch block (silent fallback)', () => {
        for (const f of ['SoundMeterModal.tsx', 'GPSSurveyorModal.tsx', 'VibrationAnalyzerModal.tsx', 'ClinometerModal.tsx', 'BubbleLevelModal.tsx']) {
            const src = read(f);
            const catches = src.match(/catch\s*\([^)]*\)\s*\{[^}]*\}/g) ?? [];
            for (const c of catches) expect(c, f).not.toMatch(/setIsSimulated\(true\)|startSimulat/);
        }
    });
});
