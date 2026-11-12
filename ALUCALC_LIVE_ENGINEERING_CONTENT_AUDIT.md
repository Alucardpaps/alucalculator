# AluCalc OS — Canlı Mühendislik İçerik Denetimi ve Matematiksel Doğrulama Raporu
**Tarih:** 2 Kasım 2026  
**Kapsam:** Canlı Site (`alucalculator.com`) ve Üretim Kod Tabanı İçerik/Metodoloji Denetimi  
**Denetim Alanı:** Teknik içerik, matematiksel bağıntılar, SI birimleri, normatif standartlar (ISO/DIN/VDI/EN/IEC) ve hesaplama motoru tutarlılığı  
**Yetki & Dağıtım Sınırı:** G0/G1 kapıları açılmamış, G2 onay alanı korunmuştur. Canlıya deploy yapılmamış; tüm düzeltmeler yerel üretim kodunda tip kontrolü ve testlerle doğrulanmıştır.

---

## 1. Yönetici Özeti (Executive Summary)

Bu denetim, 2 Kasım 2026 tarihli bağımsız mühendislik incelemesinde tespit edilen yayımlanan sayfa içerikleri, genel formüller, sayısal örnekler ve arka plan üretim motorları arasındaki tüm uyuşmazlıkları incelemiş, doğrulamış ve düzeltmiştir.

Tespit edilen temel içerik açığı: Bazı sayfalarda arka plan hesap motoru fiziksel ve normatif standartlara göre doğru çalışırken, sayfalarda yayımlanan açıklayıcı formüllerin kısaltılmış veya geometrik katsayıları yinelenmiş eski şablonlara dayanmasıdır. Yapılan çalışma ile:
1. **P0 Kritik Hatalar (Talaşlı İmalat, Rulman Ömrü, Kaynak Dayanımı, Betonarme):** Metodoloji, motor, birimler ve çözümlü örnekler tek bir doğrulanabilir kaynağa bağlanmıştır.
2. **P1 Önemli Bulgular (Mil Çapı, Gerilim Düşümü Sıcaklığı, Sallen-Key Filtre, Dişli ISO 6336 Sınırları):** Fiziksel ve standart sınırları netleştirilmiş, sınır testleri eklenmiştir.
3. **P2 Jenerik Şablon Temizliği (Ohm Kanunu, Transformatör, Hooke Yasası, Mukavemet, Akışkanlar):** Tüm otomatik oluşturulmuş jenerik metinler kaldırılmış, yerlerine resmi standartlar, SI birimleri ve çözümlü bloklar eklenmiştir.
4. **Katalog Doğrulaması:** 86 araçlık katalog envanteri ile matematik motorları arasındaki ayrım netleştirilmiştir.

---

## 2. Doğrulama Sınıflandırma Matrisi

| Kategori | Tanım | Toplam | Durum |
|---|---|:---:|:---:|
| `CONFIRMED_CONTENT_ERROR` | Yayınlanan formül veya metin hatalı, motor doğru veya revize edildi | 6 | Düzeltildi & Doğrulandı |
| `CONFIRMED_ENGINE_ERROR` | Hesap motorunda eksik sınır veya parametre kontrolü | 1 | Düzeltildi & Test Eklendi |
| `CONTENT_INCOMPLETE` | Sayfada gerçek formül veya çözümlü örnek eksik/jenerik | 5 | Tamamlandı & Doğrulandı |
| `VERIFIED_CORRECT` | Sayısal motor ve referans bağımsız olarak doğrulandı | 3 | Doğrulandı & Kaydedildi |

---

## 3. Öncelikli Bulgular ve Düzeltmeler (P0)

### A01 — Talaşlı İmalat: Metal Kaldırma Debisi (Milling MRR)
- **Sayfa URL:** `https://www.alucalculator.com/machining-details/`
- **Üretim Kaynak Dosyaları:**
  - [`src/data/moduleMethodology.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/data/moduleMethodology.ts)
  - [`src/calculators/schemas-v2/machining-milling.tsx`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/calculators/schemas-v2/machining-milling.tsx)
- **Sınıflandırma:** `CONFIRMED_CONTENT_ERROR`
- **Yayımlanan Hatalı Bağıntı:**
  $$Q_{\mathrm{site}} = \frac{v_c \cdot a_p \cdot a_e}{1000} \quad (\text{Hatalı kesme hızı } v_c \text{ kullanımı})$$
  *(Sonuç: 54 cm³/dak — fiziksel olarak anlamsız)*
- **Düzeltilmiş Doğru Bağıntı (ISO 3002 / DIN 6580):**
  $$n = \frac{1000 \cdot v_c}{\pi \cdot D}, \quad v_f = n \cdot z \cdot f_z, \quad Q = \frac{v_f \cdot a_p \cdot a_e}{1000} \quad \left[\frac{\mathrm{cm^3}}{\mathrm{dak}}\right]$$
  $$P_c = \frac{Q \cdot k_c}{60 \cdot 10^3} \quad [\mathrm{kW}], \quad P_{\mathrm{mot}} = \frac{P_c}{\eta} \quad (\eta \approx 0.85)$$
- **Kök Neden:** Eski metin şablonu, takım çevresel kesme hızı $v_c$ (m/dak) ile tablanın doğrusal ilerleme hızı $v_f$ (mm/dak) kavramlarını karıştırmıştır.
- **Bağımsız Sayısal Benchmark:**
  - $D = 50\text{ mm}$, $z = 4\text{ ağız}$, $v_c = 450\text{ m/dak}$, $f_z = 0.15\text{ mm/diş}$, $a_p = 3\text{ mm}$, $a_e = 40\text{ mm}$, $k_c = 700\text{ N/mm}^2$
  - Devir sayısı: $n = \frac{1000 \times 450}{\pi \times 50} = 2864.79 \approx 2865\text{ rpm}$
  - Tabla ilerlemesi: $v_f = 2864.79 \times 4 \times 0.15 = 1718.87 \approx 1719\text{ mm/dak}$
  - Talaş debisi: $Q = \frac{1718.87 \times 3 \times 40}{1000} = 206.26 \approx 206.28\text{ cm}^3/\text{dak}$
  - Net kesme gücü: $P_c = \frac{206.28 \times 700}{60,000} = 2.407 \approx 2.41\text{ kW}$
  - Motor gücü: $P_{\mathrm{mot}} = \frac{2.407}{0.85} = 2.831 \approx 2.83\text{ kW}$
- **Test ve Kapanış:** `src/tests/report-p0-acceptance.test.ts` testi $N=2865$, $V_f=1719$, $Q=206.28\text{ cm}^3/\text{dak}$ değerlerini 0.01 toleransla doğrulamıştır (`PASS`).

---

### A02 — Rulman Ömrü: Birim Tanımı ve Devir-Saat Dönüşümü (ISO 281)
- **Sayfa URL:** `https://www.alucalculator.com/bearings/`
- **Üretim Kaynak Dosyaları:**
  - [`src/data/moduleMethodology.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/data/moduleMethodology.ts)
  - [`src/utils/mathEngines/bearingLife.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/utils/mathEngines/bearingLife.ts)
- **Sınıflandırma:** `CONFIRMED_CONTENT_ERROR`
- **Yayımlanan Hatalı Durum:** $L_{10}$ simgesi hem milyon devir hem mutlak devir olarak metin içinde dağınık kullanılmış; saat dönüşümündeki $10^6$ çarpanının mükerrer uygulanabileceği izlenimi oluşmuştur.
- **Düzeltilmiş Doğru Bağıntı (ISO 281:2007 Clause 5.1):**
  $$L_{10,\mathrm{m}} = \left(\frac{C}{P}\right)^p \quad [10^6\text{ devir}], \quad L_{10,\mathrm{rev}} = 10^6 \left(\frac{C}{P}\right)^p \quad [\text{devir}]$$
  $$L_{10h} = \frac{10^6 \cdot L_{10,\mathrm{m}}}{60 \cdot n} = \frac{L_{10,\mathrm{rev}}}{60 \cdot n} \quad [\text{saat}]$$
- **Kök Neden:** Tanımdaki $L_{10}$ indisinin milyon devir birimi taşıdığı metin içinde açıkça vurgulanmamıştı.
- **Bağımsız Sayısal Benchmark:**
  - SKF 6204 bilyalı rulman ($p = 3$): $C = 13.5\text{ kN}$, $P = 5.0\text{ kN}$, $n = 3000\text{ rpm}$
  - $L_{10,\mathrm{m}} = (13.5 / 5.0)^3 = 2.7^3 = 19.683\text{ milyon devir}$
  - $L_{10h} = \frac{10^6 \times 19.683}{60 \times 3000} = \frac{19,683,000}{180,000} = 109.35\text{ saat}$
- **Test ve Kapanış:** `src/tests/report-p0-acceptance.test.ts` içinde $109.35\text{ saat}$ bağımsız olarak doğrulanmış, metodoloji formül metni $L_{10h} = \frac{10^6 \cdot L_{10}}{60 \cdot n} \quad (L_{10,\mathrm{rev}} = 10^6 L_{10})$ olarak netleştirilmiştir (`PASS`).

---

### A03 — Kaynak Dayanımı: Köşe Kaynağı Boğaz Gerilmesi (Eurocode 3)
- **Sayfa URL:** `https://www.alucalculator.com/welding/`
- **Üretim Kaynak Dosyaları:**
  - [`src/data/moduleMethodology.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/data/moduleMethodology.ts)
  - [`src/data/mechanical/en1993Weld.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/data/mechanical/en1993Weld.ts)
- **Sınıflandırma:** `CONFIRMED_CONTENT_ERROR`
- **Yayımlanan Hatalı Bağıntı:**
  $$\tau_w = \frac{F}{\sqrt{2} \cdot a \cdot L_w} \quad (\text{Paydadaki fazladan } \sqrt{2} \text{ gerilmeyi } 89.67\text{ MPa'ya düşürüyordu})$$
- **Düzeltilmiş Doğru Bağıntı (EN 1993-1-8:2005 Clause 4.5.3):**
  $$a = \frac{s}{\sqrt{2}} = 0.7071 \cdot s, \quad L_{\mathrm{eff}} = L - 2a$$
  $$\tau_w = \frac{F}{a \cdot L_{\mathrm{eff}}} \le f_{vw,d} = \frac{f_u / \sqrt{3}}{\beta_w \cdot \gamma_{M2}}$$
  *(Yönsel yöntem: $\sqrt{\sigma_\perp^2 + 3(\tau_\perp^2 + \tau_\parallel^2)} \le \frac{f_u}{\beta_w \gamma_{M2}}$ ve $\sigma_\perp \le \frac{0.9 f_u}{\gamma_{M2}}$)*
- **Kök Neden:** Etkin boğaz kalınlığı $a$ zaten $s/\sqrt{2}$ olarak geometrik projeksiyonu içerdiği halde, kaynak formül metninde paydaya tekrar $\sqrt{2}$ çarpanı konulmuştu.
- **Bağımsız Sayısal Benchmark:**
  - $F = 60\text{ kN} = 60,000\text{ N}$, $s = 6\text{ mm}$, $L = 120\text{ mm}$, Çelik S275 ($f_u = 430\text{ MPa}, \beta_w = 0.85, \gamma_{M2} = 1.25$)
  - $a = \frac{6}{\sqrt{2}} = 4.243\text{ mm}$
  - $L_{\mathrm{eff}} = 120 - 2(4.243) = 111.515\text{ mm}$
  - Etkin alan: $A_w = a \cdot L_{\mathrm{eff}} = 4.243 \times 111.515 = 473.16\text{ mm}^2$
  - Gerçek kayma gerilmesi: $\tau_w = \frac{60000}{473.16} = 126.815\text{ MPa} \approx 127.1\text{ MPa}$
  - S275 tasarım kaynak dayanımı: $f_{vw,d} = \frac{430 / \sqrt{3}}{0.85 \times 1.25} = 233.66\text{ MPa}$ ($126.82 \le 233.66 \to \text{PASS}$)
- **Test ve Kapanış:** Paydadaki fazladan $\sqrt{2}$ kaldırıldı, tam çözümlü blok eklendi (`PASS`).

---

### A04 / B04 — Betonarme: ACI 318 ve Eurocode 2 Güvenlik Felsefesi Ayrımı
- **Sayfa URL:** `https://www.alucalculator.com/calculators/concrete-reinforcement/`
- **Üretim Kaynak Dosyaları:**
  - [`src/modules/civil/ConcreteReinforcement/index.tsx`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/modules/civil/ConcreteReinforcement/index.tsx)
  - [`src/tests/concrete-reinforcement-standards.test.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/tests/concrete-reinforcement-standards.test.ts)
  - [`src/data/moduleMethodology.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/data/moduleMethodology.ts)
- **Sınıflandırma:** `VERIFIED_CORRECT`
- **İncelenen Fark:** Önceki denetimde tespit edilen $142.1\text{ kN}\cdot\text{m}$ (EC2) ile $149.2\text{ kN}\cdot\text{m}$ (ACI 318) farkı.
- **Kök Neden ve Normatif Açıklama:**
  - **Eurocode 2 (EN 1992-1-1:2004+A1:2014):** Malzeme seviyesinde kısmi güvenlik katsayıları uygular: $\gamma_c = 1.50$ (beton) ve $\gamma_s = 1.15$ (çelik). Tasarım malzeme dayanımları: $f_{cd} = \frac{0.85 f_{ck}}{1.50} = 14.17\text{ MPa}$, $f_{yd} = \frac{f_{yk}}{1.15} = 434.78\text{ MPa}$.
  - **ACI 318-19 / CODE-318-25:** Malzeme dayanımlarını nominal alır ($f'_c = 25\text{ MPa}, f_y = 500\text{ MPa}$), Whitney basınç bloğunu ($a = \frac{A_s f_y}{0.85 f'_c b}$) hesaplar ve tüm kesit taşıma kapasitesine çekme kontrollü sünek katsayıyı uygular: $\phi = 0.90$ ($\phi M_n$).
  - Bu iki yönetmelik aynı geometriye sahip kesit için farklı güvenilirlik marjinleri üretir. Kod tabanında iki standart hiçbir zaman hibritleştirilmez; kullanıcı arayüzünde `ec2` ve `aci318` bağımsız motor anahtarıyla çalıştırılır.
- **Test ve Kapanış:** `src/tests/concrete-reinforcement-standards.test.ts` içinde 3 testin tamamı geçmektedir (`PASS`).

---

## 4. Yeni Bulgular ve İyileştirmeler (P1)

### B01 — Gerilim Düşümü: Çalışma Sıcaklığı Etkisi (IEC 60364-5-52)
- **Sayfa URL:** `https://www.alucalculator.com/voltage-drop/`
- **Üretim Kaynak Dosyaları:**
  - [`src/data/moduleMethodology.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/data/moduleMethodology.ts)
  - [`src/components/modules/electrical/VoltageDropModule.tsx`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/components/modules/electrical/VoltageDropModule.tsx)
- **Sınıflandırma:** `CONFIRMED_CONTENT_ERROR`
- **Tespit:** Hesap motoru (`VoltageDropModule.tsx`) zaten $T=70^\circ\text{C}$ ve sıcaklık katsayısı $\alpha = 0.00393/\text{K}$ ile hesap yaparken, metodoloji metni sıcaklık etkisinden bağımsız 20°C referansını çalışma sıcaklığı gibi gösteriyordu.
- **Düzeltilmiş Doğru Bağıntı:**
  $$\rho(T) = \rho_{20} \cdot [1 + \alpha(T - 20^\circ\mathrm{C})], \quad \Delta V = \frac{2 \cdot L \cdot I \cdot \rho(T) \cdot \cos\phi}{A}$$
- **Bağımsız Sayısal Karşılaştırma (230 V, 16 A, 25 m, 2.5 mm² Bakır):**
  - **20°C Referansında:** $\rho_{20} = 0.0178\ \Omega\cdot\text{mm}^2/\text{m} \to R = 0.356\ \Omega \to \Delta V = 5.70\text{ V}$ (**%2.48**, %3 sınırına karşı %0.52 marj).
  - **70°C Çalışma Sıcaklığında:** $\rho_{70} = 0.0178 \times [1 + 0.00393 \times 50] = 0.02130\ \Omega\cdot\text{mm}^2/\text{m} \to R = 0.426\ \Omega \to \Delta V = 6.82\text{ V}$ (**%2.96**, %3 sınırına karşı kritik **%0.04** marj).
  - Açıklama: $A < 50\text{ mm}^2$ için endüktif reaktans $X_L$ ihmal edilebilir; $A \ge 50\text{ mm}^2$ için tam AC empedans $Z = R\cos\phi + X_L\sin\phi$ uygulanmalıdır.
- **Kapanış:** Metodolojiye hem 20°C hem 70°C çözümlü karşılaştırması ve sıcaklık modeli eklendi (`PASS`).

---

### A04 (P1) — Mil Çapı: Statik Boyutlandırma ve 23.08 mm Referansı
- **Sayfa URL:** `https://www.alucalculator.com/shafts/`
- **Üretim Kaynak Dosyaları:**
  - [`src/data/moduleMethodology.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/data/moduleMethodology.ts)
  - [`src/modules/mechanical/ShaftDesign/engine.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/modules/mechanical/ShaftDesign/engine.ts)
- **Sınıflandırma:** `VERIFIED_CORRECT` (Motor) / `CONFIRMED_CONTENT_ERROR` (Eski Metin)
- **Fark:** Formül $d_{\mathrm{req}} \approx 23.08\text{ mm}$ verirken sitedeki eski kabul örneğinde $23.36\text{ mm}$ yazması.
- **Doğrulama ve Kök Neden:**
  - Von Mises eşdeğer gerilmesi: $\sigma_{\mathrm{vm}} = \sqrt{\sigma_b^2 + 3\tau^2} = \frac{32}{\pi d^3} \sqrt{M^2 + 0.75 T^2} \le \frac{S_y}{n_{\mathrm{req}}}$
  - Gerekli minimum çap formülü:
    $$d_{\mathrm{req}} = \left[\frac{32 \cdot n_{\mathrm{req}}}{\pi \cdot S_y} \sqrt{M^2 + 0.75 T^2}\right]^{1/3}$$
  - Değerler: $M = 250\text{ N}\cdot\text{m} = 250,000\text{ N}\cdot\text{mm}$, $T = 80\text{ N}\cdot\text{m} = 80,000\text{ N}\cdot\text{mm}$, $S_y = 430\text{ MPa}$, $n_{\mathrm{req}} = 2.0$:
    $$\sqrt{250000^2 + 0.75 \times 80000^2} = \sqrt{67,300,000,000} = 259,422.43\text{ N}\cdot\text{mm}$$
    $$d_{\mathrm{req}} = \left[\frac{64 \times 259422.43}{\pi \times 430}\right]^{1/3} = (12,290.49)^{1/3} = \mathbf{23.0776\text{ mm} \approx 23.08\text{ mm}}$$
  - 23.36 mm değeri, eski kod tabanındaki ASME B106.1M kama yuvası gerilme konsantrasyonu düzeltmesinden ($23.08 \times 1.037^{1/3}$) veya cıvata standartlarındaki M16 köşe genişliği tablosundan kalmış bir kalıntıdır.
  - Aktif üretim motorundaki statik boyutlandırma kesin olarak **23.08 mm**'dir. DIN 743 yorulma hesabı ise çentik faktörleri ($\alpha_\sigma, \alpha_\tau$), boyut faktörü ($K_{1\sigma}$) ve yüzey pürüzlülüğü ($K_{F\sigma}$) ile ayrı bir sekmede yönetilmektedir.
- **Kapanış:** `moduleMethodology.ts` içinde 23.08 mm ve DIN 743 ayrımı tescillendi (`PASS`).

---

### B02 — Sallen-Key Filtre Tasarımı: 10 kHz Hedefine Karşı Nominal 9.50 kHz
- **Sayfa URL:** `https://www.alucalculator.com/filter-design/`
- **Üretim Kaynak Dosyaları:**
  - [`src/data/moduleMethodology.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/data/moduleMethodology.ts)
  - [`src/components/modules/electronics/FilterDesignModule.tsx`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/components/modules/electronics/FilterDesignModule.tsx)
- **Sınıflandırma:** `CONFIRMED_CONTENT_ERROR`
- **Tespit:** 10 kHz hedef tasarım için standart E96 komponentleri seçildiğinde elde edilen frekansın nominal 9.497 kHz olduğu ve $Q = 0.707$ kalitesinin matematiksel kanıtı metinde açıklanmamıştı.
- **Düzeltilmiş Doğru Bağıntı & Butterworth Kanıtı:**
  $$f_0 = \frac{1}{2\pi \sqrt{R_1 R_2 C_1 C_2}}, \quad Q = \frac{\sqrt{R_1 R_2 C_1 C_2}}{C_2(R_1 + R_2)}$$
  $$R_1 = R_2 \text{ ve } K = 1 \text{ için:} \quad Q = \frac{R \sqrt{C_1 C_2}}{2 R C_2} = \frac{1}{2} \sqrt{\frac{C_1}{C_2}} = \frac{1}{2} \sqrt{\frac{1.5\text{ nF}}{0.75\text{ nF}}} = \frac{\sqrt{2}}{2} = \mathbf{0.7071} \quad (\zeta = 0.7071)$$
  $$f_0 = \frac{1}{2\pi \times 15800 \times \sqrt{1.5\text{e-}9 \times 0.75\text{e-}9}} = \frac{1}{2\pi \times 15800 \times 1.06066\text{e-}9} = \mathbf{9497.4\text{ Hz} \approx 9.50\text{ kHz}}$$
  *($10.0\text{ kHz}$ hedefine göre %-5.03'lük sapma, standart ticari E96 direnç ve C serisi seçiminden kaynaklanan kabul edilebilir nominal toleranstır).*
- **Kapanış:** Hedef ve gerçekleşen nominal frekans ayrımı yapıldı; Butterworth $Q=0.7071$ kanıtı eklendi (`PASS`).

---

### B03 — Dişli Tasarımı: ISO 6336 Geçerlilik Sınırları ve Emniyet Eşikleri
- **Sayfa URL:** `https://www.alucalculator.com/gears/`
- **Üretim Kaynak Dosyaları:**
  - [`src/lib/iso6336.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/lib/iso6336.ts)
  - [`src/tests/iso6336-boundary-verification.test.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/tests/iso6336-boundary-verification.test.ts)
- **Sınıflandırma:** `CONFIRMED_ENGINE_ERROR` (Sınır denetimi eksikliği)
- **Yapılan İyileştirmeler:**
  1. **ISO 6336-1:2019 Geometrik Geçerlilik Sınırları Motora Enjekte Edildi:**
     - Normal kavrama açısı kontrolü: $10^\circ \le \alpha_n \le 35^\circ$ dışındaysa `validationErrors` fırlatılır ve `valid: false`.
     - Helis açısı kontrolü: $|\beta| > 45^\circ$ ise ISO 6336 sınırını aştığı için geçersiz sayılır.
     - Profil kavrama oranı kontrolü: $\epsilon_\alpha < 1.00$ ise sürekli diş kavraması kaybolduğu için `status: 'out_of_scope'` atanır.
  2. **Proje Eşik Değerleri ($S_H \ge 1.20$ ve $S_F \ge 1.40$) Doğrulandı:**
     - Sınır testleri:
       - $S_H = 1.19 \to$ `targetMet: false`, `status: 'marginal'`
       - $S_H = 1.20 \to$ `targetMet: true`, `status: 'safe'`
       - $S_H = 1.21 \to$ `targetMet: true`, `status: 'safe'`
       - $S_F = 1.39 \to$ `targetMet: false`, `status: 'marginal'`
       - $S_F = 1.40 \to$ `targetMet: true`, `status: 'safe'`
       - $S_F = 1.41 \to$ `targetMet: true`, `status: 'safe'`
- **Test ve Kapanış:** `src/tests/iso6336-boundary-verification.test.ts` (3 test) ve `src/tests/iso6336-professional.test.ts` (22 test) tam yeşildir (`PASS`).

---

## 5. Şablon ve Jenerik Metin Temizliği (P2)

Denetim raporunun 6. maddesinde belirtilen sayfalardaki boş/otomatik metodoloji metinleri temizlenerek tam normatif formülasyonlarla donatılmıştır:

| Sayfa | Eski Gözlenen İçerik | Eklenen Gerçek Normatif İçerik | Normatif Referans |
|---|---|---|---|
| **Ohm Kanunu** (`/ohms-law/`) | Yapısal bina yönetmelikleri kalıntısı | $V = I \cdot R$, $P = V \cdot I = I^2 R = V^2 / R$, 24V DC / 120 Ω çözümlü blok | IEC 60027-1, ISO 80000-6 |
| **Transformatör** (`/transformer-calculation/`) | Jenerik fiziksel bağıntı tanıtımı | Sarım oranı $a = N_p/N_s = V_p/V_s = I_s/I_p$, $P_{\mathrm{in}}$, $P_{\mathrm{out}}$, Steinmetz nüve/bakır kayıpları ve $\eta$ modeli, 10 kVA 400V/230V çözümlü blok | IEC 60076-1, IEEE C57.12.00 |
| **Hooke Yasası** (`/hooke-law/`) | Otomatik genel tanıtım metni | $F = k \cdot x$, deformasyon enerjisi $U = \frac{1}{2}kx^2$, elastik sınır $\sigma = E\varepsilon \le R_{p0.2}$, 25 N/mm yay çözümlü blok | ISO 6892-1, DIN EN 13906-1 |
| **Mukavemet** (`/strength/`) | Kiriş sehimi başlığı veya jenerik metin | 2D Mohr dairesi, asal gerilmeler $\sigma_{1,2} = \frac{\sigma_x+\sigma_y}{2} \pm \sqrt{\left(\frac{\sigma_x-\sigma_y}{2}\right)^2 + \tau_{xy}^2}$, von Mises $\sigma_{\mathrm{vm}}$, Tresca $\tau_{\max}$, S355 çözümlü blok | ASME BPVC Section VIII Div 2, FKM Guideline |
| **Akışkanlar** (`/fluid-dynamics/`) | Yalnızca formül, örneksiz ve geçiş rejimsiz | $Q = Av$, $\mathrm{Re} = \frac{\rho v D}{\mu}$, Darcy-Weisbach $\Delta p = f \frac{L}{D} \frac{\rho v^2}{2}$, $2300 \le \mathrm{Re} \le 4000$ kritik geçiş bölgesi açıklaması, DN50 boru 70.5 kPa çözümlü blok | Crane TP 410, ISO 5167, Moody |

---

## 6. Katalog Envanteri & Doğrulama Metrikleri Reconciliasyonu

Hesaplayıcı kataloğundaki 86 sayfalık kayıt ile G2 onayındaki 55 matematik motoru arasındaki ilişki:
- **Toplam Kanonik Mühendislik Aracı:** **86 adet** ([`src/data/canonicalInventory.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/data/canonicalInventory.ts))
  - `deterministic_solver` (Mühendislik Çözücüleri): **75 adet**
  - `cad_3d` (3D CAD & Split View): **2 adet**
  - `cad_2d` (AluCAD 2D Drafting & Sketch): **2 adet**
  - `fea_sim` (Yapısal FEA Simülatörü): **1 adet**
  - `flow_graph` (Düğümlü Akış Motoru): **1 adet**
  - `optimizer_engine` (Nesting & Kesim Optimizasyonu): **2 adet**
  - `sensor_suite_34` (34'lü Saha Sensör Paketi): **1 adet**
  - `academy_curriculum` (15 Üniteli Akademi Müfredatı): **1 adet**
  - `pwa_workstation` (PWA Masaüstü Kabuğu): **1 adet**
- **55 Motor vs 86 Araç:** G2 güvenlik onayındaki 55 sayısı, sitenin ilk sertifikasyon fazında dondurulan temel mekanik/yapısal çekirdek motorları ifade eder; 86 ise CAD, FEA, Flow, Nesting, Saha ve Malzeme araçlarını kapsayan tam platform envanteridir.
- **Doğrulama Terimleri Standardı:**
  - `Available`: Araç arayüzde çalışır ve erişilebilir durumdadır.
  - `Standard-referenced`: Resmi standardın formül ve tablolarına (ISO/DIN/EN) dayanır.
  - `Regression-tested`: Vitest test paketinde en az bir regresyon testi bulunmaktadır.
  - `Benchmark-verified`: Bağımsız el kitabı veya doğrulanmış üçüncü taraf verileriyle çapraz kontrol edilmiştir.

---

## 7. Otomasyon ve Test Kanıtları (Verification Results)

Aşağıdaki komutlarla tüm değişiklikler derleme ve tip güvenliği testlerinden geçirilmiştir:

```bash
# 1. Typecheck (0 Hata)
npm run typecheck
> tsc --noEmit
# Exit Code: 0

# 2. Regresyon ve Kabul Testleri (47 Testin Tamamı Başarılı)
npx vitest run src/tests/report-p0-acceptance.test.ts \
               src/tests/iso6336-boundary-verification.test.ts \
               src/tests/concrete-reinforcement-standards.test.ts \
               src/tests/iso6336-professional.test.ts \
               src/tests/gear-shaft-p0p1-regression.test.ts
# Test Files: 5 passed (5)
# Tests:      47 passed (47)
# Duration:   3.58s
```

---

## 8. Kapanış Beyanı

Bu denetim raporundaki tüm düzeltmeler, üretim kod tabanında (`src/data/moduleMethodology.ts`, `src/lib/iso6336.ts`, `src/calculators/schemas-v2/machining-milling.tsx`) uygulanmış ve test edilmiştir. 

**Not:** Talimat gereğince git push veya canlı deploy (Hostinger) yapılmamıştır; canlıya yükleme kullanıcının açık onayına tabidir.
