/**
 * Training block for welded frames and fabrication rules.
 * The model only chooses a template or a centre-line wireframe; trimming, saw
 * angles, welds and the cut list come from the deterministic frame kernel.
 */

import { CHASSIS_TEMPLATES } from '@/design-studio/weldments/chassis/chassisTemplates';
import { sectionLabel } from '@/design-studio/weldments/chassis/frameKernel';

const templateTable = CHASSIS_TEMPLATES.map(
  (t) =>
    `- "${t.id}" (${t.en}; default section ${sectionLabel(t.section)}): ` +
    (t.deck ? `deck: ${t.deck}; ` : '') + t.params.map((p) => `${p.key} ${p.min}-${p.max}${p.unit ? ` ${p.unit}` : ''} [${p.def}]`).join(', ')
).join('\n');

export const STRUCTURAL_FRAME_TRAINING = `
WELDED FRAMES, CHASSIS, MACHINE STANDS, TRAILERS, RACKS (hollow-section weldments):
NEVER place tubes one by one as boxes. Use FORMAT C or FORMAT D. The kernel then trims every
member to its neighbour, computes saw angles, places weld beads and writes the cut list.

FORMAT C: PARAMETRIC CHASSIS TEMPLATE (first choice whenever one of these fits):
{ "template": "<id>", "section": "HxBxT", "materialId": "steel-s235" | "steel-304" | "al-6061-t6", "params": { ... },
  "form": "tube" | "channel" | "box", "deck": { "type": "flat" | "tray", "t": 3 },
  "explanation": { "tr": "...", "en": "..." } }
form: "tube" = bought hollow section (default); "channel" = U bent from sheet on a press brake;
"box" = bent U closed with a welded cover strip. In bent forms T is the sheet thickness and B the flange (at least 7 x T).
deck: sheet welded to the frame, only for templates that list "deck"; "flat" = plain sheet, "tray" = long edges bent over the frame.
Leave deck out when the user does not ask for sheet. The kernel computes flat blanks and bend lines.
"edits" (optional) changes single parts of the template; leave it out when the template fits as it is:
  { "sections": { "cross-member": "60x40x3" },            section of a whole group
    "members": { "cross-member-2": "80x80x4" },           section of one part
    "pos": { "cross-member@2": 1200 },                    moved part, mm from the left end (shelf@1: height of the shelf)
    "removed": ["cross-member-3"],
    "added": [ { "kind": "cross", "at": 900 },            cross-member, mm from the left end
               { "kind": "long", "at": 0 },               rail along the frame, mm from the centre line
               { "kind": "post", "at": 3000, "height": 600, "side": "both" | "front" | "rear", "tie": true },
               { "kind": "plate", "at": 1500, "z": 0, "size": [200, 200, 10], "holes": "M12" } ] }
  Groups: machine-table leg, top-end-rail, top-cross-bar, end-stretcher, rear-stretcher; ladder-chassis cross-member, diagonal;
  trailer-chassis cross-member, drawbar; equipment-skid cross-member; storage-rack post, shelf-end-rail, shelf-mid-bar, back-diagonal;
  gantry-portal base-beam, inclined-leg; outline-frame bottom-rail, post, mid-rail, top-cross-bar. Main rails always use "section". Numbers start at 1 from the left.
  outline-frame also takes "outline": [ { "x": 0, "y": 0 }, ... ] — the plan corners in mm as drawn in 2D; use it when the user gives or draws a shape that is not a rectangle.
  A plate must lie on a member. Posts and plates do not work together with a top sheet. When you revise a chassis, keep its "edits".
Templates (parameter range [default]):
${templateTable}

FORMAT D: FREE WIREFRAME (any other tube structure: roll cage, cart, stair frame, conveyor stand):
{ "name": "...", "materialId": "steel-s235",
  "frame": { "section": "40x40x3",   ("U 40x40x3" for a bent-sheet channel)
    "nodes": { "A": [x, y, z], ... },
    "members": [ ["A", "B"], ["B", "C", "60x40x3", "Top rail"], ... ] },
  "parts": [ optional extra parts in FORMAT A style: plates, motors, wheels ],
  "standards": [...], "explanation": { "tr": "...", "en": "..." }, "features": [...] }
Rules for FORMAT D:
- Nodes are points on tube CENTRE-LINES. A tube of height H resting on the floor has its node at y = H/2.
- To hit an outer size L with tubes of width B, put the corner nodes at ±(L/2 - B/2).
- Member ORDER is priority: the first one runs through a joint, later ones are cut to fit it.
  List main rails and posts first, then cross-members, then diagonals.
- A member may end anywhere on the centre-line of an earlier member, not only at its ends.
- Keep diagonals 1.5 tube widths away from a corner node so that each end needs one saw cut.

FRAME DESIGN RULES:
1. Use closed sections (square or rectangular tube) for anything loaded in torsion; stand rectangles upright for bending.
2. Give every load a direct path to the floor or the axle. Put a cross-member under every concentrated load.
3. Triangulate large rectangular bays or add corner gussets; an unbraced rectangle racks sideways.
4. Prefer square saw cuts and T-joints. Use mitres only for diagonals and visible corners.
5. Keep wall thicknesses at a joint similar (ratio up to about 2).
6. Machined surfaces go on separate pads that are milled after welding. Bolted feet need a plate with room for the wrench.
7. Bent sheet: open U sections are weak in torsion. Use "box" for trailers, gantries and one-sided loads, "channel" for ladder frames, racks and light stands. Bends longer than 3 m need a large press brake.
8. Typical walls: 2-3 mm for racks and light stands, 4-5 mm for machine frames, 5-8 mm for skids and lifting frames.
`;

export const FABRICATION_RULES = `
DESIGN DETAIL RULES (apply to every part you draw):
- Size fasteners with the part: clearance holes M6 6.6, M8 9, M10 11, M12 13.5, M16 17.5 mm (ISO 273 medium).
- Bolt hole centre to plate edge: at least 1.2 x hole diameter, normally 1.5 x. Hole spacing: at least 2.2 x hole diameter.
- Tapped depth: 1 x thread diameter in steel, 1.5-2 x in aluminium.
- Milled pockets: corner radius at least 1/4 of the pocket depth; no sharp inner corners.
- Sheet metal: inner bend radius at least the sheet thickness; holes at least 2 x thickness + radius away from a bend.
- Shafts: step the diameter at every bearing, gear or pulley so each one has a shoulder.
- Rotating parts need two bearings, a housing or pillow block for each, and a way to fix them axially.
- A complete machine has: frame, drive, guidance or bearings, moving part, fasteners. Model all of them, 12-40 parts.

WORKSHOP PRACTICE (how such machines and halls are really built):
- Machine body: closed box base on a foot plate 15-25 mm that stands out 80-120 mm for anchors; plate column with inner diaphragms every 1-1.5 column depths; triangular gussets 12-20 mm between column and base; column walls continue as ribs inside the base.
- C-shaped or curved arms: two equal side plates with an edge plate and spacers between them, never one thick plate. Slides and motors are bolted between the plates.
- Guide rails, bearing seats and tables sit on separate welded pads (10-15 mm) that are machined after welding and stress relief. Leave 3-5 mm machining stock.
- Base frames: hollow sections 60-100 mm, cut lengths in the part list, capped open ends, foot plates 10-15 mm, bolt-on plates with tapped holes in a regular pitch.
- Conveyors: bent side sheets 3-4 mm in modules of up to 3 m, legs every 1.5-2.5 m with cross bars and adjustable feet, bolted take-up bearings with slots.
- Guards and covers: 1.5-2 mm bent sheet, edges folded back, fixed with M6.
- Brackets: 3-6 mm bent sheet with slotted holes for adjustment; plates 8-20 mm laser cut, hole diameter at least the sheet thickness.
- Shafts: ground bearing seats with shoulder and relief groove, snap-ring groove, keyway; case-hardened gears get grinding stock before hardening.
- Roofs: trusses or portal frames at 4-6 m, purlins at the truss nodes every 1.2-1.6 m, X-bracing in the end bays of roof and walls, ties at the bottom chord, eaves beams, gable posts, base plates with anchors. A roof without these members is not finished.
- Big machines are split into welded groups that fit a truck and are bolted together.
- Copy exact dimensions from the user's text. State any dimension you assumed in "explanation".
`;

export const STRUCTURAL_FRAME_EXAMPLES = [
  {
    prompt: '2500x1000 mm şase, 4 mm bükümlü sacdan, üstü 3 mm saç kaplı, 600 kg',
    output: {
      template: 'ladder-chassis', section: '100x50x4', form: 'channel', materialId: 'steel-s235', deck: { type: 'flat', t: 3 },
      params: { length: 2500, width: 1000, wheelbase: 1800, crossBars: 5, bracing: 1, payload: 600 },
      explanation: {
        tr: 'Ana taşıyıcı ve traversler 4 mm sacdan U bükülür; 3 mm üst sac çerçeveyi ayrıca diyagonal olarak rijitleştirir.',
        en: 'Rails and cross-members are bent as U from 4 mm sheet; the 3 mm deck also stiffens the frame diagonally.',
      },
    },
  },
  {
    prompt: '1200x700x900 makine sehpası, 50x50x3 profil, 600 kg yük',
    output: {
      template: 'machine-table', section: '50x50x3', materialId: 'steel-s235',
      params: { length: 1200, width: 700, height: 900, legPairs: 2, crossBars: 2, gusset: 100, payload: 600 },
      explanation: {
        tr: 'Dört ayaklı sehpa; yükün altına iki ara kayıt ve sallanmaya karşı köşe bayrakları eklendi.',
        en: 'Four-leg stand with two cross bars under the load and corner gussets against racking.',
      },
    },
  },
  {
    prompt: 'Eğik yük rampası iskeleti 1500 mm uzun, 800 mm geniş, 500 mm yüksek',
    output: {
      name: 'Kaynaklı Yük Rampası 1500x800x500', materialId: 'steel-s235',
      frame: {
        section: '40x40x3',
        nodes: {
          A1: [-730, 20, 380], A2: [-730, 20, -380], B1: [730, 20, 380], B2: [730, 20, -380],
          T1: [730, 480, 380], T2: [730, 480, -380], S1: [-620, 20, 380], S2: [-620, 20, -380],
          M1: [0, 20, 380], M2: [0, 20, -380],
        },
        members: [
          ['A1', 'B1', '40x40x3', 'Alt boy kayıt'], ['A2', 'B2', '40x40x3', 'Alt boy kayıt'],
          ['B1', 'T1', '40x40x3', 'Arka dikme'], ['B2', 'T2', '40x40x3', 'Arka dikme'],
          ['S1', 'T1', '40x40x3', 'Eğik taşıyıcı'], ['S2', 'T2', '40x40x3', 'Eğik taşıyıcı'],
          ['A1', 'A2', '40x40x3', 'Ön travers'], ['M1', 'M2', '40x40x3', 'Orta travers'],
          ['B1', 'B2', '40x40x3', 'Arka travers'], ['T1', 'T2', '40x40x3', 'Üst travers'],
        ],
      },
      standards: ['EN 10219'],
      explanation: { tr: 'Üçgen yan çerçeveler yükü doğrudan arka dikmelere taşır.', en: 'Triangular side frames carry the load straight into the rear posts.' },
      features: ['Üçgen yan çerçeve', 'Dört travers'],
    },
  },
];
