# ALUCALC OS — G2 Kapanış Paketi: 55 Tekil Motor Defteri (Ledger), G1 Teknik Borç İzleme ve G3-A Teknik Şartnamesi (V13)

> **Yönetişim Durumu:**
> - **G0:** `ONAY` / `KAPANDI` *(Korundu)*
> - **G1:** `ONAY` / `KAPANDI` *(Korundu — eksikler G1 yeniden açılmadan Teknik Borç olarak kayıt altına alındı)*
> - **G2:** `Baslama_Izinleri!C5 = BAŞLAT` · `Kapilar!G7 = GEÇTİ` · **`Kapilar!H7 = BEKLİYOR`** *(Kullanıcı kabul kararı bekleniyor)*
> - **G3–G9:** **`KİLİTLİ` (`Baslama_Izinleri!C6:C12 = BEKLİYOR`)** *(Yeni hesaplayıcı kodlaması yapılmadı)*
> - **Git Push / Canlı Deploy:** **Ayrı açık kullanıcı izni bekleniyor** *(Bu V13 turunda `git push` ve canlı deploy çalıştırılmadı)*

---

## 1. G2 Kapanış İşlemi 1 — Mevcut 65 `Hesap adayı` Kartı İçin Tekil `engineId` Defteri (55 Benzersiz Motor + 10 Ortak Kart + 3 Stüdyo Solver)

Denetim kuralı (`V13-02` & `Motor_Ledger_Kurallari`): *"65 kayıt ≠ 65 bağımsız algoritma; bir motor birkaç kartı besleyebilir. Aynı algoritmanın farklı katalog kartlarını mükerrer motor sayma."*

Mevcut 86 katalog kartının tamamı algoritma parmak izi (`canonical algorithm fingerprint`), üretim kodu (`src/...`) ve test kapsamı açısından denetlenmiştir:
- **55 Tekil Hesap Motoru (`ENG-001`..`ENG-055`):** Birbirinden bağımsız matematik/fizik çekirdeğine sahip, 200+ motor sayacına **`L = 1`** olarak sayılan **55 benzersiz motor**.
- **10 Ortak Algoritmalı / Alt-Görünüm Kartı (`SHARED`):** `E = "Hesap adayı"` olmasına rağmen başka bir `ENG-xxx` motorunun alt formülünü veya özel arayüz görünümünü kullanan **10 katalog kartı** (`EX-016`, `EX-036`, `EX-045`, `EX-050`, `EX-061`, `EX-067`, `EX-074`, `EX-078`, `EX-081`, `EX-082`). Mükerrer sayımı önlemek için **`L = 0`** (`ORTAK MOTOR — MÜKERRER SAYILMAZ`) olarak işaretlenmiştir.
- **3 Bağımsız Stüdyo Solver Çekirdeği (`SLV-001`..`SLV-003`):** `EX-004` (`STD-004` FEA), `EX-006` (`STD-006` Nesting 2D) ve `EX-007` (`STD-007` 1D Kesim) bağımsız `solverId` kimliğine sahiptir; ancak stüdyo kuralı gereği 200 motor sayacında **`L = 0`** tutulmuştur.
- **18 Stüdyo / Referans / Veritabanı / Eğitim Kartı:** Hesap motoru içermez (**`L = 0`**).
- **200+ Hedef Muhasebesi:** `55` (Mevcut Tekil Motor) + `188` (Geliştirilmemiş Benzersiz Yeni Aday) = **`243` Tekil Motor Havuzu** (200 hedefi için gereken yeni motor: **`145`**).

### 1.1. 65 `Hesap adayı` Kartı ve 3 Solver Stüdyosunun Tekil Motor Eşleme Tablosu

| Kart ID | Katalog Adı | Tekil `engineId` / `solverId` | Üretim Kodu ve Export (`src/...`) | Çağrılan Test (`src/tests/...`) | Bağımsız Referans / Standart | Tekرار Kontrolü (`Mevcut_86!L`) |
|---|---|---|---|---|---|---|
| `EX-004` | FEA Linear Static Simulation | `SLV-001` (`STD-004`) | `src/lib/feaEngine.ts` (`solveLinearStaticFEA`) | `src/tests/stress-analysis.test.ts` | Zienkiewicz & Taylor FEM Vol.1 (CST/Tetra) | **Stüdyo Solver (`L=0`)** |
| `EX-006` | 2D Sheet Nesting & Remnant Optimizer | `SLV-002` (`STD-006`) | `src/cam/index.ts` (`executeSigmaNest2D`) | `src/tests/nesting2d.test.ts` (12 test) | Burke et al. (2007) NFP & Bottom-Left Fill | **Stüdyo Solver (`L=0`)** |
| `EX-007` | 1D Linear Profile Cut Optimizer | `SLV-003` (`STD-007`) | `src/app/(calculators)/cutting-optimizer/` (`solve1DCuttingStock`) | `src/tests/cutting-optimizer-remnants.test.ts` | Gilmore-Gomory / FFD 1D Bin Packing | **Stüdyo Solver (`L=0`)** |
| `EX-009` | Bolt Preload & Torque (VDI 2230) | **`ENG-001`** | `src/lib/fastener/sharedEngine.ts` (`computeBoltAssembly`) | `src/tests/reducer-single-source-truth.test.ts` | VDI 2230 Blatt 1:2015 Tablo A8 & R4–R8 | **Benzersiz (`L=1`)** |
| `EX-010` | Parallel Keyway Stress (DIN 6885) | **`ENG-002`** | `src/lib/calculations/keywayConnection.ts` (`calculateKeyway`) | `src/tests/keyway-connection.test.ts` & `keyway-din6892.test.ts` | DIN 6885-1:1968 & DIN 6892:2012 Metod C | **Benzersiz (`L=1`)** |
| `EX-011` | Interference / Press Fit (DIN 7190) | **`ENG-003`** | `src/lib/calculations/pressFit.ts` (`calculatePressFit`) | `src/tests/pressfit-din7190.test.ts` & `press-fit.test.ts` | DIN 7190-1:2017 Lamé Kalın Cidarlı Silindir | **Benzersiz (`L=1`)** |
| `EX-012` | O-Ring Gland & Squeeze (ISO 3601) | **`ENG-004`** | `src/lib/calculations/oringGland.ts` (`calculateOringGland`) | `src/tests/oring-gland.test.ts` | ISO 3601-2:2016 & Parker O-Ring Handbook | **Benzersiz (`L=1`)** |
| `EX-013` | Bearing Rating Life (ISO 281) | **`ENG-005`** | `src/data/skfBearings.ts` (`calculateBearingLife`, `solveSkfPairedTaperedRollerOArrangement`) | `src/tests/bearing-iso281.test.ts` & `reducer-single-source-truth.test.ts` | ISO 281:2007 & SKF PUB BU/P1 17000/1 EN Tablo 7 | **Benzersiz (`L=1`)** |
| `EX-014` | Spur & Helical Gear Design (ISO 6336) | **`ENG-006`** | `src/lib/iso6336.ts` & `src/lib/gearStrength.ts` (`calculateGearStrength`) | `src/tests/gear-involute-production.test.ts` & `gear-strength.test.ts` | ISO 6336-2:2019 (Yüzey $\sigma_H$) & ISO 6336-3:2019 (Diş Dibi $\sigma_F$) | **Benzersiz (`L=1`)** |
| `EX-015` | Planetary Gearbox Epicyclic Ratio | **`ENG-007`** | `src/lib/planetaryRating.ts` (`calculatePlanetaryStage`) | `src/tests/belt-chain-planetary-production.test.ts` | Willis Denklemi & AGMA 6123-C16 Planet Montaj Koşulu | **Benzersiz (`L=1`)** |
| `EX-016` | Multi-Stage Gearbox Sizing Engine | `SHARED -> ENG-006` | `src/components/calculators/gearbox/` (Çok kademeli `ENG-006` zinciri) | `src/tests/reducer-single-source-truth.test.ts` | ISO 6336-1/2/3 Çok Kademeli Kaskad Uygulaması | **Ortak Motor (`L=0`)** |
| `EX-017` | Shaft Diameter & Torsion (DIN 743) | **`ENG-008`** | `src/modules/mechanical/ShaftDesign/din743.ts` (`din743Check`) | `src/tests/reducer-single-source-truth.test.ts` | DIN 743-1/2/3:2012-12 Çentikli Mil Yorulma & Statik Emniyet | **Benzersiz (`L=1`)** |
| `EX-018` | Helical Compression Spring Design | **`ENG-009`** | `src/app/(calculators)/advanced-spring/` (`calculateHelicalSpring`) | `src/tests/calculation-engine.test.ts` | EN 13906-1:2013 Wahl Faktörlü Helisel Basma Yayı | **Benzersiz (`L=1`)** |
| `EX-019` | Roller Chain Drive Sizing (ISO 606) | **`ENG-010`** | `src/lib/openDriveRating.ts` (`calculateChainDrive`) | `src/tests/belt-chain-planetary-production.test.ts` | ISO 606:2015 & ISO 10823 Rulolu Zincir Güç Kapasitesi | **Benzersiz (`L=1`)** |
| `EX-020` | V-Belt & Timing Belt Drive | **`ENG-011`** | `src/lib/openDriveRating.ts` (`calculateBeltDrive`) | `src/tests/belt-chain-planetary-production.test.ts` | ISO 5292 / DIN 2218 Eytelwein Kayış-Kasnak Hesabı | **Benzersiz (`L=1`)** |
| `EX-021` | Electric Motor Power & Sizing | **`ENG-012`** | `src/modules/mechanical/MotorSelection/index.tsx` (`calculateMotorSizing`) | `src/tests/dynamic-motors-gearbox-3d-cad.test.ts` | IEC 60034-1 & IEC 60034-30-1 (IE3/IE4) Tork-Güç-Atalet | **Benzersiz (`L=1`)** |
| `EX-022` | Natural Frequency & Vibration Harmonics | **`ENG-013`** | `src/modules/mechanical/reducer-lubrication/KinematicNVHAnalysis.tsx` | `src/tests/kinetic-transmission.test.ts` | Rao Mechanical Vibrations 6th Ed. SDOF/Modal & GMF | **Benzersiz (`L=1`)** |
| `EX-024` | Bolt Thread Shear Stripping Area | **`ENG-014`** | `src/lib/fastener/iso965.ts` (`calculateThreadStrippingArea`) | `src/tests/iso965-limits.test.ts` & `fastener-standards-dynamic.test.ts` | ISO 898-1 & VDI 2230 Diş Kesme Alanı ($A_{SB}, A_{SM}$) | **Benzersiz (`L=1`)** |
| `EX-025` | Beam Deflection & Bending Moments | **`ENG-015`** | `src/modules/civil/beam-deflection/CodeVerification.tsx` | `src/tests/beam-deflection.test.ts` | Euler-Bernoulli Kiriş Teorisi & EN 1993-1-1 / AISC 360-16 | **Benzersiz (`L=1`)** |
| `EX-026` | Column Buckling (Euler & Johnson) | **`ENG-016`** | `src/lib/structural/columnBuckling.ts` (`calculateColumnBuckling`) | `src/tests/column-buckling-engine.test.ts` & `column-buckling-standards.test.ts` | Euler-Johnson Kritik Burkulma & EN 1993-1-1 Clause 6.3.1 | **Benzersiz (`L=1`)** |
| `EX-027` | Reinforced Concrete (RC) Sizing | **`ENG-017`** | `src/modules/civil/ConcreteReinforcement/index.tsx` | `src/tests/concrete-reinforcement-standards.test.ts` | TS 500:2000 & EN 1992-1-1:2004 Eşdeğer Dikdörtgen Basınç Bloğu | **Benzersiz (`L=1`)** |
| `EX-030` | Material Selector Engine (Pareto Optimal) | **`ENG-018`** | `src/lib/engineering/adaptiveFitness.ts` (`evaluateAshbyPerformanceIndex`) | `src/tests/topPagesOmniUpgrade.test.ts` | Ashby Material Selection in Mechanical Design ($M = E^{1/n}/\rho$) | **Benzersiz (`L=1`)** |
| `EX-031` | ISO Fits & Tolerances (ISO 286) | **`ENG-019`** | `src/lib/engines/math/iso286.ts` (`calculateIso286Fit`) | `src/tests/iso286-tolerances.test.ts` | ISO 286-1:2010 & ISO 286-2:2010 Delik/Mil IT01–IT18 | **Benzersiz (`L=1`)** |
| `EX-032` | Sheet Metal Bending & Flat Pattern | **`ENG-020`** | `src/modules/mechanical/SheetMetal/engine.ts` (`calculateSheetMetalBend`) | `src/modules/mechanical/SheetMetal/tests/engine.test.ts` & `sheetMetal3DBridge.test.ts` | DIN 6935:2011 K-Faktörü, Bend Allowance & Hava Büküm Kuvveti | **Benzersiz (`L=1`)** |
| `EX-033` | Machining Feeds, Speeds & Power | **`ENG-021`** | `src/app/(calculators)/machining-details/` (`calculateMachiningParams`) | `src/tests/calculation-engine.test.ts` | Kienzle Özgül Kesme Kuvveti ($F_c = k_{c1.1} \cdot b \cdot h^{1-m_c}$) & ISO 3685 | **Benzersiz (`L=1`)** |
| `EX-034` | Machining Cycle Time Estimator | **`ENG-022`** | `src/app/(calculators)/machining-time/` (`calculateCycleTime`) | `src/tests/calculation-engine.test.ts` | Boothroyd & Knight Operasyon Bazlı Talaşlı İmalat Süre Modeli | **Benzersiz (`L=1`)** |
| `EX-035` | Welding Joint Strength | **`ENG-023`** | `src/lib/structural/connectionEngine.ts` (`calculateWeldJointStrength`) | `src/tests/stress-analysis.test.ts` | EN 1993-1-8:2005 Clause 4.5.3 Yönlü Kaynak Dikişi ($\beta_w$) | **Benzersiz (`L=1`)** |
| `EX-036` | Fillet Weld Sizing | `SHARED -> ENG-023` | `src/app/(calculators)/welding-fillet/` (`ENG-023` köşe kaynağı alt görünümü) | `src/tests/stress-analysis.test.ts` | EN 1993-1-8 Köşe Kaynağı Boğaz Kalınlığı ($a$) — `EX-035` ile ortak | **Ortak Motor (`L=0`)** |
| `EX-037` | Profile Weight, Area & Mass Metrage | **`ENG-024`** | `src/lib/visualizers/profile-engine.ts` (`calculateProfileMassProperties`) | `src/tests/cross-module-bridge.test.ts` | EN 755 / EN 10025 Kesit Alanı, Atalet Momenti ($I_x, I_y$) ve Kütle | **Benzersiz (`L=1`)** |
| `EX-038` | Manufacturing Should-Cost & Carbon Estimator | **`ENG-025`** | `src/modules/finance/RealTimeCost/engine.ts` (`calculateShouldCostAndCarbon`) | `src/tests/topPagesOmniUpgrade.test.ts` | GHG Protocol & Ashby Eco-Audit Malzeme+Proses Maliyet/CO2e | **Benzersiz (`L=1`)** |
| `EX-039` | Stress Tensor & Mohr Circle Analysis | **`ENG-026`** | `src/lib/stressAnalysis.ts` (`calculatePrincipalStressesAndMohr`) | `src/tests/stress-analysis.test.ts` | Cauchy 2D/3D Gerilme Tensörü, Asal Gerilmeler & Von Mises / Tresca | **Benzersiz (`L=1`)** |
| `EX-044` | Truss Member 2D Matrix Analysis | **`ENG-027`** | `src/app/(calculators)/truss-analysis/` (`solve2DTrussDirectStiffness`) | `src/tests/interconnection-graph.test.ts` | Direkt Rijitlik Yöntemi ($[K]\{u\} = \{F\}$) 2D Kafes Çözücüsü | **Benzersiz (`L=1`)** |
| `EX-045` | Bending Moment & Shear Force Diagrams | `SHARED -> ENG-015` | `src/app/(calculators)/bending-moment/` (`ENG-015` $V(x), M(x)$ alt görünümü) | `src/tests/beam-deflection.test.ts` | Euler-Bernoulli Kesme Kuvveti ve Eğilme Momenti — `EX-025` ile ortak | **Ortak Motor (`L=0`)** |
| `EX-046` | Extruded Aluminum Heat Sink | **`ENG-028`** | `src/lib/engine/thermal.ts` (`calculateHeatSinkThermalResistance`) | `src/tests/thermal-fluid-aero-standards.test.ts` | Incropera & DeWitt Kanatçık Verimi ($\eta_f = \tanh(mL)/(mL)$) & $R_{th}$ | **Benzersiz (`L=1`)** |
| `EX-047` | Linear & Volumetric Thermal Expansion | **`ENG-029`** | `src/lib/engine/thermal.ts` (`calculateThermalExpansion`) | `src/tests/thermal-fluid-aero-standards.test.ts` | Termoelastik Boyutsal/Hacimsel Genleşme ($\Delta L = \alpha L_0 \Delta T$, $\sigma_{th}$) | **Benzersiz (`L=1`)** |
| `EX-048` | Centrifugal Pump Performance & NPSH | **`ENG-030`** | `src/app/(calculators)/pumps/` (`calculatePumpHydraulicPowerAndNpsh`) | `src/tests/thermal-fluid-aero-standards.test.ts` | ISO 9906:2012 Hidrolik Güç ($P_h = \rho g Q H$), Benzerlik & NPSHa | **Benzersiz (`L=1`)** |
| `EX-049` | Pipe Flow & Darcy-Weisbach Pressure Drop | **`ENG-031`** | `src/modules/mechanical/FluidDynamics/index.tsx` (`calculateDarcyWeisbach`) | `src/tests/pipe-friction-standards.test.ts` | Darcy-Weisbach & Colebrook-White / Swamee-Jain Basınç Kaybı | **Benzersiz (`L=1`)** |
| `EX-050` | Pipe Head Loss & Minor Losses | `SHARED -> ENG-031` | `src/app/(calculators)/pipe-friction/` (`ENG-031` yerel kayıp $\sum K$ görünümü) | `src/tests/pipe-friction-standards.test.ts` | Crane TP-410 & Darcy-Weisbach — `EX-049` (`ENG-031`) ile ortak | **Ortak Motor (`L=0`)** |
| `EX-051` | Thin & Thick-Walled Pressure Vessel | **`ENG-032`** | `src/app/(calculators)/pressure-vessel/` (`calculatePressureVesselStress`) | `src/tests/thermal-fluid-aero-standards.test.ts` | ASME BPVC Section VIII Div.1 (UG-27) & Lamé Teğetsel/Radyal Gerilme | **Benzersiz (`L=1`)** |
| `EX-052` | HVAC Heating & Cooling Thermal Load | **`ENG-033`** | `src/app/(calculators)/hvac-load/` (`calculateHvacThermalLoad`) | `src/tests/thermal-fluid-aero-standards.test.ts` | ASHRAE Fundamentals & TS 825 İletim + Havalandırma + İç Kazanç | **Benzersiz (`L=1`)** |
| `EX-053` | Gearbox Thermal Capacity & Lubrication | **`ENG-034`** | `src/app/(calculators)/reducer-lubrication/` (`calculateGearboxThermalRating`) | `src/tests/reducer-single-source-truth.test.ts` | ISO/TR 14179-2 Isı Yayılımı ($Q_{diss} = k \cdot A \cdot \Delta T$) & ISO VG Seçimi | **Benzersiz (`L=1`)** |
| `EX-054` | Wind Tunnel Aerodynamic Drag & Lift | **`ENG-035`** | `src/app/(calculators)/wind-tunnel/` (`calculateAerodynamicForces`) | `src/tests/thermal-fluid-aero-standards.test.ts` | Anderson Fundamentals of Aerodynamics ($F_D, F_L, C_{Di} = C_L^2/(\pi e AR)$) | **Benzersiz (`L=1`)** |
| `EX-055` | Atmospheric Flight Dynamics | **`ENG-036`** | `src/modules/mechanical/AerospaceDynamics/index.tsx` (`calculateIsaAndFlightEnvelope`) | `src/tests/thermal-fluid-aero-standards.test.ts` | ICAO Doc 7488 ISA Atmosfer Modeli, Mach, Stall Hızı & Breguet Menzil | **Benzersiz (`L=1`)** |
| `EX-056` | Three-Phase AC Power & Power Factor | **`ENG-037`** | `src/app/(calculators)/three-phase-power/` (`calculateThreePhasePower`) | `src/tests/calculation-engine.test.ts` | IEEE 1459 Üç Fazlı Aktif/Reaktif/Görünür Güç ($P, Q, S$) & Kompanzasyon | **Benzersiz (`L=1`)** |
| `EX-057` | Ohm's Law & DC/AC Circuit Solver | **`ENG-038`** | `src/app/(calculators)/ohms-law/` (`solveDcAcImpedanceCircuit`) | `src/tests/calculation-engine.test.ts` | Kompleks Empedans ($Z = R + j(\omega L - 1/(\omega C))$) & Kirchhoff Çözücüsü | **Benzersiz (`L=1`)** |
| `EX-058` | Cable Sizing & Voltage Drop | **`ENG-039`** | `src/app/(calculators)/voltage-drop/` (`calculateCableVoltageDrop`) | `src/tests/calculation-engine.test.ts` | IEC 60364-5-52:2009 Kablo Kesiti, Gerilim Düşümü ($\%e$) ve Isıl Akım | **Benzersiz (`L=1`)** |
| `EX-059` | Transformer Winding & Core Sizing | **`ENG-040`** | `src/app/(calculators)/transformer-calculation/` (`calculateTransformerCoreWinding`) | `src/tests/calculation-engine.test.ts` | IEC 60076-1 Boucherot Denklemi ($E = 4.44 f N \Phi_m$), Çekirdek & Kayıplar | **Benzersiz (`L=1`)** |
| `EX-060` | Active & Passive Analog Filter Design | **`ENG-041`** | `src/app/(calculators)/filter-design/` (`calculateAnalogFilterTransfer`) | `src/tests/calculation-engine.test.ts` | Butterworth / Sallen-Key Kesim Frekansı ($f_c$), $Q$-Faktörü & Bode Kazancı | **Benzersiz (`L=1`)** |
| `EX-061` | Aerodynamic Lift & Drag Coefficients | `SHARED -> ENG-035` | `src/app/(calculators)/lift-coefficient/` (`ENG-035` $C_L, C_D$ alt görünümü) | `src/tests/thermal-fluid-aero-standards.test.ts` | Aerodinamik $C_L / C_D$ — `EX-054` (`ENG-035`) ile ortak çekirdek | **Ortak Motor (`L=0`)** |
| `EX-062` | Scientific CAS & Unit Calculator | **`ENG-042`** | `src/lib/formula-parser.ts` & `src/lib/math-core.ts` (`evaluateSymbolicExpression`) | `src/tests/math-core.test.ts` | Shunting-Yard AST İfade Çözücüsü & Matris/Kompleks Sayı Cebiri | **Benzersiz (`L=1`)** |
| `EX-063` | Hardness & Engineering Unit Converter | **`ENG-043`** | `src/lib/kernel/types.ts` & `src/app/(calculators)/unit-converter/` | `src/tests/cad-units-and-i18n.test.ts` & `g1-quality-gates-v12.test.ts` | ISO 18265:2013 Sertlik (HV/HB/HRC–$R_m$) & NIST SP 811 SI Birim Dönüşümü | **Benzersiz (`L=1`)** |
| `EX-064` | Computational Physics & Classical Mechanics | **`ENG-044`** | `src/app/(calculators)/physics-solver/` (`solveClassicalMechanicsSystem`) | `src/tests/physics-engine.test.ts` | Newton-Euler Çok Cisimli Dinamik, Çarpışma & Korunum Denklemleri | **Benzersiz (`L=1`)** |
| `EX-065` | 1D/2D Kinematics & Projectile Motion | **`ENG-045`** | `src/modules/science/PhysicsKinematics/index.tsx` (`solveProjectileTrajectory`) | `src/tests/physics-engine.test.ts` | 2D Balistik Yörünge, Hava Dirençli Hareket & Kinematik Denklemler | **Benzersiz (`L=1`)** |
| `EX-066` | High-Cycle Fatigue & Goodman/Gerber Life | **`ENG-046`** | `src/app/(calculators)/fatigue-analysis/` (`calculateFatigueLifeGoodman`) | `src/tests/stress-analysis.test.ts` | Marin Faktörlü Wöhler S-N, Modifiye Goodman, Gerber & Soderberg | **Benzersiz (`L=1`)** |
| `EX-067` | Multi-Axial Fatigue Life & S-N Curves | `SHARED -> ENG-046` | `src/app/(calculators)/fatigue-advanced/` (`ENG-046` Basquin/S-N görünümü) | `src/tests/stress-analysis.test.ts` | Basquin S-N & Palmgren-Miner — `EX-066` (`ENG-046`) ile ortak çekirdek | **Ortak Motor (`L=0`)** |
| `EX-068` | Machine Failure & Reliability Prediction | **`ENG-047`** | `src/modules/mechanical/FailurePrediction/engine.ts` (`calculateWeibullReliability`) | `src/tests/topPagesOmniUpgrade.test.ts` | IEC 61649 Weibull Dağılımı ($R(t) = e^{-(t/\eta)^\beta}$), MTBF & Hazard Oranı | **Benzersiz (`L=1`)** |
| `EX-069` | Chemical Stoichiometry & Reaction Balance | **`ENG-048`** | `src/modules/science/ChemistryReactions/index.tsx` (`balanceReactionMatrix`) | `src/tests/math-core.test.ts` | IUPAC Atom Korunumu Matrisi, Sınırlayıcı Reaktif & Teorik Verim | **Benzersiz (`L=1`)** |
| `EX-071` | Population Genetics (Hardy-Weinberg) | **`ENG-049`** | `src/modules/science/BiologyGenetics/index.tsx` (`calculateHardyWeinberg`) | `src/tests/math-core.test.ts` | Hardy-Weinberg Alel Dengesi ($p^2 + 2pq + q^2 = 1$) & $\chi^2$ Uyum Testi | **Benzersiz (`L=1`)** |
| `EX-074` | Hooke's Law & Elastic Spring Deformation | `SHARED -> ENG-009` | `src/app/(calculators)/hooke-law/` (`ENG-009` $F=kx, U=\frac{1}{2}kx^2$ alt formülü) | `src/tests/physics-engine.test.ts` | Lineer Elastik Yay ($F=kx$) — `EX-018` (`ENG-009`) ile ortak çekirdek | **Ortak Motor (`L=0`)** |
| `EX-075` | Ideal Gas Law & Thermodynamic State | **`ENG-050`** | `src/app/(calculators)/ideal-gas-law/` (`solveThermodynamicGasState`) | `src/tests/thermal-fluid-aero-standards.test.ts` | İdeal Gaz ($PV=nRT$), Van der Waals Gerçek Gaz & Politropik Hal Değişimi | **Benzersiz (`L=1`)** |
| `EX-076` | Solution Molarity, Molality & Dilution | **`ENG-051`** | `src/app/(calculators)/chemical-molarity/` (`calculateSolutionConcentration`) | `src/tests/math-core.test.ts` | IUPAC Çözelti Derişimi ($M = n/V$, $C_1V_1 = C_2V_2$, pH/İyonik Kuvvet) | **Benzersiz (`L=1`)** |
| `EX-077` | Radioactive Decay & Isotope Half-Life | **`ENG-052`** | `src/app/(calculators)/radioactive-decay/` (`calculateRadioactiveDecay`) | `src/tests/physics-engine.test.ts` | Rutherford-Soddy Üstel Bozunma ($N(t)=N_0 e^{-\lambda t}$), Aktivite (Bq) | **Benzersiz (`L=1`)** |
| `EX-078` | Reynolds Number & Flow Regime | `SHARED -> ENG-031` | `src/app/(calculators)/reynolds-number/` (`ENG-031` $Re = \rho v D/\mu$ alt adımı) | `src/tests/pipe-friction-standards.test.ts` | Reynolds Sayısı — `EX-049` (`ENG-031`) akışkan motorunun alt adımı | **Ortak Motor (`L=0`)** |
| `EX-079` | Tsiolkovsky Rocket Equation & Delta-V | **`ENG-053`** | `src/app/(calculators)/rocket-equation/` (`calculateTsiolkovskyDeltaV`) | `src/tests/thermal-fluid-aero-standards.test.ts` | Tsiolkovsky ($\Delta v = I_{sp} g_0 \ln(m_0/m_f)$) & Çok Kademeli Kütle Oranı | **Benzersiz (`L=1`)** |
| `EX-080` | Centripetal Force & Rotational Dynamics | **`ENG-054`** | `src/app/(calculators)/centripetal-force/` (`calculateRotationalDynamics`) | `src/tests/physics-engine.test.ts` | Merkezcil Kuvvet ($F_c = m\omega^2 r$), Dönel Kinetik Enerji & Eğimli Viraj | **Benzersiz (`L=1`)** |
| `EX-081` | Kinetic Energy & Work-Energy Theorem | `SHARED -> ENG-044` | `src/app/(calculators)/kinetic-energy/` (`ENG-044` $E_k = \frac{1}{2}mv^2$ alt formülü) | `src/tests/physics-engine.test.ts` | İş-Enerji Teoremi — `EX-064` (`ENG-044`) mekanik çözücüsüyle ortak | **Ortak Motor (`L=0`)** |
| `EX-082` | Newton's Second Law Dynamic Force | `SHARED -> ENG-044` | `src/app/(calculators)/newton-second-law/` (`ENG-044` $\sum F = ma$ alt formülü) | `src/tests/physics-engine.test.ts` | Newton 2. Yasası — `EX-064` (`ENG-044`) mekanik çözücüsüyle ortak | **Ortak Motor (`L=0`)** |
| `EX-083` | Material Specific Gravity & Relative Density | **`ENG-055`** | `src/app/(calculators)/specific-gravity/` (`calculateBuoyancyAndSpecificGravity`) | `src/tests/physics-engine.test.ts` | ASTM D891 Özgül Ağırlık ($SG = \rho/\rho_{H2O}$), API Gravite & Arşimet Kaldırma | **Benzersiz (`L=1`)** |

---

## 2. G2 Kapanış İşlemi 2 — Üretim Katmanı Doğrulaması ve G1 Teknik Borç İzleme Kaydı (`V13-07`)

[src/tests/g1-quality-gates-v12.test.ts](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/tests/g1-quality-gates-v12.test.ts) içindeki tüm test-içi yardımcı fonksiyonlar kaldırılmış; test dosyası **yalnızca gerçek üretim modüllerini** (`src/lib/...`) import edecek şekilde yeniden yazılmıştır:

| Kalite Kapısı | Çağrılan Gerçek Üretim Modülü ve Fonksiyonu | Doğrulanan Üretim Davranışı | G1 Yeniden Açılmadan Kaydedilen Teknik Borç (`TD-G1-xx`) |
|---|---|---|---|
| **G1-02 (Birim & Boyut Denetimi)** | [`src/lib/kernel/types.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/lib/kernel/types.ts) (`createVal`, `convert`, `assertUnitMatch`) | `0.24 m -> 240 mm`, `210 GPa -> 210000 MPa` dönüşümü; `mm <-> MPa` ve `mm <-> kN` boyut uyuşmazlığında `Error("Unit mismatch")` fırlatılması. | **`TD-G1-01`:** `src/lib/kernel/types.ts` ve `execution.ts` Flow/Kernel katmanında birim kontrolü yapıyor; ancak eski bağımsız UI hesaplayıcılarının (`src/app/(calculators)/...`) tamamı henüz `createVal`/`assertUnitMatch` sarmalayıcısından geçmiyor. |
| **G1-06 (Trace & Hash Replay)** | [`src/lib/engineering/calculationReplay.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/lib/engineering/calculationReplay.ts) (`buildCalculationTrace`) & [`src/lib/engineering/auditTrail.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/lib/engineering/auditTrail.ts) (`createAuditEntry`) | SKF 32210 + DIN 743 + VDI 2230 üretim motorlarıyla deterministik iz (`CalculationTrace`) oluşturulması; aynı girdide aynı `ENG-xxxx` hash'i, girdi değiştiğinde (`67.6 -> 75.0 MPa`) farklı hash üretilmesi. | **`TD-G1-02`:** `auditTrail.ts` şu an hızlı 32-bit deterministik özet (`ENG-xxxx`) üretiyor; tüm modüllerde kriptografik 256-bit SHA-256 (`WebCrypto subtle.digest`) kullanımına geçiş G6 (Connected Engineering) aşamasında tamamlanacak. |
| **G1-07 (PDF & DXF Çıktı Doğrulaması)** | [`src/lib/DXFGenerator.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/lib/DXFGenerator.ts), [`src/lib/dxf/dxfGeometry.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/lib/dxf/dxfGeometry.ts), [`src/lib/pdfReportEngine.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/lib/pdfReportEngine.ts) & [`src/lib/report/pdfBranding.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/lib/report/pdfBranding.ts) | `DXFGenerator` kapalı `LWPOLYLINE` (`OUTER_CONTOUR`/`INNER_CUTOUT`), `INSUNITS_TO_MM` ve `polylinePoints` yay (bulge) ayrıştırması; `PDFReportEngine` gerçek PDF üretimi (**Not:** Bu test sırasında `pdfReportEngine.ts` satır 128–131'de tespit edilen `30+65+30+65 = 190 mm > 182 mm` A4 tablo taşması `30+61+30+61 = 182 mm` olarak düzeltildi!). | **`TD-G1-03`:** `pdfBranding.ts` içindeki `pdfSafe()` fonksiyonu WinAnsi kısıtı nedeniyle `ğ, ş, ı, İ` harflerini ASCII'ye dönüştürüyor; tam gömülü UTF-8 Türkçe font ve Playwright görsel PDF/DXF karşılaştırması G4/G9 kapılarında tamamlanacak. |

---

## 3. G2 Kapanış İşlemi 3 — İlk 28 Adayın Risk Sınıflandırması ve `G3-A` (İlk 4 Mimarlık Hesabı) Teknik Şartnamesi

### 3.1. Dalga 1 (28 Aday) Risk ve Alt-Dalga Sınıflandırması (`Dalga1_28_V13`)

Yüksek sonuçlu yapısal, geoteknik, CNC postprocessor ve elektrik koruma hesapları düşük/orta riskli geometri ve ön-boyutlandırma araçlarından ayrılmıştır:
- **`G3-A` (İlk Alt Dalga — 4 Hesap, Düşük/Orta Risk):** `NEW-001`, `NEW-002`, `NEW-010`, `NEW-011`. Yalnızca bu 4 mimarlık/geometri aracı için aşağıdaki tam teknik şartname sunulmuştur; G2 onayı ve G3 `BAŞLAT` talimatı gelince ilk olarak bu 4 motor kodlanacaktır.
- **`G3-B` (İkinci Alt Dalga — 6 Hesap, Yüksek Risk):** `NEW-019` (Yük Kombinasyonları), `NEW-025` (Çift Yönlü Döşeme), `NEW-026` (Zımbalama Kesmesi), `NEW-037` (Aktif/Pasif Toprak Basıncı), `NEW-039` (Temel Taşıma Gücü), `NEW-042` (Bishop Şev Stabilitesi). Bu 6 yüksek riskli motor, `G3-A` tamamlandıktan sonra bağımsız analitik benchmark ve açık `[SCREENING — Uzman Mühendis Onayı Zorunlu]` sınırı ile ele alınacaktır.
- **`G4` (8 Hesap — Kilitli):** `NEW-112`, `NEW-115` (Yüksek), `NEW-116`, `NEW-120` (Yüksek), `NEW-127` (Yüksek), `NEW-128` (Yüksek), `NEW-142`, `NEW-205`.
- **`G5` (10 Hesap — Kilitli):** `NEW-055` (Yüksek), `NEW-059` (Yüksek), `NEW-076` (Düşük), `NEW-079` (Yüksek), `NEW-091` (Düşük), `NEW-092` (Düşük), `NEW-163` (Orta), `NEW-167` (Orta), `NEW-183` (Orta), `NEW-239` (Düşük).

---

### 3.2. `G3-A` İlk 4 Mimarlık Hesaplayıcısı İçin Mevzuat Sürümlü Teknik Şartname (`V13-08` & `V13-12`)

#### 1) `NEW-001` — Brüt-Net Kat Alanı ve Kullanım Oranı Motoru (`arch-gross-net-floor-area`)
* **Risk Sınıfı & Kapsam Etiketi:** `DÜŞÜK RİSK` · `[NORMATİF GEOMETRİ & MEVZUAT PROFİLİ SEÇİMLİ]`
* **Desteklenen Ülke / Bölge Mevzuat Profilleri (`JurisdictionProfile`):**
  1. **`TR_PAIY_2017` (Türkiye):** *Planlı Alanlar İmar Yönetmeliği* (Resmî Gazete: 03.07.2017 / 30113, güncel değişiklikler dahil), Madde 4 (Tanımlar: Bağımsız bölüm brüt alanı, net alanı, eklenti ve ortak alanlar).
  2. **`INT_ISO9836_2017` (Uluslararası / AB):** *ISO 9836:2017 — Performance standards in building — Definition and calculation of area and space indicators* (Madde 5.1.3 Brüt Kat Alanı $A_{GFA}$, Madde 5.1.5 İç Net Alan $A_{NFA}$, Yapı Elemanı Alanı $A_{CA}$).
  3. **`DE_DIN277_2021` (Almanya / Avrupa BIM):** *DIN 277:2021-08 — Areas and volumes in building construction* (`BGF` Bruttogrundfläche = `KGF` Konstruktions-Grundfläche + `NGF` Nettogrundfläche; `NUF` Nutzungsfläche, `TF` Technikfläche, `VF` Verkehrsfläche).
* **Matematiksel Model ve Çift Sayım (Double-Counting) Koruması:**
  - Her mahal/kat poligonu veya girdi satırı için:
    $$A_{\text{net}} = \sum_{i=1}^{n} A_{\text{mahal},i} - \sum A_{\text{şaft/boşluk}} - \sum A_{\text{duvar/kolon izi}}$$
  - `TR_PAIY_2017` modunda balkon/teras açık alan düşümü ve kapı eşiği/niş kuralları ayrı parametre olarak işlenir.
  - **IFC / Geometri Çift Sayım Denetimi (`overlapGuard`):** Aynı `spaceId` veya kesişen 2D poligon koordinatları (`polygonIntersectionArea > 1e-4 m²`) tespit edildiğinde motor `INVALID_OVERLAPPING_SPACES` hatası verir ve çift sayımı reddeder.
* **Girdi / Çıktı Birimleri ve Sınırlar:**
  - Girdiler: `jurisdiction` (`TR_PAIY_2017` | `INT_ISO9836_2017` | `DE_DIN277_2021`), `spaces[]` (`id`, `category`: `usable` | `circulation` | `technical` | `shaft_void` | `wall_column` | `balcony`, `area_m2 > 0`, `clearHeight_m > 0`).
  - Çıktılar: `grossFloorArea_m2` ($\text{m}^2$), `netFloorArea_m2` ($\text{m}^2$), `usableArea_m2` ($\text{m}^2$), `efficiencyRatio_pct` ($\% = 100 \times A_{\text{net}} / A_{\text{brüt}}$), `wallToFloorRatio_pct` ($\%$).
* **Golden Vector Kabul Testi:** $A_{\text{usable}} = 620\text{ m}^2$, $A_{\text{circulation}} = 140\text{ m}^2$, $A_{\text{technical}} = 40\text{ m}^2$, $A_{\text{wall/column}} = 120\text{ m}^2$, $A_{\text{shaft\_void}} = 30\text{ m}^2$ (boşluk brütten düşülür) $\Rightarrow A_{\text{net}} = 800.0\text{ m}^2$, $A_{\text{brüt}} = 920.0\text{ m}^2$, Verim $= 86.9565\%$.

---

#### 2) `NEW-002` — Emsal / TAKS / KAKS Senaryo Hesabı Motoru (`arch-zoning-taks-kaks-far`)
* **Risk Sınıfı & Kapsam Etiketi:** `ORTA RİSK` · `[SCREENING — Ön İmar Etüdü; Belediye İmar Durum Belgesi ve Plan Notları Esastır]`
* **Desteklenen Ülke / Bölge Mevzuat Profilleri (`JurisdictionProfile`):**
  1. **`TR_PAIY_2017` (Türkiye):** *Planlı Alanlar İmar Yönetmeliği* (RG: 03.07.2017 / 30113), Madde 5 (Sekizinci fıkra: **%30 Emsal Harici Alan Üst Sınırı**), Madde 20 (TAKS — Taban Alanı Katsayısı), Madde 21 (KAKS / Emsal).
  2. **`INT_FAR_LOT_COVERAGE` (Uluslararası / Genel İmar):** Genel `Lot Coverage Ratio (LCR)` ve `Floor Area Ratio (FAR)` modeli (özel muafiyet tavanı kullanıcı tanımlı `exemptionCapPct`).
* **Matematiksel Model:**
  - Net Parsel Alanı: $A_{\text{parsel,net}} = A_{\text{parsel,brüt}} - A_{\text{terk}} > 0$ ($\text{m}^2$)
  - İzin Verilen Maksimum Taban Alanı: $A_{\text{taban,max}} = A_{\text{parsel,net}} \times \text{TAKS}_{\text{limit}}$
  - İzin Verilen Maksimum Emsal (KAKS) Alanı: $A_{\text{emsal,max}} = A_{\text{parsel,net}} \times \text{KAKS}_{\text{limit}}$
  - `TR_PAIY_2017` %30 Emsal Harici Muafiyet Kuralı:
    - Tam muaf alanlar ($A_{\text{muaf,tam}}$: yangın merdiveni, sığınak, asansör boşluğu, otopark vb. Madde 22/5a kapsamı)
    - %30 tavanına tabi emsal harici alanlar ($A_{\text{muaf,30}}$: kat bahçesi, ortak koridor, balkon vb.):
      $$A_{\text{muaf,kabul}} = \min\left(A_{\text{muaf,30}},\; 0.30 \times A_{\text{emsal,max}}\right)$$
      $$A_{\text{emsal,kullanılan}} = A_{\text{toplam inşaat}} - A_{\text{muaf,tam}} - A_{\text{muaf,kabul}}$$
* **Zorunlu Uyarı & Sınırlar:** Raporda ve ekranda *"Bu hesap ön etüt (screening) amaçlıdır; ilgili belediyenin uygulama imar planı notları ve resmî imar durum belgesi yerine geçmez"* uyarısı sabit olarak basılır. $\text{TAKS}_{\text{gerçek}} > \text{TAKS}_{\text{limit}}$ veya $A_{\text{emsal,kullanılan}} > A_{\text{emsal,max}}$ durumunda `LIMIT_EXCEEDED` döner.

---

#### 3) `NEW-010` — Merdiven Rıht-Basamak (Blondel) Geometrisi ve Güvenlik Kontrolü (`arch-stair-blondel-geometry`)
* **Risk Sınıfı & Kapsam Etiketi:** `ORTA RİSK` · `[MEVZUAT SEÇİMLİ GEOMETRİ & ÖN KONTROL]`
* **Desteklenen Ülke / Bölge Mevzuat Profilleri (`JurisdictionProfile`):**
  1. **`TR_PAIY_BYKHY` (Türkiye):**
     - *Planlı Alanlar İmar Yönetmeliği* Madde 31 (Merdivenler: Rıht yüksekliği konutlarda $h \le 175\text{ mm}$, umumi binalarda $h \le 160\text{ mm}$; basamak genişliği $b \ge 270\text{ mm}$ / $280\text{ mm}$; baş kurtarma yüksekliği $H_{\text{clear}} \ge 2100\text{ mm}$).
     - *Binaların Yangından Korunması Hakkında Yönetmelik (BYKHY 2007/12937, 2015/2021 değ.)* Madde 41 (Kaçış merdivenlerinde $100\text{ mm} \le h \le 175\text{ mm}$, $b \ge 250\text{ mm}$).
  2. **`DE_DIN18065_2020` (Almanya / AB):** *DIN 18065:2020-08 — Building stairs* (Adım kuralı $590\text{ mm} \le 2h + b \le 650\text{ mm}$, ideal $630\text{ mm}$; konut dışı binalarda $140\text{ mm} \le h \le 190\text{ mm}$, $260\text{ mm} \le b \le 370\text{ mm}$).
  3. **`US_IBC_2024` (ABD):** *International Building Code (IBC 2024) Section 1011* ($102\text{ mm} \le h \le 178\text{ mm}$ [4–7 in], $b \ge 279\text{ mm}$ [11 in], baş kurtarma $\ge 2032\text{ mm}$ [80 in]).
* **Matematiksel Model:**
  - Rıht sayısı: $n_r = \text{round}(H_{\text{kat}} / h_{\text{hedef}})$, gerçek rıht yüksekliği $h = H_{\text{kat}} / n_r$ ($\text{mm}$).
  - Basamak sayısı (sahanlık hariç kol başına): $n_b = n_r - 1$, toplam yatay izdüşüm boyu $L_{\text{merdiven}} = n_b \cdot b + L_{\text{sahanlık}}$ ($\text{mm}$).
  - **Blondel Adım Konfor İndeksi:** $B = 2h + b$ ($\text{mm}$, konfor bandı $600\text{–}640\text{ mm}$, güvenlik bandı $590\text{–}650\text{ mm}$).
  - Eğim açısı: $\alpha = \arctan(h / b)$ ($^\circ$).
  - Tek kolda maksimum rıht sayısı aşımı ($n_r > 16$ veya $18$) durumunda ara sahanlık (`INTERMEDIATE_LANDING_REQUIRED`) uyarısı üretilir.

---

#### 4) `NEW-011` — Erişilebilir Rampa Eğimi, Sahanlık ve Korkuluk Ön Kontrolü (`arch-accessible-ramp-slope`)
* **Risk Sınıfı & Kapsam Etiketi:** `ORTA RİSK` · `[ERİŞİLEBİLİRLİK MEVZUAT SEÇİMLİ ÖN KONTROL]`
* **Desteklenen Ülke / Bölge Mevzuat Profilleri (`JurisdictionProfile`):**
  1. **`TR_TS9111_PAIY` (Türkiye):**
     - *TS 9111:2011 — Özürlüler ve Hareket Kısıtlılığı Bulunan Kişiler İçin Binalarda Ulaşılabilirlik Gerekleri* & *Planlı Alanlar İmar Yönetmeliği* Madde 33:
     - Maksimum rampa eğimi: Kot farkı $\Delta H \le 150\text{ mm}$ için en çok $\%10$ ($1:10$); $\Delta H \le 500\text{ mm}$ için en çok $\%8$ ($1:12.5$); $\Delta H > 500\text{ mm}$ için en çok **$\%6$ ($1:16.67$)** (TS 9111 önerilen $\%5$ / $1:20$).
     - Maksimum kesintisiz yatay rampa kolu uzunluğu: $L_{\text{kol,max}} = 9000\text{ mm}$ ($9\text{ m}$'de bir en az $1500 \times 1500\text{ mm}$ dinlenme/manevra sahanlığı zorunlu).
     - Net rampa genişliği: $W_{\text{net}} \ge 1000\text{ mm}$ (umumi binalarda $\ge 1200\text{ mm}$).
  2. **`DE_DIN18040_2010` (Almanya / AB):** *DIN 18040-1:2010-10 — Barrier-free building* (Maksimum eğim $\%6$, maksimum kol uzunluğu $6000\text{ mm}$, ara sahanlık $\ge 1500\text{ mm}$, net genişlik $\ge 1200\text{ mm}$, yan tekerlek koruma bordürü $\ge 100\text{ mm}$).
  3. **`US_ADA_2010` (ABD):** *2010 ADA Standards for Accessible Design Section 405* (Maksimum eğim $1:12$ [$\%8.33$], tek kolda maksimum kot artışı $\Delta h_{\text{run}} \le 760\text{ mm}$ [30 in], sahanlık boyu $\ge 1525\text{ mm}$ [60 in], net genişlik $\ge 915\text{ mm}$ [36 in]).
* **Matematiksel Model:**
  - İstenen eğim yüzdesi $s = 100 \times (\Delta H / L_{\text{yatay}})$ ($\%$) ve eğim oranı $1 : (L_{\text{yatay}} / \Delta H)$.
  - Gerekli minimum yatay izdüşüm boyu: $L_{\text{min}} = \Delta H / (s_{\text{max}} / 100)$.
  - Gerekli kol sayısı: $N_{\text{kol}} = \lceil \max(L_{\text{min}} / L_{\text{kol,max}},\; \Delta H / \Delta h_{\text{kol,max}}) \rceil$, ara sahanlık sayısı $N_{\text{sahanlık}} = \max(0, N_{\text{kol}} - 1)$.
  - Toplam rampa yerleşim boyu (başlangıç + ara + bitiş sahanlıkları dahil):
    $$L_{\text{toplam}} = L_{\text{min}} + (N_{\text{sahanlık}} + 2) \times L_{\text{sahanlık}}$$
* **Golden Vector Kabul Testi (`TR_TS9111_PAIY`):** $\Delta H = 600\text{ mm}$ ($> 500\text{ mm} \Rightarrow s_{\text{max}} = \%6$) $\Rightarrow L_{\text{min}} = 600 / 0.06 = 10000\text{ mm}$ ($10.0\text{ m}$). $L_{\text{kol,max}} = 9000\text{ mm}$ olduğundan $N_{\text{kol}} = 2$, $N_{\text{ara sahanlık}} = 1$ ($1500\text{ mm}$), toplam rampa+sahanlık boyu (baş/son sahanlık hariç rampa gövdesi) $= 11500\text{ mm}$ ($11.50\text{ m}$).

---

## 4. 252 Yeni Adayın 64 Çakışma (`NEW-xxx ↔ EX-xxx / ENG-xxx`) Özeti

`Aday_252` sayfasındaki 252 adaydan mevcut 55 benzersiz motor + 3 stüdyo solver ile çakışan **64 aday** (`NEW-003, 018, 020..022, 024, 028..031, 036, 056..058, 064..065, 073..075, 081..082, 086, 088, 095, 104..105, 109..111, 113..114, 117..119, 126, 129..133, 135..136, 141, 146..152, 155..156, 162, 165, 174, 179, 182, 196, 199..200, 203, 212, 216, 220`) `Aday_252!I` sütununda `"ÇAKIŞMA: EX-xxx (ENG-xxx)"` olarak işaretlenmiş ve yeni motor sayacından (`N=0`) kesin olarak çıkarılmıştır. Geriye kalan **188 aday** `BENZERSİZ` yeni motor havuzunu oluşturmaktadır.
