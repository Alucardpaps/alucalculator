# AEGIS MINI — 3D/2D Etkileşimli Maskot & Asistan Uygulama Planı (`alucalculator.com`)

## 1. Proje Özeti ve Hedef
`alucalculator.com` (AluCalc OS) platformu için gerçekçi, imal edilebilir mekanik detaylara (fırçalanmış CNC alüminyum şasi, görünür aktüatörler, rulmanlı eklemler, amber optik lensler) sahip **chibi kurt-tilki melezi (AEGIS MINI)** maskotunun siteye oyun mantığıyla entegre edilmesi.

Maskot iki temel rolde çalışır:
1. **3D Ortam ve Ana Sayfa Gezgini (`roam_3d` & `voice_chat`):** 3D CAD/sahne ortamında ve ana sayfada güvenli sınırlar içinde yürüyen, tıklandığında veya sesle hitap edildiğinde 3D uzayda konuşma baloncuğu açarak sesli/yazılı sohbet eden etkileşimli karakter.
2. **Hesaplama Ekranı Yardımcıları (`calc_helper` — XP Ataç Modu):** Mühendislik hesaplama sayfalarında (rulman, dişli, cıvata, mil, kiriş vb.) kullanıcı **"Ask Aegis / İpucu"** butonuna bastığında açılan, hesaba özel kısa formül notu ve emniyet katsayısı uyarısı sunan kompakt asistan.

---

## 2. Paket İçeriğindeki Referans Görseller (`assets/`)
Claude Code veya 3D modelleme sürecinde doğrudan referans alınacak görseller:
* `assets/aegis_chibi_master_concept.png`: AEGIS MINI ana konsept görünümü (dört ayaklı + iki ayaklı form, malzeme ve oran referansı).
* `assets/aegis_bipedal_turnaround.png`: İki ayaklı formun 3 görünüş (ön, yan, üst) + izometrik teknik çizim şablonu.
* `assets/aegis_quadruped_turnaround.png`: Dört ayaklı formun 3 görünüş (ön, yan, üst) + izometrik teknik çizim şablonu.
* `assets/ui_3d_voice_bubble_concept.png`: 3D sahnede yürüyen maskot ve üstünde açılan sesli konuşma baloncuğu arayüz konsepti.
* `assets/ui_calc_xp_helper_concept.png`: Hesaplama ekranında butona tıklanınca açılan Windows XP Ataç tarzı mühendislik ipucu kartı konsepti.

---

## 3. Teknik Mimari (Next.js 16 / React 19 / TypeScript / Zustand / R3F)

### 3.1. Merkezi Durum Deposu (`store/useAegisStore.ts`)
```ts
export type LocomotionForm = 'quadruped' | 'bipedal';
export type InteractionMode = 'roam_3d' | 'voice_chat' | 'calc_helper' | 'hidden';
export type MascotActivity = 'idle' | 'walking' | 'thinking' | 'listening' | 'speaking' | 'success' | 'warning';
export type VoiceState = 'idle' | 'listening' | 'processing' | 'speaking';

export interface CalcContextData {
  calculatorId: string;
  calculatorName: string;
  formulaHint: string;
  safetyFactor?: number;
  status: 'safe' | 'warning' | 'critical' | 'neutral';
  summaryMessage: string;
}

export interface AegisMascotState {
  form: LocomotionForm;
  interactionMode: InteractionMode;
  activity: MascotActivity;
  voiceState: VoiceState;
  isMuted: boolean;
  isRoamingEnabled: boolean;
  bubbleText: string | null;
  calcContext: CalcContextData | null;

  setForm: (form: LocomotionForm) => void;
  setInteractionMode: (mode: InteractionMode) => void;
  setActivity: (activity: MascotActivity) => void;
  openCalcHelper: (context: CalcContextData) => void;
  closeCalcHelper: () => void;
  openVoiceBubble: (initialText?: string) => void;
  closeVoiceBubble: () => void;
  toggleMute: () => void;
  hideMascot: () => void;
}
```

### 3.2. 3D Model ve Animasyon Klipleri (`public/models/aegis-mini.glb`)
Tek bir Draco sıkıştırmalı `.glb` dosyasında yer alacak animasyon klipleri:
* `idle_quad` / `idle_biped`: Nefes alma, kulak ve eklemli kuyruk mikro hareketleri.
* `walk_quad` / `walk_biped`: Döngüsel yürüme animasyonları (adım hızı hareket hızıyla senkron).
* `switch_q2b` / `switch_b2q`: Dört ayaklıdan iki ayaklıya geçiş animasyonu.
* `listening` / `speaking`: Sesli etkileşim ve konuşma baloncuğu açıkken kafa/el/kulak tepkileri.
* `thinking_calc` / `success_ack` / `alert_warn`: Hesaplama durumu geri bildirim animasyonları.

### 3.3. Davranış Katmanları
1. **3D Sahne & Ana Sayfa Gezgini (`components/aegis/AegisRoamingActor.tsx`):**
   * Tanımlı gezinme sınırları (bounding box / güvenli ekran kenarları) içinde hedef noktalara (`waypoint`) yürür, formlara ve butonlara çarpmaz.
   * Maskotun kafa/omuz üzerindeki bir `Object3D` noktasına bağlı **3D Konuşma Baloncuğu** (`<Html>` / projeksiyon) maskotla birlikte hareket eder; tıklama veya mikrofon tetiklemesiyle aktif olur.
2. **Sesli Konuşma Hattı (`hooks/useAegisVoice.ts`):**
   * Mikrofon izni ve Web Speech API / bulut STT-TTS entegrasyonu; izin verilmezse veya sessiz mod seçilirse doğrudan yazılı sohbet baloncuğuna düşer (`fallback`).
3. **XP Ataç Hesap Yardımcıları (`components/aegis/AegisCalcHelperCard.tsx`):**
   * Her hesaplama bileşeninde yer alan **"Ask Aegis // Assist"** butonuna tıklandığında `bipedal` formda açılır, ilgili ISO/DIN/VDI formül özetini ve emniyet katsayısı değerlendirmesini gösterir.

---

## 4. Claude Code Başlangıç Prompt'u

Aşağıdaki prompt'u proje kök dizininde Claude Code'a doğrudan verebilirsin:

```text
Repodaki mevcut Next.js 16, React 19, TypeScript, Zustand ve React Three Fiber yapısını incele.
docs/assets/aegis/ klasöründeki referans görselleri (aegis_bipedal_turnaround.png, aegis_quadruped_turnaround.png, ui_3d_voice_bubble_concept.png, ui_calc_xp_helper_concept.png) baz alarak AEGIS MINI maskot sistemini kur:

1. store/useAegisStore.ts dosyasında LocomotionForm ('quadruped' | 'bipedal'), InteractionMode ('roam_3d' | 'voice_chat' | 'calc_helper' | 'hidden'), MascotActivity, VoiceState ve CalcContextData durumlarını persist destekli olarak oluştur.
2. components/aegis/AegisRoamingActor.tsx bileşenini yaz: public/models/aegis-mini.glb yüklendiğinde crossFadeTo ile animasyon geçişlerini yönetsin; model henüz yoksa hata vermeden şık bir mekanik placeholder/ikon göstersin. Gezinme sınırları içinde yürüsün ve baş hizasına bağlı 3D konuşma baloncuğunu taşısın.
3. hooks/useAegisVoice.ts ile 3D sahnede maskota tıklandığında veya mikrofon butonuna basıldığında sesli/yazılı konuşma akışını yönet (mikrofon izni yoksa yazılı moda geç).
4. components/aegis/AegisCalcHelperCard.tsx bileşenini ui_calc_xp_helper_concept.png tasarımına uygun olarak geliştir: hesap sayfalarındaki "Ask Aegis" butonuna basıldığında açılsın, aktif hesaplayıcının formül ipucunu ve emniyet katsayısı durumunu göstersin, tek tıkla kapatılabilsin.
5. Tüm değişikliklerden sonra TypeScript build ve lint kontrollerini çalıştırıp hataları gider.
```
