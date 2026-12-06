# QA browser pass — static build, Turkish UI

Build: `npm run build` → served from `out/` on :3100 (browser pane 1024 px wide, so the 1280 px overflow check was not done; `scrollWidth > innerWidth` was false on every page looked at).
Themes: **G** = graphite (dark), **L** = light. Nothing committed.

## Original 11 items

| # | Item | Result | Theme |
|---|---|---|---|
| 1 | `/calculators/` | Verified: count line "62 / 62 araç", "40 / 62 standart referanslı", no console error → numbers computed. English part found and fixed (see fixed list: un-hydrated Suspense content + English reference chips) | G + L |
| 2 | `/linear-motion/` | Verified: power screw raise torque 26.18 N·m, efficiency 31.1 %; ball-screw tab (drive torque 8.842 N·m, L10 125 ·10⁶ rev) and linear-guide tab (28,935 km, C/(fw·P) 8.33) compute | G |
| 3 | `/fits/?tab=stack-up` | Verified: closing dimension 0.005, worst case ±0.010, RSS ±0.006 | G |
| 4 | `/handbook/?tool=hardness` | Verified: 40.8 HRC → 400 HV, 380 HBW, 1290 MPa | G |
| 5 | `/quick-formulas/`, `/hooke-law/` | Verified: page lists 10 formulas; `/hooke-law/` lands on `/quick-formulas/?f=hooke-law` (F = 1080 N) | G |
| 6 | bolt-group / weld-group / worm+bevel / hertz / drive-components | Verified: bolt group 20.97 / 14.79 kN; weld group max throat shear 71.69 MPa; worm (η 81.7 %) and bevel (cone angles 26.57° / 63.43°) compute; Hertz p_max 2,521 MPa; coupling tab and brake stopping tab (3.14 s, 39.3 rev) compute | G |
| 7 | `/gears/` factors | Verified: "Malzeme & Mukavemet" section shows YF* 2.88, Yβ 1.00, ZH 2.49, KHβ* 1.19 with the footnote "basitleştirilmiş tahmin, standart yöntem değil" | G |
| 8 | bolt-torque "Send to drawing" | Verified: click → button turns "Resme gönderildi"; `alucalc-drawing-sheet-details-v1` holds fastener M12×1.75×50 8.8 with torque 75.68 N·m, `engine.tier = normative`, source string, calculation hash. Design-studio drawing itself was not opened (not verified) | G |
| 9 | fixed tools | Verified: voltage drop 3-phase 331.01 W at 20 °C (396.05 W at the default 70 °C); cylinder buckling SF 5.5, λ 89.2; extension spring hook σ 924 MPa vs 1259 allowable; fillet weld Fw,Rd 132.3 kN (= 207.8 MPa × 636 mm², the 207.8 itself is not displayed); chain length 1621.7 mm / 102 links (hand check agrees); thread stripping 333.3 mm²; HVAC 11.26 kW; column buckling EN AW-6061-T6 Ncr 21.28 kN (hand check agrees) | G (voltage drop, column also L-independent numbers) |
| 10a | `ai-copilot` AI disabled | Verified: `/ai-copilot/` with `enabled:false` shows `copilot-empty-state` and a link to `/ai-connect/` (route page, not an OS window) | G |
| 10b | sound meter / GPS error state | not verified for the OS windows (`SoundMeterModule`, `GPSSurveyorModule`): no route opens them in the static build. The `/field/` sound-meter modal was opened instead and **fails the requirement** (simulated dB, see not-fixed list). GPS not opened | — |
| 10c | VAT no chaos mode | not verified: no reachable route for the OS window | — |
| 10d | two-way slab warning | not verified: no reachable route for the OS window | — |
| 10e | sheet metal "empirical K-factor table" | Verified: "Ampirik K-faktör tablosu · ASME Y14.5" and "(ampirik K tablosu)" shown | G |
| 11 | `/cad-editor/` block library | Verified: library lists all six new blocks (stud/set screw, low-head socket, heavy hex, carriage bolt, eye bolt, NPT/BSPT taper thread), one search hit each; "Insert" on the stud block enters placement mode (block attached to cursor). Placing it by click and editing parameters: not verified | G |

## Paket B sections

| Section | Result | Theme |
|---|---|---|
| `/machining-details/?section=cutting-force` | Verified: C45E, f 0.3, ap 3 → kc 2,628 N/mm², Fc 2,365 N (default inputs give 2,696 / 1,348, not the hand example) | L + G |
| `/machining-details/?section=tool-life` | Verified: n 0.25, C 500, default vc → T 39.1 min | L |
| `/sheet-metal/?section=punching` | Verified: Ø20 × 2 mm, Rm 400 → 40.2 kN, strip 4.0 kN, clearance 0.100–0.160 mm per side; class names now Turkish | L + G |
| `/sheet-metal/?section=deep-drawing` | Verified before the default change: old defaults gave D 115.7 mm (hand check agrees). Defaults then changed to d 50, h 40, r 0, trim 0 so D = √10500 = 102.47 mm — **not re-checked in the browser** (no rebuild allowed) | L (old defaults) |
| `/handbook/?section=roughness` | Verified: N7 / Ra 1.600 µm; f 0.2, rε 0.8 → Rth 6.25 µm | L |
| `/fits/?section=coating-allowance` | Verified with the old default (layer tolerance ±2 µm): after-coating clearance −17…+25 µm. Default tolerance changed to 0 so the reference −13…+21 µm shows — **not re-checked in the browser** | L (old default) |
| `/profile-weight/?section=polygon-section` | Verified: shape "Köşebent", 100 × 100 × 10 → A 1,900 mm², principal axis 45.00°, I1/I2 286.58 / 73.43 cm⁴ (default shape is a box profile, 684 mm²) | L |

## Bugs found and fixed

- `src/app/calculators/page.tsx` — the directory sat inside a `Suspense` boundary and never hydrated, so the main content stayed as the statically generated English HTML while the shell was Turkish; boundary removed (verified: hydrates at once, Turkish, L).
- `src/app/calculators/CalculatorsDirectoryClient.tsx` — eight descriptive reference chips from the inventory data were English; Turkish map added (`REF_LABEL_TR`).
- `src/components/copilot/AICopilotOverlay.tsx` — AeGiS preset buttons ("Explain standard", "Audit calculation", "Check limits", "PASS/FAIL rationale") were English; now `t12`.
- `src/app/{aluminum,bearings,bolt-torque,fits,gears,shafts,[module]}/page.tsx` — "Formula · assumptions · worked example" and "Assumptions" were upper-cased by the Turkish locale to "ASSUMPTİONS"; `lang="en"` added.
- `src/modules/mechanical/CylinderDesign/index.tsx` — raw key `tetmajer_inelastic` shown in the buckling result; now a translated label.
- `src/components/modules/mechanical/paketB/MachiningPanels.tsx`, `SheetFormingPanels.tsx` + `src/locales/t12table.json` (7 keys × 11 languages appended, chunks regenerated) — aluminium material name and the six die-clearance class names were English-only.
- `src/components/modules/mechanical/paketB/SheetFormingPanels.tsx` — deep-drawing defaults set to the engine-test example (d 50, h 40, r 0, trim 0 → 102.47 mm); no formula touched.
- `src/components/modules/mechanical/paketB/SurfacePanels.tsx` — coating-allowance default layer tolerance 2 → 0 µm so the default matches the engine test (−13…+21 µm); no formula touched.

`npx tsc --noEmit` clean; `t12-i18n-localization` and `cad-units-and-i18n` vitest files pass. The last two default changes were made after the final build.

## Bugs found and not fixed

- `/field/` sound meter (`src/components/os/mobile/SoundMeterModal.tsx`): without microphone permission it switches to a "SIMULATING" mode and shows fake dB values (39.6 dB, "Güvenli") instead of an error state. Not touched by the audit sessions.
- Module pages show an English h1 and description from the SEO record (`ModulePageSeoShell`), e.g. "Fits & Tolerances Calculator (ISO 286)", "Motor Selection Std", "Hvac Load".
- `/chain-drive/`, `/thread-stripping-area/`, `/quick-formulas/` are largely English (labels, hints, formula names); chain-drive also shows dotted-İ upper-casing ("CHAİN", "DRİVE").
- Power screw: axial stress and thread bearing pressure are shown negative (−10.39 and −12.9 MPa). Math not changed.
- Welding: "fw,Rd Limit: 360 MPa" shows fu, not the design shear strength 207.8 MPa; the 207.8 value is not displayed.
- English source notes remain (e.g. Kienzle note "keyed in from memory", "Kaynak:" strings).
- A "State loaded from storage couldn't be migrated" console error appeared after I wrote localStorage values by hand; probably caused by my seeds, store not identified.

## Items still unverified

- Light theme for items 2–11 (only `/calculators/` and the Paket B pages marked L were seen in light).
- 1280 px width (pane was 1024 px); screenshots were not sent.
- Sound meter and GPS OS windows, VAT calculator (no chaos mode), two-way slab warning — no reachable route in the static build.
- Design-studio drawing view after "Send to drawing" (only the persisted store was read).
- CAD editor: placing a block and editing its parameters; the other five new blocks were found but not inserted.
- The deep-drawing and coating-allowance default changes in the browser.
- Languages other than Turkish.

## Round 2 fixes

Static checks only (tsc, vitest, build); none of these were looked at in a browser.

- **Field sensor modals** (`src/components/os/mobile/`): `SoundMeterModal`, `GPSSurveyorModal`, `ClinometerModal`, `BubbleLevelModal`, `VibrationAnalyzerModal` no longer fall back to simulated values when a sensor is missing or denied. They show an error band and "—"/no value; simulation starts only from an explicit button and shows a "Simulation — not a measurement" band. `FieldShopPanels` compass: no more `0°`, constant `48.5 µT` or "SIMULATED"; shows "no sensor reading", flux "not measured", manual dial only on request. `QRScannerModal` (catalogue pick, debug mode only) and `FieldToolsTab`/`FieldHomeScreenWidget` left as they are.
- **`ModulePageSeoShell`**: the visible h1 uses the inventory title in the selected language; the English SEO record stays in static metadata.
- **`UniversalCalcRenderer` / `HeadlessCalculatorWindow`**: field labels, descriptions and result labels now go through `t12`, and untranslated English labels get `lang="en"` so CSS `uppercase` no longer produces "CHAİN"/"DRİVE". Turkish text for the chain-drive labels was added to `t12table.json`; other languages for those labels, and the English formula names in `/thread-stripping-area/` and `/quick-formulas/` (they come from `src/data/seo-calculators`, not touched), are not translated yet.
- **Power screw**: axial stress and thread bearing stress keep the engine sign but are labelled "(− = compressive)".
- **Welding**: "fw,Rd Limit: 360 MPa" was `fu/(βw·γM2)`, the EN 1993-1-8 eq. 4.1 limit for σw (it equals fu only because βw·γM2 = 1.0 for S235). It is now labelled as such, and `fvw,d` (= that value / √3, 207.8 MPa) and `fu` are shown as separate cells. No formula changed.
- **Kienzle/Sandvik source notes** in `MachiningPanels` now go through `t12`.
- Open: `thread-stripping-area` SEO record in `src/data` is placeholder text ("Result = f(Inputs, K)", "Primary parameter"); the page itself runs a real solver, but the record should be rewritten or the page folded elsewhere.

## Round 3

Static build (`out/` via `static-out`, port 3100), Turkish UI, light theme unless noted.

- **Translations:** chain-drive labels now in all 11 non-English languages (descriptions: Turkish only); labels of `/thread-stripping-area/` (all languages) and `/quick-formulas/` (Turkish only, other languages fall back to English) added to `t12table.json` (append-only). Quick-formulas result/parameter labels and the 10 formula names are looked up at render time via `t12` in `HeadlessCalculatorWindow`.
- **Root cause found on the way:** `i18nStore` applied Turkish immediately without waiting for the Turkish table, so table-only strings rendered in English until a re-render. Turkish now waits for its table like other languages (`canApplyNow` → `isT12Ready`). The chain-drive form is rendered by `DriveCalcWorkbench`, not `UniversalCalcRenderer`; it now uses `t12` and `lang="en"` on untranslated labels.
- **Placeholder SEO records:** 3 found, all live tools: `bending-moment`, `gear-contact-stress`, `thread-stripping-area` (per-file JSON and `calculators.json`). Rewritten from the solvers in `HeadlessCalculatorWindow` (formulas, fixed factors such as Z_E = 189.8, Z_H = 2.495, K_A = 1.25 and the 1250 MPa limit, example numbers computed from the defaults). No retired-tool records had placeholders; no other file contains the template text.
- **Sound meter:** idle and no-microphone states no longer show 30.0 dB / "Safe": value cells show "—" until a measurement or an explicit simulation starts (`SoundMeterModal`, `SoundMeterModule`).

Verified (static build): `/chain-drive/` labels Turkish (Zincir Tipi, Tahrik Dişlisi Diş Sayısı…); `/thread-stripping-area/` labels Turkish; `/quick-formulas/` nav and parameter labels Turkish; `/motor-selection-std/` h1 "Elektrik Motor Güç Seçimi (IEC 60034)" (browser tab title stays English, static metadata); `/welding/` cells σw limit 360.0 / fvw,d 207.8 / fu 360 MPa; `/linear-motion/` "(− = basma)" labels; `/field/` sound meter idle shows "—" (screenshot) and earlier run with the microphone blocked showed the red error band.
Not verified: dotted-İ upper-casing was not inspected visually after the change (labels carry `lang="en"` only where untranslated); light theme for `/field/`; the microphone request is blocked inside the browser pane, so the second run showed the idle state rather than the error band.

Paket C sections (no source newer than the build; reference values vs. what the page shows):
- `/cylinders/?section=hydraulic-unit` (light): opens, default inputs give 135.6 bar, 30.9 L/min → 6.99 kW (P = p·Q/600 holds). The 100 bar / 60 L/min → 10 kW reference is not enterable (flow and pressure are derived from bore, speeds and load). Verified: formula consistency only.
- `/cylinders/?section=pneumatic` (light): default Ø50/Ø20, 200 mm, 6 bar → 5.002 NL per cycle; with stroke 100 mm → 2.501 NL per cycle = 1.359 (cap side) + 1.142 (rod side). The 1.359 NL value is not shown on its own.
- `/motor-selection-std/?section=servo-sizing` (light): default screw length 800 mm; changing it to 1000 mm raises the reduced load inertia by 2.47·10⁻⁵ kg·m², matching 1.233·10⁻⁴ kg·m² per 1000 mm for Ø20 steel. The screw inertia itself is not displayed separately.
- `/motor-selection-std/?section=conveyor` (light): default μ 0.3, 180° → T1 7495 N / T2 2920 N = 2.567 ≈ e^(μθ) 2.566. Verified.
- `/heat-sink/?section=heat-exchanger` (light and graphite): LMTD 43.20 K, area 5.179 m². Verified.
- Not checked: graphite for the other four; raw keys; console shows 18 `ERR_CONNECTION_REFUSED` resource errors whose URLs were not identified (not from `localhost:3100`).
- English "Kaynak:" source notes remain in these Paket C panels in the Turkish UI (they live in files owned by that session).
