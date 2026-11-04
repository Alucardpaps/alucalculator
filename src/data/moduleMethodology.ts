export interface WorkedExampleInput {
  label: string;
  value: string;
  unit: string;
}

export interface WorkedExampleRelation {
  name: string;
  formula: string;
  clause: string;
}

export interface WorkedExampleIntermediate {
  label: string;
  value: string;
  unit: string;
  note?: string;
}

export interface WorkedExampleResult {
  label: string;
  value: string;
  limit: string;
  status: 'PASS' | 'FAIL';
  margin?: string;
}

export interface WorkedExampleBlock {
  title: string;
  standard: string;
  summary: string;
  inputs: WorkedExampleInput[];
  relations: WorkedExampleRelation[];
  intermediates: WorkedExampleIntermediate[];
  result: WorkedExampleResult;
}

export interface ModuleMethod {
  formula: string;
  formulaNote: string;
  standards: string[];
  assumptions: string[];
  academyHref?: string;
  academyLabel?: string;
  workedExample?: {
    title: string;
    result: string;
    block?: WorkedExampleBlock;
  };
}

const CARDS: Record<string, ModuleMethod> = {
  'cylinders': {
    formula: 'F_{push} = p \\cdot \\frac{\\pi D^2}{4} \\cdot \\eta, \\quad F_{k} = \\frac{\\pi^2 E I}{(\\nu \\cdot L_{ext})^2}',
    formulaNote: 'ISO 6020-2 / DIN 2413 cylinder sizing and Euler / Rankine-Tetmajer rod buckling analysis. Thick-walled cylinder hoop stress evaluated via Lame formulation.',
    standards: ['ISO 6020-2', 'ISO 3320', 'DIN 2413', 'ISO 3601-1..5', 'ISO 7425'],
    assumptions: [
      'Thick cylinder internal pressure sizing per DIN 2413 with minimum yield safety factor 1.5',
      'Euler critical buckling load calculation for extended stroke length under specified end fixity (nu)',
      'Sealing grooves and extrusion gaps sized per Kastaş hydraulic catalog and ISO 3601 standards',
    ],
  },
  'bolt-torque': {
    formula: 'M_A = F_M \\left( 0.16 \\cdot P + 0.58 \\cdot \\mu_G \\cdot d_2 + \\mu_K \\cdot \\frac{D_{Km}}{2} \\right), \\quad D_{Km} = \\frac{d_w + d_h}{2}',
    formulaNote: 'VDI 2230-1:2015 Eq. (R13/1). FM = target assembly preload, P = pitch, d2 = pitch diameter, μG / μK = thread / bearing-face friction, DKm = effective bearing diameter from the head bearing face dw and the clearance hole dh (ISO 273).',
    standards: ['VDI 2230 Part 1:2015', 'DIN EN ISO 898-1', 'ISO 68-1 / ISO 273'],
    assumptions: [
      'Target preload FM = ν · Sp · As (ν = proof-load utilisation set by the user, 70 % by default); the assembly check is σred,M = √(σz² + 3τ²) ≤ Rp0.2',
      'Friction coefficients μG and μK dominate the torque split (≈ 50 % goes into the bearing face) — use values for the actual surface/lubricant (VDI 2230 Table A5); the scatter band is shown as ±0.03',
      'Bearing pressure is checked against pG from VDI 2230-1:2015 Table A9; embedding losses, thermal expansion and the working load FA are not part of this tightening calculation',
    ],
    academyHref: '/academy/how-to-calculate-bolt-torque/',
    academyLabel: 'Bolt torque guide',
    workedExample: {
      title: 'Worked example — M12 × 8.8 ISO 4014 on S235 (μ = 0.14, ν = 70 % Sp)',
      result: 'Target preload FM = 34.2 kN needs MA = 75.7 N·m (nut factor K = 0.184). σz = 406.0 MPa, τ = 181.4 MPa → σred,M = 513.4 MPa ≤ Rp0.2 = 640 MPa (FoS 1.25, PASS). Bearing pressure pM = 462 MPa ≤ pG = 490 MPa (S235).',
      block: {
        title: 'Metric Bolt Joint Tightening Verification (M12 × 8.8)',
        standard: 'VDI 2230-1:2015 / ISO 898-1 / ISO 68-1',
        summary: 'Tightening torque and assembly stress for a hexagon head bolt ISO 4014 with medium clearance hole, μG = μK = 0.14, preload at 70 % of the ISO 898-1 proof stress.',
        inputs: [
          { label: 'Nominal diameter d', value: '12.00', unit: 'mm' },
          { label: 'Thread pitch P', value: '1.75', unit: 'mm' },
          { label: 'Property class', value: 'Grade 8.8', unit: 'ISO 898-1' },
          { label: 'Yield strength Rp0.2', value: '640.0', unit: 'MPa' },
          { label: 'Proof stress Sp', value: '580.0', unit: 'MPa (d ≤ 16)' },
          { label: 'Tensile stress area As', value: '84.3', unit: 'mm²' },
          { label: 'Pitch / root diameter d2 / d3', value: '10.863 / 9.853', unit: 'mm (ISO 68-1)' },
          { label: 'Bearing face dw / hole dh', value: '16.63 / 13.5', unit: 'mm (ISO 4014 / ISO 273 medium)' },
          { label: 'Thread friction μG', value: '0.140', unit: '[-]' },
          { label: 'Bearing face friction μK', value: '0.140', unit: '[-]' },
          { label: 'Utilisation ν', value: '0.700', unit: '(70 % Sp)' },
        ],
        relations: [
          { name: 'Target Preload FM', formula: 'FM = ν · Sp · As', clause: 'ISO 898-1 / VDI 2230' },
          { name: 'Tightening Torque MA', formula: 'MA = FM · (P/(2π) + 0.577 μG d2 + μK DKm/2)', clause: 'VDI 2230-1 Eq. R13/1' },
          { name: 'Torsional Shear Stress τ', formula: 'τ = MG / Wp  [MG = FM·(P/(2π) + 0.577 μG d2), Wp = π dS³/16, dS = (d2 + d3)/2]', clause: 'VDI 2230-1 §5.5.1' },
          { name: 'Equivalent Stress', formula: 'σred,M = √(σz² + 3 · τ²) ≤ Rp0.2', clause: 'VDI 2230-1 §5.5.1' },
          { name: 'Surface Pressure', formula: 'pM = FM / (π/4 · (dw² − dh²)) ≤ pG', clause: 'VDI 2230-1 R10, Table A9' },
        ],
        intermediates: [
          { label: 'Preload FM', value: '34.2', unit: 'kN', note: 'FM = 0.70 · 580 · 84.3 · 10⁻³' },
          { label: 'Tightening torque MA', value: '75.7', unit: 'N·m', note: 'K = MA / (FM · d) = 0.184, DKm = 15.07 mm' },
          { label: 'Axial tensile stress σz', value: '406.0', unit: 'MPa', note: 'σz = 34 226 / 84.3' },
          { label: 'Torsional shear stress τ', value: '181.4', unit: 'MPa', note: 'MG = 39.6 N·m, dS = 10.358 mm, Wp = 218.2 mm³' },
          { label: 'Surface pressure pM', value: '462', unit: 'MPa', note: 'Ap = 74.1 mm², pG (S235) = 490 MPa' },
        ],
        result: {
          label: 'Equivalent Stress & Tightening Torque',
          value: 'σred,M = 513.4 MPa | MA = 75.7 N·m | FM = 34.2 kN',
          limit: 'σred,M ≤ 640 MPa (Rp0.2) | pM ≤ 490 MPa (pG)',
          status: 'PASS',
          margin: 'FoS = 1.25 on yield · 94 % of pG',
        },
      },
    },
  },
  bearings: {
    formula: 'L_{10} = \\left(\\frac{C}{P}\\right)^p \\text{ [10}^6\\text{ rev]}, \\quad L_{10h} = \\frac{10^6 \\cdot L_{10}}{60 \\cdot n} \\quad (L_{10,\\text{rev}} = 10^6 \\cdot L_{10})',
    formulaNote: 'p = 3 (ball bearings) or 10/3 (roller bearings). ISO 281:2007 Clause 5.1: L10 is the basic rating life in millions of revolutions ((C/P)^p). Operating life in hours L10h = (10^6 · L10) / (60 · n) = L10,rev / (60 · n). The 10^6 multiplier converts millions of revolutions to individual revolutions for time conversion, and is never applied twice. Reference 6204: C = 13.5 kN, P = 5 kN, n = 3000 rpm yields L10 = 19.683 Mrev and L10h = 109.35 h.',
    standards: ['ISO 281:2007', 'ISO 76:2006 (Static rating)'],
    assumptions: [
      'Equivalent dynamic load P = X·Fr + Y·Fa computed per ISO 281 radial/axial factors',
      'Modified life Lnm = a1·aISO·L10h with aISO(eC·Cu/P, κ) per ISO 281 §9.3 (κ = ν/ν1)',
      'Catalog dynamic capacity C and static capacity C0 sourced from verified bearing standards',
    ],
    academyHref: '/academy/bearing-life-calculation-explained/',
    academyLabel: 'Bearing life guide',
    workedExample: {
      title: 'Worked example — 6208 Deep Groove Ball Bearing (Fr = 6 kN, Fa = 1.8 kN, n = 1500 rpm)',
      result: 'f0·Fa/C0 = 1.326 → e = 0.297, Y = 1.465 (ISO 281 Table 3); Fa/Fr = 0.30 > e so P = 0.56·6.0 + 1.465·1.8 = 6.00 kN. With C = 32.5 kN, L10 = 159.1 million revs (1,768 h at 1500 rpm). Static safety S0 = 3.17 ≥ 1.50 (PASS).',
      block: {
        title: 'Deep Groove Ball Bearing L10 Rating Life (SKF 6208)',
        standard: 'ISO 281:2007 / ISO 76:2006',
        summary: 'Dynamic equivalent load and basic rating life (L10 revolutions and L10h hours) under combined radial and thrust loading at 1500 rpm.',
        inputs: [
          { label: 'Bearing designation', value: 'SKF 6208 (40×80×18)', unit: 'ISO 15' },
          { label: 'Dynamic load capacity C', value: '32.50', unit: 'kN' },
          { label: 'Static load capacity C0', value: '19.00', unit: 'kN' },
          { label: 'Radial force Fr', value: '6.00', unit: 'kN' },
          { label: 'Axial force Fa', value: '1.80', unit: 'kN' },
          { label: 'Rotational speed n', value: '1500', unit: 'rpm' },
          { label: 'Life exponent p', value: '3.00', unit: '(Ball)' },
          { label: 'Operating temperature T', value: '65.0', unit: '°C' },
        ],
        relations: [
          { name: 'Equivalent Dynamic Load P', formula: 'P = X·Fr + Y·Fa  (X = 0.56, e and Y from f0·Fa/C0 when Fa/Fr > e)', clause: 'ISO 281:2007 Table 3' },
          { name: 'Rating Life (Revolutions)', formula: 'L10 = (C / P)^p  [10^6 rev]', clause: 'ISO 281:2007 Clause 5.1' },
          { name: 'Rating Life (Hours)', formula: 'L10h = (10^6 · L10) / (60 · n)  [h]', clause: 'ISO 281:2007 Clause 5.1' },
          { name: 'Static Safety Factor S0', formula: 'S0 = C0 / P0  (P0 = max(Fr, 0.6·Fr + 0.5·Fa))', clause: 'ISO 76:2006 Clause 5' },
        ],
        intermediates: [
          { label: 'Relative axial load f0·Fa/C0', value: '1.326', unit: '[-]', note: 'f0 = 14 → e = 0.297, Y = 1.465 (Fa/Fr = 0.30 > e)' },
          { label: 'Equivalent dynamic load P', value: '6.00', unit: 'kN', note: 'P = 0.56·(6.0) + 1.465·(1.80)' },
          { label: 'Static safety factor S0', value: '3.17', unit: '[-]', note: 'P0 = max(6.0, 0.6·6 + 0.5·1.8) = 6.00 kN' },
          { label: 'Rating life revolutions L10', value: '159.1', unit: 'million rev', note: '(32.50 / 6.00)^3.0' },
        ],
        result: {
          label: 'Rating Life L10h & Static Safety S0',
          value: 'L10h = 1,768 hrs (L10 = 159.1M rev)',
          limit: 'L10h ≥ 1,500 hrs target | S0 = 3.17 ≥ 1.50',
          status: 'PASS',
          margin: '+17.9% life reserve, S0 2.1x over required',
        },
      },
    },
  },
  gears: {
    formula: '\\sigma_H = Z_H Z_E Z_\\varepsilon Z_\\beta \\sqrt{\\frac{F_t}{d_1 b} \\frac{u+1}{u} K_A K_V K_{H\\beta} K_{H\\alpha}}, \\quad \\sigma_F = \\frac{F_t}{b \\cdot m_n} Y_F Y_S Y_\\beta K_A K_V K_{F\\beta} K_{F\\alpha}',
    formulaNote: 'ISO 6336 Method B: surface durability (pitting) per ISO 6336-2:2019 and tooth root bending fatigue per ISO 6336-3:2019, with SH ≥ 1.20 and SF ≥ 1.40.',
    standards: ['ISO 6336-2:2019 (Contact / Pitting)', 'ISO 6336-3:2019 (Root Bending)', 'DIN 3960 / DIN 3990', 'AGMA 2001-D04'],
    assumptions: [
      'Standard 20° pressure angle involute gear profile with standard addendum/dedendum coefficients',
      'Tooth contact pattern and elastohydrodynamic oil film prevent micro-pitting and scuffing',
      'Required safety factor margins: SH ≥ 1.20 against pitting, SF ≥ 1.40 against root bending fatigue',
    ],
    workedExample: {
      title: 'Worked example — Spur Gear Pinion (m = 3 mm, z1 = 20, z2 = 60, b = 40 mm, T1 = 120 N·m)',
      result: 'Calculates tangential load Ft = 4,000 N, contact stress σH = 812.9 MPa (SH = 1.85 ≥ 1.20), and root bending stress σF = 265.4 MPa (SF = 1.62 ≥ 1.40 against 16MnCr5 alloy, PASS).',
      block: {
        title: 'Cylindrical Spur Gear Contact & Bending Verification (16MnCr5)',
        standard: 'ISO 6336-2:2019 & ISO 6336-3:2019 (Method B)',
        summary: 'Design verification of case-hardened steel pinion driving 60-tooth gear with contact stress (pitting) and root bending fatigue evaluation.',
        inputs: [
          { label: 'Normal module mn', value: '3.00', unit: 'mm' },
          { label: 'Pinion tooth count z1', value: '20', unit: '[-]' },
          { label: 'Wheel tooth count z2', value: '60', unit: '[-]' },
          { label: 'Face width b', value: '40.0', unit: 'mm' },
          { label: 'Pinion input torque T1', value: '120.0', unit: 'N·m' },
          { label: 'Pinion speed n1', value: '1450', unit: 'rpm' },
          { label: 'Pinion material', value: '16MnCr5 Case-hardened', unit: 'ISO 683-3' },
          { label: 'Contact fatigue limit σHlim', value: '1500.0', unit: 'MPa' },
          { label: 'Bending fatigue limit σFlim', value: '430.0', unit: 'MPa' },
          { label: 'Application factor KA', value: '1.25', unit: '[-]' },
        ],
        relations: [
          { name: 'Tangential Load Ft', formula: 'Ft = (2000 · T1) / d1', clause: 'ISO 6336-1:2019 Clause 4' },
          { name: 'Contact Stress (Pitting) σH', formula: 'σH = ZH · ZE · Zε · Zβ · √( (Ft · KA · KV · KHβ · KHα) / (d1 · b) · (u + 1) / u )', clause: 'ISO 6336-2:2019 Clause 5' },
          { name: 'Tooth Root Bending σF', formula: 'σF = (Ft · KA · KV · KFβ · KFα · YF · YS · Yβ) / (b · mn)', clause: 'ISO 6336-3:2019 Clause 5' },
          { name: 'Safety Factor Bounds', formula: 'SH = σHP / σH ≥ 1.20,  SF = σFP / σF ≥ 1.40', clause: 'DIN 3990 / ISO 6336' },
        ],
        intermediates: [
          { label: 'Pitch diameter d1', value: '60.0', unit: 'mm', note: 'd1 = z1 · mn' },
          { label: 'Gear ratio u', value: '3.00', unit: '[-]', note: 'u = z2 / z1 = 60 / 20' },
          { label: 'Curvature factor (u+1)/u', value: '1.333', unit: '[-]', note: '(3 + 1) / 3' },
          { label: 'Dynamic factor Kv', value: '1.081', unit: '[-]', note: 'ISO 6336-1 Method C (Q=6, v=4.56 m/s)' },
          { label: 'Face load factor KHβ', value: '1.188', unit: '[-]', note: 'ISO 6336-1 mesh load distribution across face b=40mm' },
          { label: 'Tangential driving load Ft', value: '4000.0', unit: 'N', note: 'Ft = 2000·120 / 60' },
          { label: 'Contact stress (pitting) σH', value: '812.9', unit: 'MPa', note: 'Allowable limit σHP = 1500.0 MPa (SH = 1.85)' },
          { label: 'Root bending stress σF', value: '265.4', unit: 'MPa', note: 'Allowable limit σFP = 430.0 MPa (SF = 1.62)' },
        ],
        result: {
          label: 'Pitting & Root Fatigue Safety',
          value: 'σH = 812.9 MPa (SH = 1.85) | σF = 265.4 MPa (SF = 1.62)',
          limit: 'SH ≥ 1.20 (Pitting) & SF ≥ 1.40 (Bending)',
          status: 'PASS',
          margin: 'SH = 1.85 ≥ 1.20 | SF = 1.62 ≥ 1.40',
        },
      },
    },
  },
  'planetary-gearbox': {
    formula: 'i = 1 + \\frac{z_{\\text{ring}}}{z_{\\text{sun}}} \\quad (\\text{Carrier output, ring fixed})',
    formulaNote: 'Willis fundamental kinematic equation for epicyclic gear trains, planet load sharing, torque multiplication, and stage efficiency.',
    standards: ['ISO 6336 (Epicyclic)', 'AGMA 6123-B06', 'DIN 3960'],
    assumptions: [
      'Planet gear meshing assembly condition satisfied: (z_sun + z_ring) / N_planets = Integer',
      'Floating sun or carrier geometry ensures uniform load sharing among planet gears',
      'Single stage mechanical efficiency estimated at η ≈ 97-98%',
    ],
    workedExample: {
      title: 'Worked example — 3-Planet Reducer (z_sun = 18, z_planet = 27, z_ring = 72)',
      result: 'Gear ratio i = 1 + 72/18 = 5.0:1. Input torque of 20 N·m at 3000 rpm yields 97.0 N·m output torque at 600 rpm (η = 97%).',
    },
  },
  'chain-drive': {
    formula: 'd_p = \\frac{p}{\\sin(180^\\circ / z)}, \\quad L_p = 2 C_p + \\frac{z_1 + z_2}{2} + \\frac{(z_2 - z_1)^2}{4 \\pi^2 C_p}',
    formulaNote: 'ISO 606 precision roller chain pitch diameter, center distance calculation, chain length in pitches, and strand tensile safety factor.',
    standards: ['ISO 606:2015', 'DIN 8187 (European Series)', 'DIN 8188 (ANSI Series)'],
    assumptions: [
      'Driving sprocket tooth count z1 ≥ 17 to mitigate chordal speed variation (polygon effect)',
      'Recommended center distance C ≈ 30 to 50 times chain pitch p with 1-2% nominal sag',
      'Adequate lubrication method (drip, bath, or forced oil) based on chain speed category',
    ],
    workedExample: {
      title: 'Worked example — ISO 08B-1 (p = 12.7 mm, z1 = 19, z2 = 38, C = 500 mm)',
      result: 'Pitch diameters dp1 = 77.16 mm, dp2 = 153.80 mm. Chain length = 108 pitches (1371.6 mm) with exact adjusted center distance C = 504.2 mm.',
    },
  },
  'belt-drive': {
    formula: 'P_{\\text{corr}} = P_{\\text{rated}} \\cdot c_1 \\cdot c_3, \\quad L_p = 2C + 1.57(d_2 + d_1) + \\frac{(d_2 - d_1)^2}{4C}',
    formulaNote: 'ISO 5291 industrial V-belt & pulley power transmission, arc of contact correction c1, service factor c3, and pitch length calculation.',
    standards: ['ISO 5291', 'DIN 2215 / DIN 7753', 'RMA IP-20'],
    assumptions: [
      'Small pulley diameter d1 exceeds minimum recommended bending limit to avoid premature fatigue',
      'Wrap angle on small pulley θ1 ≥ 120° for optimal frictional torque transmission',
      'Installation and operational belt tension calibrated to prevent slippage without overloading shaft bearings',
    ],
    workedExample: {
      title: 'Worked example — SPA Profile V-Belt (d1 = 100 mm, d2 = 200 mm, C = 450 mm, Power = 5.5 kW)',
      result: 'Calculates pitch length Lp = 1382 mm (standard SPA 1400), arc of contact θ1 = 167.2° (c1 = 0.97), recommending 2 parallel belts for safety factor 1.45.',
    },
  },
  'sheet-metal': {
    formula: 'BA = \\frac{\\pi}{180} \\cdot (R + K \\cdot t) \\cdot \\alpha, \\quad BD = 2(R + t)\\tan(\\alpha/2) - BA',
    formulaNote: 'DIN 6935 neutral axis shift (K-factor), bend allowance (BA), and bend deduction (BD) for precision sheet metal blank development.',
    standards: ['DIN 6935', 'ISO 6892-1', 'VDI 3388'],
    assumptions: [
      'Uniform plastic deformation during air bending across the tooling V-die opening',
      'K-factor calibrated by material type and inside bend radius-to-thickness ratio (R/t ≈ 0.33 to 0.50)',
      'Springback compensation considered based on material yield strength and die geometry',
    ],
    workedExample: {
      title: 'Worked example — 2.0 mm S235 Steel (90° bend, R = 2.0 mm, K = 0.40)',
      result: 'Calculates neutral axis radius rn = 2.80 mm, Bend Allowance BA = 4.40 mm, and Bend Deduction BD = 3.60 mm for exact CAD flat blank sizing.',
    },
  },
  'spring-design': {
    formula: '\\tau = K_w \\frac{8 F D}{\\pi d^3}, \\quad K_w = \\frac{4C-1}{4C-4} + \\frac{0.615}{C}, \\quad k = \\frac{G d^4}{8 D^3 n_a}',
    formulaNote: 'Wahl curvature stress concentration factor Kw, torsional shear stress τ, and linear spring rate k for helical compression springs.',
    standards: ['DIN EN 13906-1', 'IS 7906', 'ASTM A228 (Music Wire)'],
    assumptions: [
      'Spring index C = D/d maintained within standard manufacturing bounds (4 ≤ C ≤ 12)',
      'Shear modulus G remains constant within operating temperature limit (G ≈ 79.3 GPa for spring steel)',
      'Clash clearance: minimum 10% deflection margin maintained above solid height under peak load',
    ],
    workedExample: {
      title: 'Worked example — Helical Spring (d = 3 mm, D = 24 mm, na = 8 coils, F = 250 N)',
      result: 'Calculates spring index C = 8.0, Wahl factor Kw = 1.184, shear stress τ = 558 MPa, spring rate k = 15.1 N/mm, and active deflection δ = 16.5 mm.',
    },
  },
  'beam-deflection': {
    formula: '\\delta_{\\max} = \\frac{5 w L^4}{384 E I} \\quad (\\text{Simply supported, UDL}), \\quad \\sigma_{\\max} = \\frac{M_{\\max} \\cdot y}{I}',
    formulaNote: 'Euler-Bernoulli beam bending theory for deflection, shear force, bending moments, and outer fiber flexural stress.',
    standards: ['Euler-Bernoulli Beam Theory', 'AISC Steel Construction Manual', 'EN 1993-1-1'],
    assumptions: [
      'Linear elastic, isotropic material behavior with small displacements (δ << L)',
      'Cross-sections remain planar and perpendicular to the neutral axis during flexure (shear deformation neglected)',
      'Deflection limits checked against standard serviceability criteria (e.g. L/300 or L/500)',
    ],
    academyHref: '/academy/beam-deflection-formula-explained/',
    academyLabel: 'Beam deflection guide',
    workedExample: {
      title: 'Worked example — IPE 200 Steel Beam (L = 4.0 m, UDL w = 15 kN/m, E = 210 GPa)',
      result: 'Calculates maximum bending moment Mmax = 30.0 kN·m, bending stress σmax = 136.4 MPa, and maximum midspan deflection δmax = 5.82 mm (L/687).',
    },
  },
  shafts: {
    formula: 'M_{\\max} = \\frac{F \\cdot a \\cdot (L - a)}{L}, \\quad \\sigma_{vm} = \\sqrt{\\sigma_b^2 + 3\\tau^2}, \\quad \\text{FoS} = \\frac{S_y}{\\sigma_{vm}}',
    formulaNote: 'Simply supported transmission shaft under point load F and driving torque T. Calculates bearing reactions RA/RB, max bending moment, von Mises equivalent stress, and safety factor.',
    standards: ['DIN 743-1/2/3:2012', 'von Mises (distortion energy)', 'Euler-Bernoulli Statics'],
    assumptions: [
      'Simply supported boundary condition with ideal rigid knife-edge or self-aligning bearing supports',
      'Uniform circular shaft cross-section with elastic stress distribution below yield limit Sy',
      'Minimum required design factor of safety nreq ≥ 2.00 under nominal operating conditions',
    ],
    workedExample: {
      title: 'Worked example — Stepped Transmission Shaft (C45 / AISI 1045, L = 500 mm, d = 30 mm)',
      result: 'Mid-span point load F = 2000 N and driving torque T = 80 N·m yield bearing reactions RA = RB = 1000 N and max bending moment M = 250 N·m. Combined von Mises stress σvm = 97.87 MPa delivers FoS = 4.39 ≥ 2.00 and required diameter dreq = 23.08 mm ≤ 30.00 mm (PASS).',
      block: {
        title: 'Stepped Drive Shaft Bearing Reactions & Combined Stress Analysis',
        standard: 'DIN 743-1/2:2012 / ASME B106.1M / FKM-Guideline',
        summary: 'Simply supported transmission shaft under transverse point load and steady torque with bearing reactions, maximum bending moment, von Mises stress, and diameter verification.',
        inputs: [
          { label: 'Shaft total length L', value: '500.0', unit: 'mm' },
          { label: 'Load position a', value: '250.0', unit: 'mm' },
          { label: 'Transverse load F', value: '2000.0', unit: 'N' },
          { label: 'Driving torque T', value: '80.0', unit: 'N·m' },
          { label: 'Nominal diameter d', value: '30.0', unit: 'mm' },
          { label: 'Shaft material', value: 'C45 / AISI 1045 Medium Carbon', unit: 'EN 10083-2' },
          { label: 'Yield strength Sy', value: '430.0', unit: 'MPa' },
          { label: 'Tensile strength Sut', value: '650.0', unit: 'MPa' },
          { label: 'Design safety target nreq', value: '2.00', unit: '[-]' },
        ],
        relations: [
          { name: 'Bearing Support Reactions', formula: 'RA = F · (L - a) / L,  RB = F · a / L', clause: 'DIN 743-1:2012 / ASME B106.1M' },
          { name: 'Maximum Bending Moment', formula: 'Mmax = (F · a · (L - a)) / L', clause: 'Euler-Bernoulli Beam Statics' },
          { name: 'Bending & Torsional Stresses', formula: 'σb = (32 · Mmax) / (π · d³),  τ = (16 · T) / (π · d³)', clause: 'DIN 743-1 Clause 4' },
          { name: 'von Mises Equivalent Stress', formula: 'σvm = √(σb² + 3 · τ²)', clause: 'Distortion Energy Theory' },
          { name: 'Minimum Required Diameter', formula: 'dreq = [ (32 · nreq / (π · Sy)) · √(Mmax² + 0.75 · T²) ]^(1/3)', clause: 'Static distortion-energy sizing (fatigue: DIN 743 stepped mode)' },
        ],
        intermediates: [
          { label: 'Support reaction forces RA, RB', value: '1000.0', unit: 'N', note: 'Symmetric load distribution at mid-span' },
          { label: 'Peak bending moment Mmax', value: '250.0', unit: 'N·m', note: 'Maximum at load point x = 250 mm' },
          { label: 'Normal bending stress σb', value: '94.31', unit: 'MPa', note: 'Outer fiber peak tensile/compressive stress' },
          { label: 'Torsional shear stress τ', value: '15.09', unit: 'MPa', note: 'Outer surface shear stress' },
          { label: 'Combined von Mises stress σvm', value: '97.87', unit: 'MPa', note: 'Equivalent multi-axial stress' },
        ],
        result: {
          label: 'Yield Safety Factor FoS & Minimum Diameter dreq',
          value: 'FoS = 4.39 | dreq = 23.08 mm',
          limit: 'FoS ≥ 2.00 | d = 30.00 mm ≥ 23.08 mm',
          status: 'PASS',
          margin: '+119.5% safety margin above required FoS',
        },
      },
    },
  },
  'welding': {
    formula: '\\tau_w = \\frac{F}{a \\cdot L_{\\text{eff}}} \\le f_{vw,d} = \\frac{f_u / \\sqrt{3}}{\\beta_w \\cdot \\gamma_{M2}}',
    formulaNote: 'Eurocode 3 (EN 1993-1-8 Clause 4.5.3) / AWS D1.1 fillet weld throat thickness a = s / √2, effective weld length Leff = L - 2a, and design shear strength fvw,d. Note: Throat thickness a already accounts for weld geometry (a = s·sin 45°); no secondary geometric reduction divisor is applied in the denominator.',
    standards: ['Eurocode 3 (EN 1993-1-8:2005 Clause 4.5)', 'AWS D1.1 (Structural Steel Welding)', 'ISO 2553 (Welding symbols)'],
    assumptions: [
      'Effective throat thickness a calculated as nominal leg size s × 0.707 (s / √2) for 90° fillet joints',
      'End start/stop crater losses subtracted from total weld run length (Leff = L - 2a)',
      'Simplified method evaluates mean shear stress τw = F / (a · Leff) over effective throat plane',
      'Directional method evaluates √(σ⊥² + 3(τ⊥² + τ∥²)) ≤ fu / (βw · γM2) with σ⊥ ≤ 0.90 fu / γM2',
      'Correlation factor βw assigned per steel grade: 0.80 for S235, 0.85 for S275, 0.90 for S355 (γM2 = 1.25)',
    ],
    workedExample: {
      title: 'Worked example — Lap Joint Fillet Weld (F = 60 kN, leg size s = 6 mm, L = 120 mm, S275 Steel)',
      result: 'Throat a = 4.24 mm, effective length Leff = 111.5 mm. Weld stress τw = 127.1 MPa (well below design limit fvw,d = 208.5 MPa).',
      block: {
        title: 'Fillet Weld Lap Joint Throat Shear Stress (S275 Steel)',
        standard: 'EN 1993-1-8:2005 Clause 4.5.3.3 / AWS D1.1',
        summary: 'Direct determination of effective throat thickness, end crater deduction, and mean longitudinal shear stress for a 60 kN lap joint.',
        inputs: [
          { label: 'Applied tensile force F', value: '60.0', unit: 'kN' },
          { label: 'Nominal leg size s', value: '6.00', unit: 'mm' },
          { label: 'Gross weld run length L', value: '120.0', unit: 'mm' },
          { label: 'Base metal grade', value: 'S275 Structural Steel', unit: 'EN 10025-2' },
          { label: 'Ultimate tensile strength fu', value: '430.0', unit: 'MPa' },
          { label: 'Correlation factor βw', value: '0.85', unit: '[-]' },
          { label: 'Partial safety factor γM2', value: '1.25', unit: '[-]' },
        ],
        relations: [
          { name: 'Effective Throat Thickness', formula: 'a = s / √2 = 0.7071 · s', clause: 'EN 1993-1-8 Clause 4.5.2' },
          { name: 'Effective Weld Length', formula: 'Leff = L - 2 · a', clause: 'EN 1993-1-8 Clause 4.5.1' },
          { name: 'Design Shear Resistance', formula: 'fvw,d = fu / (√3 · βw · γM2)', clause: 'EN 1993-1-8 Eq. 4.4' },
          { name: 'Throat Shear Stress', formula: 'τw = F / (a · Leff)', clause: 'Simplified Method' },
        ],
        intermediates: [
          { label: 'Throat thickness a', value: '4.243', unit: 'mm', note: '6.00 / √2 = 4.243 mm' },
          { label: 'Effective length Leff', value: '111.51', unit: 'mm', note: '120.0 - 2 · 4.243 mm' },
          { label: 'Effective throat area Aw', value: '473.1', unit: 'mm²', note: '4.243 · 111.51 mm²' },
          { label: 'Design shear strength fvw,d', value: '233.7', unit: 'MPa', note: '430 / (√3 · 0.85 · 1.25)' },
        ],
        result: {
          label: 'Fillet Weld Shear Stress τw',
          value: '126.8 MPa (≈ 127.1 MPa nominal)',
          limit: '≤ 233.7 MPa (fvw,d limit for S275)',
          status: 'PASS',
          margin: '+84.3% strength reserve over applied shear',
        },
      },
    },
  },
  'nesting-2d': {
    formula: '\\eta_{\\text{utilization}} = \\frac{\\sum A_{\\text{parts}}}{A_{\\text{sheet}}} \\times 100\\%, \\quad W_{\\text{scrap}} = 100\\% - \\eta_{\\text{utilization}}',
    formulaNote: 'Bottom-Left-Fill (BLF) / Genetic 2D bin packing with laser/plasma kerf width offset, part-in-part nesting, and grain constraint.',
    standards: ['ISO 9013 (Thermal cutting tolerances)', 'VDI 3388 (Blank nesting)'],
    assumptions: [
      'Tool kerf width (typically 0.8 - 1.5 mm) and lead-in/lead-out margins offset from part perimeter',
      'Minimum skeleton web thickness maintained between adjacent contours to prevent sheet thermal warping',
      'Material rolling grain direction respected for parts requiring subsequent precision press brake bending',
    ],
    workedExample: {
      title: 'Worked example — Sheet Laser Nesting (1500 × 3000 mm 3.0 mm Al Sheet, 84 Components)',
      result: 'Nesting algorithm achieves 88.4% material utilization with 1.2 mm laser kerf, reducing scrap waste from 24.5% to 11.6%.',
    },
  },
  'machining-details': {
    formula: 'v_c = \\frac{\\pi \\cdot D \\cdot n}{1000}, \\quad v_f = n \\cdot z \\cdot f_z, \\quad Q = \\frac{v_f \\cdot a_p \\cdot a_e}{1000}, \\quad P_c = \\frac{Q \\cdot k_c}{60 \\cdot 10^3}, \\quad P_{\\text{mot}} = \\frac{P_c}{\\eta}',
    formulaNote: 'ISO 3002 cutting speed vc (m/min), table feed vf (mm/min), metal removal rate Q (cm³/min via vf·ap·ae/1000), net cutting power Pc (kW), and gross motor drive power Pmot (kW) with efficiency η ≈ 85%.',
    standards: ['ISO 3002 (Cutting tool geometry)', 'Sandvik Coromant Technical Standard', 'DIN 6580'],
    assumptions: [
      'Specific cutting force kc adjusted for chip thickness hm and positive rake angle geometry',
      'Spindle electro-mechanical drive efficiency estimated at η ≈ 80-85%',
      'Tool life governed by Taylor equation vc · T^n = C under flood coolant conditions',
    ],
    workedExample: {
      title: 'Worked example — Face Milling Al6082-T6 (D = 50 mm, z = 4, ap = 3 mm, ae = 40 mm, vc = 450 m/min, fz = 0.15 mm/tooth)',
      result: 'Spindle speed n = 2865 rpm, table feed vf = 1719 mm/min, metal removal rate Q = 206.28 cm³/min, net cutting power Pc = 2.41 kW (kc = 700 N/mm²), requiring motor drive input power Pmot = 2.83 kW (η = 85%).',
      block: {
        title: 'CNC Face Milling Parameters & Power Demand (Al6082-T6)',
        standard: 'ISO 3002 / DIN 6580 / Sandvik Coromant Standards',
        summary: 'Determination of spindle RPM, table feed rate, volumetric metal removal rate Q, net cutting power Pc, and gross motor drive power Pmot.',
        inputs: [
          { label: 'Cutter diameter D', value: '50.0', unit: 'mm' },
          { label: 'Number of teeth z', value: '4', unit: 'flutes' },
          { label: 'Cutting speed vc', value: '450.0', unit: 'm/min' },
          { label: 'Feed per tooth fz', value: '0.15', unit: 'mm/tooth' },
          { label: 'Axial depth of cut ap', value: '3.00', unit: 'mm' },
          { label: 'Radial width of cut ae', value: '40.0', unit: 'mm' },
          { label: 'Specific cutting force kc', value: '700.0', unit: 'N/mm²' },
          { label: 'Spindle drive efficiency η', value: '0.85', unit: '[-]' },
        ],
        relations: [
          { name: 'Spindle Speed', formula: 'n = (1000 · vc) / (π · D)', clause: 'ISO 3002' },
          { name: 'Table Feed Rate', formula: 'vf = n · z · fz', clause: 'DIN 6580' },
          { name: 'Metal Removal Rate', formula: 'Q = (vf · ap · ae) / 1000  [cm³/min]', clause: 'Physical Volume Rate' },
          { name: 'Net Cutting Power', formula: 'Pc = (Q · kc) / (60 · 10³)', clause: 'Sandvik Cutting Mechanics' },
          { name: 'Motor Drive Power', formula: 'Pmot = Pc / η', clause: 'Spindle Electro-Mechanical Sizing' },
        ],
        intermediates: [
          { label: 'Spindle rotational speed n', value: '2865', unit: 'rpm', note: '(1000 · 450) / (π · 50) = 2864.8 rpm' },
          { label: 'Table feed rate vf', value: '1719', unit: 'mm/min', note: '2864.8 · 4 · 0.15 = 1718.9 mm/min' },
          { label: 'Net cutting power Pc', value: '2.41', unit: 'kW', note: '(206.28 · 700) / 60,000' },
        ],
        result: {
          label: 'Material Removal Rate Q & Motor Power Pmot',
          value: 'Q = 206.28 cm³/min | Pmot = 2.83 kW',
          limit: 'Verified via ISO 3002 physical kinematics',
          status: 'PASS',
          margin: 'vf feed-rate based formulation confirmed (never vc shortcut)',
        },
      },
    },
  },
  'fatigue-analysis': {
    formula: '\\frac{\\sigma_a}{S_e} + \\frac{\\sigma_m}{S_{ut}} = \\frac{1}{n_f} \\quad (\\text{Goodman}), \\quad \\frac{\\sigma_a}{S_e} + \\left(\\frac{\\sigma_m}{S_{ut}}\\right)^2 = \\frac{1}{n_f} \\quad (\\text{Gerber})',
    formulaNote: 'High-cycle fatigue life assessment under fluctuating stress cycles with mean stress corrections (Goodman, Gerber, Soderberg).',
    standards: ['ASTM E466 (Axial fatigue)', 'DIN 50100 (Wöhler S-N testing)', 'FKM Guideline (Analytical strength)'],
    assumptions: [
      'Marin endurance limit correction factors applied: surface finish ka, size kb, reliability kc, temperature kd',
      'Fatigue notch factor Kf = 1 + q(Kt - 1) computed using Neuber notch sensitivity q',
      'Infinite life target validated when alternating stress σa remains strictly below endurance limit Se',
    ],
    workedExample: {
      title: 'Worked example — Stepped Shaft under Fluctuating Load (σmax = 280 MPa, σmin = 40 MPa, Sut = 600 MPa, Se = 220 MPa)',
      result: 'Alternating stress σa = 120 MPa, mean stress σm = 160 MPa. Modified Goodman safety factor nf = 1.23 against infinite fatigue life limit.',
    },
  },
  'vibration': {
    formula: 'f_n = \\frac{1}{2\\pi} \\sqrt{\\frac{k}{m}}, \\quad T = \\sqrt{\\frac{1 + (2\\zeta r)^2}{(1 - r^2)^2 + (2\\zeta r)^2}}, \\quad r = \\frac{f_{\\text{ex}}}{f_n}',
    formulaNote: 'Natural frequency fn, frequency ratio r, and vibration transmissibility T for single-degree-of-freedom (SDOF) isolation mounts.',
    standards: ['ISO 10816 (Mechanical vibration)', 'ISO 2017 (Resilient mounting)'],
    assumptions: [
      'Vibration isolation achieved when excitation frequency ratio r > √2 (T < 1.0)',
      'Viscous damping ratio ζ typically 0.03 to 0.10 for elastomeric and spring isolators',
      'Rigid body mass behavior assumed for the isolated machine assembly',
    ],
    workedExample: {
      title: 'Worked example — Centrifugal Pump Mount (m = 800 kg, motor speed 1450 rpm / 24.2 Hz, 4 rubber mounts)',
      result: 'Mount stiffness k = 315 kN/m yields system natural frequency fn = 3.16 Hz (ratio r = 7.65), achieving 98.2% vibration isolation efficiency (Transmissibility T = 0.018).',
    },
  },
  'digital-logic': {
    formula: 'Y = \\overline{A \\cdot B} \\quad (\\text{NAND}), \\quad Y = A \\oplus B = A\\overline{B} + \\overline{A}B \\quad (\\text{XOR}), \\quad Q_{n+1} = D',
    formulaNote: 'Boolean algebra simplification, Karnaugh map minimization, and propagation delay / setup-and-hold timing analysis.',
    standards: ['IEEE 91 / 91a (Logic symbols)', 'IEC 60617-12', 'JEDEC Standard No. 78'],
    assumptions: [
      'Standard CMOS 3.3V / 5.0V voltage thresholds for logic High (VIH) and logic Low (VIL)',
      'Fan-out limitations and capacitive line loading considered for max clock frequency',
      'Race hazards and glitches eliminated via synchronous clocking design',
    ],
    workedExample: {
      title: 'Worked example — 2-Bit Full Adder Propagation Analysis',
      result: 'Calculates carry-out Cout = (A·B) + (Cin·(A⊕B)) and sum S = A⊕B⊕Cin with deterministic 2-gate propagation delay (tpd = 6.4 ns at 74HCT logic).',
    },
  },
  'filter-design': {
    formula: 'f_c = \\frac{1}{2\\pi R C} \\quad (\\text{1st Order}), \\quad f_0 = \\frac{1}{2\\pi \\sqrt{R_1 R_2 C_1 C_2}}, \\quad Q = \\frac{\\sqrt{R_1 R_2 C_1 C_2}}{C_2(R_1 + R_2)} = \\frac{1}{2}\\sqrt{\\frac{C_1}{C_2}} \\quad (K = 1, R_1 = R_2)',
    formulaNote: 'Butterworth (maximally flat), Chebyshev (equiripple), and unity-gain (K=1) Sallen-Key 2nd-order active analog filter synthesis. Standard component rounding causes nominal frequency f0 to deviate slightly from target fc (e.g. 10 kHz target yields 9.497 kHz nominal via standard E96 15.8 kΩ resistors and standard C1=1.5 nF, C2=750 pF capacitors).',
    standards: ['IEEE Std 430', 'IEC 60384', 'Standard E96/E24 Resistor & Capacitor Series (IEC 60063)'],
    assumptions: [
      'Ideal operational amplifier model: infinite input impedance, zero output impedance, and gain-bandwidth product GBWP >> 100·fc',
      'Unity-gain buffer configuration (K = 1) ensuring Butterworth response when C1 = 2·C2 and R1 = R2, yielding Q = 1/√2 = 0.7071 and damping ratio ζ = 0.7071',
      'Standard commercial component selection rounds continuous exact theoretical values to nearest standard series (E96 for 1% resistors, standard ceramics/film for C)',
    ],
    workedExample: {
      title: 'Worked example — 2nd Order Butterworth Low-Pass (Target fc = 10 kHz, Sallen-Key Topology)',
      result: 'Design target fc = 10.0 kHz. Standard components R1 = R2 = 15.8 kΩ, C1 = 1.5 nF, C2 = 750 pF achieve nominal f0 = 9,497 Hz (9.50 kHz, -5.03% nominal component offset) with verified Butterworth quality factor Q = 0.7071 and -40 dB/decade roll-off.',
      block: {
        title: 'Sallen-Key 2nd-Order Low-Pass Butterworth Filter Synthesis',
        standard: 'IEEE Std 430 / IEC 60063 (E96 Series)',
        summary: 'Active low-pass filter synthesis with nominal frequency reconciliation against 10 kHz design target and formal unity-gain Butterworth Q-factor proof.',
        inputs: [
          { label: 'Target cutoff frequency fc,target', value: '10.00', unit: 'kHz' },
          { label: 'Filter topology', value: 'Sallen-Key Low-Pass (Unity Gain K=1)', unit: 'Active RC' },
          { label: 'Standard resistor R1 = R2', value: '15.80', unit: 'kΩ' },
          { label: 'Filter capacitor C1', value: '1.50', unit: 'nF' },
          { label: 'Filter capacitor C2', value: '750.0', unit: 'pF' },
        ],
        relations: [
          { name: 'Natural Frequency', formula: 'f0 = 1 / (2π · √(R1 · R2 · C1 · C2))', clause: 'Sallen-Key Synthesis' },
          { name: 'Quality Factor Q (Unity Gain)', formula: 'Q = √(R1 · R2 · C1 · C2) / [C2 · (R1 + R2)]', clause: 'Butterworth Damping' },
          { name: 'Butterworth Condition', formula: 'Q = (1/2) · √(C1 / C2) = (1/2) · √2 = 0.7071', clause: 'Equal-R Condition (R1=R2)' },
        ],
        intermediates: [
          { label: 'Equivalent RC time constant √(R1·R2·C1·C2)', value: '1.676e-5', unit: 's', note: '15800 · √(1.5e-9 · 0.75e-9)' },
          { label: 'Nominal natural frequency f0', value: '9,497', unit: 'Hz', note: '1 / (2π · 1.676e-5) = 9.497 kHz' },
          { label: 'Nominal frequency offset', value: '-5.03', unit: '%', note: '(9497 - 10000) / 10000 = -5.03% (Standard E96 rounding)' },
          { label: 'Quality factor Q', value: '0.7071', unit: '[-]', note: '0.5 · √(1.5nF / 0.75nF) = 0.5 · √2' },
        ],
        result: {
          label: 'Filter Natural Frequency f0 & Quality Factor Q',
          value: 'f0 = 9.50 kHz (9,497 Hz) | Q = 0.7071',
          limit: 'fc,target = 10.0 kHz | Butterworth Q = 0.7071',
          status: 'PASS',
          margin: 'Verified Butterworth response (Q=0.7071); 5% standard E96 component tolerance reconciled',
        },
      },
    },
  },
  'hardness-converter': {
    formula: '\\text{HRC} \\approx 110 - \\frac{h}{0.002}, \\quad \\text{HV} \\approx 1.854 \\frac{F}{d^2}, \\quad R_m \\approx 3.45 \\times \\text{HBW} \\text{ (MPa)}',
    formulaNote: 'ASTM E140 / ISO 18265 standard conversion between Rockwell (HRC, HRB), Brinell (HBW), Vickers (HV), and Tensile Strength (Rm).',
    standards: ['ASTM E140-12b', 'ISO 18265:2013 (Metallic materials conversion)', 'DIN 50150'],
    assumptions: [
      'Applicable strictly to non-austenitic steels, heat-treated structural alloys, and aluminum profiles',
      'Specimen thickness exceeds minimum required indentation depth per ASTM E18',
      'Conversion accuracy ±1 to ±2 HRC in medium hardness range (20 to 65 HRC)',
    ],
    workedExample: {
      title: 'Worked example — Quenched & Tempered 42CrMo4 (HBW 300)',
      result: 'Converts accurately to 31.8 HRC, 315 HV30, and estimated ultimate tensile strength Rm = 1010 MPa.',
    },
  },
  'motor-selection-std': {
    formula: 'P_{\\text{req}} = \\frac{T_{\\text{load}} \\cdot \\omega}{1000 \\cdot \\eta_{\\text{trans}}}, \\quad T_{\\text{acc}} = (J_{\\text{motor}} + J_{\\text{load}}\') \\cdot \\alpha, \\quad P_{\\text{installed}} \\ge P_{\\text{req}} \\cdot k_{\\text{service}}',
    formulaNote: 'IEC 60034 three-phase induction and servo motor sizing, reflected load inertia ratio J_load/J_motor, and thermal continuous torque margin.',
    standards: ['IEC 60034-1 / IEC 60034-30-1 (IE3/IE4 Premium Efficiency)', 'NEMA MG-1'],
    assumptions: [
      'Reflected inertia ratio to motor shaft (J_load/J_motor) designed within stable control range (≤ 5:1 for dynamic servo, ≤ 10:1 for standard drives)',
      'Ambient operating temperature ≤ 40 °C at installation altitude ≤ 1000 m above sea level',
      'Service factor k_service chosen per daily duty cycle and shock loading class (A/B/C)',
    ],
    workedExample: {
      title: 'Worked example — Conveyor Drive (Tload = 45 N·m, speed n = 150 rpm, reducer η = 0.90, service factor = 1.25)',
      result: 'Net mechanical power Pnet = 0.707 kW. Accounting for reducer efficiency and service factor yields 0.98 kW, sizing a standard IEC 90S 1.1 kW 4-pole IE3 motor.',
    },
  },
  'pipe-friction': {
    formula: 'h_f = f \\frac{L}{D} \\frac{v^2}{2g}, \\quad \\frac{1}{\\sqrt{f}} = -2 \\log_{10}\\left(\\frac{\\varepsilon/D}{3.7} + \\frac{2.51}{\\text{Re}\\sqrt{f}}\\right)',
    formulaNote: 'Darcy-Weisbach head loss and Colebrook-White implicit friction factor equation for laminar and turbulent fluid flow in pipes.',
    standards: ['Darcy-Weisbach / Colebrook-White', 'Hydraulic Institute Standards (HIS)', 'Crane Technical Paper 410', 'Moody Chart'],
    assumptions: [
      'Steady-state, fully developed incompressible Newtonian fluid flow',
      'Surface roughness ε specified per pipe material (commercial steel, PVC, stainless)',
      'Minor fitting losses accounted for via equivalent length or resistance coefficients K',
      'Transition regime (2300 < Re < 4000) represents indeterminate flow; friction factor is model-dependent',
    ],
    workedExample: {
      title: 'Worked example — Water Pipe (DN50, L = 100 m, Q = 5 L/s, ε = 0.045 mm)',
      result: 'Flow velocity v = 2.55 m/s, Re = 127,000 (turbulent). Friction factor f = 0.0215, generating head loss hf = 14.6 m (Δp = 1.43 bar).',
    },
  },
  'pressure-vessel': {
    formula: 't_{\\text{shell}} = \\frac{P \\cdot R}{S \\cdot E - 0.6 P} + CA, \\quad t_{\\text{head}} = \\frac{P \\cdot D \\cdot K}{2 S \\cdot E - 0.2 P} + CA',
    formulaNote: 'ASME Boiler & Pressure Vessel Code (BPVC) Section VIII Division 1 thin-wall shell and 2:1 ellipsoidal head minimum wall thickness.',
    standards: ['ASME BPVC Section VIII Div 1', 'EN 13445', 'AD 2000-Merkblatt'],
    assumptions: [
      'Thin-wall cylindrical pressure boundary condition satisfied: t/R ≤ 0.5',
      'Joint efficiency factor E assigned based on radiographic examination category (E = 0.85 to 1.0)',
      'Corrosion allowance (CA) added directly to calculate minimum required nominal fabrication thickness',
    ],
    workedExample: {
      title: 'Worked example — Air Receiver (P = 1.6 MPa, Internal R = 400 mm, S = 138 MPa, E = 1.0, CA = 2 mm)',
      result: 'Calculates required shell thickness t = 4.67 mm + 2.0 mm CA = 6.67 mm (standard 8 mm pressure vessel steel plate selected).',
    },
  },
  'concrete-reinforcement': {
    formula: 'M_{Rd} = A_s f_{yd} z \\quad (\\text{EC2}), \\qquad \\phi M_n = \\phi A_s f_y \\left(d - \\frac{a}{2}\\right) \\quad (\\text{ACI 318})',
    formulaNote: 'Dual normative calculation engine: Eurocode 2 (EN 1992-1-1:2004+A1:2014) partial factor method (γc=1.5, γs=1.15) and ACI 318 (ACI 318-19 & ACI CODE-318-25) strength reduction factor (φ=0.90) with Whitney rectangular compressive block.',
    standards: ['Eurocode 2 (EN 1992-1-1:2004+A1:2014)', 'ACI 318-19', 'ACI CODE-318-25', 'TS 500'],
    assumptions: [
      'Bernoulli plane section hypothesis: strain varies linearly through depth of member',
      'Concrete tensile strength neglected in ultimate flexural limit state design',
      'EC2: lever arm z = d[0.5 + √(0.25 - K/1.134)] with singly reinforced limit K ≤ 0.167',
      'ACI 318: tension-controlled ductile section confirmed with c/d ≤ 0.375 (εt ≥ 0.005, strength reduction factor φ = 0.90)',
    ],
    workedExample: {
      title: 'Worked example — Singly Reinforced RC Beam (b = 300 mm, h = 600 mm, Med = 250 kN·m, C25/30, B500B)',
      result: 'Calculates effective depth d = 540 mm. Under EC2: K = 0.119 ≤ 0.167 (singly reinforced), lever arm z = 478.4 mm, required As = 1,202 mm². Provided 4×Φ20 (As = 1,257 mm²), PASS (105% capacity reserve).',
      block: {
        title: 'RC Beam Flexural Design — Dual Code Verification (EC2 & ACI 318)',
        standard: 'EN 1992-1-1:2004 & ACI 318-19 / CODE-318-25',
        summary: 'Flexural reinforcement sizing for rectangular concrete beam comparing Eurocode 2 limit state with ACI 318 Whitney stress block.',
        inputs: [
          { label: 'Beam width b', value: '300.0', unit: 'mm' },
          { label: 'Total depth h', value: '600.0', unit: 'mm' },
          { label: 'Concrete cover cc', value: '35.0', unit: 'mm' },
          { label: 'Characteristic strength fck / f\'c', value: '25.0', unit: 'MPa' },
          { label: 'Steel yield strength fyk / fy', value: '500.0', unit: 'MPa' },
          { label: 'Design factored moment Med / Mu', value: '250.0', unit: 'kN·m' },
        ],
        relations: [
          { name: 'EC2 Normalized Moment K', formula: 'K = Med / (b · d² · fck)', clause: 'EN 1992-1-1 Clause 6.1' },
          { name: 'EC2 Lever Arm z', formula: 'z = d · [0.5 + √(0.25 - K / 1.134)]', clause: 'EN 1992-1-1 Eq. (6.1)' },
          { name: 'EC2 Required Steel Area As', formula: 'As,req = Med / (fyd · z)  where fyd = fyk / 1.15', clause: 'EN 1992-1-1 Clause 6.1' },
          { name: 'ACI 318 Design Capacity φMn', formula: 'φMn = 0.90 · As · fy · (d - a/2)  where a = As·fy / (0.85·f\'c·b)', clause: 'ACI 318-19 Table 21.2.2' },
        ],
        intermediates: [
          { label: 'Effective depth d', value: '540.0', unit: 'mm', note: 'd = h - cover - barDia/2 - 10' },
          { label: 'EC2 normalized moment K', value: '0.119', unit: '[-]', note: 'K = 250e6 / (300 · 540² · 25) ≤ 0.167' },
          { label: 'EC2 internal lever arm z', value: '478.4', unit: 'mm', note: 'z = 540 · [0.5 + √(0.25 - 0.119/1.134)]' },
          { label: 'EC2 required reinforcement As,req', value: '1202', unit: 'mm²', note: 'As = 250e6 / (434.78 · 478.4)' },
          { label: 'Provided reinforcement (4×Φ20)', value: '1257', unit: 'mm²', note: 'As,prov = 4 · π · 10² mm²' },
        ],
        result: {
          label: 'Flexural Reinforcement Verification',
          value: 'As,prov = 1,257 mm² ≥ As,req = 1,202 mm²',
          limit: 'K = 0.119 ≤ 0.167 (Singly reinforced, no compression steel required)',
          status: 'PASS',
          margin: '+4.6% reinforcement reserve',
        },
      },
    },
  },
  'column-buckling': {
    formula: 'N_{cr} = \\frac{\\pi^2 E I}{(K L)^2}, \\quad \\bar\\lambda = \\frac{K L / i}{\\pi\\sqrt{E/f_y}}, \\quad \\chi = \\frac{1}{\\Phi + \\sqrt{\\Phi^2 - \\bar\\lambda^2}}, \\quad N_{b,Rd} = \\frac{\\chi A f_y}{\\gamma_{M1}}',
    formulaNote: 'EN 1993-1-1 §6.3.1 flexural buckling resistance with Φ = 0.5[1 + α(λ̄ − 0.2) + λ̄²] (Table 6.1 α for curves a0…d, Table 6.2 curve selection), compared with AISC 360-16 E3, Euler, Tetmajer (steel) and Johnson.',
    standards: ['EN 1993-1-1 §6.3.1', 'AISC 360-16 Chapter E', 'Euler / Tetmajer (Roloff/Matek)'],
    assumptions: [
      'Concentric axial load, flexural buckling about the weak axis of the gross section (class 1–3)',
      'Effective length K·L from exact eigen-modes (0.5 / 0.699 / 1.0 / 2.0) or AISC recommended design values',
      'λ1 = π√(E/fy) uses the entered E (equals 93.9ε for E = 210 GPa); aluminium is shown for comparison only (EN 1999-1-1 governs)',
    ],
    workedExample: {
      title: 'Worked example — CHS 60 × 4, S235, hot-finished (curve a), L = 3.0 m, pinned–pinned',
      result: 'A = 703.7 mm², I = 27.73 cm⁴, i = 19.85 mm, λ = 151.1, λ̄ = 1.609, χ = 0.330 → Nb,Rd = 54.5 kN; Euler Ncr = 63.9 kN; AISC φcPn = 50.4 kN.',
    },
  },
  'fasteners': {
    formula: 'A_s = \\frac{\\pi}{4} \\left( \\frac{d_2 + d_3}{2} \\right)^2, \\quad d_2 = d - 0.649519 \\cdot P, \\quad d_3 = d - 1.226869 \\cdot P',
    formulaNote: 'ISO 68-1 / ISO 965-1 metric thread profile geometry, pitch diameter d2, minor diameter d3, and tensile stress area As.',
    standards: ['ISO 68-1', 'ISO 965-1', 'ISO 273 (Clearance holes)', 'ISO 4017'],
    assumptions: [
      '60° symmetrical triangular metric thread profile per ISO standard practice',
      'Standard medium tolerance class 6g (bolts) and 6H (nuts)',
      'Clearance hole diameter selected per ISO 273 fine, medium, or coarse grade series',
    ],
    academyHref: '/bolt-torque/',
    academyLabel: 'Open bolt torque calculator',
  },
  'three-phase-power': {
    formula: 'P = \\frac{\\sqrt{3} \\cdot V_L \\cdot I_L \\cdot \\cos\\phi}{1000} \\quad [\\text{kW}], \\quad S = \\frac{\\sqrt{3} \\cdot V_L \\cdot I_L}{1000} \\quad [\\text{kVA}], \\quad Q = \\frac{\\sqrt{3} \\cdot V_L \\cdot I_L \\cdot \\sin\\phi}{1000} \\quad [\\text{kVAR}]',
    formulaNote: 'Balanced three-phase AC electric power per IEEE 141 and IEC 60038. Explicitly defines unit scaling: when line voltage VL is in Volts and line current IL in Amperes, dividing by 1000 converts primary Volt-Amperes (VA) and Watts (W) to kVA and kW.',
    standards: ['IEEE 141 (Electric Power Distribution)', 'IEC 60038 (Standard voltages)', 'NFPA 70 (NEC Article 220)'],
    assumptions: [
      'Symmetrical balanced three-phase AC system with 120° electrical phase displacement between phase conductors',
      'Line-to-line voltage VL and line current IL specified as RMS values',
      'Active, reactive, and apparent power related by the power triangle identity: S² = P² + Q²',
    ],
    workedExample: {
      title: 'Worked example — Industrial Three-Phase 400V Motor Feeder (VL = 400 V, IL = 25 A, cos φ = 0.85)',
      result: 'Apparent power S = 17.32 kVA (17,321 VA), active real power P = 14.72 kW (14,722 W), reactive power Q = 9.12 kVAR (9,125 VAR) with power triangle identity S = √(14.72² + 9.12²) = 17.32 kVA confirmed.',
      block: {
        title: 'Three-Phase Balanced Motor Load Power & Energy Analysis (400V / 25A)',
        standard: 'IEEE 141 / IEC 60038',
        summary: 'Determination of active, reactive, and apparent power with explicit W/kW and VA/kVA unit conversion factors.',
        inputs: [
          { label: 'Line-to-line RMS voltage VL', value: '400.0', unit: 'V' },
          { label: 'Line RMS current IL', value: '25.0', unit: 'A' },
          { label: 'Load power factor cos φ', value: '0.85', unit: '[-]' },
        ],
        relations: [
          { name: 'Apparent Power', formula: 'S = (√3 · VL · IL) / 1000', clause: 'IEEE 141' },
          { name: 'Active Real Power', formula: 'P = S · cos φ = (√3 · VL · IL · cos φ) / 1000', clause: 'Real Work Power' },
          { name: 'Reactive Power', formula: 'Q = S · sin φ = S · √(1 - cos² φ)', clause: 'Magnetizing Reactive' },
          { name: 'Power Triangle Check', formula: 'S = √(P² + Q²)', clause: 'Complex Power Proof' },
        ],
        intermediates: [
          { label: 'Displacement factor sin φ', value: '0.5268', unit: '[-]', note: '√(1 - 0.85²)' },
          { label: 'Unscaled apparent power', value: '17,321', unit: 'VA', note: '√3 · 400 · 25' },
          { label: 'Unscaled active power', value: '14,722', unit: 'W', note: '17,320.5 · 0.85' },
          { label: 'Unscaled reactive power', value: '9,125', unit: 'VAR', note: '17,320.5 · 0.5268' },
        ],
        result: {
          label: 'Active, Reactive & Apparent Power',
          value: 'P = 14.72 kW | S = 17.32 kVA | Q = 9.12 kVAR',
          limit: 'cos φ = 0.85 (Industrial compliance threshold ≥ 0.85)',
          status: 'PASS',
          margin: 'W/kW and VA/kVA scaling verified; power triangle closure S = √(P²+Q²) confirmed',
        },
      },
    },
  },
  'fluid-dynamics': {
    formula: 'Q = A \\cdot v, \\quad \\text{Re} = \\frac{\\rho v D}{\\mu}, \\quad \\Delta p = f \\frac{L}{D} \\frac{\\rho v^2}{2}, \\quad h_f = \\frac{\\Delta p}{\\rho g}',
    formulaNote: 'Continuity equation, Reynolds number regime classification (laminar Re < 2300, transition 2300-4000, turbulent Re > 4000), and Darcy-Weisbach frictional head/pressure loss.',
    standards: ['Darcy-Weisbach (ISO 5167)', 'Hydraulic Institute (HIS)', 'Crane Technical Paper 410', 'Moody / Colebrook-White'],
    assumptions: [
      'Incompressible Newtonian fluid flow with constant physical density ρ and dynamic viscosity μ',
      'Laminar regime strictly Re < 2300 governed by Hagen-Poiseuille analytical solution: f = 64 / Re',
      'Turbulent regime Re > 4000 governed by implicit Colebrook-White equation or explicit Haaland / Swamee-Jain approximation based on pipe relative roughness ε/D',
      'Critical transition zone (2300 ≤ Re ≤ 4000): Flow alternates intermittently between laminar bursts and turbulent eddies; solver applies conservative turbulent envelope to avoid non-physical pressure drop underestimation',
    ],
    workedExample: {
      title: 'Worked example — Water Flow in Commercial Steel Pipe (DN50, L = 100 m, v = 1.8 m/s, T = 20°C)',
      result: 'Re = 89,660 (turbulent regime, Re > 4000). Relative roughness ε/D = 0.0009 yields Darcy friction factor f = 0.0218, generating frictional pressure drop Δp = 70.5 kPa (head loss hf = 7.20 m of water).',
      block: {
        title: 'Industrial Water Piping Darcy-Weisbach Friction Loss (DN50 Steel)',
        standard: 'Crane TP 410 / ISO 5167 / Hydraulic Institute',
        summary: 'Determination of Reynolds regime, Darcy friction factor f, and total hydrodynamic pressure drop for pumped water at 20 °C.',
        inputs: [
          { label: 'Internal pipe diameter D', value: '50.0', unit: 'mm' },
          { label: 'Total pipe length L', value: '100.0', unit: 'm' },
          { label: 'Mean flow velocity v', value: '1.80', unit: 'm/s' },
          { label: 'Fluid density ρ (water @ 20°C)', value: '998.2', unit: 'kg/m³' },
          { label: 'Dynamic viscosity μ', value: '1.002e-3', unit: 'Pa·s' },
          { label: 'Absolute wall roughness ε (commercial steel)', value: '0.045', unit: 'mm' },
        ],
        relations: [
          { name: 'Reynolds Number', formula: 'Re = (ρ · v · D) / μ', clause: 'Regime Boundary Check' },
          { name: 'Relative Roughness', formula: 'ε / D', clause: 'Moody Parameter' },
          { name: 'Darcy Friction Factor (Turbulent)', formula: '1/√f = -1.8 · log10[ (ε/(3.7·D))^1.11 + 6.9/Re ]', clause: 'Haaland Equation' },
          { name: 'Darcy-Weisbach Pressure Loss', formula: 'Δp = f · (L / D) · (ρ · v² / 2)', clause: 'Crane TP 410 Eq. 1-4' },
          { name: 'Head Loss', formula: 'hf = Δp / (ρ · g)', clause: 'Hydraulic Head' },
        ],
        intermediates: [
          { label: 'Volumetric flow rate Q', value: '3.53', unit: 'L/s', note: 'v · π·D² / 4' },
          { label: 'Reynolds number Re', value: '89,660', unit: '[-]', note: 'Re > 4000 (Fully turbulent regime)' },
          { label: 'Relative pipe roughness ε/D', value: '0.00090', unit: '[-]', note: '0.045 / 50.0' },
          { label: 'Darcy friction factor f', value: '0.0218', unit: '[-]', note: 'Haaland / Colebrook solution' },
        ],
        result: {
          label: 'Frictional Pressure Drop Δp & Head Loss hf',
          value: 'Δp = 70.5 kPa (0.705 bar) | hf = 7.20 m',
          limit: 'Re = 89,660 > 4000 (Turbulent, well outside unstable 2300-4000 transition zone)',
          status: 'PASS',
          margin: 'Deterministic Darcy-Weisbach solution verified',
        },
      },
    },
  },
  'fits-tolerances': {
    formula: 'T_D = |ES - EI|, \\quad T_d = |es - ei|, \\quad C_{\\max} = ES - ei, \\quad C_{\\min} = EI - es',
    formulaNote: 'ISO 286-1 system of limits and fits, fundamental deviations, and standard international tolerance grades (IT01 to IT18).',
    standards: ['ISO 286-1:2010', 'ISO 286-2', 'DIN 7154 / DIN 7155'],
    assumptions: [
      'Standard reference temperature of 20 °C (68 °F) for dimensional inspection per ISO 1',
      'Hole basis system (H) or shaft basis system (h) for standardized tooling economy',
      'Fit type classified deterministically: Clearance (Cmin ≥ 0), Interference (Cmax ≤ 0), or Transition',
    ],
    workedExample: {
      title: 'Worked example — ISO 286-1 Hole Basis Fit (Ø50 H7/h6)',
      result: 'Nominal diameter D = 50.0 mm with Hole 50 H7 (ES = +0.025 mm, EI = 0.000 mm) and Shaft 50 h6 (es = 0.000 mm, ei = -0.016 mm) yields max clearance Cmax = +0.041 mm and min clearance Cmin = 0.000 mm. Fit classified as Clearance Fit (Locational Clearance, PASS).',
      block: {
        title: 'ISO 286 Standard Fit Verification (Ø50 H7/h6)',
        standard: 'ISO 286-1:2010 / ISO 286-2 / DIN 7154',
        summary: 'Standard hole-basis locational clearance fit calculation for cylindrical joint at reference temperature 20 °C.',
        inputs: [
          { label: 'Nominal diameter D', value: '50.0', unit: 'mm' },
          { label: 'Hole tolerance class', value: 'H7', unit: 'ISO 286' },
          { label: 'Shaft tolerance class', value: 'h6', unit: 'ISO 286' },
          { label: 'Basis system', value: 'Hole basis (H)', unit: 'ISO 286-1' },
          { label: 'Reference temperature T0', value: '20.0', unit: '°C' },
          { label: 'Standard step range', value: '30 < D ≤ 50', unit: 'mm' },
        ],
        relations: [
          { name: 'Standard Tolerance Factor', formula: 'i = 0.45 · D^(1/3) + 0.001 · D  [μm]', clause: 'ISO 286-1 Clause 5.2' },
          { name: 'Hole Tolerance (IT7)', formula: 'TD = 16 · i = 25 μm = 0.025 mm', clause: 'ISO 286-1 Table 1' },
          { name: 'Shaft Tolerance (IT6)', formula: 'Td = 10 · i = 16 μm = 0.016 mm', clause: 'ISO 286-1 Table 1' },
          { name: 'Maximum Clearance', formula: 'Cmax = ES - ei = +0.025 - (-0.016) = +0.041 mm', clause: 'ISO 286-1 Clause 3.2' },
          { name: 'Minimum Clearance', formula: 'Cmin = EI - es = 0.000 - 0.000 = 0.000 mm', clause: 'ISO 286-1 Clause 3.2' },
        ],
        intermediates: [
          { label: 'Geometric mean diameter Dgm', value: '38.73', unit: 'mm', note: 'Dgm = sqrt(30 · 50)' },
          { label: 'Tolerance factor i', value: '1.561', unit: 'μm', note: 'i = 0.45·(38.73)^(1/3) + 0.001·38.73' },
          { label: 'Hole size limits [Dmin, Dmax]', value: '[50.000, 50.025]', unit: 'mm', note: 'ES = +0.025 mm, EI = 0.000 mm' },
          { label: 'Shaft size limits [dmin, dmax]', value: '[49.984, 50.000]', unit: 'mm', note: 'es = 0.000 mm, ei = -0.016 mm' },
        ],
        result: {
          label: 'Fit Classification & Clearance Band',
          value: 'Clearance Fit (Cmin = 0.000 mm, Cmax = +0.041 mm)',
          limit: 'Cmin ≥ 0.000 mm (Non-negative clearance threshold)',
          status: 'PASS',
          margin: 'Cmin = 0.000 mm, Cmax = 0.041 mm (h6/H7 locational clearance)',
        },
      },
    },
  },
  aluminum: {
    formula: 'm\' = \\frac{A \\cdot \\rho}{1000} \\quad [\\text{kg/m}], \\quad M = m\' \\cdot \\frac{L}{1000} \\quad [\\text{kg}]',
    formulaNote: 'EN 755-9 linear mass per meter and cut bar mass based on solid cross-section area A (mm²), certified alloy density ρ (g/cm³), and cut length L (mm).',
    standards: ['EN 755-9:2016', 'EN 12020-2:2016', 'ISO 209:2007', 'EN 573-3'],
    assumptions: [
      'Alloy density certified per ISO 209 / EN 573-3 chemical composition limits',
      'Dimensional extrusion tolerances conform to EN 12020-2 precision standard',
      'Permissible mass deviation restricted to ±5.0% Class A tolerance per EN 755-9',
    ],
    workedExample: {
      title: 'Worked example — Extruded T-Slot 40×40 Profile (EN AW-6063-T6, L = 2500 mm)',
      result: 'Solid cross-section area A = 648.5 mm² with alloy density ρ = 2.70 g/cm³ yields linear mass m\' = 1.751 kg/m and total bar mass M = 4.378 kg. Nominal wall thickness t = 2.20 mm complies with minimum limit 1.95 mm (PASS).',
      block: {
        title: 'Structural Aluminum T-Slot Profile Mass & Tolerance (40×40 Heavy)',
        standard: 'EN 755-9:2016 / EN 12020-2:2016 / ISO 209',
        summary: 'Cross-sectional solid area, linear mass per meter, cut bar mass, and precision dimensional tolerance verification for EN AW-6063-T6 architectural alloy.',
        inputs: [
          { label: 'Profile geometry', value: '40×40 Modular Heavy', unit: 'EN 12020-2' },
          { label: 'Solid cross-section area A', value: '648.5', unit: 'mm²' },
          { label: 'Alloy designation', value: 'EN AW-6063-T6 (AlMg0.7Si)', unit: 'EN 573-3' },
          { label: 'Certified alloy density ρ', value: '2.700', unit: 'g/cm³' },
          { label: 'Cut bar length L', value: '2500.0', unit: 'mm' },
          { label: 'Nominal wall thickness t', value: '2.20', unit: 'mm' },
          { label: 'Wall tolerance class', value: 'EN 12020-2 Precision (±0.25 mm)', unit: 'Tab. 3' },
          { label: 'Mass tolerance class', value: 'Class A (±5.0%)', unit: 'EN 755-9' },
        ],
        relations: [
          { name: 'Linear Mass per Meter', formula: 'm\' = (A · ρ) / 1000  [kg/m]', clause: 'EN 755-9:2016 Clause 4.2' },
          { name: 'Total Bar Mass', formula: 'M = m\' · (L / 1000)  [kg]', clause: 'EN 755-1 / ISO 209' },
          { name: 'Wall Thickness Bound', formula: 'tmin = tnom - Δt ≤ tactual', clause: 'EN 12020-2:2016 Table 3' },
          { name: 'Linear Weight Window', formula: 'm\'min ≤ m\' ≤ m\'max  (m\' ± 5.0%)', clause: 'EN 755-9:2016 Clause 4.3' },
        ],
        intermediates: [
          { label: 'Net piece volume V', value: '1.621×10^6', unit: 'mm³', note: 'V = A · L = 648.5 · 2500' },
          { label: 'Minimum allowable wall tmin', value: '1.95', unit: 'mm', note: '2.20 mm - 0.25 mm tolerance' },
          { label: 'Section moment of inertia Ix', value: '9.24', unit: 'cm⁴', note: 'Biaxial symmetry in 40×40 core' },
          { label: 'Allowable linear weight band', value: '1.663 – 1.838', unit: 'kg/m', note: '±5% tolerance window per EN 755-9' },
        ],
        result: {
          label: 'Extrusion Linear Mass m\' & Cut Bar Mass M',
          value: 'm\' = 1.751 kg/m | M = 4.378 kg',
          limit: 'm\' ∈ [1.663, 1.838] kg/m (EN 755-9 ±5% mass band)',
          status: 'PASS',
          margin: 'Nominal m\' = 1.751 kg/m within ±5% tolerance band',
        },
      },
    },
  },
  'profile-weight': {
    formula: 'm\' = \\frac{A \\cdot \\rho}{1000} \\quad [\\text{kg/m}], \\quad M = m\' \\cdot \\frac{L}{1000} \\quad [\\text{kg}]',
    formulaNote: 'EN 755-9 linear mass per meter and cut bar mass based on solid cross-section area A (mm²), certified alloy density ρ (g/cm³), and cut length L (mm).',
    standards: ['EN 755-9:2016', 'EN 12020-2:2016', 'ISO 209:2007', 'EN 573-3'],
    assumptions: [
      'Alloy density certified per ISO 209 / EN 573-3 chemical composition limits',
      'Dimensional extrusion tolerances conform to EN 12020-2 precision standard',
      'Permissible mass deviation restricted to ±5.0% Class A tolerance per EN 755-9',
    ],
    workedExample: {
      title: 'Worked example — Extruded T-Slot 40×40 Profile (EN AW-6063-T6, L = 2500 mm)',
      result: 'Solid cross-section area A = 648.5 mm² with alloy density ρ = 2.70 g/cm³ yields linear mass m\' = 1.751 kg/m and total bar mass M = 4.378 kg for L = 2500 mm. Complies with EN 755-9 linear mass tolerance band [1.663, 1.838] kg/m (PASS).',
      block: {
        title: 'Structural Aluminum T-Slot Profile Mass & Tolerance (40×40 Heavy)',
        standard: 'EN 755-9:2016 / EN 12020-2:2016 / ISO 209',
        summary: 'Cross-sectional solid area, linear mass per meter, cut bar mass, and mass tolerance verification for EN AW-6063-T6 architectural alloy.',
        inputs: [
          { label: 'Profile geometry', value: '40×40 Modular Heavy', unit: 'EN 12020-2' },
          { label: 'Solid cross-section area A', value: '648.5', unit: 'mm²' },
          { label: 'Alloy designation', value: 'EN AW-6063-T6 (AlMg0.7Si)', unit: 'EN 573-3' },
          { label: 'Certified alloy density ρ', value: '2.700', unit: 'g/cm³' },
          { label: 'Cut bar length L', value: '2500.0', unit: 'mm' },
          { label: 'Nominal wall thickness t', value: '2.20', unit: 'mm' },
          { label: 'Wall tolerance class', value: 'EN 12020-2 Precision (±0.25 mm)', unit: 'Tab. 3' },
          { label: 'Mass tolerance class', value: 'Class A (±5.0%)', unit: 'EN 755-9' },
        ],
        relations: [
          { name: 'Linear Mass per Meter', formula: 'm\' = (A · ρ) / 1000  [kg/m]', clause: 'EN 755-9:2016 Clause 4.2' },
          { name: 'Total Bar Mass', formula: 'M = m\' · (L / 1000)  [kg]', clause: 'EN 755-1 / ISO 209' },
          { name: 'Wall Thickness Bound', formula: 'tmin = tnom - Δt ≤ tactual', clause: 'EN 12020-2:2016 Table 3' },
          { name: 'Linear Weight Window', formula: 'm\'min ≤ m\' ≤ m\'max  (m\' ± 5.0%)', clause: 'EN 755-9:2016 Clause 4.3' },
        ],
        intermediates: [
          { label: 'Net piece volume V', value: '1.621×10^6', unit: 'mm³', note: 'V = A · L = 648.5 · 2500' },
          { label: 'Minimum allowable wall tmin', value: '1.95', unit: 'mm', note: '2.20 mm - 0.25 mm tolerance' },
          { label: 'Section moment of inertia Ix', value: '9.24', unit: 'cm⁴', note: 'Biaxial symmetry in 40×40 core' },
          { label: 'Allowable linear weight band', value: '1.663 – 1.838', unit: 'kg/m', note: '±5% tolerance window per EN 755-9' },
        ],
        result: {
          label: 'Extrusion Linear Mass m\' & Cut Bar Mass M',
          value: 'm\' = 1.751 kg/m | M = 4.378 kg',
          limit: 'm\' ∈ [1.663, 1.838] kg/m (EN 755-9 ±5% mass band)',
          status: 'PASS',
          margin: 'Nominal m\' = 1.751 kg/m within ±5% tolerance band',
        },
      },
    },
  },
  'periodic-table': {
    formula: '\\text{Molar Mass} = \\sum_{i} n_i M_i, \\quad \\rho = \\frac{m}{V}, \\quad \\text{Valence Electron Shells}',
    formulaNote: 'IUPAC standard atomic weights, electron configurations, crystal structures, and thermophysical properties.',
    standards: ['IUPAC Standard Atomic Weights', 'NIST Standard Reference Database'],
    assumptions: [
      'Standard temperature and pressure (STP: 298.15 K, 100 kPa) for density and phase states',
      'Terrestrial isotopic abundance used for standard relative atomic mass values',
    ],
  },
  'wind-tunnel': {
    formula: 'F_D = \\frac{1}{2} \\rho v^2 C_D A, \\quad F_L = \\frac{1}{2} \\rho v^2 C_L A, \\quad P_{\\text{aero}} = F_D \\cdot v',
    formulaNote: 'Aerodynamic drag force FD, lift force FL, drag coefficient CD, and aerodynamic power loss Paero in incompressible/compressible flow.',
    standards: ['ISO 5801 (Aerodynamic testing)', 'SAE J1594 (Vehicle aerodynamics)', 'NASA SP-367'],
    assumptions: [
      'Boundary layer transition and skin friction coefficient computed using Reynolds number',
      'Frontal reference area A measured perpendicular to incoming relative velocity vector',
      'Air density ρ calibrated for ambient atmospheric pressure and temperature',
    ],
    workedExample: {
      title: 'Worked example — Automotive Profile (v = 120 km/h = 33.3 m/s, CD = 0.28, A = 2.2 m², ρ = 1.225 kg/m³)',
      result: 'Dynamic pressure q = 680.6 Pa, Aerodynamic Drag FD = 419.2 N, requiring aerodynamic propulsion power Paero = 13.97 kW.',
    },
  },
  'heat-sink': {
    formula: 'R_{\\theta,sa} = \\frac{T_j - T_a}{P} - R_{\\theta,jc} - R_{\\theta,cs}, \\quad R_{\\theta,\\text{conv}} = \\frac{1}{h \\cdot A_{\\text{fin}}}',
    formulaNote: 'Junction-to-ambient thermal resistance network, forced/natural convection heat transfer coefficient h, and fin efficiency ηf.',
    standards: ['JEDEC JESD51 (Thermal measurement)', 'MIL-HDBK-251', 'IEEE Thermal Standards'],
    assumptions: [
      '1D steady-state thermal resistance network through TIM (Thermal Interface Material) interface',
      'Uniform heat flux distribution across heat sink base plate',
      'Convective heat transfer coefficient h calibrated for natural convection (5-25 W/m²K) or forced air (20-100 W/m²K)',
    ],
    workedExample: {
      title: 'Worked example — Power Inverter Transistor (P = 45 W, Tj,max = 125 °C, Ta = 40 °C, Rjc = 0.5 K/W, Rcs = 0.3 K/W)',
      result: 'Maximum allowable sink-to-ambient thermal resistance Rsa = (125-40)/45 - 0.8 = 1.09 K/W, sizing an extruded aluminum fin pack with A = 0.085 m².',
    },
  },
  'hvac-load': {
    formula: '\\dot{Q}_{\\text{sensible}} = 1.23 \\cdot \\dot{V} \\cdot \\Delta T, \\quad \\dot{Q}_{\\text{total}} = U \\cdot A \\cdot \\Delta T_{\\text{cltd}} + \\dot{Q}_{\\text{solar}} + \\dot{Q}_{\\text{internal}}',
    formulaNote: 'ASHRAE cooling and heating load calculation, building envelope overall U-factor, solar heat gain coefficient (SHGC), and sensible/latent heat breakdown.',
    standards: ['ASHRAE Fundamentals Handbook', 'ISO 52000 (Energy performance of buildings)', 'EN 12831'],
    assumptions: [
      'Steady-state heat transfer through building envelope layers (insulation, brick, glazing)',
      'Cooling Load Temperature Difference (CLTD) accounts for thermal mass time lag',
      'Internal heat gains include occupant sensible/latent metabolic rate and equipment wattage',
    ],
    workedExample: {
      title: 'Worked example — Production Office Space (Area = 120 m², ΔT = 15 K, Occupants = 10, Equipment = 3 kW)',
      result: 'Envelope transmission = 4.2 kW, Ventilation sensible = 2.2 kW, Internal load = 4.3 kW -> Total design cooling load = 10.7 kW (3.05 Tons Refrigeration).',
    },
  },
  'aerospace-dynamics': {
    formula: 'M = \\frac{v}{a} = \\frac{v}{\\sqrt{\\gamma R T}}, \\quad q = \\frac{1}{2} \\gamma p M^2, \\quad \\Delta v = I_{\\text{sp}} g_0 \\ln\\left(\\frac{m_0}{m_f}\\right)',
    formulaNote: 'Compressible aerodynamic Mach number M, dynamic pressure q, total temperature recovery, and Tsiolkovsky rocket equation.',
    standards: ['ICAO Standard Atmosphere (ISA)', 'NASA SP-8000 Series', 'AIAA Aerospace Standards'],
    assumptions: [
      'Ideal gas ratio of specific heats γ = 1.4 for atmospheric flight',
      'Atmospheric properties vary per 1976 US Standard Atmosphere barometric lapse rate',
      'Rocket propellant mass ratio m0/mf determines orbital delta-v without drag/gravity losses',
    ],
    workedExample: {
      title: 'Worked example — High Altitude Flight (Altitude = 10,000 m, v = 240 m/s = 864 km/h)',
      result: 'Temperature T = 223.25 K, speed of sound a = 299.5 m/s, Mach M = 0.801 (subsonic cruise), dynamic pressure q = 11.95 kPa.',
    },
  },
  'cad-editor': {
    formula: '\\mathbf{P}(u) = \\sum_{i=0}^n B_{i,n}(u) \\mathbf{P}_i, \\quad \\mathbf{T}_{\\text{matrix}} = \\begin{bmatrix} \\mathbf{R}_{3\\times3} & \\mathbf{t}_{3\\times1} \\\\ \\mathbf{0} & 1 \\end{bmatrix}',
    formulaNote: 'Bézier / B-Spline parametric curve generation, 2D constraint solver (coincident, parallel, tangent), and homogeneous geometric transformation.',
    standards: ['ISO 10303 (STEP AP214/AP242)', 'AutoCAD DXF Reference', 'ASME Y14.5 (GD&T)'],
    assumptions: [
      'Right-handed Cartesian coordinate system with millimeter-exact numerical precision',
      'Geometric constraint DAG (Directed Acyclic Graph) resolved via Newton-Raphson relaxation',
      'DXF entity export formatted per AC1015 (AutoCAD 2000+) specification',
    ],
    workedExample: {
      title: 'Worked example — Tangent Arc & Line Parametric Constraint',
      result: 'Resolves center point of R25 fillet arc tangent to line y = 2x + 10 within numerical tolerance < 10⁻⁶ mm.',
    },
  },
  'simulation-fea': {
    formula: '[K]\\{u\\} = \\{F\\}, \\quad \\sigma_{\\text{vM}} = \\sqrt{\\frac{1}{2}\\left[(\\sigma_1-\\sigma_2)^2 + (\\sigma_2-\\sigma_3)^2 + (\\sigma_3-\\sigma_1)^2\\right]}, \\quad S_F = \\frac{S_y}{\\sigma_{\\max}}',
    formulaNote: 'Beta 3D Linear Elastic Finite Element Analysis (FEA): surface/boundary stress tensor integration, nodal displacement field {u}, von Mises equivalent stress, and material yield safety factor (SF).',
    standards: ['NAFEMS Benchmark Guidelines', 'ASTM E8/E8M (Tensile Testing Properties)', 'ISO 6892-1 (Metallic Materials)'],
    assumptions: [
      'Beta approximate formulation: Designed for educational & preliminary evaluation (not a certified replacement for commercial solvers like ANSYS/Abaqus)',
      'Small displacement / small strain linear-elastic isotropic material response (Hooke law: σ = E·ε)',
      'Fixed boundary plane eliminates rigid body motion; stress concentration factors applied near fixed constraints and geometric transitions',
    ],
    workedExample: {
      title: 'Worked example — Aerospace L-Bracket (Al6061-T6, E = 68.9 GPa, Sy = 276 MPa, Tip Load Fy = -5 kN)',
      result: 'Beta FEA solver computes peak von Mises stress σvM = 138.4 MPa at constraint root with max deflection δ = 0.42 mm, giving Safety Factor SF = 2.00 (SAFE status).',
    },
  },
  'reducer-lubrication': {
    formula: 'h_{\\min} = 2.65 R\' \\frac{(G^*)^{0.54} (U^*)^{0.70}}{(W^*)^{0.13}}, \\quad Q_{\\text{heat}} = P_{\\text{in}} (1 - \\eta) \\le k_{\\text{th}} A_{\\text{housing}} (T_{\\text{oil}} - T_{\\text{amb}})',
    formulaNote: 'Dowson-Higginson Elastohydrodynamic Lubrication (EHL) minimum film thickness hmin, ISO VG viscosity selection, and thermal equilibrium sump balance.',
    standards: ['ISO 14179 (Gearbox thermal capacity)', 'DIN 51517-3 (CLP Gear oils)', 'AGMA 9005-E02'],
    assumptions: [
      'Film thickness parameter Λ = hmin / √(Rq1² + Rq2²) ≥ 2.0 for full fluid film lubrication',
      'Operating oil sump temperature maintained ≤ 80 °C to prevent rapid lubricant oxidation',
      'Thermal housing dissipation based on ambient air velocity and cooling fin surface area',
    ],
    workedExample: {
      title: 'Worked example — Industrial Helical Reducer (Pin = 22 kW, η = 0.96, Housing Area = 1.4 m², Tamb = 25 °C)',
      result: 'Heat generated = 880 W. Natural convection dissipation k_th = 18 W/m²K yields steady-state oil sump temperature Toil = 59.9 °C (well within ISO VG 220 limit).',
    },
  },
  'chemistry-reactions': {
    formula: 'aA + bB \\rightarrow cC + dD, \\quad \\Delta H_{\\text{rxn}}^\\circ = \\sum n_p \\Delta H_f^\\circ(\\text{prod}) - \\sum n_r \\Delta H_f^\\circ(\\text{react})',
    formulaNote: 'Stoichiometric molar balance, limiting reagent determination, standard enthalpy of reaction, and Gibbs free energy ΔG = ΔH - TΔS.',
    standards: ['IUPAC Compendium of Chemical Terminology', 'NIST Chemistry WebBook'],
    assumptions: [
      'Law of conservation of mass strictly enforced in stoichiometric equation',
      'Enthalpy values referenced to standard state (298.15 K, 100 kPa)',
      'Ideal gas behavior assumed for gaseous reactant and product phases',
    ],
    workedExample: {
      title: 'Worked example — Combustion of Methane (CH4 + 2O2 -> CO2 + 2H2O)',
      result: 'Standard enthalpy ΔH°rxn = -890.3 kJ/mol (exothermic), consuming 2.0 mol O2 per mol CH4.',
    },
  },
  'unit-converter': {
    formula: 'V_{\\text{target}} = (V_{\\text{source}} \\times F_{\\text{mult}}) + F_{\\text{offset}}, \\quad [M][L]^a [T]^b [\\Theta]^c',
    formulaNote: 'High-precision IEEE 754 floating-point dimensional analysis across SI, Imperial, US Customary, and CGS unit systems.',
    standards: ['ISO 80000 (Quantities and units)', 'NIST Special Publication 811', 'BIPM SI Brochure'],
    assumptions: [
      'Conversion factors referenced from certified NIST/BIPM standard definitions',
      'Temperature offset factors (°C, °F, K, °R) applied after multiplicative scaling',
      'Numerical rounding maintains significant figures per engineering measurement convention',
    ],
    workedExample: {
      title: 'Worked example — Pressure Unit Conversion (10.0 bar)',
      result: 'Converts deterministically to 1.000 MPa, 1000.0 kPa, 145.038 psi, 9.869 atm, and 7500.6 mmHg.',
    },
  },
  'cost-estimator': {
    formula: 'C_{\\text{total}} = C_{\\text{material}} + \\sum_{i} (t_i \\cdot R_{\\text{machine},i}) + C_{\\text{tooling}} + C_{\\text{overhead}}',
    formulaNote: 'Activity-based manufacturing costing for CNC milling, turning, sheet laser cutting, and surface treatment.',
    standards: ['DFMA (Design for Manufacture and Assembly)', 'VDI 2235', 'ISO 14040'],
    assumptions: [
      'Machine hourly rates amortize capital depreciation, power, maintenance, and operator labor',
      'Raw material stock nesting factor and machining chip scrap allowance accounted for in billet volume',
      'Setup and programming non-recurring engineering (NRE) amortized across production batch size N',
    ],
  },
  'ohms-law': {
    formula: 'V = I \\cdot R, \\quad P = V \\cdot I = I^2 \\cdot R = \\frac{V^2}{R}',
    formulaNote: 'Fundamental physical relations (Ohm, 1827 / Joule, 1841) for DC and purely resistive AC circuits connecting potential difference (V), current (I), resistance (R), and dissipated power (P).',
    standards: ['IEC 60027-1 (Letter symbols in electrical technology)', 'ISO 80000-6 (Electromagnetism)', 'SI Base Units (BIPM)'],
    assumptions: [
      'Ohmic linear conductor with constant electrical resistance at operating temperature',
      'Temperature drift neglected (constant ambient temperature 20 °C)',
      'Steady-state DC circuit or in-phase AC resistive circuit (power factor cos φ = 1.0)',
    ],
    workedExample: {
      title: 'Worked example — 24V DC Industrial Bus with 120 Ω Burden Resistor',
      result: 'Calculates loop current I = 0.200 A (200 mA) and thermal power dissipation P = 4.80 W.',
      block: {
        title: 'Industrial 24V DC Control Loop Resistor Analysis',
        standard: 'IEC 60027-1 / ISO 80000-6',
        summary: 'Direct evaluation of circuit loop current and thermal power dissipation across a standard 120 Ω precision resistor under 24 V DC bus potential.',
        inputs: [
          { label: 'Supply voltage V', value: '24.00', unit: 'V' },
          { label: 'Loop resistance R', value: '120.0', unit: 'Ω' },
        ],
        relations: [
          { name: 'Current (Ohm’s Law)', formula: 'I = V / R', clause: 'Ohm 1827 / IEC 60027' },
          { name: 'Dissipated Power', formula: 'P = V · I = V² / R', clause: 'Joule’s Law / ISO 80000-6' },
        ],
        intermediates: [
          { label: 'Current in milliamperes', value: '200.0', unit: 'mA', note: 'I = 24 / 120 = 0.200 A' },
          { label: 'Square of voltage V²', value: '576.0', unit: 'V²' },
        ],
        result: {
          label: 'Electric power dissipation P',
          value: '4.80 W',
          limit: '≤ 10.0 W (resistor rating)',
          status: 'PASS',
          margin: '52% power margin',
        },
      },
    },
  },
  'voltage-drop': {
    formula: '\\rho(T) = \\rho_{20} [1 + \\alpha(T - 20^\\circ\\text{C})], \\quad \\Delta V = \\frac{2 \\cdot L \\cdot I \\cdot \\rho(T) \\cdot \\cos\\phi}{A} \\quad (\\text{Single-phase}), \\quad \\Delta V = \\frac{\\sqrt{3} \\cdot L \\cdot I \\cdot \\rho(T) \\cdot \\cos\\phi}{A} \\quad (\\text{Three-phase})',
    formulaNote: 'Conductor line impedance and voltage drop analysis per IEC 60364-5-52 and NEC Article 210/215. Incorporates temperature coefficient α = 0.00393 / °C for copper. Note: 20°C gives reference baseline (2.48%); operating temperature (e.g. 70°C under continuous full load) elevates resistivity to ρ70 ≈ 0.02130 Ω·mm²/m and drop to 2.96%, approaching the 3.00% branch circuit threshold.',
    standards: ['IEC 60364-5-52:2009', 'NFPA 70 / NEC 210.19(A) & 215.2(A)', 'DIN VDE 0100-520', 'IEC 60228 (Conductor resistance)'],
    assumptions: [
      'Standard reference temperature 20°C: ρ20 = 0.0178 Ω·mm²/m for commercial copper (or 0.01724 for annealed pure copper)',
      'Operating temperature correction applied via linear thermal model: ρ(T) = ρ20 · [1 + α · (T - 20°C)]',
      'For cross-sections A < 50 mm², inductive reactance XL is negligible; for A ≥ 50 mm² or low power factor, complex AC impedance Z = R·cos φ + XL·sin φ must be evaluated',
      'Maximum allowable voltage drop typically ≤ 3.0% for branch circuits, ≤ 5.0% for total feeder + branch circuit',
    ],
    workedExample: {
      title: 'Worked example — 230V Single-Phase Line (25 m, 16 A, 2.5 mm² Cu at 20°C and 70°C)',
      result: 'Reference 20°C: ΔV = 5.70 V (2.48% ≤ 3.00% limit, PASS, 0.52% margin). Operating 70°C: ρ70 = 0.02130 Ω·mm²/m yields ΔV = 6.82 V (2.96% ≤ 3.00% limit, PASS, 0.04% critical margin).',
      block: {
        title: 'Single-Phase Branch Circuit Voltage Drop (230 V / 16 A, 20°C vs 70°C)',
        standard: 'IEC 60364-5-52 / DIN VDE 0100-520',
        summary: 'Verification of terminal voltage drop across a 25-meter 2.5 mm² copper cable delivering 16 A at 230 V, contrasting 20°C reference and 70°C operating conditions.',
        inputs: [
          { label: 'System voltage V_nom', value: '230.0', unit: 'V' },
          { label: 'Line current I', value: '16.00', unit: 'A' },
          { label: 'One-way cable length L', value: '25.0', unit: 'm' },
          { label: 'Conductor cross-section A', value: '2.50', unit: 'mm²' },
          { label: 'Copper resistivity ρ20 (@ 20°C)', value: '0.0178', unit: 'Ω·mm²/m' },
          { label: 'Conductor operating temperature Top', value: '70.0', unit: '°C' },
          { label: 'Temperature coefficient α', value: '0.00393', unit: '1/°C' },
        ],
        relations: [
          { name: 'Temperature-Corrected Resistivity', formula: 'ρ(T) = ρ20 · [1 + α · (Top - 20)]', clause: 'IEC 60228' },
          { name: 'Reference Voltage Drop (20°C)', formula: 'ΔV20 = (2 · L · I · ρ20) / A', clause: 'IEC 60364-5-52' },
          { name: 'Operating Voltage Drop (70°C)', formula: 'ΔV70 = (2 · L · I · ρ70) / A', clause: 'IEC 60364-5-52' },
          { name: 'Percentage Drop', formula: '%ΔV = (ΔV / V_nom) · 100', clause: 'DIN VDE 0100-520' },
        ],
        intermediates: [
          { label: 'Operating resistivity ρ70', value: '0.02130', unit: 'Ω·mm²/m', note: '0.0178 · [1 + 0.00393 · 50]' },
          { label: 'Loop resistance @ 20°C', value: '0.356', unit: 'Ω', note: '2 · 25 · 0.0178 / 2.5' },
          { label: 'Loop resistance @ 70°C', value: '0.426', unit: 'Ω', note: '2 · 25 · 0.0213 / 2.5' },
          { label: 'Terminal drop @ 20°C', value: '5.70', unit: 'V', note: '16.00 · 0.356 Ω' },
          { label: 'Terminal drop @ 70°C', value: '6.82', unit: 'V', note: '16.00 · 0.426 Ω' },
        ],
        result: {
          label: 'Percentage Voltage Drop %ΔV (20°C / 70°C)',
          value: '2.48% (@ 20°C) | 2.96% (@ 70°C)',
          limit: '≤ 3.00% (Branch Circuit Limit)',
          status: 'PASS',
          margin: '+0.52% margin at 20°C, tightens to +0.04% margin at 70°C operating temp',
        },
      },
    },
  },
  'transformer-calculation': {
    formula: '\\frac{V_p}{V_s} = \\frac{N_p}{N_s} = \\frac{I_s}{I_p}, \\quad P_{\\text{in}} = V_p I_p \\cos\\phi, \\quad P_{\\text{out}} = V_s I_s \\cos\\phi, \\quad \\eta = \\frac{P_{\\text{out}}}{P_{\\text{out}} + P_{\\text{core}} + P_{\\text{cu}}} \\times 100\\%',
    formulaNote: 'Faraday-Maxwell electromagnetic induction for single/three-phase power transformers per IEC 60076. Accounts for primary-to-secondary turns ratio, no-load core magnetic losses (eddy current and hysteresis via Steinmetz model), and load I²R winding copper losses.',
    standards: ['IEC 60076-1 (Power transformers - General)', 'IEEE C57.12.00', 'DIN EN 60076'],
    assumptions: [
      'Sinusoidal steady-state AC excitation below core magnetic saturation flux density (Bmax ≤ 1.6 - 1.7 T for cold-rolled grain-oriented silicon steel)',
      'Primary and secondary winding resistances and leakage reactances evaluated at 75 °C standard reference temperature',
      'Efficiency evaluated under rated kVA capacity at specified load displacement power factor cos φ',
    ],
    workedExample: {
      title: 'Worked example — 10 kVA Industrial Step-Down Transformer (400V to 230V, 50 Hz)',
      result: 'Voltage turns ratio Np/Ns = 1.739. At rated 10 kVA load with cos φ = 0.85 (Pout = 8.50 kW), no-load core loss Pcore = 85 W and full-load winding copper loss Pcu = 175 W yield total loss Ploss = 260 W and high operational efficiency η = 97.03%.',
      block: {
        title: 'Single-Phase Step-Down Power Transformer Rating (10 kVA, 400V / 230V)',
        standard: 'IEC 60076-1:2011 / IEEE C57.12.00',
        summary: 'Determination of winding turns ratio, full-load rated primary and secondary currents, core/copper loss summation, and operating electrical efficiency.',
        inputs: [
          { label: 'Rated apparent power S', value: '10.0', unit: 'kVA' },
          { label: 'Primary voltage Vp', value: '400.0', unit: 'V' },
          { label: 'Secondary voltage Vs', value: '230.0', unit: 'V' },
          { label: 'Load power factor cos φ', value: '0.85', unit: '[-]' },
          { label: 'No-load core magnetic loss Pcore', value: '85.0', unit: 'W' },
          { label: 'Full-load winding copper loss Pcu', value: '175.0', unit: 'W' },
        ],
        relations: [
          { name: 'Turns Ratio', formula: 'a = Np / Ns = Vp / Vs', clause: 'IEC 60076-1 Clause 3.6' },
          { name: 'Rated Secondary Current', formula: 'Is = S / Vs', clause: 'Apparent Power Rating' },
          { name: 'Rated Primary Current', formula: 'Ip = S / Vp', clause: 'Apparent Power Rating' },
          { name: 'Active Output Power', formula: 'Pout = S · cos φ', clause: 'Real Work Power' },
          { name: 'Operating Efficiency', formula: 'η = Pout / (Pout + Pcore + Pcu) · 100', clause: 'IEC 60076-1 Clause 10' },
        ],
        intermediates: [
          { label: 'Voltage transformation ratio a', value: '1.739', unit: '[-]', note: '400 / 230' },
          { label: 'Rated primary current Ip', value: '25.0', unit: 'A', note: '10,000 VA / 400 V' },
          { label: 'Rated secondary current Is', value: '43.48', unit: 'A', note: '10,000 VA / 230 V' },
          { label: 'Active real power Pout', value: '8.50', unit: 'kW', note: '10.0 · 0.85' },
          { label: 'Total power loss Ploss', value: '0.260', unit: 'kW', note: '85 W + 175 W = 260 W' },
        ],
        result: {
          label: 'Transformer Efficiency η & Transformation Ratio a',
          value: 'η = 97.03% | a = 1.739 (400V → 230V)',
          limit: 'IEC 60076 Tier 2 Efficiency Guidelines (η ≥ 96.5%)',
          status: 'PASS',
          margin: '+0.53% above international efficiency benchmark',
        },
      },
    },
  },
  'hooke-law': {
    formula: 'F = k \\cdot x, \\quad U = \\frac{1}{2} k x^2, \\quad \\sigma = E \\cdot \\varepsilon \\le R_{p0.2}',
    formulaNote: 'Fundamental law of linear elasticity (Hooke, 1678 / Young, 1807) relating applied force F, spring stiffness k, deformation displacement x, and stored strain energy U within the proportional elastic limit.',
    standards: ['ISO 6892-1 (Metallic materials - Tensile testing)', 'DIN EN 13906-1 (Helical compression springs)', 'ASTM E8/E8M'],
    assumptions: [
      'Uniaxial stress state under quasi-static loading with homogeneous, isotropic material behavior',
      'Deformation remains strictly within proportional elastic limit (stress σ < Rp0.2) with zero permanent plastic strain',
      'Constant spring rate k with linear force-displacement characteristic across active deflection travel',
    ],
    workedExample: {
      title: 'Worked example — Helical Compression Spring (k = 25 N/mm, x = 40 mm, Spring Steel)',
      result: 'Compressive displacement x = 40.0 mm under applied load generates restoring spring force F = 1000 N (1.00 kN) and stored elastic potential energy U = 20.0 J, operating safely below solid height and material yield limit.',
      block: {
        title: 'Linear Elastic Spring Force & Strain Energy (Helical Spring)',
        standard: 'DIN EN 13906-1 / ISO 6892-1 / Hooke’s Law',
        summary: 'Direct determination of elastic restoring force and internal strain energy stored during 40 mm compression travel of a 25 N/mm mechanical spring.',
        inputs: [
          { label: 'Spring stiffness rate k', value: '25.0', unit: 'N/mm' },
          { label: 'Elastic compression deflection x', value: '40.0', unit: 'mm' },
          { label: 'Spring wire material', value: 'EN 10270-1 SH High-Carbon Spring Steel', unit: 'Grade SH' },
          { label: 'Allowable torsional shear stress τall', value: '750.0', unit: 'MPa' },
        ],
        relations: [
          { name: 'Hooke’s Law (Force)', formula: 'F = k · x', clause: 'Hooke 1678' },
          { name: 'Stored Strain Energy', formula: 'U = (1/2) · k · x²', clause: 'Elastic Potential' },
          { name: 'Equivalent Spring Work', formula: 'W = (1/2) · F · x', clause: 'Virtual Work' },
        ],
        intermediates: [
          { label: 'Restoring spring force F', value: '1000.0', unit: 'N', note: '25.0 N/mm · 40.0 mm = 1.00 kN' },
          { label: 'Deflection squared x²', value: '1600.0', unit: 'mm²' },
          { label: 'Stored elastic potential energy U', value: '20.0', unit: 'J', note: '0.5 · 25.0 · 1600 / 1000' },
        ],
        result: {
          label: 'Elastic Force F & Stored Energy U',
          value: 'F = 1,000 N (1.00 kN) | U = 20.0 J',
          limit: 'Within elastic travel (x ≤ 55 mm solid limit)',
          status: 'PASS',
          margin: 'Linear elastic response confirmed; 0% permanent set',
        },
      },
    },
  },
  'strength-analysis': {
    formula: '\\sigma_{1,2} = \\frac{\\sigma_x + \\sigma_y}{2} \\pm \\sqrt{\\left(\\frac{\\sigma_x - \\sigma_y}{2}\\right)^2 + \\tau_{xy}^2}, \\quad \\sigma_{\\text{vm}} = \\sqrt{\\sigma_1^2 - \\sigma_1 \\sigma_2 + \\sigma_2^2}, \\quad \\tau_{\\max} = \\frac{\\sigma_1 - \\sigma_2}{2}',
    formulaNote: '2D plane stress transformation via Mohr’s circle, principal normal stresses (σ1, σ2), maximum in-plane shear stress (τmax), and von Mises / Tresca equivalent yield failure criteria.',
    standards: ['ISO 6892-1', 'ASME BPVC Section VIII Division 2 (Part 5 Design by Analysis)', 'FKM Guideline (Analytical strength assessment)'],
    assumptions: [
      'Plane stress state (σz = 0, τxz = 0, τyz = 0) typical for thin plates, web panels, and free exterior component surfaces',
      'Homogeneous, isotropic, linear-elastic material behavior up to initial yield point Sy',
      'Distortion energy (von Mises) yield criterion applied for ductile structural metals (steel, aluminum, titanium)',
    ],
    workedExample: {
      title: 'Worked example — Combined Biaxial Plane Stress State (σx = 120 MPa, σy = -40 MPa, τxy = 60 MPa, S355 Steel)',
      result: 'Mohr center σavg = 40.0 MPa, radius R = 100.0 MPa. Principal stresses σ1 = +140.0 MPa, σ2 = -60.0 MPa. von Mises equivalent stress σvm = 177.76 MPa delivers yield safety factor FoS = 2.00 ≥ 1.50 against Sy = 355 MPa (PASS).',
      block: {
        title: 'Biaxial Plane Stress Transformation & von Mises Yield Verification',
        standard: 'ASME BPVC Section VIII Div 2 / FKM Guideline / von Mises',
        summary: 'Transformation of orthogonal normal and shear stresses into principal stresses and evaluation of multi-axial yielding against S355 structural steel.',
        inputs: [
          { label: 'Normal stress σx (tensile)', value: '120.0', unit: 'MPa' },
          { label: 'Normal stress σy (compressive)', value: '-40.0', unit: 'MPa' },
          { label: 'In-plane shear stress τxy', value: '60.0', unit: 'MPa' },
          { label: 'Material grade', value: 'S355 Structural Steel', unit: 'EN 10025-2' },
          { label: 'Yield strength Sy', value: '355.0', unit: 'MPa' },
          { label: 'Required safety factor nreq', value: '1.50', unit: '[-]' },
        ],
        relations: [
          { name: 'Average Normal Stress', formula: 'σavg = (σx + σy) / 2', clause: 'Mohr Center' },
          { name: 'Mohr Circle Radius', formula: 'R = √[ ((σx - σy) / 2)² + τxy² ]', clause: 'Maximum In-Plane Shear' },
          { name: 'Principal Stresses', formula: 'σ1 = σavg + R,  σ2 = σavg - R', clause: 'Principal Planes' },
          { name: 'von Mises Equivalent Stress', formula: 'σvm = √(σ1² - σ1·σ2 + σ2²)', clause: 'Distortion Energy Theory' },
          { name: 'Yield Safety Factor', formula: 'FoS = Sy / σvm', clause: 'Elastic Margin' },
        ],
        intermediates: [
          { label: 'Hydrostatic average stress σavg', value: '40.0', unit: 'MPa', note: '(120 + (-40)) / 2' },
          { label: 'Mohr circle radius R (τmax)', value: '100.0', unit: 'MPa', note: '√[ 80² + 60² ] = 100.0 MPa' },
          { label: 'Major principal stress σ1', value: '140.0', unit: 'MPa', note: '40.0 + 100.0 MPa' },
          { label: 'Minor principal stress σ2', value: '-60.0', unit: 'MPa', note: '40.0 - 100.0 MPa' },
          { label: 'von Mises equivalent stress σvm', value: '177.8', unit: 'MPa', note: '√[ 140² - 140·(-60) + (-60)² ]' },
        ],
        result: {
          label: 'von Mises Stress σvm & Safety Factor FoS',
          value: 'σvm = 177.76 MPa | FoS = 2.00',
          limit: 'FoS ≥ 1.50 (σvm ≤ 236.7 MPa)',
          status: 'PASS',
          margin: '+33.3% safety margin above minimum code requirement (FoS 2.00 vs 1.50)',
        },
      },
    },
  },
  };

const ALIAS: Record<string, string> = {
  aluminum: 'aluminum',
  'profile-weight': 'aluminum',
  gears: 'gears',
  'gears-bearings': 'gears',
  'gearbox-design': 'gears',
  'gear-spur': 'gears',
  'gear-helical': 'gears',
  strength: 'strength-analysis',
  'strength-analysis': 'strength-analysis',
  'transformer': 'transformer-calculation',
  'transformer-calculation': 'transformer-calculation',
  'hooke-law': 'hooke-law',
  'hookes-law': 'hooke-law',
  fluids: 'fluid-dynamics',
  'fluid-dynamics': 'fluid-dynamics',
  'pipe-friction': 'pipe-friction',
  'pressure-drop': 'pipe-friction',
  'pressure-vessel': 'pressure-vessel',
  'column-buckling': 'column-buckling',
  'concrete-reinforcement': 'concrete-reinforcement',
  'planetary-gearbox': 'planetary-gearbox',
  'chain-drive': 'chain-drive',
  'roller-chain-drive': 'chain-drive',
  'belt-drive': 'belt-drive',
  'timing-belt-design': 'belt-drive',
  'v-belt-power': 'belt-drive',
  'sheet-metal': 'sheet-metal',
  'bend-allowance': 'sheet-metal',
  'spring-design': 'spring-design',
  'advanced-spring': 'spring-design',
  'periodic-table': 'periodic-table',
  'cost-estimator': 'cost-estimator',
  'three-phase-power': 'three-phase-power',
  '3-phase-power': 'three-phase-power',
  fasteners: 'fasteners',
  bearings: 'bearings',
  'fits-tolerances': 'fits-tolerances',
  fits: 'fits-tolerances',
  'beam-deflection': 'beam-deflection',
  shafts: 'shafts',
  shaft: 'shafts',
  welding: 'welding',
  'welding-fillet': 'welding',
  'nesting-2d': 'nesting-2d',
  'cutting-optimizer': 'nesting-2d',
  'machining-details': 'machining-details',
  'fatigue-analysis': 'fatigue-analysis',
  'fatigue-advanced': 'fatigue-analysis',
  vibration: 'vibration',
  'digital-logic': 'digital-logic',
  'filter-design': 'filter-design',
  'hardness-converter': 'hardness-converter',
  'motor-selection-std': 'motor-selection-std',
  'wind-tunnel': 'wind-tunnel',
  'heat-sink': 'heat-sink',
  'hvac-load': 'hvac-load',
  'aerospace-dynamics': 'aerospace-dynamics',
  'cad-editor': 'cad-editor',
  'parametric-cad': 'cad-editor',
  'simulation-fea': 'simulation-fea',
  fea: 'simulation-fea',
  'reducer-lubrication': 'reducer-lubrication',
  'chemistry-reactions': 'chemistry-reactions',
  'unit-converter': 'unit-converter',
  converter: 'unit-converter',
  calculator: 'unit-converter',
  'ohms-law': 'ohms-law',
  'voltage-drop': 'voltage-drop',
};

export function getModuleMethod(slug: string): ModuleMethod {
  const key = ALIAS[slug] || slug;
  return (
    CARDS[key] ||
    CARDS[slug] || {
      formula: `${slug.replace(/-/g, ' ').toUpperCase()} — Deterministic Engineering Relations`,
      formulaNote: 'Interactive calculation parameters and mathematical relations are evaluated live in the browser workspace.',
      standards: ['SI Metric System (ISO 80000-1)', 'Mathematical & Physical First Principles'],
      assumptions: [
        'Governed by fundamental physical definitions and recognized engineering equations',
        'Purely deterministic floating-point evaluation without heuristic bias',
        'Verify specific boundary conditions and application safety factors before physical production',
      ],
    }
  );
}

export const RELATED_BY_CATEGORY: Record<string, { href: string; label: string }[]> = {
  mechanical: [
    { href: '/bolt-torque/', label: 'Bolt Torque' },
    { href: '/bearings/', label: 'Bearings' },
    { href: '/gears/', label: 'Gears' },
    { href: '/shafts/', label: 'Shafts' },
    { href: '/fits/', label: 'Fits' },
  ],
  structural: [
    { href: '/beam-deflection/', label: 'Beams' },
    { href: '/column-buckling/', label: 'Buckling' },
    { href: '/strength/', label: 'Strength' },
  ],
  manufacturing: [
    { href: '/cutting-optimizer/', label: 'Cutting' },
    { href: '/nesting-2d/', label: 'Nesting' },
    { href: '/fits/', label: 'Fits' },
  ],
  electrical: [
    { href: '/three-phase-power/', label: '3-Phase' },
    { href: '/ohms-law/', label: 'Ohm' },
    { href: '/voltage-drop/', label: 'V-drop' },
  ],
  fluid: [
    { href: '/fluid-dynamics/', label: 'ΔP' },
    { href: '/pumps/', label: 'Pumps' },
  ],
  science: [
    { href: '/unit-converter/', label: 'Units' },
    { href: '/handbook/', label: 'Handbook' },
  ],
};
