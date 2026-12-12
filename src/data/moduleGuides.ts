/**
 * Server-rendered guide content for the highest-traffic solver pages.
 *
 * The calculators themselves are client-side apps, so without this block a
 * crawler (and a visitor waiting for the bundle) sees little more than a title.
 * Each entry renders as visible text AND as FAQPage JSON-LD — the two must stay
 * identical, which is why they come from one source.
 *
 * Content tier: Normative/Scientific reference text. Every number below is a
 * textbook or standard value (sources named inline); none is produced by a solver.
 */

export interface ModuleGuideFaq {
  q: string;
  a: string;
}

export interface ModuleGuide {
  /** Short visible heading for the guide block. */
  heading: string;
  /** 1–3 sentence plain-language summary of what the tool does. */
  intro: string;
  /** What the calculator checks, one line each. */
  checks: string[];
  faqs: ModuleGuideFaq[];
  /** Hand-picked internal links (calculators, academy, materials). */
  related: { href: string; label: string }[];
}

const GUIDES: Record<string, ModuleGuide> = {
  welding: {
    heading: 'Fillet & groove weld strength — how it works',
    intro:
      'Size a fillet or butt weld for a given load and check its design resistance against Eurocode 3 (EN 1993-1-8) or AWS D1.1/D1.2. The calculator works from the effective throat, not the leg size, because that is the section that actually carries the shear.',
    checks: [
      'Effective throat a from the leg size (a = 0.707·s for an equal-leg 90° fillet)',
      'Effective weld length after start/stop crater losses',
      'Throat shear stress versus the design weld strength f_vw,d',
      'Utilisation ratio and pass/fail against the selected code',
    ],
    faqs: [
      {
        q: 'How do you calculate fillet weld throat thickness?',
        a: 'For an equal-leg fillet weld between plates at 90°, the effective throat is a = s / √2 ≈ 0.707·s, where s is the leg size. A 6 mm leg therefore gives a throat of about 4.24 mm. Both EN 1993-1-8 and AWS D1.1 base the weld stress on this throat area (a × effective length).',
      },
      {
        q: 'What is the simplified method for fillet welds in EN 1993-1-8?',
        a: 'Clause 4.5.3.3 checks the resultant force per unit length against F_w,Rd = f_vw,d · a, with f_vw,d = (f_u / √3) / (β_w · γ_M2). The recommended γ_M2 is 1.25 and the correlation factor β_w is 0.80 for S235, 0.85 for S275, 0.90 for S355 and 1.0 for S420/S460.',
      },
      {
        q: 'What effective length should I use for a fillet weld?',
        a: 'EN 1993-1-8 takes the effective length as the length over which the fillet is full size, which may be taken as the overall length minus 2a to allow for start and stop craters. Fillet welds shorter than 30 mm or 6a are not counted as load-carrying.',
      },
      {
        q: 'Can I use the same weld check for aluminium?',
        a: 'Aluminium welds are designed to EN 1999-1-1 (Eurocode 9) or AWS D1.2. The key difference is the heat-affected zone: heat-treated alloys such as 6061-T6 and 6082-T6 lose a large share of their strength next to the weld, so EN 1999-1-1 applies HAZ softening factors to the parent metal as well as checking the weld itself.',
      },
    ],
    related: [
      { href: '/beam-deflection/', label: 'Beam deflection' },
      { href: '/bolt-torque/', label: 'Bolt torque (VDI 2230)' },
      { href: '/materials/6061-t6/', label: '6061-T6 datasheet' },
      { href: '/strength/', label: 'Stress & strength' },
    ],
  },

  fits: {
    heading: 'ISO 286 fits & tolerances — how it works',
    intro:
      'Pick a nominal size and a hole/shaft tolerance class (for example H7/g6) and the calculator looks up the ISO 286-2 limit deviations, then reports the maximum and minimum clearance or interference and classifies the fit.',
    checks: [
      'Upper/lower deviations ES, EI (hole) and es, ei (shaft) per ISO 286-2',
      'IT tolerance grade width for the nominal size range',
      'Maximum and minimum clearance (negative = interference)',
      'Fit type: clearance, transition or interference',
    ],
    faqs: [
      {
        q: 'What does H7/g6 mean?',
        a: 'The capital letter is the hole, the small letter the shaft. H means the hole’s lower deviation is zero; g means the shaft sits slightly below nominal. The numbers are IT grades (7 and 6). At Ø20 mm, H7 is 0/+21 µm and g6 is −7/−20 µm, giving a clearance of 7–41 µm — a precise running fit.',
      },
      {
        q: 'What is the difference between clearance, transition and interference fits?',
        a: 'In a clearance fit the hole is always larger than the shaft (minimum clearance ≥ 0). In an interference fit the shaft is always larger (maximum clearance ≤ 0), so the parts must be pressed or shrunk together. A transition fit can end up either way depending on the actual sizes, e.g. H7/k6 for locating bearings or hubs.',
      },
      {
        q: 'Which fit should I use for a press fit?',
        a: 'H7/p6 is the usual light press fit for steel hubs and bushings: at Ø20 mm it gives 1–35 µm interference. Heavier fits such as H7/s6 transmit torque by friction alone. To check whether the interference actually holds the load, use the press-fit (DIN 7190) calculation.',
      },
      {
        q: 'Hole basis or shaft basis?',
        a: 'Most designs use the hole-basis system (H holes) because reamers and gauges for holes are expensive, while shafts are easy to grind to any size. Shaft basis (h shafts) is used when one drawn or ground bar must fit several different holes.',
      },
    ],
    related: [
      { href: '/press-fit/', label: 'Press fit (DIN 7190)' },
      { href: '/bearings/', label: 'Bearing life (ISO 281)' },
      { href: '/keyway-connection/', label: 'Keyway (DIN 6885)' },
      { href: '/shafts/', label: 'Shaft sizing' },
    ],
  },

  'bolt-torque': {
    heading: 'Bolt tightening torque & preload — how it works',
    intro:
      'Enter the thread size, property class and friction coefficients and the calculator returns the tightening torque needed for the target preload per VDI 2230 Part 1, together with the combined tension-torsion stress in the thread.',
    checks: [
      'Target preload F_M from the proof load and utilisation',
      'Tightening torque M_A split into pitch, thread friction and head friction',
      'Equivalent stress σ_red,M versus the yield strength Rp0.2',
      'Bearing pressure under the head versus the clamped-part limit p_G',
    ],
    faqs: [
      {
        q: 'How is bolt tightening torque calculated?',
        a: 'VDI 2230-1 gives M_A = F_M · (0.16·P + 0.58·d₂·μ_G + μ_K·D_Km/2), where F_M is the preload, P the pitch, d₂ the pitch diameter, μ_G the thread friction, μ_K the head friction and D_Km the mean bearing diameter under the head. The pitch term only accounts for roughly 10–15 %; friction absorbs the rest.',
      },
      {
        q: 'How much does friction change the torque?',
        a: 'A lot. For an M10 bolt raising both μ_G and μ_K from 0.12 to 0.14 increases the torque needed for the same preload by about 14 %. If you tighten to a fixed torque instead, the preload drops by the same amount — which is why lubrication and coating must match the friction values you calculate with.',
      },
      {
        q: 'What preload should I target?',
        a: 'VDI 2230 tables use 90 % utilisation of the yield strength for the combined tension and torsion stress during tightening. This calculator defaults to 70 % of the proof load, a more conservative starting point; adjust the utilisation to match your assembly method and joint.',
      },
      {
        q: 'What is the nut factor K?',
        a: 'The quick formula T = K·F·d lumps all friction into one factor K, typically about 0.2 for plain dry steel and lower for lubricated threads. VDI 2230 replaces K with separate thread and head friction terms, which is more accurate when coatings or washers change only one of the two surfaces.',
      },
    ],
    related: [
      { href: '/academy/how-to-calculate-bolt-torque/', label: 'Guide: how to calculate bolt torque' },
      { href: '/fits/', label: 'Fits & tolerances (ISO 286)' },
      { href: '/welding/', label: 'Weld strength' },
      { href: '/materials/2024-t3/', label: '2024-T3 datasheet' },
    ],
  },

  gears: {
    heading: 'Gear design & strength — how it works',
    intro:
      'Define a spur or helical gear pair by module, tooth counts, face width and load, and the calculator returns the geometry, ratio and the ISO 6336 safety factors against pitting (contact stress) and tooth-root bending.',
    checks: [
      'Gear ratio, pitch diameters and centre distance',
      'Contact stress σ_H and pitting safety S_H (ISO 6336-2)',
      'Tooth-root stress σ_F and bending safety S_F (ISO 6336-3)',
      'Output speed and torque for the given efficiency',
    ],
    faqs: [
      {
        q: 'How do you calculate gear ratio?',
        a: 'Gear ratio i = z₂ / z₁ = n₁ / n₂: the driven gear’s tooth count over the driver’s, which equals input speed over output speed. Output torque is T₂ = T₁ · i · η, so a 20:60 tooth pair gives i = 3, one third of the speed and roughly three times the torque.',
      },
      {
        q: 'What is the gear module and how does it set the size?',
        a: 'The module m is the pitch diameter divided by the number of teeth (m = d / z), in millimetres. A spur pair has centre distance a = m·(z₁ + z₂)/2; for helical gears use the normal module and divide by cos β. A larger module means bigger, stronger teeth.',
      },
      {
        q: 'What is the minimum number of teeth to avoid undercut?',
        a: 'For a standard 20° pressure angle full-depth spur gear with no profile shift, the theoretical minimum is 17 teeth (z_min = 2 / sin²α). Around 14 teeth is usually acceptable in practice with slight undercut; fewer teeth need a positive profile shift.',
      },
      {
        q: 'What safety factors should a gear have?',
        a: 'This calculator flags pitting safety S_H below 1.20 and root bending safety S_F below 1.40, common minimum values for industrial gearboxes. Bending failure (a broken tooth) is more severe than pitting, which is why S_F is set higher.',
      },
    ],
    related: [
      { href: '/planetary-gearbox/', label: 'Planetary gearbox' },
      { href: '/bearings/', label: 'Bearing life (ISO 281)' },
      { href: '/shafts/', label: 'Shaft sizing' },
      { href: '/keyway-connection/', label: 'Keyway (DIN 6885)' },
    ],
  },

  'beam-deflection': {
    heading: 'Beam deflection & bending — how it works',
    intro:
      'Choose the support type and load case, enter span, load, elastic modulus and second moment of area, and the calculator returns maximum deflection, bending moment, shear force and outer-fibre stress using Euler-Bernoulli beam theory.',
    checks: [
      'Maximum deflection δ_max and its position along the span',
      'Shear force and bending moment diagrams',
      'Bending stress σ = M·y / I at the outer fibre',
      'Deflection ratio L/δ against a serviceability limit',
    ],
    faqs: [
      {
        q: 'What are the standard beam deflection formulas?',
        a: 'For a beam of span L with modulus E and second moment of area I: simply supported with a central point load P, δ = PL³ / 48EI; simply supported with a uniform load w, δ = 5wL⁴ / 384EI; cantilever with an end load, δ = PL³ / 3EI; cantilever with a uniform load, δ = wL⁴ / 8EI; fixed at both ends with a uniform load, δ = wL⁴ / 384EI.',
      },
      {
        q: 'What is an acceptable beam deflection?',
        a: 'It depends on the governing code and what the beam supports. Common limits are L/360 for floors under live load (US building codes) and L/250 to L/300 in Eurocode national annexes; machine frames and guide rails often need much stiffer limits such as L/1000 or less.',
      },
      {
        q: 'Why does an aluminium beam deflect more than a steel one?',
        a: 'Deflection is inversely proportional to E. Aluminium alloys have E ≈ 69–72 GPa versus about 210 GPa for steel, so the same section deflects roughly three times as much under the same load. To match the stiffness of a steel beam, the aluminium section needs about three times the second moment of area I.',
      },
      {
        q: 'Which units should I use?',
        a: 'Any consistent set. In N, mm and MPa: span in mm, load in N (or N/mm for a uniform load), E in N/mm² (= MPa) and I in mm⁴ gives deflection in mm and stress in MPa.',
      },
    ],
    related: [
      { href: '/academy/beam-deflection-formula-explained/', label: 'Guide: beam deflection formulas' },
      { href: '/column-buckling/', label: 'Column buckling' },
      { href: '/welding/', label: 'Weld strength' },
      { href: '/materials/6063-t5/', label: '6063-T5 datasheet' },
    ],
  },

  'planetary-gearbox': {
    heading: 'Planetary gear train ratio — how it works',
    intro:
      'Enter the sun and ring tooth counts, the number of planets and which member is held, and the calculator applies the Willis equation to give the ratio, speeds, torques and per-planet load for one or more stages.',
    checks: [
      'Ratio for the chosen fixed member (ring, carrier or sun)',
      'Planet tooth count and the equal-spacing assembly condition',
      'Output speed and torque per stage, with stage efficiency',
      'Tangential load shared per planet',
    ],
    faqs: [
      {
        q: 'How do you calculate a planetary gear ratio?',
        a: 'With the ring gear fixed, the sun as input and the carrier as output, i = 1 + z_ring / z_sun. For a 24-tooth sun and a 72-tooth ring, i = 1 + 72/24 = 4. This is the most common arrangement and gives practical single-stage ratios of about 3 to 10.',
      },
      {
        q: 'What ratio do the other arrangements give?',
        a: 'With the carrier fixed (sun in, ring out) the gearset acts as a simple train with i = −z_ring / z_sun, so the output reverses. With the sun fixed (ring in, carrier out) i = 1 + z_sun / z_ring, a small reduction.',
      },
      {
        q: 'How many teeth must the planets have?',
        a: 'For standard gears without profile shift the planet tooth count is z_planet = (z_ring − z_sun) / 2. For N equally spaced planets to fit, (z_sun + z_ring) / N must be a whole number.',
      },
      {
        q: 'How efficient is a planetary gearbox?',
        a: 'A single stage typically reaches about 97–98 % efficiency. Multi-stage ratios multiply (two stages of 4 give 16) and so do the efficiencies, so a two-stage unit is roughly 94–96 %.',
      },
    ],
    related: [
      { href: '/gears/', label: 'Gear strength (ISO 6336)' },
      { href: '/bearings/', label: 'Bearing life (ISO 281)' },
      { href: '/shafts/', label: 'Shaft sizing' },
      { href: '/bolt-torque/', label: 'Bolt torque (VDI 2230)' },
    ],
  },
};

/**
 * Exact-slug lookup on purpose: alias routes (e.g. /fits-tolerances/, /fasteners/)
 * must not repeat the same FAQ block and FAQPage markup as their canonical page.
 */
export function getModuleGuide(slug: string): ModuleGuide | undefined {
  return GUIDES[slug];
}
