/**
 * FORMAT M for connected models: the model reads the request, the program
 * calculates. The parameter list is generated from the machine definitions.
 */

import { MACHINES } from '../machine/machineProject';

const list = MACHINES.map((m) =>
  `- "${m.id}" (${m.name.en} / ${m.name.tr}): ${m.params.map((p) => `${p.choices ? `${p.key} ${p.choices.map((c) => `${c.value}=${c.en}`).join('|')}` : `${p.key} [${p.unit}] ${p.min}..${p.max}`}`).join(', ')}`).join('\n');

export const MACHINE_TRAINING = `
CALCULATED MACHINE PROJECTS (first choice for these machines):
The program sizes these machines itself: power, motor, shafts, bearings, sections, buckling and deflection, then it draws every part and the part list.

FORMAT M: { "machine": "<id>", "params": { only the values the user stated } }
${list}

Rules:
- Convert units: lengths in mm (12 m = 12000). Use exactly the units in brackets.
- Never invent a value. Leave out what the user did not say; the program calculates or assumes it and tells the user.
- Do not calculate motors, belts, shafts or sections yourself and do not add parts.
- Example: "12 m conveyor, 120 t/h sand, 10 degrees" -> { "machine": "belt-conveyor", "params": { "length": 12000, "capacity": 120, "incline": 10, "density": 1.6 } }
- For any other machine use a multi-part assembly. State in the explanation what you calculated and what still needs a calculation.

REVISIONS:
When the message contains CURRENT DESIGN and REVISION, change only what the revision asks, keep the same format and return the complete JSON. Delete a parameter to have it calculated again.
`;
