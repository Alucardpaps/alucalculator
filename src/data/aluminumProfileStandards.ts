/**
 * AluCalculator V2 — Aluminum Profile Standards Database
 * EN 755, ASTM B221, JIS H4100 - ALL VALUES IN SI UNITS
 */

import {
    sharpBoxProperties, sharpChannelProperties, sharpAngleProperties, sharpIProperties, tubeProperties,
} from '@/lib/structural/rolledSectionProperties';

// ============================================
// ALUMINUM ALLOY GRADES
// ============================================

export interface AluminumAlloy {
    grade: string;
    standard: string;
    tensileStrength: number; // MPa
    yieldStrength: number; // MPa (Rp0.2)
    elongation: number; // %
    density: number; // g/cm³
    modulus: number; // GPa (E)
    thermalExpansion: number; // 10⁻⁶/K
    thermalConductivity: number; // W/(m·K)
    temper: string;
    applications: string;
}

export const ALUMINUM_ALLOYS: AluminumAlloy[] = [
    // 1xxx Series - Pure Aluminum
    { grade: '1050', standard: 'EN 573', tensileStrength: 65, yieldStrength: 20, elongation: 40, density: 2.71, modulus: 69, thermalExpansion: 23.5, thermalConductivity: 229, temper: 'O', applications: 'Electrical, chemical' },
    { grade: '1100', standard: 'ASTM B221', tensileStrength: 90, yieldStrength: 35, elongation: 35, density: 2.71, modulus: 69, thermalExpansion: 23.6, thermalConductivity: 222, temper: 'H14', applications: 'Heat exchangers' },

    // 2xxx Series - Copper Alloys
    { grade: '2024', standard: 'EN 573', tensileStrength: 470, yieldStrength: 325, elongation: 20, density: 2.78, modulus: 73, thermalExpansion: 23.2, thermalConductivity: 121, temper: 'T4', applications: 'Aerospace, structures' },

    // 5xxx Series - Magnesium Alloys
    { grade: '5052', standard: 'EN 573', tensileStrength: 215, yieldStrength: 165, elongation: 12, density: 2.68, modulus: 70, thermalExpansion: 23.8, thermalConductivity: 138, temper: 'H32', applications: 'Marine, pressure vessels' },
    { grade: '5083', standard: 'EN 573', tensileStrength: 290, yieldStrength: 145, elongation: 16, density: 2.66, modulus: 71, thermalExpansion: 23.4, thermalConductivity: 117, temper: 'O', applications: 'Marine, cryogenic' },
    { grade: '5754', standard: 'EN 573', tensileStrength: 215, yieldStrength: 80, elongation: 25, density: 2.67, modulus: 70, thermalExpansion: 23.9, thermalConductivity: 147, temper: 'O', applications: 'Automotive, welded' },

    // 6xxx Series - Magnesium-Silicon (Most Common for Extrusion)
    { grade: '6060', standard: 'EN 573', tensileStrength: 190, yieldStrength: 150, elongation: 8, density: 2.70, modulus: 69, thermalExpansion: 23.4, thermalConductivity: 200, temper: 'T6', applications: 'Architectural, frames' },
    { grade: '6061', standard: 'EN 573', tensileStrength: 310, yieldStrength: 275, elongation: 12, density: 2.70, modulus: 69, thermalExpansion: 23.6, thermalConductivity: 167, temper: 'T6', applications: 'Structural, aerospace' },
    { grade: '6063', standard: 'EN 573', tensileStrength: 205, yieldStrength: 170, elongation: 9, density: 2.70, modulus: 69, thermalExpansion: 23.4, thermalConductivity: 200, temper: 'T5', applications: 'Extrusions, window frames' },
    { grade: '6082', standard: 'EN 573', tensileStrength: 340, yieldStrength: 310, elongation: 10, density: 2.71, modulus: 70, thermalExpansion: 23.1, thermalConductivity: 170, temper: 'T6', applications: 'Structural, bridges' },

    // 7xxx Series - Zinc Alloys
    { grade: '7020', standard: 'EN 573', tensileStrength: 350, yieldStrength: 280, elongation: 10, density: 2.78, modulus: 70, thermalExpansion: 23.0, thermalConductivity: 142, temper: 'T6', applications: 'Structural, weldable' },
    { grade: '7075', standard: 'EN 573', tensileStrength: 570, yieldStrength: 505, elongation: 11, density: 2.81, modulus: 72, thermalExpansion: 23.6, thermalConductivity: 130, temper: 'T6', applications: 'Aerospace, high-stress' },
];

// ============================================
// STRUCTURAL ALUMINUM PROFILES (EN 1999)
// ============================================

export interface AluminumProfile {
    name: string;
    type: 'I' | 'H' | 'U' | 'L' | 'T' | 'Box' | 'Tube';
    h: number; // Height (mm)
    b: number; // Width (mm)
    t: number; // Thickness (mm)
    t2?: number; // Flange/Web thickness if different
    A: number; // Area (mm²)
    Iy: number; // Moment of inertia Y (mm⁴ × 10³)
    Iz: number; // Moment of inertia Z (mm⁴ × 10³)
    mass: number; // kg/m (based on 2.70 g/cm³)
}

/**
 * Nominal geometric sections (sharp corners, no fillets). These sizes are a generic
 * size range, NOT a standard series: EN 755-9 only sets shape tolerances for extruded
 * profiles, it does not define sizes. A, I and mass are therefore COMPUTED here from
 * h, b, t (Heuristic tier — nominal geometry, density 2.70 g/cm³). Before 2026-12 they
 * were hand-typed and wrong by up to 2× (e.g. Box 40×40×3 Iy 49.2 instead of 102 ×10³ mm⁴).
 */
function aluSection(name: string, type: AluminumProfile['type'], h: number, b: number, t: number): AluminumProfile {
    const g = type === 'Box' ? sharpBoxProperties(h, b, t)
        : type === 'Tube' ? tubeProperties(h, t)
        : type === 'U' ? sharpChannelProperties(h, b, t)
        : type === 'L' ? sharpAngleProperties(h, b, t)
        : sharpIProperties(h, b, t);
    const r1 = (x: number) => Math.round(x * 10) / 10;
    return {
        name, type, h, b, t,
        A: Math.round(g.A),
        Iy: r1(g.Iy / 1000),
        Iz: r1(g.Iz / 1000),
        mass: Math.round(g.A * 2.70e-3 * 100) / 100,
    };
}

export const ALU_I_PROFILES: AluminumProfile[] = [
    aluSection('I 25×15', 'I', 25, 15, 2),
    aluSection('I 30×20', 'I', 30, 20, 2.5),
    aluSection('I 40×25', 'I', 40, 25, 3),
    aluSection('I 50×30', 'I', 50, 30, 3),
    aluSection('I 60×40', 'I', 60, 40, 4),
    aluSection('I 80×50', 'I', 80, 50, 5),
    aluSection('I 100×60', 'I', 100, 60, 6),
];

export const ALU_U_PROFILES: AluminumProfile[] = [
    aluSection('U 20×15', 'U', 20, 15, 2),
    aluSection('U 25×20', 'U', 25, 20, 2.5),
    aluSection('U 30×25', 'U', 30, 25, 3),
    aluSection('U 40×30', 'U', 40, 30, 3),
    aluSection('U 50×40', 'U', 50, 40, 4),
    aluSection('U 60×50', 'U', 60, 50, 5),
    aluSection('U 80×60', 'U', 80, 60, 6),
];

export const ALU_L_ANGLES: AluminumProfile[] = [
    aluSection('L 15×15×2', 'L', 15, 15, 2),
    aluSection('L 20×20×2', 'L', 20, 20, 2),
    aluSection('L 25×25×3', 'L', 25, 25, 3),
    aluSection('L 30×30×3', 'L', 30, 30, 3),
    aluSection('L 40×40×4', 'L', 40, 40, 4),
    aluSection('L 50×50×5', 'L', 50, 50, 5),
    aluSection('L 60×60×6', 'L', 60, 60, 6),
    aluSection('L 80×80×8', 'L', 80, 80, 8),
];

export const ALU_BOX_PROFILES: AluminumProfile[] = [
    aluSection('Box 20×20×2', 'Box', 20, 20, 2),
    aluSection('Box 25×25×2', 'Box', 25, 25, 2),
    aluSection('Box 30×30×2', 'Box', 30, 30, 2),
    aluSection('Box 40×40×3', 'Box', 40, 40, 3),
    aluSection('Box 50×50×3', 'Box', 50, 50, 3),
    aluSection('Box 60×60×4', 'Box', 60, 60, 4),
    aluSection('Box 80×80×5', 'Box', 80, 80, 5),
    aluSection('Box 100×100×6', 'Box', 100, 100, 6),
];

export const ALU_TUBES: AluminumProfile[] = [
    aluSection('Tube Ø20×2', 'Tube', 20, 20, 2),
    aluSection('Tube Ø25×2', 'Tube', 25, 25, 2),
    aluSection('Tube Ø30×3', 'Tube', 30, 30, 3),
    aluSection('Tube Ø40×3', 'Tube', 40, 40, 3),
    aluSection('Tube Ø50×4', 'Tube', 50, 50, 4),
    aluSection('Tube Ø60×5', 'Tube', 60, 60, 5),
    aluSection('Tube Ø80×6', 'Tube', 80, 80, 6),
];

// ============================================
// UTILITY FUNCTIONS
// ============================================

export function getAlloyByGrade(grade: string): AluminumAlloy | undefined {
    return ALUMINUM_ALLOYS.find(a => a.grade === grade);
}

export function findAluProfile(name: string): AluminumProfile | undefined {
    const all = [...ALU_I_PROFILES, ...ALU_U_PROFILES, ...ALU_L_ANGLES, ...ALU_BOX_PROFILES, ...ALU_TUBES];
    return all.find(p => p.name === name);
}

export function calculateAluWeight(profile: AluminumProfile, lengthMm: number): number {
    return (profile.mass * lengthMm) / 1000;
}

export function calculateProfileArea(type: string, h: number, b: number, t: number): number {
    switch (type) {
        case 'Box': return 2 * t * (h + b - 2 * t);
        case 'Tube': return Math.PI * ((h / 2) ** 2 - ((h / 2) - t) ** 2);
        case 'L': return t * (h + b - t);
        case 'I': case 'H': return sharpIProperties(h, b, t).A;
        case 'U': return sharpChannelProperties(h, b, t).A;
        default: return NaN; // no geometry model for this type — do not guess
    }
}
