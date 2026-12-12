# AluCalc OS — Faz 0 Envanter & Tek Kaynak Doğruluk Raporu

> **Tarih**: 2026-12-12  
> **Tek Doğruluk Kaynağı**: `src/data/canonicalInventory.ts`  
> **Denetlenen Toplam Gerçek Mühendislik Aracı**: **66**  
> **Ayrık Alt Modüller**: 34 Saha Sensör Aracı (`/field`) + 15 Akademi Ünitesi (`/academy`)  

## 1. Sayı Tutarsızlığının Çözümü (The Canonical Resolution)

AluCalc OS üzerinde daha önce görülen 36 / 44 / 48 / 90+ çelişkisinin tam kök neden analizi:

1. **Sol Menü (36 Araç)**: `DesktopSidebar.tsx` içindeki `ALL_NAV_GROUPS` listesi tarihsel olarak yalnızca 36 popüler aracı içeriyordu. Kolon Burkulma, Betonarme, Gemi Hidrostatiği, Basınç Düşümü gibi pek çok araç menüde yoktu.
2. **Hesaplayıcı Hub (48 Modül)**: `src/data/calculatorHubData.ts` ve `APP_MODULE_COUNT` 48 adet hesaplayıcı kartı tanımlıyordu.
3. **SEO Headless Veritabanı (44 Çözücü)**: `src/data/seo-calculators/calculators.json` 44 formülü kapsıyordu.
4. **Pazarlama Metinleri ("90+ / 94+ Solvers")**: Gerçekte platformda bulunan 70+ TS çözücüsü, CAD atölyeleri, simülasyonlar ve şemalar kabaca "90+" olarak yuvarlanmıştı.

### Alınan Kesin Karar:
- **Tek Sayı**: **`66`**. Platformda çalışan, rotası, motoru veya şeması olan benzersiz mühendislik araç sayısı tam olarak **66**'dir.
- Tüm hardcoded stringler (`48 Modules`, `Over 48 modules`, `90+ Solvers`, `WORKSPACE 36`) yerine `CANONICAL_TOOL_COUNT` (66) sabiti bağlanacaktır.

## 2. 6 Sütunlu Birleşik Bilgi Mimarisi

| Sütun No | Sütun Adı | Araç Sayısı | Örnek Araçlar & Normlar |
|---|---|---|---|
| 1 | **CAD & Design Studios** (`cad_design`) | **9** | Parametric Part Configurator (3D CAD), 2D AluCAD Drafting & Constraints, AI Architectural & Site Planner, Engineering Diagram Studio (AI)... |
| 2 | **Mechanical Solvers (ISO/DIN/VDI)** (`mechanical`) | **18** | Bolt Preload & Torque (VDI 2230), Parallel Keyway Stress (DIN 6885), Interference / Press Fit (DIN 7190), O-Ring Gland & Squeeze (ISO 3601)... |
| 3 | **Materials, Structural & Manufacturing** (`materials_mfg`) | **14** | Beam Deflection & Bending Moments, Column Buckling (Euler & Johnson), Reinforced Concrete (RC) Sizing, ISO Fits & Tolerances (ISO 286)... |
| 4 | **Fluids, Thermal & Electrical Power** (`fluids_thermal_power`) | **15** | MEP Studio — Building Services Design & Coordination, Extruded Aluminum Heat Sink (Thermal Resistance), Linear & Volumetric Thermal Expansion, Centrifugal Pump Performance & NPSH... |
| 5 | **Engineering Science & Theory** (`science_theory`) | **7** | Scientific CAS & Unit Calculator, Hardness & Engineering Unit Converter, Quick Formulas (Physics & Chemistry Reference), Computational Physics & Classical Mechanics... |
| 6 | **Platform, Field & Academy** (`platform_academy`) | **3** | Engineering Academy & Interactive Curriculum, Field Engineering Mobile Sensor Suite, Mobile Workstation (PWA & Offline Mode)... |

## 3. Tam Mühendislik Envanteri (66 Araç)

| # | Başlık (EN) | Başlık (TR) | Rota | Sütun | Motor Tipi | Standart / Referans |
|---|---|---|---|---|---|---|
| 1 | **Parametric Part Configurator (3D CAD)** | Parametrik Parça Konfigüratörü (3D CAD) | `/design-studio` | cad_design | `cad_3d` | WASM OpenCASCADE, STEP/STL ISO 10303 |
| 2 | **2D AluCAD Drafting & Constraints** | 2D AluCAD Çizim & Kısıt Çözücü | `/cad-editor` | cad_design | `cad_2d` | DXF R12/2000, PlaneGCS Solve |
| 3 | **AI Architectural & Site Planner** | AI Mimari Proje & Vaziyet Planı | `/cad-editor?ai=arch` | cad_design | `cad_2d` | Planlı Alanlar İmar Yönetmeliği (TAKS/KAKS), Binaların Yangından Korunması Yönetmeliği, ISO 128 / ISO 5457 sheets |
| 4 | **Engineering Diagram Studio (AI)** | Mühendislik Diyagram Stüdyosu (AI) | `/diagram-studio` | cad_design | `cad_2d` | ISO 10628 P&ID, ISO 1219, IEC 60617 / IEC 60364-5-52, IEC 61025 / IEC 60812, ISO 5807 |
| 5 | **Technical Sketch Pad & Whiteboard** | Mühendislik Şema Tahtası | `/sketch-pad` | cad_design | `cad_2d` | SVG Vector Export |
| 6 | **FEA Linear Static Simulation** | FEA Doğrusal Statik Simülasyon | `/fea` | cad_design | `fea_sim` | Von Mises Stress, Linear Elastic FEA |
| 7 | **Engineering Flow Engine** | Görsel Mühendislik Akış Motoru | `/flow` | cad_design | `flow_graph` | Deterministic Computation Graph |
| 8 | **2D Sheet Nesting & Remnant Optimizer** | 2D Plaka Yerleşim & Fire Optimizasyonu | `/nesting-2d` | cad_design | `optimizer_engine` | SigmaNEST Heuristic, DXF Cut Path |
| 9 | **1D Linear Profile Cut Optimizer** | 1D Profil Kesim Optimizasyonu | `/cutting-optimizer` | cad_design | `optimizer_engine` | Kerf Compensation, Stock Sawing |
| 10 | **Bolt Preload & Torque (VDI 2230)** | Cıvata Ön Yükü & Torku (VDI 2230) | `/bolt-torque` | mechanical | `deterministic_solver` | VDI 2230 Blatt 1, ISO 898-1, ASME PCC-1 |
| 11 | **Parallel Keyway Stress (DIN 6885)** | Paralel Kama Dayanımı (DIN 6885) | `/keyway-connection` | mechanical | `deterministic_solver` | DIN 6885-1, ISO 773 |
| 12 | **Interference / Press Fit (DIN 7190)** | Sıkı Geçme / Pres & Sıcak (DIN 7190) | `/press-fit` | mechanical | `deterministic_solver` | DIN 7190, Lamé Equations |
| 13 | **O-Ring Gland & Squeeze (ISO 3601)** | O-Ring Sızdırmazlık & Kanal (ISO 3601) | `/o-ring` | mechanical | `deterministic_solver` | ISO 3601-1, AS568 |
| 14 | **Bearing Rating Life L10h (ISO 281)** | Rulman Ömrü Hesabı L10h (ISO 281) | `/bearings` | mechanical | `deterministic_solver` | ISO 281:2007, ISO 76, DIN 622 |
| 15 | **Spur & Helical Gear Design (ISO 6336)** | Silindirik Dişli Hesabı (ISO 6336) | `/gears` | mechanical | `deterministic_solver` | ISO 6336-1:2019, DIN 3990, AGMA 2001 |
| 16 | **Planetary Gearbox Epicyclic Ratio** | Planet Redüktör Oran & Tork Hesabı | `/planetary-gearbox` | mechanical | `deterministic_solver` | Willis Equations, AGMA 6123 |
| 17 | **Multi-Stage Gearbox Sizing Engine** | Kademeli Redüktör Tasarım Motoru | `/gearbox-design` | mechanical | `deterministic_solver` | Gear train kinematics (z2/z1 ratio, speed, torque, stage efficiency) |
| 18 | **Shaft Diameter & Torsion (DIN 743)** | Mil Boyutlandırma & Burulma (DIN 743) | `/shafts` | mechanical | `deterministic_solver` | DIN 743, ASME B106.1M |
| 19 | **Helical Compression Spring Design** | Helisel Basma Yayı Hesabı | `/advanced-spring` | mechanical | `deterministic_solver` | DIN EN 13906-1, Wahl Factor |
| 20 | **Roller Chain Drive Sizing (ISO 606)** | Makaralı Zincir Mekanizması (ISO 606) | `/chain-drive` | mechanical | `deterministic_solver` | ISO 606, DIN 8187 |
| 21 | **V-Belt & Timing Belt Drive (ISO 5291)** | Kayış-Kasnak Mekanizması (ISO 5291) | `/belt-drive` | mechanical | `deterministic_solver` | ISO 5291, DIN 2215, RMA IP-20 |
| 22 | **Electric Motor Power & Sizing (IEC 60034)** | Elektrik Motor Güç Seçimi (IEC 60034) | `/motor-selection-std` | mechanical | `deterministic_solver` | IEC 60034-30, DIN EN 60034 |
| 23 | **Natural Frequency & Vibration Harmonics** | Doğal Frekans & Titreşim Analizi | `/vibration` | mechanical | `deterministic_solver` | ISO 10816, Rayleigh Method |
| 24 | **Mechanical Engineering Standards Handbook** | Mühendislik Standartları El Kitabı | `/handbook` | mechanical | `deterministic_solver` | ISO / DIN / VDI / ASME Catalog |
| 25 | **Linear Motion: Power Screw, Ball Screw & Linear Guide** | Doğrusal Hareket: Güç Vidası, Bilyalı Vida & Lineer Kızak | `/linear-motion` | mechanical | `deterministic_solver` | ISO 3408-5:2006, ISO 14728-1:2017, Shigley's MED 10th ed. §8-2 |
| 26 | **Wire Rope & Lifting: Hoist Rope Selection and Rope Slings** | Çelik Halat ve Kaldırma: Kaldırma Halatı Seçimi ve Halat Sapanlar | `/wire-rope` | mechanical | `deterministic_solver` | FEM 1.001 Booklet 4 / ISO 4308-1:2003, EN 12385-4:2002+A1:2008, EN 13414-1:2003+A2:2008 |
| 27 | **Bolt Thread Shear Stripping Area** | Cıvata Diş Sıyırma Alanı Hesabı | `/thread-stripping-area` | mechanical | `deterministic_solver` | ISO 965, VDI 2230 Shear Stripping |
| 28 | **Beam Deflection & Bending Moments** | Kiriş Sehim & Moment Analizi | `/beam-deflection` | materials_mfg | `deterministic_solver` | Euler-Bernoulli Beam Theory, AISC 360-16 |
| 29 | **Column Buckling (Euler & Johnson)** | Kolon Burkulma Analizi (Euler-Johnson) | `/column-buckling` | materials_mfg | `deterministic_solver` | Euler Critical Load, Johnson Parabolic Criterion |
| 30 | **Reinforced Concrete (RC) Sizing** | Betonarme Donatı & Kesit Hesabı | `/concrete-reinforcement` | materials_mfg | `deterministic_solver` | Eurocode 2 (EN 1992), ACI 318 |
| 31 | **ISO Fits & Tolerances (ISO 286)** | Toleranslar & Geçmeler (ISO 286) | `/fits` | materials_mfg | `deterministic_solver` | ISO 286-1, ISO 286-2, ANSI B4.2 |
| 32 | **Sheet Metal Bending & Flat Pattern (K-Factor)** | Sac Büküm & Açınım Hesabı (K-Faktör) | `/sheet-metal` | materials_mfg | `deterministic_solver` | K-Factor bend allowance (empirical K table), Bend Deduction |
| 33 | **Machining Feeds, Speeds & Power** | Talaşlı İmalat Kesme Hızları & İlerleme | `/machining-details` | materials_mfg | `deterministic_solver` | ISO 513, Taylor Tool Life Formula |
| 34 | **Machining Cycle Time Estimator** | Talaşlı İmalat Süre Hesaplayıcı | `/machining-time` | materials_mfg | `deterministic_solver` | Standard Cycle Time Formulations |
| 35 | **Welding Joint Strength (AWS / Eurocode 3)** | Kaynak Mukavemeti & Dikiş Boyutlandırma | `/welding` | materials_mfg | `deterministic_solver` | AWS D1.1, Eurocode 3 EN 1993-1-8, ISO 2553 |
| 36 | **Profile Weight, Area & Mass Metrage** | Profil Ağırlık, Kesit & Metraj Hesabı | `/profile-weight` | materials_mfg | `deterministic_solver` | EN 755-9 Extruded Aluminum Tolerances |
| 37 | **Manufacturing Should-Cost & Carbon Estimator** | İmalat Maliyet & Karbon Ayak İzi Motoru | `/cost-estimator` | materials_mfg | `deterministic_solver` | Activity Based Costing (ABC), ISO 14040 LCA |
| 38 | **Stress Tensor & Mohr Circle Analysis** | Gerilme Tensörü & Mohr Çemberi Analizi | `/strength-analysis` | materials_mfg | `deterministic_solver` | Cauchy Stress Tensor 3D, Tresca & Von Mises |
| 39 | **Manufacturing Process Planner** | İmalat Süreç Planlama Kılavuzu | `/manufacturing` | materials_mfg | `deterministic_solver` | Production Routing Best Practices |
| 40 | **Truss Member 2D Matrix Analysis** | Kafes Kiriş Matris Analizi | `/truss-analysis` | materials_mfg | `deterministic_solver` | Method of Joints & Sections, Stiffness Method |
| 41 | **Bending Moment & Shear Force Diagrams (SFD/BMD)** | Eğilme Momenti & Kesme Kuvveti Diyagramı | `/bending-moment` | materials_mfg | `deterministic_solver` | Singularity Functions, M/EI Curvature |
| 42 | **MEP Studio — Building Services Design & Coordination** | MEP Studio — Bina Tesisat Tasarımı & Koordinasyon | `/mep-studio` | fluids_thermal_power | `deterministic_solver` | EN 16798-1, EN 12831-1, DIN 1988-300, EN 12056-2, IEC 60364-5-52, EN 12845 |
| 43 | **Extruded Aluminum Heat Sink (Thermal Resistance)** | Alüminyum Soğutucu Profil (Termal Direnç) | `/heat-sink` | fluids_thermal_power | `deterministic_solver` | Natural & Forced Convection Rth Formulas |
| 44 | **Linear & Volumetric Thermal Expansion** | Lineer & Hacimsel Isıl Genleşme Hesabı | `/thermal-expansion` | fluids_thermal_power | `deterministic_solver` | ASTM E228 Coefficient of Thermal Expansion (CTE) |
| 45 | **Centrifugal Pump Performance & NPSH** | Santrifüj Pompa & NPSH Hesabı | `/pumps` | fluids_thermal_power | `deterministic_solver` | ISO 9906 Rotodynamic Pumps, HI 1.3 |
| 46 | **Pipe Flow & Darcy-Weisbach Pressure Drop** | Boru Akışı & Basınç Düşümü Hesabı | `/fluid-dynamics` | fluids_thermal_power | `deterministic_solver` | Darcy-Weisbach Equation, Colebrook-White Formula |
| 47 | **Thin & Thick-Walled Pressure Vessel** | İnce & Kalın Çeperli Basınçlı Kap | `/pressure-vessel` | fluids_thermal_power | `deterministic_solver` | ASME Boiler & Pressure Vessel Code Sec VIII Div 1 |
| 48 | **HVAC Heating & Cooling Thermal Load** | HVAC Isıtma & Soğutma Yükü Hesabı | `/hvac-load` | fluids_thermal_power | `deterministic_solver` | EN 12831 heat loss (U·A·ΔT + ventilation), Simplified steady-state cooling estimate (not ASHRAE RTS/CLTD) |
| 49 | **Gearbox Thermal Capacity & Lubrication** | Redüktör Termal Güç & Yağlama Hesabı | `/reducer-lubrication` | fluids_thermal_power | `deterministic_solver` | ISO/TR 14179 Gearbox Thermal Capacity |
| 50 | **Atmospheric Flight Dynamics (ISA Model)** | Atmosferik Uçuş Dinamiği (ISA Modeli) | `/aerospace-dynamics` | fluids_thermal_power | `deterministic_solver` | International Standard Atmosphere (ICAO Doc 7488) |
| 51 | **Three-Phase AC Power & Power Factor (IEEE 141)** | 3 Faz Güç & Güç Faktörü Hesabı (IEEE 141) | `/three-phase-power` | fluids_thermal_power | `deterministic_solver` | IEEE 141 (Red Book), IEC 60364 |
| 52 | **Ohm's Law & DC/AC Electrical Circuit Solver** | Ohm Kanunu & DC/AC Devre Çözücü | `/ohms-law` | fluids_thermal_power | `deterministic_solver` | IEC 60050, Ohm's Law & Joule Heating |
| 53 | **Cable Sizing & Voltage Drop (IEC 60287)** | Kablo Kesiti & Gerilim Düşümü (IEC 60287) | `/voltage-drop` | fluids_thermal_power | `deterministic_solver` | IEC 60287, IEC 60364-5-52, NEC Chapter 9 |
| 54 | **Transformer Winding & Core Sizing (IEEE C57)** | Transformatör Sargı & Nüve Boyutlandırma | `/transformer-calculation` | fluids_thermal_power | `deterministic_solver` | IEEE C57.12, IEC 60076 |
| 55 | **Active & Passive Analog Filter Design** | Aktif & Pasif Analog Filtre Tasarımı | `/filter-design` | fluids_thermal_power | `deterministic_solver` | First-order passive RC filter (fc = 1/2πRC) |
| 56 | **Aerodynamic Lift & Drag Coefficients** | Aerodinamik Taşıma & Sürükleme Katsayısı | `/lift-coefficient` | fluids_thermal_power | `deterministic_solver` | Thin Airfoil Theory, Kutta-Joukowski Theorem |
| 57 | **Scientific CAS & Unit Calculator** | Bilimsel CAS & Birimli Hesap Makinesi | `/calculator` | science_theory | `deterministic_solver` | IEEE 754 64-bit Floating Point Precision |
| 58 | **Hardness & Engineering Unit Converter** | Sertlik & Mühendislik Birim Dönüştürücü | `/unit-converter` | science_theory | `deterministic_solver` | ASTM E140 Hardness Conversion, BIPM SI Units Guide |
| 59 | **Quick Formulas (Physics & Chemistry Reference)** | Hızlı Formüller (Fizik & Kimya Referansı) | `/quick-formulas` | science_theory | `deterministic_solver` | Closed-form textbook relations (no design standard) |
| 60 | **Computational Physics & Classical Mechanics** | Hesaplamalı Fizik & Klasik Mekanik Çözücü | `/physics-solver` | science_theory | `deterministic_solver` | Newtonian & Lagrangian Mechanics |
| 61 | **High-Cycle Fatigue & Goodman / Gerber Life** | Yorulma Ömrü (Goodman / Gerber Kriteri) | `/fatigue-analysis` | science_theory | `deterministic_solver` | ASTM E466, Goodman, Soderberg, Gerber Criteria |
| 62 | **Interactive Periodic Table of Elements** | Etkileşimli Periyodik Element Tablosu | `/periodic-table` | science_theory | `deterministic_solver` | IUPAC Standard Atomic Weights |
| 63 | **Boolean Algebra & Digital Logic Gate Simulator** | Boole Cebiri & Dijital Mantık Kapıları | `/digital-logic` | science_theory | `deterministic_solver` | IEEE 91/91a Binary Logic Symbols |
| 64 | **Engineering Academy & Interactive Curriculum** | Mühendislik Akademisi & İnteraktif Müfredat | `/academy` | platform_academy | `academy_curriculum` | 15 Interactive Mechanical & CAD Engineering Units |
| 65 | **Field Engineering Mobile Sensor Suite** | Saha Mühendisliği Mobil Sensör Kiti | `/field` | platform_academy | `sensor_suite_34` | 34 Live Hardware Sensors & Inspection Tools |
| 66 | **Mobile Workstation (PWA & Offline Mode)** | Mobil İş İstasyonu (PWA & Çevrimdışı Mod) | `/mobile` | platform_academy | `pwa_workstation` | W3C Progressive Web App (PWA), ServiceWorker Cache |

## 4. Kanonik Alias & Yönlendirme Eşleşmeleri (85 Alias)

Hiçbir eski link kırılmayacak şekilde aşağıdaki alias'lar ana rotalara bağlanmıştır:

| Eski / Kısayol Rota | Hedef Rota |
|---|---|
| `/aluminum` | `/profile-weight` |
| `/fasteners` | `/bolt-torque` |
| `/fasteners-calc` | `/bolt-torque` |
| `/thread-geometry` | `/bolt-torque` |
| `/thread-standards` | `/bolt-torque` |
| `/tolerance-stackup` | `/fits` |
| `/fits-tolerances` | `/fits` |
| `/3-phase-power` | `/three-phase-power` |
| `/power-electrical` | `/three-phase-power` |
| `/simulation-fea` | `/fea` |
| `/machine-assembly` | `/design-studio` |
| `/workspace` | `/design-studio` |
| `/workspace/assembly` | `/design-studio` |
| `/calculators` | `/design-studio` |
| `/helical-spring` | `/advanced-spring` |
| `/spring-design` | `/advanced-spring` |
| `/spring-constant` | `/advanced-spring` |
| `/pressure-drop-calc` | `/fluid-dynamics` |
| `/pressure-drop` | `/fluid-dynamics` |
| `/fluids` | `/fluid-dynamics` |
| `/thermal` | `/thermal-expansion` |
| `/heat-transfer-calc` | `/thermal-expansion` |
| `/heat-transfer` | `/thermal-expansion` |
| `/bearing-life` | `/bearings` |
| `/bearing-life-calc` | `/bearings` |
| `/bolt-torque-calc` | `/bolt-torque` |
| `/vdi2230` | `/bolt-torque` |
| `/shaft-diameter` | `/shafts` |
| `/shaft-diameter-calc` | `/shafts` |
| `/motor-power` | `/motor-selection-std` |
| `/motor-power-calc` | `/motor-selection-std` |
| `/motor-selection` | `/motor-selection-std` |
| `/roller-chain-drive` | `/chain-drive` |
| `/timing-belt-design` | `/belt-drive` |
| `/v-belt-power` | `/belt-drive` |
| `/bend-allowance` | `/sheet-metal` |
| `/gear-contact-stress` | `/gears` |
| `/gear-module` | `/gears` |
| `/gear-ratio` | `/gears` |
| `/gear-ratio-calc` | `/gears` |
| `/gears-bearings` | `/gears` |
| `/beam-deflection-calc` | `/beam-deflection` |
| `/kama` | `/keyway-connection` |
| `/kama-hesabi` | `/keyway-connection` |
| `/parallel-key` | `/keyway-connection` |
| `/siki-gecme` | `/press-fit` |
| `/shrink-fit` | `/press-fit` |
| `/interference-fit` | `/press-fit` |
| `/oring` | `/o-ring` |
| `/o-ring-gland` | `/o-ring` |
| `/sizdirmazlik` | `/o-ring` |
| `/fatigue` | `/fatigue-analysis` |
| `/mfg-readiness` | `/manufacturing-readiness` |
| `/mfg-sandbox` | `/manufacturing-sandbox` |
| `/aerospace` | `/aerospace-dynamics` |
| `/kinematics` | `/physics-kinematics` |
| `/chemistry-solver` | `/chemistry-reactions` |
| `/converter` | `/unit-converter` |
| `/hardness-converter` | `/handbook` |
| `/hardness` | `/handbook` |
| `/pipe-friction-calc` | `/pipe-friction` |
| `/welding-calc` | `/welding` |
| `/ball-screw` | `/linear-motion` |
| `/lead-screw` | `/linear-motion` |
| `/linear-guide` | `/linear-motion` |
| `/worm-gear` | `/gears` |
| `/bevel-gear` | `/gears` |
| `/hertz-contact` | `/bearings` |
| `/bolt-group` | `/bolt-torque` |
| `/weld-group` | `/welding` |
| `/coupling-selection` | `/motor-selection-std` |
| `/brake-clutch` | `/motor-selection-std` |
| `/cutting-force` | `/machining-details` |
| `/tool-life` | `/machining-details` |
| `/punching-force` | `/sheet-metal` |
| `/deep-drawing` | `/sheet-metal` |
| `/surface-roughness` | `/handbook` |
| `/coating-allowance` | `/fits` |
| `/section-properties` | `/profile-weight` |
| `/hydraulic-power-unit` | `/cylinders` |
| `/pneumatic-air-consumption` | `/cylinders` |
| `/valve-sizing` | `/cylinders` |
| `/servo-sizing` | `/motor-selection-std` |
| `/belt-conveyor` | `/motor-selection-std` |
| `/heat-exchanger` | `/heat-sink` |
