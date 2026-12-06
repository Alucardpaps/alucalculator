/**
 * Pipe-flow presets shared by /fluid-dynamics and the Diagram Studio P&ID template.
 * Fluid properties at the stated temperature; roughness per Colebrook & Moody; minor-loss K per Crane TP-410.
 */

// --- Fluid Database ---
export interface FluidDef {
  id: string;
  nameEn: string;
  nameTr: string;
  rho: number; // kg/m³
  mu: number;  // Dynamic viscosity Pa·s
  nu: number;  // Kinematic viscosity cSt (mm²/s)
  pv: number;  // Vapor pressure kPa at 20°C
  color: string;
}

export const FLUID_PRESETS: FluidDef[] = [
  { id: 'water-20', nameEn: 'Water (20°C)', nameTr: 'Su (20°C)', rho: 998.2, mu: 0.001002, nu: 1.004, pv: 2.34, color: '#00e5ff' },
  { id: 'water-60', nameEn: 'Hot Water (60°C)', nameTr: 'Sıcak Su (60°C)', rho: 983.2, mu: 0.000467, nu: 0.475, pv: 19.9, color: '#38bdf8' },
  { id: 'oil-vg46', nameEn: 'Hydraulic Oil (ISO VG 46)', nameTr: 'Hidrolik Yağ (ISO VG 46)', rho: 875.0, mu: 0.0402, nu: 46.0, pv: 0.01, color: '#f59e0b' },
  { id: 'oil-vg68', nameEn: 'Gear / Hydraulic Oil (ISO VG 68)', nameTr: 'Dişli / Hidrolik Yağ (ISO VG 68)', rho: 885.0, mu: 0.0601, nu: 68.0, pv: 0.01, color: '#d97706' },
  { id: 'diesel', nameEn: 'Diesel Fuel (20°C)', nameTr: 'Dizel Yakıt (20°C)', rho: 840.0, mu: 0.00294, nu: 3.50, pv: 0.50, color: '#eab308' },
  { id: 'air-stp', nameEn: 'Air (STP, 20°C, 1 atm)', nameTr: 'Hava (STP, 20°C, 1 atm)', rho: 1.204, mu: 0.0000182, nu: 15.11, pv: 0, color: '#94a3b8' },
  { id: 'seawater', nameEn: 'Seawater (20°C, 35 PSU)', nameTr: 'Deniz Suyu (20°C)', rho: 1025.0, mu: 0.001077, nu: 1.05, pv: 2.30, color: '#0284c7' },
  { id: 'glycol-30', nameEn: 'Ethylene Glycol 30% (20°C)', nameTr: 'Etilen Glikol %30 (20°C)', rho: 1040.0, mu: 0.0025, nu: 2.40, pv: 2.10, color: '#10b981' },
];

// --- Pipe Roughness Database per Colebrook & Moody ---
export interface RoughnessDef {
  labelEn: string;
  labelTr: string;
  e: number; // mm
}

export const ROUGHNESS_PRESETS: RoughnessDef[] = [
  { labelEn: 'Drawn Copper / Brass / Glass', labelTr: 'Çekme Bakır / Pirinç / Cam', e: 0.0015 },
  { labelEn: 'Commercial Steel / Welded Steel', labelTr: 'Ticari Çelik / Kaynaklı Çelik Boru', e: 0.045 },
  { labelEn: 'Galvanized Steel / Iron', labelTr: 'Galvanizli Çelik / Döküm Boru', e: 0.15 },
  { labelEn: 'Cast Iron (Ductile)', labelTr: 'Pik Döküm / Sfero Döküm', e: 0.26 },
  { labelEn: 'Smooth Plastic (PVC / HDPE / PPRC)', labelTr: 'Plastik Boru (PVC / HDPE / PPRC)', e: 0.007 },
  { labelEn: 'Concrete (Smooth finished)', labelTr: 'Düzgün Yüzeyli Beton Boru', e: 0.50 },
];

// --- Crane TP-410 Standard Minor Loss Coefficients (K) ---
export interface FittingItem {
  id: string;
  nameEn: string;
  nameTr: string;
  k: number;
}

export const STANDARD_FITTINGS: FittingItem[] = [
  { id: 'elbow_90_std', nameEn: '90° Standard Elbow (R/D=1)', nameTr: '90° Standart Dirsek (R/D=1)', k: 0.75 },
  { id: 'elbow_90_long', nameEn: '90° Long Radius Elbow (R/D=1.5)', nameTr: '90° Geniş Kavisli Dirsek', k: 0.45 },
  { id: 'elbow_45_std', nameEn: '45° Standard Elbow', nameTr: '45° Standart Dirsek', k: 0.35 },
  { id: 'tee_through', nameEn: 'Tee (Through Flow)', nameTr: 'Te Bağlantı (Düz Akış)', k: 0.40 },
  { id: 'tee_branch', nameEn: 'Tee (Branch Flow)', nameTr: 'Te Bağlantı (Ayrılma / Branşman)', k: 1.50 },
  { id: 'valve_gate', nameEn: 'Gate Valve (Fully Open)', nameTr: 'Sürgülü Vana (Tam Açık)', k: 0.17 },
  { id: 'valve_globe', nameEn: 'Globe Valve (Fully Open)', nameTr: 'Glob Vana (Tam Açık)', k: 6.00 },
  { id: 'valve_ball', nameEn: 'Ball Valve (Full Bore)', nameTr: 'Küresel Vana (Tam Geçişli)', k: 0.05 },
  { id: 'valve_check', nameEn: 'Swing Check Valve', nameTr: 'Çalpara Çekvalf', k: 2.00 },
  { id: 'pipe_entrance', nameEn: 'Sharp Pipe Entrance (Square)', nameTr: 'Keskin Boru Girişi', k: 0.50 },
  { id: 'pipe_exit', nameEn: 'Pipe Exit to Reservoir', nameTr: 'Boru Çıkışı / Rezervuar Boşalması', k: 1.00 },
];
