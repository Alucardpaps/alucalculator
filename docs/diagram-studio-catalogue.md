# Diagram Studio — catalogue and plan

Goal: an engineering diagram studio in AluCAD OS where every template is a typed
schema (nodes, unit-typed parameters, edges), a deterministic engine computes the
engineering results, and AeGiS only creates or edits the typed schema
("describe it → diagram + calculations").

## 1. Survey (what a general-purpose diagram tool offers)

Surveyed on 2026-12-06 from SmartDraw's public index pages (`/templates/`, `/diagrams/`).
Only category and diagram-type *names* were collected. No template, symbol, artwork or
text was copied: every AluCAD template is drawn from the governing standard.

28 template categories: AWS, Azure, Brainstorming, Cause & Effect, Charts & Gauges,
Decision Trees, Emergency Planning, Engineering, Event Planning, Fault Trees, Floor Plans,
Flowcharts, Family Trees, Infographics, Lean, Legal, Maps, Mind Maps, Network Design,
Org Charts, Planograms, Product Management, Project Management, Software Design,
Strategic Planning, Timelines, Venn, Wireframes.

77 diagram types, including the engineering ones: Block Diagram, CAD, Circuit Diagram,
Wiring Diagram, Piping & Instrumentation (P&ID), Fault Tree, Floor Plan, Site Plan,
Elevation, Warehouse Plan, Rack Diagram, Network Diagram, Gantt, BPMN, UML
(class / sequence / state / activity / use case / component), ERD, Data Flow, Value Stream
Map, Cause & Effect, Decision Tree, Flowchart, Swim Lane, Org Chart, Mind Map, Timeline.

**Where we do better:** the general tool draws pictures. In AluCAD every engineering
template is a calculation: a P&ID gives line velocities, Re, friction factor, pressure drop,
pump head and NPSHa; a single-line gives voltage drop and short-circuit level per bus;
a hydraulic circuit gives forces, speeds and cycle time; a fault tree gives the top-event
probability and minimal cut sets. Every result carries `EngineMetadata` (tier, source,
SHA-256). AI produces the typed schema, never the numbers.

## 2. Architecture

| Layer | Path | Rule |
|---|---|---|
| Schema, symbols, calculations (headless) | `src/engines/diagram/` | no React / DOM |
| Calculations | `src/engines/diagram/calc/*.ts` | pure functions, each with a vitest |
| Templates (symbols + solver + AI hint) | `src/engines/diagram/templates/*.ts` | symbols drawn from the standard |
| AI bridge | `src/engines/diagram/ai.ts` | browser-only via `streamChat` + `getActiveConnection` (same pattern as `Aegis2DCadEngine`), output validated against the template schema |
| CAD bridge | `src/engines/diagram/toCadEntities.ts` | diagram → `CadEntity[]` so the existing `generateSVG` / `generatePDF` / `generateDXF` are reused unchanged |
| Module | `src/modules/engineering/DiagramStudio/` | `manifest.json`, `engine.ts`, `store.ts`, `index.tsx`, registered via `ModuleRegistry.register()` |
| Route | `src/app/diagram-studio/` | loaded with `dynamic(..., { ssr: false })` |

Schema: `DiagramDoc { templateId, globals, nodes[{id, symbol, x, y, params}], edges[{id, from, to, kind, params}] }`.
Parameters are declared per symbol with a semantic unit kind (`flow_m3_h`, `length_m`,
`diameter_mm`, `pressure_bar`, `voltage_v`, `probability`, `duration_d`, …). The AI parser
drops unknown symbols/params and clamps values to the declared range.

## 3. Catalogue — templates, standards, calculations, reuse

Status: ✅ phase 1 (implemented + tested), ⏳ later phase, 📄 needs a document from the user.

| # | Template | Drawing standard | Calculation (source, tier) | Reuses | Status |
|---|---|---|---|---|---|
| 1 | P&ID / pumped pipe line | ISO 10628-2, ISA-5.1 tags | Darcy–Weisbach, Colebrook–White (iterative), minor losses ΣK, pump head, hydraulic power, NPSHa (Scientific: Colebrook 1939, White *Fluid Mechanics*) | roughness + fitting K presets of `/fluid-dynamics` | ✅ |
| 2 | Hydraulic / pneumatic circuit | ISO 1219-1/-2 | F = p·A·η, v = Q/A, cycle time, relief-valve and pump checks (Scientific: fluid-power fundamentals) | `ISO_3320_BORES` from CylinderDesign | ✅ |
| 3 | Electrical single-line | IEC 60617 | voltage drop IEC 60364-5-52 Annex G; R from IEC 60228/60028 resistivity; 3-phase short-circuit Ik3 = c·Un/(√3·|Z|) per IEC 60909-0 (Normative) | — | ✅ (ampacity Iz 📄) |
| 4 | HVAC duct (equal friction) | EN 12792 / ISO 14617 style | equal-friction sizing with Darcy–Weisbach + Colebrook; Huebscher equivalent diameter (ASHRAE Fundamentals, Scientific) | pipe-flow calc of #1 | ✅ |
| 5 | Power-transmission block diagram | ISO 3952 / block | n, T, P along a chain of stages with ratio and efficiency (Scientific) | links to `/gears`, gearbox, belt modules for stage design | ✅ |
| 6 | Fault tree | IEC 61025 | AND / OR / k-of-n gate probabilities (independent events), minimal cut sets (MOCUS) | — | ✅ |
| 7 | FMEA worksheet | IEC 60812 | RPN = S·O·D ranking | — | ✅ (AP tables 📄) |
| 8 | Gantt / critical path | — | CPM forward/backward pass, total float, critical path (Kelley & Walker 1959, Heuristic/algorithm) | — | ✅ |
| 9 | Flowchart | ISO 5807 | structural checks: one start, reachable ends, decisions with ≥ 2 exits | — | ✅ |
| 10 | Org chart, mind map | — | layout only | — | ✅ (light) |
| 11 | Plumbing (fixture units → pipe size) | EN 806-3 / IPC | loading units → peak flow → size | — | 📄 EN 806-3 tables needed |
| 12 | Structural load path | EN 1990 / EN 1991 | load take-down, combinations | `/column-buckling`, beam modules | ⏳ (EN 1990 γ/ψ tables 📄) |
| 13 | BPMN 2.0, UML 2.5, ERD | OMG BPMN 2.0, UML 2.5 | structural validation | — | ⏳ |
| 14 | Network / rack | IEC 60297 rack units | U count, power budget | — | ⏳ |
| 15 | Value stream map | — | lead time, takt, %VA | — | ⏳ |
| 16 | Fishbone (cause & effect) | ISO 9001 tools | — | — | ⏳ |
| 17 | Floor plan / site plan | ISO 7519 | — | `src/engines/cad/archPlan/` (owned by the arch session) | link only |

## 4. Data that must come from the user (never invented)

- **IEC 60364-5-52 Annex B, Tables B.52.2 … B.52.5 (current-carrying capacity Iz) and
  B.52.14 – B.52.17 (correction factors).** Needed for full cable sizing (Ib ≤ In ≤ Iz).
  Until supplied, the single-line checks voltage drop and short-circuit only and marks Iz as "needs data".
- **EN 806-3 (or IPC) loading-unit tables** for plumbing pipe sizing.
- **AIAG-VDA / IEC 60812 action-priority tables** if AP (instead of RPN) is wanted.
- **EN 1990 partial/combination factors (national annex)** for structural load paths.
- Confirm defaults that are inputs today: IEC 60909-0 voltage factor c (default 1.10, LV +10 % tolerance)
  and IEC 60364-5-52 G.52.1 voltage-drop limits (defaults 3 % lighting / 5 % other, installation type A).

## 5. Phases

1. ✅ Catalogue, schema, calc engines 1–10 with vitest, studio UI (canvas, gallery, properties, results,
   AI generate/edit, SVG/DXF/PDF export through the existing exporters), module + route.
2. Plumbing and Iz tables once the documents arrive; structural load path; BPMN/UML validation.
3. Machine-projects AI mode (conveyor, CNC) reuses the same `DiagramDoc` schema and AI bridge.
