# Solver Math Audit

Audit of the engineering math in older calculators (formulas vs. cited standard, fabricated content,
numerical robustness, purity). Every fix has a vitest built on an independently known value.
"From memory" means the source text was not re-read in this session; the value was checked by hand
from the cited formula.

## Batch 1 — priority group 1 (+ one group-3 finding of the same bug class)

### Confirmed errors (fixed)

| Tool | File:line | What was wrong | Evidence / source | Fix | Test | Visible change (example) |
|---|---|---|---|---|---|---|
| gears, planetary-gearbox (every user of `calculateIso6336Mesh`) | `src/lib/iso6336.ts:368` | Zone factor ZH was missing the cos αwt term: `sqrt(2cosβb / (cos²αt·sinαwt))` | ISO 6336-2:2019 §6.1 — ZH = sqrt(2·cosβb·cosαwt / (cos²αt·sinαwt)); spur 20°, x = 0 → ZH = 2.495 (ISO 6336-2 Fig. 2; textbook value) | Added cos αwt | `audit-solvers-iso6336-zh-zbeta.test.ts` | Spur mn 2, z 20/40, b 20, T 50 N·m, 1000 rpm: σH 1122.8 → 1088.4 MPa (−3.1 %), SH 1.336 → 1.378 |
| gears, planetary-gearbox | `src/lib/iso6336.ts:375` | Helix factor Zβ used the old DIN 3990 form sqrt(cos βb) although the solver cites ISO 6336-2:2019 | ISO 6336-2:2006/2019 §9: Zβ = 1/sqrt(cos β) (from memory); β = 15° → 1.01749 | Zβ = 1/sqrt(cos β) | same file | Helical β 15° case above: σH 936.3 → 935.7 MPa (ZH and Zβ changes nearly cancel, < 0.1 %) |
| advanced-spring (extension) | `src/data/mechanical/springStandards.ts:448` | Hook bending stress used 32·F·D/(π·d³) — bending moment F·D instead of F·D/2 (2× too high); direct tension term missing; allowable hook force derived from the same wrong expression | Shigley, *Mechanical Engineering Design* 9th ed., eq. (10-34): σA = F[(K)A·16D/(πd³) + 4/(πd²)] (from memory). d 2, D 16, F 100 N → 1155.1 MPa | Corrected σb2 and Fzul,hook | `audit-solvers-extension-spring.test.ts` | d 2, D 16, F2 100 N: σb2 2246 → 1155 MPa (−49 %) |
| advanced-spring (extension) | `src/data/mechanical/springStandards.ts:412-415` | Initial-tension stress τ0 (and auto F0 from τ0) was divided by the Wahl factor kw | EN 13906-2 §9 / Shigley eq. (10-6): τ0 = 8·D·F0/(π·d³), uncorrected (from memory) | Removed kw | same file | F0 20 N, d 2, D 16: τ0 86.0 → 101.9 MPa (+18 %); auto-F0 rises by the same factor |
| chain-drive | `src/calculators/schemas-v2/chain-drive.tsx:302` | Chain length: last term p·(z2−z1)²/(4π²C) — missing a factor p | Shigley 9th ed. eq. (17-35) / ISO 10823: L/p = 2C/p + (z1+z2)/2 + (z2−z1)²/(4π²C/p) (from memory). 10B, 19/57, C 500 → 1621.7 mm | p → p² in the last term | `audit-solvers-chain-length.test.ts` | 1604.4 → 1621.7 mm (+1.1 %) |
| thread-stripping-area | `src/components/os/HeadlessCalculatorWindow.tsx:374` | Displayed the FED-STD-H28 stripping-area formula but computed ad-hoc 0.72·π·d·Le and 0.58·π·d2·Le factors (understated area ~17 %) | FED-STD-H28/2 Table 2A / Machinery's Handbook stripping-area formulas (from memory); ISO 68-1 basic profile → A_SB = 0.75·π·D1·Le. M12×1.75, Le 14 → 333.35 mm² | Implemented the formula with basic dimensions; trace notes that tolerances reduce the area | `audit-solvers-thread-stripping.test.ts` | M12×1.75, Le 14, τ 210: A_SB 277.1 → 333.4 mm², F_strip 58.2 → 70.0 kN (+20 %; result is now the basic-size value, not min-material) |
| cylinders (group 3) | `src/modules/mechanical/CylinderDesign/engine.ts:743` | Rod buckling switched Johnson ("Tetmajer") → Euler at π·sqrt(E/Re) instead of the tangent point Cc = π·sqrt(2E/Re); in between Euler exceeds the Johnson parabola (same bug class as the earlier `columnBuckling.ts` fix) | Shigley 9th ed. eqs. (4-45)/(4-46) (from memory). At λ = π·sqrt(E/Re) Euler gives Re, Johnson 0.75·Re → up to +33 % unconservative | Transition at Cc | `audit-solvers-cylinder-buckling.test.ts` | Bore 80 / rod 45, 20MnV6, clevis rear, stroke in the band: F_cr 647.0 → 517.7 kN (−20 %) |

### Checked, no error found

- **bolt-torque** — `src/lib/fastener/sharedEngine.ts:1182-1192`: MA = F·(0.16P + 0.58·d2·μG + μK·DKm/2) per VDI 2230 Eq. R13; flank factor per thread form; WP from dS = (d2+d3)/2. Correct.
- **shafts** — `src/modules/mechanical/ShaftDesign/din743.ts`: K1, K2, KF, support number n, shoulder/groove αkσ/αkτ and G′, keyway and press-fit β, Kσ/Kτ, ψ, σADK (load case 1), combined SD and static SF all match DIN 743-2/-1.
- **planetary-gearbox** — `src/lib/planetaryRating.ts:137-155`: Willis ratios (ring fixed 1+zr/zs, sun fixed 1+zs/zr, carrier fixed −zr/zs) and stage efficiencies (1+α·η0)/(1+α), (α+η0)/(1+α) correct. Mesh stresses come from `iso6336.ts` (fixed above).
- **gearbox-design** — `GearboxDesignModule.tsx`: ratio/speed/torque/efficiency chain is correct (see suspicion about its label below).
- **vibration** — `VibrationModule.tsx`: SDOF ωn, ζ, transmissibility and phase; ISO 10816-1 Annex B zone limits (0.71/1.8/4.5 … 2.8/7.1/18 mm/s); ISO 1940-1 e_per = 1000·G/Ω. Correct.
- **advanced-spring (compression)** — rate G·d⁴/(8D³n), Wahl factor, end-coil counts for ground ends correct.
- **belt-drive** — open-belt length via shared `openBeltPitchLengthMm`, wrap angle, Euler–Eytelwein with groove angle correct.

### Suspicious but not confirmed (not changed)

- `src/lib/iso6336.ts:141` `iso6336DynamicFactor` — Kv = 1 + Cv1·v/20 + Cv2·v² with grade tables that do not appear in ISO 6336-1 (Method B uses the resonance ratio N). Looks invented; method is already labelled "Screening", but the gears registry entry claims TIER_1.
- `src/lib/iso6336.ts:177-199` — YF curve fit "to ISO 6336-3 Table A.1", YS = 1.55 + 4.5/zn, and `faceLoadFactors` KHβ formula are fits I could not verify against the standard; KHα is a 1.0/1.1 step.
- `src/data/mechanical/springStandards.ts:406` — auto initial-tension τ0 = (0.175 − 0.006C)·Rm clamped to 0.06–0.18·Rm: not the EN 13906-2 Fig. or Shigley's τi(C) band; likely invented.
- `src/data/mechanical/springStandards.ts` compression — static and solid checks use the Wahl-corrected stress (EN 13906-1 uses uncorrected τ for static/solid checks): conservative, not changed. "Squared, unground" uses nt = n + 1.5 (EN: n + 2).
- **gearbox-design** — inventory cites "DIN 3990; VDI 2736" and calls it a "Sizing Engine", but the module only does kinematics; label should be corrected (inventory is generated; not edited here).
- **chain-drive** — `rateRollerChain` in `src/lib/openDriveRating.ts` not audited line by line.

## Batch 2 — priority group 2

### Confirmed errors (fixed)

| Tool | File:line | What was wrong | Evidence / source | Fix | Test | Visible change (example) |
|---|---|---|---|---|---|---|
| welding | `src/components/modules/mechanical/WeldingModule.tsx:194` | Correlation factor βw was picked from the **electrode** yield strength (E7018 fy 400 → βw 1.0) | EN 1993-1-8:2005 Table 4.1 — βw follows the parent steel grade (S235 0.80 / S275 0.85 / S355 0.90 / S420–460 1.00); S235, γM2 1.25 → fvw,d = 360/(√3·0.8·1.25) = 207.8 MPa (from memory) | `betaWFromFy(activeBaseMetal.fyMPa)` | `audit-solvers-weld-betaw.test.ts` (numeric check + call-site guard, because the formula lives in a React `useMemo`) | S235 + E7018: fvw,d 166.3 → 207.8 MPa (+25 %; old value was conservative). S460 + E6013: βw 0.9 → 1.0 (old value was 11 % unconservative) |
| profile-weight | `src/components/modules/mechanical/ProfileWeightModule.tsx:54` | "Brass CuZn39" quick preset selected pure copper Cu-ETP (8.94 g/cm³) | CDA data for C36000 brass: 8.50 g/cm³ (from memory) | Preset now selects `Brass (C360)` (8.50) and is labelled "Brass C360" | `audit-solvers-profile-weight-brass.test.ts` (written after the fix; HEAD shows the Cu-ETP mapping) | Any brass profile: mass −4.9 % (e.g. 1000 mm² × 1 m: 8.94 → 8.50 kg) |

### Relabelled (fabricated label, not a numeric fix)

- **sheet-metal** — `SheetMetalModule.tsx:42`: the default K-factor table (0.33/0.40/0.45/0.50 steps) was labelled "DIN 6935" but DIN 6935 uses k = 0.65 + 0.5·lg(r/s) → K = 0.325 + 0.25·lg(r/s). Code comment now says Heuristic. **The UI strings in 12 locales ("Reset to Default (DIN 6935)", "DIN 6935 Standard") still say DIN 6935** — not changed (locale-wide edit); either implement the DIN formula as the default or change those strings.

### Checked, no error found

- **truss-analysis**, **bending-moment**, **machining-time**, **bend-allowance**, **timing-belt-design**, **gear-module**, **transformer-calculation** — headless solvers in `HeadlessCalculatorWindow.tsx`: formulas correct (symmetric apex truss F/(2 sinθ); M = FL/4, σ = M/W with cm³→mm³; tc = L/(f·n); BA = θ(R + K·T), OSSB = (R+T)·tan(θ/2); open belt length; df = d − 2.5m).
- **beam-deflection** — `BeamDeflectionModule.tsx:137-143`: FL³/48EI, FL³/3EI, M, σ = M·c/I with unit conversions correct.
- **strength-analysis** — `MohrStressModule.tsx:23-47`: Mohr circle, principal angle, rotation, plane-stress von Mises and 3-D Tresca with σ3 = 0 correct.
- **fatigue-analysis** — `FatigueAnalysisModule.tsx:35-62`: Se′ = 0.5·Sut (≤ 1400 MPa) else 700, Marin product, Goodman, Gerber root, Soderberg, Langer correct (Shigley §6).
- **sheet-metal** flat pattern — BA, OSSB, BD and flange bookkeeping consistent (bend angle = deviation angle).
- **welding** EN directional method — `en1993Weld.ts`: σ⊥ = τ⊥ = F/(√2·Aw), fw = fu/(βw·γM2), 0.9·fu/γM2 check correct.

### Suspicious but not confirmed (not changed)

- **sheet-metal** — `SheetMetalModule.tsx:129, 299`: the 2-D profile drawing sweeps (180 − angle), i.e. treats θ as an *included* angle, while the flat-pattern maths treat θ as the bend (deviation) angle (hem at 180°). Only matters for θ ≠ 90°; which convention the UI intends is not stated ("Angle θ").
- **sheet-metal** — `src/hooks/useSheetMetalCalculator.ts:39-48` uses θ as the bend angle for BA but (180 − θ) for OSSB (inconsistent). Only `materialIdx/thickness/length` are used by the live module; `SheetMetalPageClient.tsx` (the only other caller) is not routed, so no live impact found.
- **welding** — the EN 1993-1-8 βw/fvw,d path is also applied to aluminium base metals (with ρHAZ); EN 1999-1-1 §8.6 uses fw directly, not βw.
- **fatigue-analysis** — compressive mean stress (σm < 0) is fed straight into Goodman/Soderberg (Shigley: n = Se/σa for σm ≤ 0), giving an inflated n.
- **strength-analysis** — inventory cites "Cauchy Stress Tensor 3D"; the tool is 2-D plane stress.
- **machining-details** — not audited (budget).

## Not audited (as of batch 2 — superseded by batches 3–4 below)

- Group 3 except **cylinders** (rod buckling fixed in batch 1): pressure-vessel, pumps, fluid-dynamics, heat-sink, thermal-expansion, hvac-load, three-phase-power, voltage-drop, transformer-calculation (headless part checked), filter-design, motor-selection-std.
- Group 4: `src/modules/civil/`.
- Spotted in passing, not checked: `src/lib/stressAnalysis.ts:300` Johnson column uses the correct Cc = π·sqrt(2E/Sy) — fine.

## Batch 3 — open items from batches 1–2, priority group 3

### Open items closed

| Item | Change | Test |
|---|---|---|
| ISO 6336 `Kv`, `KHβ`, `KHα`, `YF`, `YS` (`src/lib/iso6336.ts`) | Implementing ISO 6336-1 Method B Kv (resonance ratio, cγ, reduced mass), Method C KHβ and ISO 6336-3 YF/YS is a rewrite, so each factor is now **labelled as a Heuristic simplified estimate** in code comments, in `methodScope` ("…with simplified Kv, KHβ, KHα, YF, YS estimates (Screening, Heuristic tier)") and in the Gears UI (`GearsModule.tsx:2149-2153`, factors marked `*`, footnote in EN/TR). `gears` in `verificationRegistry.ts` lowered TIER_1 → TIER_0. ZH/ZE/Zε/Zβ/Yβ stay standard (ZH/Zβ fixed in batch 1). | `audit-solvers-iso6336-zh-zbeta.test.ts` (labelling + tier guard) |
| Gears UI display bug found while relabelling | `GearsModule.tsx:2149-2150` used `(results.YF1 ?? formatEngineeringValue(0), precision, false)` — a comma expression that renders `false`, so YF, Yβ, ZH and KHβ were shown **blank**. Now `formatEngineeringValue(results.YF1 ?? 0, …)`. | tsc only; not checked in a browser |
| gearbox-design inventory | `scripts/build_canonical_inventory.js:330`: standards `DIN 3990; VDI 2736` → `Gear train kinematics (z2/z1 ratio, speed, torque, stage efficiency)`; generator re-run (diff touched only this row) | — |
| Sheet-metal "DIN 6935" labels | New keys `kSourceSubtitle`, `flatPatternMethod`, `resetDefaultEmpirical` added in all 12 locales of `sheetMetalModuleTranslations.ts` (old keys kept); module renders them; inline "DIN 6935 Standard" → "Empirical K-factor table". DIN 6935 formula is not selectable, so the label now matches the active empirical table. Inventory title/standards and `moduleMethodology.ts` sheet-metal note relabelled too. | `audit-solvers-sheetmetal-klabel.test.ts` |

### Confirmed errors (fixed)

| Tool | File:line | What was wrong | Evidence / source | Fix | Test | Visible change (example) |
|---|---|---|---|---|---|---|
| hvac-load (heating) | `src/components/modules/mechanical/HvacLoadModule.tsx:209` | Design heating load subtracted 0.7 × internal sensible gains although the tool cites EN 12831 | EN 12831:2003 §6 / EN 12831-1:2017: design heat load = transmission + ventilation loss, internal gains not credited (from memory) | Removed the credit | `audit-solvers-hvac-heating.test.ts` (source guard + hand value) | Default office 100 m², Istanbul 0 °C → 21 °C: 3255 → 5670 W (+74 %) |
| voltage-drop (3-phase) | `src/components/modules/electrical/VoltageDropModule.tsx:47` | Cable loss = I²·R with R = √3·ρL/A → √3 too low (true loss 3·I²·ρL/A) | Balanced three-phase Joule loss P = 3·I²·Rc (IEC 60287-1-1 §2; any power-systems text) | P = √3·I²·R for 3-phase | `audit-solvers-voltage-drop-loss.test.ts` | Cu, 100 m, 16 mm², 32 A: 191.1 → 331.0 W (+73 %) |

### Relabelled (claimed standard not implemented)

- **hvac-load** — inventory "ASHRAE Fundamentals Handbook; EN 12831" → "EN 12831 heat loss (U·A·ΔT + ventilation); Simplified steady-state cooling estimate (not ASHRAE RTS/CLTD)". The cooling side uses a flat 220 W/m²×0.7 solar gain and latent = 35 % of ventilation sensible.
- **filter-design** — the tool is a first-order passive RC filter (correct math), but the inventory said "Butterworth / Chebyshev Polynomial Filters". Inventory now "First-order passive RC filter (fc = 1/2πRC)"; `moduleMethodology.ts` note now says the Sallen-Key/Butterworth worked example is background, not computed. **The worked example block itself (2nd-order Sallen-Key, 9.497 kHz) is still on the page** — fake-content cleanup should remove or rewrite it.

### Checked, no error found

- **pressure-vessel** — `PressureVesselModule.tsx`: UG-27 cylinder/sphere thickness and MAWP, UG-32 ellipsoidal/torispherical/hemispherical heads, UG-34 flat head, Lamé thick-wall stresses, UG-99 1.3 × MAWP hydrotest.
- **pumps** — `PumpsModule.tsx`: ρgQH, shaft/electric power, torque, specific speed, NPSHa (sign convention stated in the UI), affinity laws.
- **fluid-dynamics** — `FluidDynamics/index.tsx`: Re, 64/Re, Swamee–Jain (labelled as such), transition interpolation, Darcy–Weisbach, ΣK.
- **thermal-expansion** — ΔL = αLΔT, volumetric 3α, σ = ηEαΔT, Euler critical ΔT.
- **three-phase-power** — S = √3·VL·IL, P, Q, star/delta phase values.
- **transformer-calculation** — headless (batch 2).
- **motor-selection-std** — P = T·n/9549.3, rated torque, I = P/(√3·U·η·cosφ), 60 Hz speed ×1.2.

### Suspicious but not confirmed (not changed)

- **heat-sink** — forced convection h = 10.45·v^0.8 + 6 and natural h = 9.5 W/m²K match no known correlation (independent of fin spacing). The tool cites only "Rth formulas", so it is not mislabelled, but the result is a rough estimate.
- **motor-selection-std** — IE1/IE2/IE4 efficiency is IE3 × 0.93/0.97/1.015, not the IEC 60034-30-1 tables; cable sizes are an ad-hoc ladder.
- **machining-details** (= circlip tab of `KeywayConnectionModule.tsx:200`) — groove capacity π·d·t·240/1.5 is unsourced; DIN 471/472 tabulate FN with σ, q and safety factor. Could not check the table value from memory.
- **thermal-expansion** — critical ΔT for buckling ignores the constraint ratio η (only evaluated when η > 0.5).
- **voltage-drop** — reactance is neglected (stated in a code comment only).

## Batch 4 — priority group 4 (`src/modules/civil/`, live in the OS desktop via `UDA_Bootstrapper.tsx`)

### Confirmed errors

None confirmed.

### Checked, no error found

- **FoundationBearingCapacity** — Nq, Nc, Nγ (Meyerhof 1.4φ, Vesic 2(Nq+1)tanφ, EC7 2(Nq−1)tanφ), Meyerhof effective width, groundwater surcharge/wedge correction, Hansen depth factors, Vesic inclination factors (φ = 0 limit tends correctly to 1 − mH/(A′cNc)), γRv = 1.40.
- **EarthPressure** — K0 = 1 − sinφ, Rankine (level and sloping backfill), Coulomb active/passive, Mononobe–Okabe.
- **PunchingShear** — EC2 §6.4 u1 at 2d, vRd,c with k ≤ 2 and vmin, vRd,max = 0.5νfcd; TS 500 d/2 perimeter, fctd = 0.35√fck/1.5.
- **BishopSlopeStability** — simplified Bishop mα iteration with ru pore pressure and pseudo-static seismic moment.
- **LoadCombinations** — TS 500 (1.4G+1.6Q, G+Q±E, 0.9G±E, 1.0G+1.3Q±1.3W, 0.9G±1.3W), TBDY 2018 100/30/30 directional seismic combinations, ASCE 7 LRFD set.
- **StairGeometry / AccessibleRamp** — Blondel 2h + g, slope angle and ratio.
- **TwoWaySlab** — TS 500 §11.4 hmin = lsn/(15 + 20/m)·(1 − αs/4); Pd = 1.4G + 1.6Q.

### Suspicious but not confirmed

- **TwoWaySlab** — `engine.ts:107-171` moment coefficients claim TS 500 Table 11.1; not checked against the table. In `designReinforcement` (`engine.ts:335`), when the concrete block cannot carry the moment (d² − 2M/(0.85·fcd·b) < 0) it silently falls back to As = M/(0.87·fyd·0.9d), applying the steel factor twice, instead of flagging an inadequate section.
- **FoundationBearingCapacity** — the TBDY 2018 / EC7 option uses Vesic shape factors (sq = 1 + (B/L)·tanφ, sγ = 1 − 0.4B/L); EC7 Annex D uses sq = 1 + (B/L)·sinφ, sγ = 1 − 0.3B/L.
- **PunchingShear** — the TS 500 γ factor uses min(1, 1 + 2/βc) (always 1), so the eccentricity reduction is not modelled.
- **LoadCombinations** — "1.4G + 1.6Q + 0.2S" in the TBDY branch: source of the 0.2 snow factor not identified.
- **GrossNetFloorArea, FarTaksKaks** — regulatory area bookkeeping, not engineering maths; not audited in depth.

## Batch 5 — items from the "suspicious" lists that are wrong by inspection

| Tool | File | What was wrong | Change | Test |
|---|---|---|---|---|
| TwoWaySlab | `src/modules/civil/TwoWaySlab/engine.ts` `designReinforcement` | When d² − 2M/(0.85·fcd·b) < 0 (Md above the rectangular-block capacity 0.85·fcd·b·d²/2) the engine silently returned As = M/(0.87·fyd·0.9d), applying the steel factor twice and hiding an inadequate section | Each moment row now has `sectionAdequate`; the result has `sectionInadequate`; inadequate rows return As/spacing = NaN/"—" plus an engine warning. `index.tsx` shows an alert banner (t12, 12 languages) and "—" in the rebar table | `audit-solvers-twowayslab-inadequate.test.ts`: h 80 mm, 6×7 m, 60 kPa → flagged (Md,max = 25.7 kN·m/m by hand); the default 4×5 m slab stays adequate. The test was written before the fix but not run red first. |
| machining-details (circlip) | `KeywayConnectionModule.tsx:199, 973-980, 1310` | The unsourced estimate π·d·t·240/1.5 was shown as "Axial Load Capacity (F_N)" under a "DIN 471 / DIN 472 … Standard Criteria" header | Labelled "Groove load, rough estimate (Heuristic)", F_N → F_est, note "not the DIN 471/472 load rating F_N — use the ring maker's table". Header now cites DIN 471/472 for groove dimensions only. | `audit-solvers-heuristic-labels.test.ts` |
| heat-sink | `HeatSinkModule.tsx:119, 818`; `moduleMethodology.ts` heat-sink card | Fixed h values were shown as if computed; the methodology card cited JEDEC JESD51 / MIL-HDBK-251 / "IEEE Thermal Standards", none of which is implemented | UI label "rough estimate" plus a Heuristic note; the methodology note and standards now describe the resistance network, Incropera fin efficiency and a heuristic h | same file |
| filter-design | `moduleMethodology.ts` filter-design card | The page showed a 2nd-order Sallen-Key/Butterworth worked example (f0 = 9.497 kHz, Q = 0.7071) the tool does not compute | Replaced with the first-order RC example the tool computes: R 10 kΩ, C 100 nF → fc = 159.15 Hz, −20.04 dB at 10·fc. Formula, assumptions and standards rewritten for the first-order case | same file (fc and the dB value checked by hand) |
| motor-selection-std | `MotorSelection/index.tsx:194, 680` | IE1/IE2/IE4 efficiencies = IE3 × 0.93/0.97/1.015, and 2/6/8-pole motors reuse the 4-pole values. The badge showed "IE2 (%90.4)" with the IE3 number for any class. | The `ie3_eff` column matches the IEC 60034-30-1 IE3 4-pole 50 Hz minimum values as I remember them (e.g. 7.5 kW 90.4 %, 11 kW 91.4 %). I could not cite the IE1/IE2/IE4 or other pole-count tables reliably, so the multipliers stay and are labelled. The badge now shows the efficiency actually used ("η ≈ x %"), marked "(estimate)" unless IE3 4-pole, with a tooltip explaining the source | same file |

UI strings: 10 new keys appended to `src/locales/t12table.json`, all 11 non-English languages (append-only script; no existing line changed). This includes the batch-3 strings (Gears footnote, "Empirical K-factor table") that had previously been EN/TR only.

The label tests were written after the edits (they guard the wording; they are not red-first numeric tests).

## Batch 6 — calculator honesty pass (wrong, inflated or fabricated results)

| # | Tool | What was wrong | Change | Tier / source | Test |
|---|---|---|---|---|---|
| 1 | Field modals (`src/components/os/mobile/`) | Sound meter and GPS were already honest. **Vibration** showed "0.00 mm/s, Zone A: Good" with no sensor event; **Clinometer** showed 0.0° and a 1.60 m height; **BubbleLevel** showed 0.0°/0.0° and the green "level" state on desktop Chrome (event API present, no events) | Shared `src/lib/fieldSensors/readingDisplay.ts` (`sensorReadout` → "—" without a real event or an explicit simulation); zone card neutral; BubbleLevel "waiting for a reading" note | n/a (UI honesty) | `audit-field-sensor-honesty.test.ts` (red first) |
| 2 | gears (`src/lib/iso6336.ts`) | Kv speed polynomial, KHα step 1.0/1.1, YF/YS curve fits | Kv: ISO 6336-1 Method B (resonance ratio N, c′, cγα, mred, Bp/Bf/Bk, Cv1…Cv7) with fpb/ffα from the ISO 1328-1 grade and running-in yα; KHα: Method B; YF/YS: ISO 6336-3 30° tangent (Method B at the outer point of single contact; `toothFormFactorYF`/`stressCorrectionYS` = tip load). KHβ stays a Heuristic estimate. Internal ring YF approximated (external formula, tip load). Ledger stays TIER_0 / PARTIAL | Scientific, unverified (equations recalled; the ISO sample PDF was encrypted). YFa/YSa reproduce the published chart values within 0.5 % | `audit-iso6336-factors.test.ts` (written after; old YF 2.85 at z 20 fails the 0.02 chart tolerance) |
| 3 | welding | Aluminium used the EN 1993-1-8 βw path with fu·ρhaz | `src/data/mechanical/filletWeldDesign.ts`: aluminium = EN 1999-1-1 §8.6.3, √(σ⊥² + 3(τ⊥² + τ∥²)) ≤ fw/γMw and σ⊥ ≤ fw/γMw with fw from Table 8.8 (no βw), plus HAZ fusion-boundary check with fu,haz = ρu,haz·fu; no Table 8.8 value (steel filler on Al) → no resistance. Steel unchanged. UI shows σw limit, fvw,d / fw,d, fw or fu·βw, HAZ U | Normative formulas; Table 8.8 and ρu,haz values unverified | `audit-weld-en1999.test.ts` (red first). 6082-T6 + 5356: shear limit 175.1/√3 → 97.0 MPa |
| 4 | fatigue-analysis | σm < 0 fed into Goodman/Soderberg/Gerber; Langer used σa + σm | `src/lib/calculations/fatigueMeanStress.ts`: σm < 0 → nf = Se/σa, ny = Sy/(σa + │σm│); UI note | Scientific — Shigley 9th ed. §6-12 | `audit-fatigue-compressive-mean.test.ts` (red first). σa 150, σm −100: Goodman 2.739 → 2.040, yield 13.0 → 2.60 |
| 5 | sheet-metal | Drawing turned the profile by 180° − θ (θ as included angle) while BA/OSSB use θ as bend angle; hook OSSB used 180° − θ | `src/lib/calculations/sheetMetalBend.ts` (θ = bend angle from flat, β = 180° − θ); drawing and hook use it; UI shows "bend angle from flat · included β". DIN 6935 k = 0.65 + 0.5·lg(r/s) implemented and shown next to the empirical table K (the default stays the labelled empirical table) | Normative geometry; DIN 6935 relation recalled | `audit-sheetmetal-angle-convention.test.ts` (red first) |
| 6 | TwoWaySlab / PunchingShear / FoundationBearingCapacity | Row As basis not shown; moment table attributed to TS 500 Çizelge 11.1 unchecked; TS 500 γ = min(1, 1 + 2/βc) always 1; "TBDY/EC7" branch used Vesic shape + Hansen depth factors | Rows carry `asBasis`/`asFormula` (UI column); `momentTableProvenance: 'UNVERIFIED'` + UI banner + assumption; γ reported as not computed (`ts500GammaComputed: false`) with UI note; new `EN_1997_1_ANNEX_D` method (Annex D shape/inclination, no depth factors); TBDY citation now names what it uses | Normative (EN 1997-1 Annex D recalled) | `audit-concrete-honesty.test.ts` (red first) |
| 7 | power screw, module SEO shell, source notes | Negative axial stress / bearing pressure; English fallback h1, related chips and sr-only description; English source notes | Magnitudes + "(compressive)"; t12 + `lang="en"` fallbacks; source citations through t12 (Turkish for the prose-type Paket B/C notes) with `lang="en"` otherwise | n/a | `audit-display-fixes.test.ts` |

### Values a human must check against the printed standard
- ISO 6336-1 Method B: q′ series coefficients, CM = 0.8, CB, (Ft·KA/b/100)^0.25 load correction, NS, Cv1…Cv7, yα rule (160/σHlim, 12800/6400 caps), use of yα for both fpb,eff and ff,eff; KHα expressions and limits.
- ISO 1328-1:1995 fpt / ffα grade-5 formulas and the 2^((Q−5)/2) step (rounding rules not applied).
- ISO 6336-3 30° tangent equations (E, G, H, θ, sFn, ρF, hFe, den, γe, αFen) and the YS equation; the YFa/YSa chart values used in the test.
- EN 1999-1-1 Table 8.8 fw: 5052/5356 170, 5083/5356 240, 6061 190/170, 6082 210/190 MPa; γMw = 1.25; the ρu,haz values in `weldingData.ts` (6061 0.55, 6082 0.60, 5083 0.82, 5052 0.80) against Table 3.2.
- DIN 6935 k relation and v formulas.
- TS 500 Çizelge 11.1 moment coefficients (all nine cases), ρmin = 0.0015; TS 500 §8.3.1 γ expression (not implemented).
- EN 1997-1 Annex D shape factors and the undrained ic formula; γR;v = 1.40.
