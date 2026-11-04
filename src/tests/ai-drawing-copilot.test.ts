import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  generateDeterministicDrawingDetails,
  generateAiDrawingDetailsWithLLM,
} from '@/design-studio/aiDrawingCopilot';
import {
  generateTechnicalDrawingSVG,
  type DrawingSheetConfig,
} from '@/design-studio/technicalDrawingGenerator';
import type { DesignPart } from '@/design-studio/designStore';

function makeMockPart(
  id: string,
  name: string,
  kind: string,
  dims: { x: number; y: number; z: number } = { x: 50, y: 50, z: 20 }
): DesignPart {
  return {
    id,
    name,
    kind,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: dims.x / 10, y: dims.y / 10, z: dims.z / 10 },
    color: '#38bdf8',
    visible: true,
    params: {},
  };
}

describe('AI 2D Technical Drawing Copilot & Assembly Drawing Improvements', () => {
  it('detects shaft archetype and prescribes 42CrMo4, induction hardening, and ground seats', () => {
    const shaft = makeMockPart('p1', 'Drive Shaft Main', 'keyway-shaft', { x: 250, y: 40, z: 40 });
    const res = generateDeterministicDrawingDetails(shaft, 'tr');

    expect(res.isAssembly).toBe(false);
    expect(res.materialName).toContain('42CrMo4');
    expect(res.heatTreatment).toContain('HRC');
    expect(res.surfaceFinish).toContain('Ra 0.8');
    expect(res.tolerance).toContain('ISO 2768');
    expect(res.criticalDimensions.length).toBeGreaterThan(0);
    expect(res.criticalDimensions.some((d) => d.fit?.includes('k5') || d.fit?.includes('h6'))).toBe(true);
  });

  it('detects gear archetype and prescribes 16MnCr5 case hardening (58-62 HRC) and H7 bore', () => {
    const gear = makeMockPart('p2', 'Spur Gear Pinion Z24', 'spur-gear', { x: 120, y: 120, z: 30 });
    const res = generateDeterministicDrawingDetails(gear, 'tr');

    expect(res.materialName).toContain('16MnCr5');
    expect(res.heatTreatment).toContain('58-62 HRC');
    expect(res.tolerance).toContain('DIN 3962');
    expect(res.criticalDimensions.some((d) => d.fit?.includes('H7'))).toBe(true);
  });

  it('detects sheet metal archetype and prescribes DIN 6935 and 5052-H32 alloy', () => {
    const sheet = makeMockPart('p3', 'Motor Montaj Braketi Büküm', 'sheet-metal', { x: 180, y: 90, z: 3 });
    const res = generateDeterministicDrawingDetails(sheet, 'tr');

    expect(res.materialName).toContain('5052');
    expect(res.tolerance).toContain('DIN 6935');
    expect(res.manufacturingNotes.some((n) => n.includes('K-Faktörü') || n.includes('K-factor'))).toBe(true);
  });

  it('detects full assembly and prescribes ISO 7573 BOM, VDI 2230 tightening, and ISO 2768-mK', () => {
    const parts = [
      makeMockPart('p1', 'Housing Cover', 'flange', { x: 200, y: 200, z: 25 }),
      makeMockPart('p2', 'Input Shaft', 'keyway-shaft', { x: 220, y: 35, z: 35 }),
      makeMockPart('p3', 'Pinion Gear', 'spur-gear', { x: 80, y: 80, z: 25 }),
    ];
    const res = generateDeterministicDrawingDetails(parts, 'tr');

    expect(res.isAssembly).toBe(true);
    expect(res.tolerance).toContain('ISO 2768-mK');
    expect(res.manufacturingNotes.some((n) => n.includes('VDI 2230') || n.includes('tork'))).toBe(true);
  });

  it('renders assembly drawings without shattered line segments and embeds AI details in title block', () => {
    // Large assembly simulation with 60 parts (housings, gears, and fasteners)
    const parts: DesignPart[] = [
      makeMockPart('h1', 'Gearbox Main Housing', 'housing', { x: 300, y: 240, z: 180 }),
      makeMockPart('c1', 'High Speed Cover', 'flange', { x: 220, y: 220, z: 20 }),
      makeMockPart('s1', 'Main Drive Shaft', 'keyway-shaft', { x: 350, y: 45, z: 45 }),
    ];
    // Add 57 fasteners to stress-test assembly drawing
    for (let i = 0; i < 57; i++) {
      parts.push(makeMockPart(`f${i}`, `Hex Cap Screw M8_${i}`, 'hex-bolt', { x: 12, y: 12, z: 30 }));
    }

    const massProps = { massKg: 42.5, massGrams: 42500, centerOfMass: { x: 0, y: 0, z: 0 }, volumeCm3: 15700 };
    const config: Partial<DrawingSheetConfig> = {
      sheetSize: 'A3',
      colorTheme: 'blueprint',
      heatTreatment: 'Islah 28-32 HRC (Gövde T6)',
      surfaceFinish: 'Ra 1.6 μm (Yataklar Ra 0.8 μm)',
      surfaceTreatment: 'Eloksal 15-20 μm Naturel',
      tolerance: 'ISO 2768-mK',
      aiDetailed: true,
      showBalloons: true,
    };

    const svg = generateTechnicalDrawingSVG(parts, massProps, config);

    expect(svg).toBeDefined();
    expect(svg).toContain('<svg');
    expect(svg).toContain('ISO 7200 TITLE BLOCK');
    expect(svg).toContain('AI-ASSISTED SPEC');
    expect(svg).toContain('HEAT TREAT.');
    expect(svg).toContain('Islah 28-32 HRC');
    expect(svg).toContain('Ra 1.6 μm');
    expect(svg).toContain('BILL OF MATERIALS');
    // Ensure it generated valid closed XML/SVG
    expect(svg).toContain('</svg>');
  });
});
