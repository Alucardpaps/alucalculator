/**
 * Audit regression (AUDIT_SOLVERS.md, batch 1) — roller chain length.
 *
 * Independent reference (quoted from memory): Shigley's Mechanical Engineering Design, 9th ed.,
 * eq. (17-35):  L/p = 2C/p + (N1 + N2)/2 + (N2 − N1)² / (4π²·C/p)
 * (same form in ISO 10823 / DIN 8195). In millimetres the last term is p²(N2 − N1)²/(4π²C).
 *
 * p = 15.875 mm (10B), N1 = 19, N2 = 57, C = 500 mm:
 *   2C/p = 62.992, (N1+N2)/2 = 38, (38)²/(4π²·31.496) = 1.1613 → L/p = 102.153 → L = 1621.7 mm.
 */
import { describe, expect, it } from 'vitest';
import chainDriveSchema from '@/calculators/schemas-v2/chain-drive';
import { createValidatedValue } from '@/types/engineering';

describe('Roller chain length (audit)', () => {
    it('10B, z 19/57, C = 500 mm → L = 1621.7 mm (Shigley eq. 17-35)', () => {
        const result = chainDriveSchema.calculationEngine({
            chainSize: createValidatedValue('10b', '-', 'user'),
            z1: createValidatedValue(19, '-', 'user'),
            z2: createValidatedValue(57, '-', 'user'),
            pitch: createValidatedValue(15.875, 'mm', 'user'),
            centerDist: createValidatedValue(500, 'mm', 'user'),
            rpm1: createValidatedValue(1450, 'RPM' as never, 'user'),
            power: createValidatedValue(5, 'kW', 'user'),
            serviceFactor: createValidatedValue(1.3, '-', 'user'),
        } as never);
        expect(result.outputs.chainLength.value as number).toBeCloseTo(1621.7, 0);
    });
});
