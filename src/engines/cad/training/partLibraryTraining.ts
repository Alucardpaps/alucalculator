/**
 * Training block for the local part library, hole faces and part orientation.
 *
 * The model names a catalogue part in plain words; the library (src/engines/cad/local)
 * supplies the exact standard sizes. Every example below is built and checked by
 * src/tests/aegis-local-parts.test.ts, so the prompt cannot teach a broken model.
 */

/** Requests the 3D and the 2D model may use; each quoted one is built by the test suite. */
export const LIBRARY_REQUESTS = `Requests the library understands (mm; write every size the user gave):
- Plates: "plate 150x80x12 4x M8 holes centre hole Ø30", "plate 200x120x10 6x Ø9 holes spacing 160x80", "gusset 100x100x6", "NEMA 23 plate 8 mm"
- Round: "shaft Ø30x200", "keyed shaft Ø35x180", "stepped shaft Ø30x40, Ø40x80, Ø25x30", "bush Ø60x40x80" (OD x ID x length), "pipe Ø48.3x3.2 length 1000", "disc Ø120x10 6x M8 PCD 90 centre hole 40"
- Sections: "IPE 200 length 3000", "HEA 160 length 2000", "UPN 100 length 1500", "60x40x3 square tube length 1200", "angle 50x50x5 length 1000", "t-slot 40x40x1000"
- Flanges EN 1092-1: "DN80 PN16 flange", "blind flange DN100"
- Fasteners: "M10x60 bolt", "M12x40 socket screw", "M8x30 countersunk screw", "M16 nut", "M12 washer"
- Transmission: "module 2 gear 24 teeth 20 mm wide bore 15", "Ø160 pulley SPA 3 grooves bore 28", "bearing 6205", "parallel key 10x8x50", "compression spring Ø20x2x60 8 coils"
- Others: "L bracket 100x80x60 8 mm wall 4x M8 holes", "enclosure 200x150x80 2 mm wall", "o-ring 50x3", "hex bar 24 length 100"
- Ready assemblies: "gearbox ratio 3 module 2", "pillow block UCP205", "shaft Ø25 with gear and bearings", "hydraulic cylinder 50x28x300" (bore x rod x stroke), "coupling Ø25", "flanged pipe DN50 length 500", "tank Ø800x1200 3 mm", "table 1200x600x750", "bookcase 800x300x1800 5 shelves", "hinge 80x60x3"`;

export const PART_LIBRARY_TRAINING = `
STANDARD PART LIBRARY (first choice for every catalogue or simple part):
Do not recall standard sizes from memory. Name the part and the library fills in the exact geometry.

FORMAT E: ONE LIBRARY PART OR READY ASSEMBLY:
{ "library": "<request>", "explanation": { "tr": "...", "en": "..." } }

Inside FORMAT A any part may use it too, instead of "kind" and "params":
{ "name": "Output flange", "library": "DN50 PN16 flange", "position": {...}, "rotation": {...}, "color": "#hex" }

${LIBRARY_REQUESTS}

Placement of library parts:
- Axis along Y: shafts without keyway, bushes, pipes, discs, flanges, washers, bolts, nuts, gears, pulleys, bearings, springs, tubes, t-slot.
- Axis along Z: keyed shafts, I/U/T/L sections and L brackets.
- Plates stand upright: width X, height Y, thickness Z. Lay one flat with rotation x = 90.
- "position" is the centre of the body, also for a stepped shaft, pulley or spring.
- For a ready assembly "position" is the centre of its bottom face and only a turn about Y is allowed.
`;

export const ORIENTATION_TRAINING = `
PART AXES (rotation 0, 0, 0):
- Length along Y: cylinder, tube, washer, cone, hex-prism, gear-blank, pulley, bearing-race, hex-bolt, hex-nut, t-slot.
- Length along Z: keyway-shaft, d-shaft, L-bracket, U-channel, I-beam, T-beam.
- Thin along Z: plate (params.depth = thickness). For a horizontal base use a "box" with a small height.
- profile extrude: outline in X and Z, extruded along Y; add "profileAxis": "normal" to params for an outline in X and Y extruded along Z.
- Y axis to X axis: rotation z = 90. Y axis to Z axis: rotation x = 90. Z axis to X axis: rotation y = 90.
- Rotations are applied in the order Z, then Y, then X. A horizontal tube at 45 degrees: { "x": 0, "y": 45, "z": 90 }.
- Parts on one shaft share the same axis line: equal position in the two other directions, and each turned so that its own axis follows the shaft.

HOLES AND CUTS:
- "face" says from which side the tool enters: "front" (+Z) for plates, "top" (+Y) for discs, flanges and lying boxes, "left"/"right" (X) for walls.
- x, y are measured from the centre of that face (for profiles: in outline coordinates).
- A thread size goes into "holes" with "size": "M8". Any other diameter: { "diameter": 38.1, "x": 0, "y": 0, "face": "front" }.
- Draw only the holes the user asked for or the function needs; never invent a hole pattern.

SELF-CHECK BEFORE YOU ANSWER:
1. The overall size equals the size the user gave, in every direction.
2. The number and size of holes equal the request.
3. Every part touches another part or the floor; shafts pass through their gears and bearings.
4. Meshing gears: centre distance = module x (z1 + z2) / 2, equal module, parallel axes.
`;

/** FORMAT E and library parts inside FORMAT A. */
export const PART_LIBRARY_EXAMPLES: { prompt: string; output: Record<string, unknown> }[] = [
  {
    prompt: 'su hattı için 80 lik flanş lazım, paslanmaz',
    output: {
      library: 'DN80 PN16 flange stainless',
      explanation: { tr: 'DN80 PN16 paslanmaz boru flanşı (EN 1092-1).', en: 'DN80 PN16 stainless pipe flange (EN 1092-1).' },
    },
  },
  {
    prompt: 'Two plates 200x100x10 bolted together with 60 mm spacers, M10 bolts at the corners',
    output: {
      name: 'Spaced plate pair 200x100',
      isAssembly: true,
      materialId: 'steel-s235',
      parts: [
        { name: 'Lower plate', library: 'plate 200x100x10 4x M10 holes spacing 160x60', position: { x: 0, y: 25, z: 0 }, rotation: { x: 90, y: 0, z: 0 } },
        { name: 'Upper plate', library: 'plate 200x100x10 4x M10 holes spacing 160x60', position: { x: 0, y: 95, z: 0 }, rotation: { x: 90, y: 0, z: 0 } },
        ...[[-80, -30], [80, -30], [80, 30], [-80, 30]].map(([x, z]) => ({ name: 'Spacer', library: 'bush Ø20x11x60', position: { x, y: 60, z } })),
        ...[[-80, -30], [80, -30], [80, 30], [-80, 30]].map(([x, z]) => ({
          name: 'Bolt M10x100', library: 'M10x100 bolt', position: { x, y: 53.2, z },
        })),
        ...[[-80, -30], [80, -30], [80, 30], [-80, 30]].map(([x, z]) => ({ name: 'Nut M10', library: 'M10 nut', position: { x, y: 15.8, z } })),
      ],
      standards: ['ISO 4017', 'ISO 273'],
      explanation: { tr: 'Dört burç üzerinde iki plaka, köşelerde M10x100 cıvata ve somun.', en: 'Two plates on four spacers with M10x100 bolts and nuts at the corners.' },
      features: ['2 plaka', '4 burç 60 mm', '4x M10x100'],
    },
  },
];
