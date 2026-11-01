# ALUCALC OS — G2 Onay Kaydı, G3-A (4 Mimari) & G3-B (6 Yapı/Geoteknik) Uygulama ve Doğrulama Defteri

> **Yönetişim ve Kapı Kilit Durumu (G2 ONAY + G3-A KABUL + G3-B DOĞRULANDI — Yerel Geliştirme):**
> - **G0 — Mimari Keşif:** `ONAY` / `KAPANDI` *(Korundu — `Kapilar!H5 = ONAY`)*
> - **G1 — Kalite ve Güven:** `ONAY` / `KAPANDI` *(Korundu — `Kapilar!H6 = ONAY`; legacy entegrasyon farkları `TD-G1-01..03` olarak izleniyor)*
> - **G2 — Çok Disiplinli Katalog:** **`ONAY` / `KAPANDI` (`Kapilar!H7 = ONAY`)** *(Kullanıcı tarafından onaylandı: 55 mevcut tekil motor, 189 benzersiz aday ve 145 motorluk baz kalan hedef kayıt altına alındı)*
> - **G3-A — İlk 4 Mimari Hesaplayıcı (`NEW-001`, `NEW-002`, `NEW-010`, `NEW-011`):** **`Baslama_Izinleri!C6 = BAŞLAT`** · 4 motor geliştirildi, denetlendi ve kabul edildi (`src/tests/g3a-architecture-solvers.test.ts` — `18/18 PASS`, `g3a-browser-capture.test.ts` — `4/4 PASS`).
> - **G3-B — 6 Yapı ve Geoteknik Hesaplayıcı (`NEW-019`, `NEW-025`, `NEW-026`, `NEW-037`, `NEW-039`, `NEW-042`):** **`Baslama_Izinleri!C7 = BAŞLAT`** *(Kullanıcı kararıyla yerel geliştirme başlatıldı)* · 6 motor geliştirildi ve tam normatif testlerle doğrulandı (`src/tests/g3b-structural-geotechnical-solvers.test.ts` — `22/22 PASS`, `g3b-browser-capture.test.ts` — `6/6 PASS`).
> - **G3 Ana Kapısı:** **`Kapilar!H8 = BEKLİYOR`** ve `Kapilar!J8 = DEVAM` *(G3 ana kapısı kullanıcının resmî nihai kabul incelemesini beklemektedir; otomatik onay verilmemiştir)*
> - **G4–G9 ve `NEW-253`:** **`KİLİTLİ` (`PLANLANDI (KİLİTLİ)`, `N = 0`)** *(Hiçbirine başlanmadı)*
> - **Git Push / Canlı Deploy:** **`İZİN YOK` (`Baslama_Izinleri!C13:C14 = BEKLİYOR`)** *(Tüm kod ve test değişiklikleri yerelde tutuldu; `git push` ve canlı deploy çalıştırılmadı)*

---

## 0. Kalıcı Aday Kimliği (`NEW-xxx`), `NEW-253` Sicil Kaydı ve G2 / G3-A / G3-B Sayaç İzleme Tablosu

**Kanonik Kimlik Kuralı:** `Aday_252` sayfası, kalıcı hesaplayıcı kimliklerinin tek doğruluk kaynağıdır (SSOT). Bir `NEW-xxx` kimliği oluşturulduktan sonra başka bir hesaplayıcıya atanamaz; yeni bir hesaplayıcı gerekiyorsa yeni ve benzersiz bir kimlik (`NEW-253`) açılır ve kalıcı sicile (`Aday_252!A257:P257`) kaydedilir.

| Gösterge (`Panel` & `V15_Sayim_Dogrulama`) | G2 Baz Değeri | G3-A Sonrası | G3-B Sonrası Güncel Durum | Durum / Açıklama |
|---|---:|---:|---:|---|
| **Mevcut Katalog Kartı (`Mevcut_86`)** | `86` | `86` | `86` | 65 `Hesap adayı` + 3 Solver Stüdyosu (`SLV-001..003`) + 18 Stüdyo/Ref/Eğitim |
| **Tekil Mevcut Hesap Motoru (`ENG-001`..`ENG-055`)** | **`55`** | **`55`** | **`55`** | `Mevcut_86!L5:L90` toplamı = `55` (`Panel!B8 = 55`); 10 ortak çekirdek kartı (`SHARED`, `L=0`) düşüldü |
| **Toplam Aday Kaydı (`Aday_252!A5:A257`)** | **`253`** | **`253`** | **`253`** | `252` orijinal aday + `NEW-253` (`Panel!B7 = 253`, `64` mevcutla çakışma sabit) |
| **Doğrulanmış Tekil Motor Sayısı (Toplam)** | **`55`** | **`59`** (`+4`) | **`65`** (`+10`) | `55` mevcut + `4` G3-A mimarlık + `6` G3-B yapı/geoteknik = **`65` tekil doğrulanmış motor** |
| **Benzersiz Yeni Aday Havuzu (`Aday_252`)** | **`189`** | **`189`** (`4` kodlandı) | **`189`** (`10` kodlandı, `179` kilitli) | G2 bazında `189` benzersiz aday; G3-A (`4`) ve G3-B (`6`) ile toplam `10` aday tamamlandı |
| **Toplam Potansiyel Havuz (Doğrulanmış Motor Değildir!)** | **`244`** | **`244`** | **`244`** | `55` (mevcut tekil motor) + `189` (benzersiz aday havuzu) = `244` **potansiyel** |
| **200 Doğrulanmış Motor Hedefi İçin Kalan (`Panel!B11`)** | **`145`** *(G2 Baz)* | **`141`** (`200 - 59`) | **`135`** (`200 - 65`) | G2 baz hedef `145` (`200 - 55`); G3-A sonrası `141`; G3-B sonrası net kalan: **`135`** |

### 0.1. `G2_V14_ID_KONTROL` — 10 Kritik Kimliğin Kanonik Karşılaştırma ve Düzeltme Tablosu

Önceki metin özetinde kaymış olan 9 kimlik, `Aday_252` ve `Dalga1_28_V13` içindeki **değişmez kanonik karşılıklarına** geri yüklenmiştir (`10/10 UYUMLU`, `Farklı ID = 0`):

| Kalıcı ID | Kanonik Hücre | `Aday_252` Kanonik Hesaplayıcı Adı (SSOT) | V13 Metin Özetindeki Hatalı Atama (İptal Edildi) | V14 Kanonik Karşılık | Durum (`E7:E16`) | Alt Dalga / Risk |
|---|---|---|---|---|---|---|
| **`NEW-001`** | `Aday_252!C5` | **Brüt-Net Kat Alanı ve Kullanım Oranı** | Brüt-Net Kat Alanı ve Kullanım Oranı | **Brüt-Net Kat Alanı ve Kullanım Oranı** | `UYUMLU` | `G3-A (ilk 4)` · `DÜŞÜK` |
| **`NEW-002`** | `Aday_252!C6` | **Emsal/TAKS/KAKS Senaryo Hesabı** | ~~Merdiven Rıht-Basamak ve Sahanlık Hesabı~~ | **Emsal/TAKS/KAKS Senaryo Hesabı** | `UYUMLU` | `G3-A (ilk 4)` · `ORTA` |
| **`NEW-010`** | `Aday_252!C14` | **Merdiven Rıht-Basamak Geometrisi** | ~~Engelli Rampası Eğim ve Sahanlık Hesabı~~ | **Merdiven Rıht-Basamak Geometrisi** | `UYUMLU` | `G3-A (ilk 4)` · `ORTA` |
| **`NEW-011`** | `Aday_252!C15` | **Erişilebilir Rampa Eğimi** | ~~Otopark Kapasite ve Dönüş Yarıçapı Hesabı~~ | **Erişilebilir Rampa Eğimi** | `UYUMLU` | `G3-A (ilk 4)` · `ORTA` |
| **`NEW-019`** | `Aday_252!C23` | **Yük Kombinasyonları Oluşturucu** | ~~Betonarme Kiriş~~ | **Yük Kombinasyonları Oluşturucu** | `UYUMLU` | `G3-B (sonra)` · `YÜKSEK` |
| **`NEW-025`** | `Aday_252!C29` | **Betonarme Çift Yönlü Döşeme Ön Hesabı** | ~~Zemin Taşıma Gücü~~ | **Betonarme Çift Yönlü Döşeme Ön Hesabı** | `UYUMLU` | `G3-B (sonra)` · `YÜKSEK` |
| **`NEW-026`** | `Aday_252!C30` | **Temel Zımbalama Kesmesi** | ~~Konsol İstinat Duvarı~~ | **Temel Zımbalama Kesmesi** | `UYUMLU` | `G3-B (sonra)` · `YÜKSEK` |
| **`NEW-037`** | `Aday_252!C41` | **Aktif-Pasif Toprak Basıncı** | ~~İksa/Palplanş~~ | **Aktif-Pasif Toprak Basıncı** | `UYUMLU` | `G3-B (sonra)` · `YÜKSEK` |
| **`NEW-039`** | `Aday_252!C43` | **Temel Taşıma Gücü Ön Hesabı** | ~~Tekil Temel/Zımbalama~~ | **Temel Taşıma Gücü Ön Hesabı** | `UYUMLU` | `G3-B (sonra)` · `YÜKSEK` |
| **`NEW-042`** | `Aday_252!C46` | **Şev Stabilitesi Bishop Basitleştirilmiş** | ~~Kazık Taşıma Gücü~~ | **Şev Stabilitesi Bishop Basitleştirilmiş** | `UYUMLU` | `G3-B (sonra)` · `YÜKSEK` |

* **Otopark Hesabı İçin Yeni ve Benzersiz Kimlik (`NEW-253`):** Otopark kapasite, dönüş yarıçapı ve erişilebilir park yeri hesabı `Aday_252` (`NEW-001`..`NEW-252`) içinde yer almadığından ve `G3-A` ilk 4 mimarlık aracına (`NEW-001`, `NEW-002`, `NEW-010`, `NEW-011`) dahil olmadığından, önceki bir kimlik yeniden kullanılmamış; bu hesaplayıcıya **`NEW-253` (`Otopark Kapasite, Dönüş Yarıçapı ve Erişilebilir Park Yeri Hesabı`)** kalıcı kimliği atanmıştır (bkz. Bölüm 3.3).

### 0.2. Dalga-1 (28 Aday) Kapı Dağılımı Mutabakatı (`G3 = 10`, `G4 = 8`, `G5 = 10` — `V14-05`)

* **Değişiklik Nedeni ve Düzeltme:** V13 metin yanıtında 28 aday ID sırasına göre iki 9'luk gruba bölündüğü için `G4 = 9, G5 = 9` yazılmıştı. Oysa `Aday_252!H` ve `Dalga1_28_V13!B` sütunlarında **CNC / CAM / Lazer / Plazma / Tolerans** disiplinindeki **8 aday (`NEW-112, 115, 116, 120, 127, 128, 142, 205`) `G4` kapısına**, **Elektrik / Elektronik / Endüstri / HVAC / Proses / Bilim** disiplinindeki **10 aday (`NEW-055, 059, 076, 079, 091, 092, 163, 167, 183, 239`) `G5` kapısına** aittir. V14'te `G3 = 10` (`4 G3-A + 6 G3-B`), **`G4 = 8`**, **`G5 = 10`** (Toplam = `28`) kanonik dağılımı bire bir korunmuştur:

| Sıra | Kalıcı ID | Kanonik Hücre | `Aday_252` Kanonik Hesaplayıcı Adı | Disiplin / Kullanım | Kapı (`B`) | Alt Dalga (`F`) | Risk (`E`) | Ön Koşul / Kanıt Seviyesi | Kodlama İzni |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **`NEW-001`** | `Aday_252!C5` | **Brüt-Net Kat Alanı ve Kullanım Oranı** | Mimarlık / BIM | `G3` | **`G3-A`** | `DÜŞÜK` | Alan tanımları, IFC/geometri çift sayım kontrolü | **`G3-A KABUL`** |
| 2 | **`NEW-002`** | `Aday_252!C6` | **Emsal/TAKS/KAKS Senaryo Hesabı** | Mimarlık / İmar | `G3` | **`G3-A`** | `ORTA` | 01.07.2026/33297 konsolide yönetmelik + yerel plan notları; bağlayıcı görüş değil | **`G3-A KABUL`** |
| 3 | **`NEW-010`** | `Aday_252!C14` | **Merdiven Rıht-Basamak Geometrisi** | Mimarlık / Teknik Çizim | `G3` | **`G3-A`** | `ORTA` | Rıht/basamak boyutları; TR/DIN 18065/IBC erişim ve güvenlik sınırları | **`G3-A KABUL`** |
| 4 | **`NEW-011`** | `Aday_252!C15` | **Erişilebilir Rampa Eğimi** | Mimarlık / Erişilebilirlik | `G3` | **`G3-A`** | `ORTA` | Eğim, sahanlık, uzunluk; TS 9111 / DIN 18040-1 / ADA Ch.4 kapsamı | **`G3-A KABUL`** |
| 5 | **`NEW-019`** | `Aday_252!C23` | **Yük Kombinasyonları Oluşturucu** | İnşaat / Statik | `G3` | **`G3-B`** | `YÜKSEK` | TBDY 2018 Bölüm 4, TS 500, ASCE 7-16 6-DOF zarf analizi | **`DOĞRULANDI (BAŞLAT)`** |
| 6 | **`NEW-025`** | `Aday_252!C29` | **Betonarme Çift Yönlü Döşeme Ön Hesabı** | İnşaat | `G3` | **`G3-B`** | `YÜKSEK` | TS 500 Çizelge 11.1 ve Md. 11.4 kalınlık tahkiki | **`DOĞRULANDI (BAŞLAT)`** |
| 7 | **`NEW-026`** | `Aday_252!C30` | **Temel Zımbalama Kesmesi** | İnşaat | `G3` | **`G3-B`** | `YÜKSEK` | TS 500 Md. 8.3.1, Eurocode 2 §6.4, 1.5 Vcr ezilme sınırı | **`DOĞRULANDI (BAŞLAT)`** |
| 8 | **`NEW-037`** | `Aday_252!C41` | **Aktif-Pasif Toprak Basıncı** | Geoteknik | `G3` | **`G3-B`** | `YÜKSEK` | Rankine, Coulomb ve TBDY Ek 16D Mononobe-Okabe sismik | **`DOĞRULANDI (BAŞLAT)`** |
| 9 | **`NEW-039`** | `Aday_252!C43` | **Temel Taşıma Gücü Ön Hesabı** | Geoteknik | `G3` | **`G3-B`** | `YÜKSEK` | TBDY Tablo 16.2 γRv=1.40 sabit, Meyerhof efektif boyutlar | **`DOĞRULANDI (BAŞLAT)`** |
| 10 | **`NEW-042`** | `Aday_252!C46` | **Şev Stabilitesi Bishop Basitleştirilmiş** | Geoteknik | `G3` | **`G3-B`** | `YÜKSEK` | Analitik kesişim, 10 dilim, TBDY 16.28-16.32 sismik, kritik çember arama | **`DOĞRULANDI (BAŞLAT)`** |
| 11 | **`NEW-112`** | `Aday_252!C116` | **Taylor Takım Ömrü** | CNC / Üretim | `G4` | `G4 (kilitli)` | `ORTA` | Malzeme-kesici deneysel katsayılarını ($V \cdot T^n = C$) kaynaklandır | `İZİN YOK` |
| 12 | **`NEW-115`** | `Aday_252!C119` | **Kılavuz Çekme İlerleme Senkronu** | CNC | `G4` | `G4 (kilitli)` | `YÜKSEK` | Makine kontrolcüsü ve rijit kılavuz devir/ilerleme sınırları | `İZİN YOK` |
| 13 | **`NEW-116`** | `Aday_252!C120` | **3D Freze Scallop Yüksekliği** | CAM | `G4` | `G4 (kilitli)` | `ORTA` | Küre uçlu takım yarıçapı ($R$), yana kayma ($a_e$), birim ve karşı test | `İZİN YOK` |
| 14 | **`NEW-120`** | `Aday_252!C124` | **G-Kod Emniyet Kontrolü** | CNC / Lazer / Plazma | `G4` | `G4 (kilitli)` | `YÜKSEK` | Kontrolcüye göre parser, güvenli $Z$, simülasyon, fiziksel doğrulama | `İZİN YOK` |
| 15 | **`NEW-127`** | `Aday_252!C131` | **Lazer Kesme Hız-Tahmin Tablosu** | Lazer Operatörü | `G4` | `G4 (kilitli)` | `YÜKSEK` | Makine/gaz/malzeme bazlı üretici tablosu, operasyonel risk | `İZİN YOK` |
| 16 | **`NEW-128`** | `Aday_252!C132` | **Plazma Akım-Kalınlık Ön Eşlemesi** | Plazma Operatörü | `G4` | `G4 (kilitli)` | `YÜKSEK` | Makine/kesici sarf seti ve kesme tablosu | `İZİN YOK` |
| 17 | **`NEW-142`** | `Aday_252!C146` | **DXF Kontur Kapalılık Analizi** | CAD / CAM | `G4` | `G4 (kilitli)` | `ORTA` | Gerçek DXF geometrisi; uç birleştirme ve yay/spline toleransı | `İZİN YOK` |
| 18 | **`NEW-205`** | `Aday_252!C209` | **Worst-Case Tolerans Zinciri** | Kalite / İmalat | `G4` | `G4 (kilitli)` | `ORTA` | Worst-Case / RSS / Monte Carlo varsayım ayrımı; bağımsız test | `İZİN YOK` |
| 19 | **`NEW-055`** | `Aday_252!C59` | **IEC 60909 Kısa Devre Ön Hesabı** | Elektrik / Dağıtım | `G5` | `G5 (kilitli)` | `YÜKSEK` | Şebeke veri modeli, kaynak empedansı ve standart revizyonu | `İZİN YOK` |
| 20 | **`NEW-059`** | `Aday_252!C63` | **Topraklama Direnci Ön Hesabı** | Elektrik | `G5` | `G5 (kilitli)` | `YÜKSEK` | Dwight / IEEE 80 elektrot/zemin modeli; saha ölçümüyle karşılaştırma | `İZİN YOK` |
| 21 | **`NEW-076`** | `Aday_252!C80` | **ADC Çözünürlük ve Hata** | Elektronik | `G5` | `G5 (kilitli)` | `DÜŞÜK` | SNR / SINAD / ENOB veri sayfası tanımları; gürültü modeli | `İZİN YOK` |
| 22 | **`NEW-079`** | `Aday_252!C83` | **PID İlk Kazanç Tahmini** | Otomasyon | `G5` | `G5 (kilitli)` | `YÜKSEK` | Ziegler-Nichols / Cohen-Coon model geçerliliği, kararlılık riski | `İZİN YOK` |
| 23 | **`NEW-091`** | `Aday_252!C95` | **OEE ve Kayıp Ağacı** | Endüstri | `G5` | `G5 (kilitli)` | `DÜŞÜK` | Kullanılabilirlik × Performans × Kalite kayıp sınıflandırmaları | `İZİN YOK` |
| 24 | **`NEW-092`** | `Aday_252!C96` | **Takt Time ve Hat Dengeleme** | Endüstri | `G5` | `G5 (kilitli)` | `DÜŞÜK` | Vardiya, net çalışma zamanı, istasyon darboğaz ve hat verimi | `İZİN YOK` |
| 25 | **`NEW-163`** | `Aday_252!C167` | **Katmanlı Duvar U Değeri** | Mimarlık / HVAC | `G5` | `G5 (kilitli)` | `ORTA` | ISO 6946 / TS 825 yüzey dirençleri ($R_{si}, R_{se}$), yoğuşma kapsamı | `İZİN YOK` |
| 26 | **`NEW-167`** | `Aday_252!C171` | **Hava Kanalı Boyutlandırma** | HVAC | `G5` | `G5 (kilitli)` | `ORTA` | Eşdeğer çap ($D_e$), Colebrook sürtünme modeli, hız/gürültü sınırları | `İZİN YOK` |
| 27 | **`NEW-183`** | `Aday_252!C187` | **Kontrol Vanası Kv/Cv** | Proses | `G5` | `G5 (kilitli)` | `ORTA` | IEC 60534 sıvı/gaz ayrımı, kavitasyon/choked flow ve birimler | `İZİN YOK` |
| 28 | **`NEW-239`** | `Aday_252!C243` | **ODE Runge-Kutta 4** | Bilim / Matematik | `G5` | `G5 (kilitli)` | `DÜŞÜK` | Adım boyu ($h$), yerel/global kesme hatası, analitik referans çözüm | `İZİN YOK` |

---

## 1. Mevcut 65 `Hesap adayı` Kartı İçin Tekil `engineId` Defteri (55 Benzersiz Motor + 10 Ortak Çekirdek Kartı + 3 Stüdyo Solver — `V14-01` & `V14-02`)

Denetim kuralı (`V13-02`, `V14-01`, `V14-02` & `Motor_Ledger_Kurallari`): *"65 kayıt ≠ 65 bağımsız algoritma; bir motor birkaç kartı besleyebilir. Aynı algoritmanın farklı katalog kartlarını mükerrer motor sayma."*

Mevcut 86 katalog kartının tamamı algoritma parmak izi (`duplicateKey`), üretim kodu (`src/...`) ve test kapsamı açısından denetlenmiştir:
- **55 Tekil Hesap Motoru (`ENG-001`..`ENG-055`):** Birbirinden bağımsız matematik/fizik çekirdeğine ve tekil `duplicateKey` anahtarına sahip, 200+ motor sayacına **`L = 1`** olarak sayılan **55 benzersiz motor**.
- **10 Ortak Algoritmalı / Alt-Görünüm Kartı (`SHARED`):** `E = "Hesap adayı"` olmasına rağmen başka bir `ENG-xxx` motorunun `duplicateKey` parmak izini paylaşan **10 katalog kartı** (`EX-016`, `EX-036`, `EX-045`, `EX-050`, `EX-061`, `EX-067`, `EX-074`, `EX-078`, `EX-081`, `EX-082`). Mükerrer sayımı önlemek için `Mevcut_86!J = "ORTAK MOTOR (MÜKERRER SAYILMAZ)"` ve **`L = 0`** olarak işaretlenmiştir.
- **3 Bağımsız Stüdyo Solver Çekirdeği (`SLV-001`..`SLV-003`):** `EX-004` (`STD-004` FEA), `EX-006` (`STD-006` Nesting 2D) ve `EX-007` (`STD-007` 1D Kesim) bağımsız `solverId` kimliğine sahiptir; ancak stüdyo kuralı gereği 200 motor sayacında **`L = 0`** tutulmuştur.
- **18 Stüdyo / Referans / Veritabanı / Eğitim Kartı:** Hesap motoru içermez (**`L = 0`**).
- **200+ Hedef Muhasebesi:** `55` (Mevcut Tekil Motor) + `189` (`188 + 1 [NEW-253]` Geliştirilmemiş Benzersiz Yeni Aday) = **`244` Tekil Potansiyel Havuz** (**Potansiyeldir, doğrulanmış motor değildir!** 200 doğrulanmış motor hedefi için gereken yeni motor: **`145`**).
- **İspat Seviyesi Sınırı (`V15-03`):** Aşağıdaki tabloda yer alan Vitest testleri, ilgili motorların matematiksel/algoritmik çekirdeğini ve bağımsız referans beklentisini doğrular; birim testinin geçmesi, bütün eski (legacy) arayüz ve PDF/CAD iş akışlarının uçtan uca üretim koşullarında sertifikalandırıldığı anlamına gelmez (bu entegrasyonlar `TD-G1-01..03` ve `G8/G9` kapılarında ayrıca izlenir).

### 1.1. 65 `Hesap adayı` Kartı ve 3 Solver Stüdyosunun Tekil Motor Eşleme Tablosu (`duplicateKey` Dahil)

| Kart ID | Katalog Adı | Tekil `engineId` / `solverId` | Algoritma Tekillik Anahtarı (`duplicateKey`) | Üretim Kodu ve Export (`src/...`) | Çağrılan Test (`src/tests/...`) | Bağımsız Referans / Standart | Sayaç (`Mevcut_86!L`) |
|---|---|---|---|---|---|---|---|
| `EX-004` | FEA Linear Static Simulation | `SLV-001` (`STD-004`) | `KEY-SLV-FEA-CST2D` | `src/lib/feaEngine.ts` (`solveLinearStaticFEA`) | `src/tests/stress-analysis.test.ts` | Zienkiewicz & Taylor FEM Vol.1 (CST/Tetra) | **Stüdyo Solver (`L=0`)** |
| `EX-006` | 2D Sheet Nesting & Remnant Optimizer | `SLV-002` (`STD-006`) | `KEY-SLV-NEST2D-NFP` | `src/cam/index.ts` (`executeSigmaNest2D`) | `src/tests/nesting2d.test.ts` (12 test) | Burke et al. (2007) NFP & Bottom-Left Fill | **Stüdyo Solver (`L=0`)** |
| `EX-007` | 1D Linear Profile Cut Optimizer | `SLV-003` (`STD-007`) | `KEY-SLV-CUT1D-FFD` | `src/app/(calculators)/cutting-optimizer/` (`solve1DCuttingStock`) | `src/tests/cutting-optimizer-remnants.test.ts` | Gilmore-Gomory / FFD 1D Bin Packing | **Stüdyo Solver (`L=0`)** |
| `EX-009` | Bolt Preload & Torque (VDI 2230) | **`ENG-001`** | `KEY-ENG001-VDI2230-BOLT` | `src/lib/fastener/sharedEngine.ts` (`computeBoltAssembly`) | `src/tests/reducer-single-source-truth.test.ts` | VDI 2230 Blatt 1:2015 Tablo A8 & R4–R8 | **Benzersiz (`L=1`)** |
| `EX-010` | Parallel Keyway Stress (DIN 6885) | **`ENG-002`** | `KEY-ENG002-DIN6885-KEYWAY` | `src/lib/calculations/keywayConnection.ts` (`calculateKeyway`) | `src/tests/keyway-connection.test.ts` & `keyway-din6892.test.ts` | DIN 6885-1:1968 & DIN 6892:2012 Metod C | **Benzersiz (`L=1`)** |
| `EX-011` | Interference / Press Fit (DIN 7190) | **`ENG-003`** | `KEY-ENG003-DIN7190-PRESSFIT` | `src/lib/calculations/pressFit.ts` (`calculatePressFit`) | `src/tests/pressfit-din7190.test.ts` & `press-fit.test.ts` | DIN 7190-1:2017 Lamé Kalın Cidarlı Silindir | **Benzersiz (`L=1`)** |
| `EX-012` | O-Ring Gland & Squeeze (ISO 3601) | **`ENG-004`** | `KEY-ENG004-ISO3601-ORING` | `src/lib/calculations/oringGland.ts` (`calculateOringGland`) | `src/tests/oring-gland.test.ts` | ISO 3601-2:2016 & Parker O-Ring Handbook | **Benzersiz (`L=1`)** |
| `EX-013` | Bearing Rating Life (ISO 281) | **`ENG-005`** | `KEY-ENG005-ISO281-BEARING` | `src/data/skfBearings.ts` (`calculateBearingLife`, `solveSkfPairedTaperedRollerOArrangement`) | `src/tests/bearing-iso281.test.ts` & `reducer-single-source-truth.test.ts` | ISO 281:2007 & SKF PUB BU/P1 17000/1 EN Tablo 7 | **Benzersiz (`L=1`)** |
| `EX-014` | Spur & Helical Gear Design (ISO 6336) | **`ENG-006`** | `KEY-ENG006-ISO6336-GEAR` | `src/lib/iso6336.ts` & `src/lib/gearStrength.ts` (`calculateGearStrength`) | `src/tests/gear-involute-production.test.ts` & `gear-strength.test.ts` | ISO 6336-2:2019 ($\sigma_H$) & ISO 6336-3:2019 ($\sigma_F$) | **Benzersiz (`L=1`)** |
| `EX-015` | Planetary Gearbox Epicyclic Ratio | **`ENG-007`** | `KEY-ENG007-AGMA6123-PLANETARY` | `src/lib/planetaryRating.ts` (`calculatePlanetaryStage`) | `src/tests/belt-chain-planetary-production.test.ts` | Willis Denklemi & AGMA 6123-C16 Planet Montaj Koşulu | **Benzersiz (`L=1`)** |
| `EX-016` | Multi-Stage Gearbox Sizing Engine | `SHARED -> ENG-006` | `DUP-OF-KEY-ENG006-ISO6336-GEAR` | `src/components/calculators/gearbox/` (`ENG-006` çok kademeli kaskad zinciri) | `src/tests/reducer-single-source-truth.test.ts` | ISO 6336-1/2/3 Çok Kademeli Kaskad — `EX-014` ile ortak | **Ortak Motor (`L=0`)** |
| `EX-017` | Shaft Diameter & Torsion (DIN 743) | **`ENG-008`** | `KEY-ENG008-DIN743-SHAFT` | `src/modules/mechanical/ShaftDesign/din743.ts` (`din743Check`) | `src/tests/reducer-single-source-truth.test.ts` | DIN 743-1/2/3:2012-12 Çentikli Mil Yorulma & Statik Emniyet | **Benzersiz (`L=1`)** |
| `EX-018` | Helical Compression Spring Design | **`ENG-009`** | `KEY-ENG009-EN13906-SPRING` | `src/app/(calculators)/advanced-spring/` (`calculateHelicalSpring`) | `src/tests/calculation-engine.test.ts` | EN 13906-1:2013 Wahl Faktörlü Helisel Basma Yayı | **Benzersiz (`L=1`)** |
| `EX-019` | Roller Chain Drive Sizing (ISO 606) | **`ENG-010`** | `KEY-ENG010-ISO606-CHAIN` | `src/lib/openDriveRating.ts` (`calculateChainDrive`) | `src/tests/belt-chain-planetary-production.test.ts` | ISO 606:2015 & ISO 10823 Rulolu Zincir Güç Kapasitesi | **Benzersiz (`L=1`)** |
| `EX-020` | V-Belt & Timing Belt Drive | **`ENG-011`** | `KEY-ENG011-ISO5292-BELT` | `src/lib/openDriveRating.ts` (`calculateBeltDrive`) | `src/tests/belt-chain-planetary-production.test.ts` | ISO 5292 / DIN 2218 Eytelwein Kayış-Kasnak Hesabı | **Benzersiz (`L=1`)** |
| `EX-021` | Electric Motor Power & Sizing | **`ENG-012`** | `KEY-ENG012-IEC60034-MOTOR` | `src/modules/mechanical/MotorSelection/index.tsx` (`calculateMotorSizing`) | `src/tests/dynamic-motors-gearbox-3d-cad.test.ts` | IEC 60034-1 & IEC 60034-30-1 (IE3/IE4) Tork-Güç-Atalet | **Benzersiz (`L=1`)** |
| `EX-022` | Natural Frequency & Vibration Harmonics | **`ENG-013`** | `KEY-ENG013-NVH-MODAL-GMF` | `src/modules/mechanical/reducer-lubrication/KinematicNVHAnalysis.tsx` | `src/tests/kinetic-transmission.test.ts` | Rao Mechanical Vibrations 6th Ed. SDOF/Modal & GMF | **Benzersiz (`L=1`)** |
| `EX-024` | Bolt Thread Shear Stripping Area | **`ENG-014`** | `KEY-ENG014-ISO965-STRIPPING` | `src/lib/fastener/iso965.ts` (`calculateThreadStrippingArea`) | `src/tests/iso965-limits.test.ts` & `fastener-standards-dynamic.test.ts` | ISO 898-1 & VDI 2230 Diş Kesme Alanı ($A_{SB}, A_{SM}$) | **Benzersiz (`L=1`)** |
| `EX-025` | Beam Deflection & Bending Moments | **`ENG-015`** | `KEY-ENG015-EC3-BEAM-BENDING` | `src/modules/civil/beam-deflection/CodeVerification.tsx` | `src/tests/beam-deflection.test.ts` | Euler-Bernoulli Kiriş Teorisi & EN 1993-1-1 / AISC 360-16 | **Benzersiz (`L=1`)** |
| `EX-026` | Column Buckling (Euler & Johnson) | **`ENG-016`** | `KEY-ENG016-EC3-BUCKLING` | `src/lib/structural/columnBuckling.ts` (`calculateColumnBuckling`) | `src/tests/column-buckling-engine.test.ts` & `column-buckling-standards.test.ts` | Euler-Johnson Kritik Burkulma & EN 1993-1-1 Clause 6.3.1 | **Benzersiz (`L=1`)** |
| `EX-027` | Reinforced Concrete (RC) Sizing | **`ENG-017`** | `KEY-ENG017-TS500-EC2-RC` | `src/modules/civil/ConcreteReinforcement/index.tsx` | `src/tests/concrete-reinforcement-standards.test.ts` | TS 500:2000 & EN 1992-1-1:2004 Eşdeğer Dikdörtgen Basınç Bloğu | **Benzersiz (`L=1`)** |
| `EX-030` | Material Selector Engine (Pareto Optimal) | **`ENG-018`** | `KEY-ENG018-ASHBY-PARETO` | `src/lib/engineering/adaptiveFitness.ts` (`evaluateAshbyPerformanceIndex`) | `src/tests/topPagesOmniUpgrade.test.ts` | Ashby Material Selection in Mechanical Design ($M = E^{1/n}/\rho$) | **Benzersiz (`L=1`)** |
| `EX-031` | ISO Fits & Tolerances (ISO 286) | **`ENG-019`** | `KEY-ENG019-ISO286-FITS` | `src/lib/engines/math/iso286.ts` (`calculateIso286Fit`) | `src/tests/iso286-tolerances.test.ts` | ISO 286-1:2010 & ISO 286-2:2010 Delik/Mil IT01–IT18 | **Benzersiz (`L=1`)** |
| `EX-032` | Sheet Metal Bending & Flat Pattern | **`ENG-020`** | `KEY-ENG020-DIN6935-SHEETBEND` | `src/modules/mechanical/SheetMetal/engine.ts` (`calculateSheetMetalBend`) | `src/modules/mechanical/SheetMetal/tests/engine.test.ts` & `sheetMetal3DBridge.test.ts` | DIN 6935:2011 K-Faktörü, Bend Allowance & Hava Büküm Kuvveti | **Benzersiz (`L=1`)** |
| `EX-033` | Machining Feeds, Speeds & Power | **`ENG-021`** | `KEY-ENG021-KIENZLE-MACHINING` | `src/app/(calculators)/machining-details/` (`calculateMachiningParams`) | `src/tests/calculation-engine.test.ts` | Kienzle Özgül Kesme Kuvveti ($F_c = k_{c1.1} \cdot b \cdot h^{1-m_c}$) & ISO 3685 | **Benzersiz (`L=1`)** |
| `EX-034` | Machining Cycle Time Estimator | **`ENG-022`** | `KEY-ENG022-BOOTHS-CYCLETIME` | `src/app/(calculators)/machining-time/` (`calculateCycleTime`) | `src/tests/calculation-engine.test.ts` | Boothroyd & Knight Operasyon Bazlı Talaşlı İmalat Süre Modeli | **Benzersiz (`L=1`)** |
| `EX-035` | Welding Joint Strength | **`ENG-023`** | `KEY-ENG023-EC3-WELD-JOINT` | `src/lib/structural/connectionEngine.ts` (`calculateWeldJointStrength`) | `src/tests/stress-analysis.test.ts` | EN 1993-1-8:2005 Clause 4.5.3 Yönlü Kaynak Dikişi ($\beta_w$) | **Benzersiz (`L=1`)** |
| `EX-036` | Fillet Weld Sizing | `SHARED -> ENG-023` | `DUP-OF-KEY-ENG023-EC3-WELD-JOINT` | `src/app/(calculators)/welding-fillet/` (`ENG-023` köşe kaynağı alt görünümü) | `src/tests/stress-analysis.test.ts` | EN 1993-1-8 Köşe Kaynağı Boğaz Kalınlığı ($a$) — `EX-035` ile ortak | **Ortak Motor (`L=0`)** |
| `EX-037` | Profile Weight, Area & Mass Metrage | **`ENG-024`** | `KEY-ENG024-EN755-PROFILE-MASS` | `src/lib/visualizers/profile-engine.ts` (`calculateProfileMassProperties`) | `src/tests/cross-module-bridge.test.ts` | EN 755 / EN 10025 Kesit Alanı, Atalet Momenti ($I_x, I_y$) ve Kütle | **Benzersiz (`L=1`)** |
| `EX-038` | Manufacturing Should-Cost & Carbon Estimator | **`ENG-025`** | `KEY-ENG025-GHG-SHOULDCOST` | `src/modules/finance/RealTimeCost/engine.ts` (`calculateShouldCostAndCarbon`) | `src/tests/topPagesOmniUpgrade.test.ts` | GHG Protocol & Ashby Eco-Audit Malzeme+Proses Maliyet/CO2e | **Benzersiz (`L=1`)** |
| `EX-039` | Stress Tensor & Mohr Circle Analysis | **`ENG-026`** | `KEY-ENG026-CAUCHY-MOHR-3D` | `src/lib/stressAnalysis.ts` (`calculatePrincipalStressesAndMohr`) | `src/tests/stress-analysis.test.ts` | Cauchy 2D/3D Gerilme Tensörü, Asal Gerilmeler & Von Mises / Tresca | **Benzersiz (`L=1`)** |
| `EX-044` | Truss Member 2D Matrix Analysis | **`ENG-027`** | `KEY-ENG027-DSM-2D-TRUSS` | `src/app/(calculators)/truss-analysis/` (`solve2DTrussDirectStiffness`) | `src/tests/interconnection-graph.test.ts` | Direkt Rijitlik Yöntemi ($[K]\{u\} = \{F\}$) 2D Kafes Çözücüsü | **Benzersiz (`L=1`)** |
| `EX-045` | Bending Moment & Shear Force Diagrams | `SHARED -> ENG-015` | `DUP-OF-KEY-ENG015-EC3-BEAM-BENDING` | `src/app/(calculators)/bending-moment/` (`ENG-015` $V(x), M(x)$ alt görünümü) | `src/tests/beam-deflection.test.ts` | Euler-Bernoulli Kesme Kuvveti ve Eğilme Momenti — `EX-025` ile ortak | **Ortak Motor (`L=0`)** |
| `EX-046` | Extruded Aluminum Heat Sink | **`ENG-028`** | `KEY-ENG028-FIN-HEATSINK-RTH` | `src/lib/engine/thermal.ts` (`calculateHeatSinkThermalResistance`) | `src/tests/thermal-fluid-aero-standards.test.ts` | Incropera & DeWitt Kanatçık Verimi ($\eta_f = \tanh(mL)/(mL)$) & $R_{th}$ | **Benzersiz (`L=1`)** |
| `EX-047` | Linear & Volumetric Thermal Expansion | **`ENG-029`** | `KEY-ENG029-THERMOELASTIC-EXP` | `src/lib/engine/thermal.ts` (`calculateThermalExpansion`) | `src/tests/thermal-fluid-aero-standards.test.ts` | Termoelastik Boyutsal/Hacimsel Genleşme ($\Delta L = \alpha L_0 \Delta T$, $\sigma_{th}$) | **Benzersiz (`L=1`)** |
| `EX-048` | Centrifugal Pump Performance & NPSH | **`ENG-030`** | `KEY-ENG030-ISO9906-PUMP-NPSH` | `src/app/(calculators)/pumps/` (`calculatePumpHydraulicPowerAndNpsh`) | `src/tests/thermal-fluid-aero-standards.test.ts` | ISO 9906:2012 Hidrolik Güç ($P_h = \rho g Q H$), Benzerlik & NPSHa | **Benzersiz (`L=1`)** |
| `EX-049` | Pipe Flow & Darcy-Weisbach Pressure Drop | **`ENG-031`** | `KEY-ENG031-DARCY-COLEBROOK` | `src/modules/mechanical/FluidDynamics/index.tsx` (`calculateDarcyWeisbach`) | `src/tests/pipe-friction-standards.test.ts` | Darcy-Weisbach & Colebrook-White / Swamee-Jain Basınç Kaybı | **Benzersiz (`L=1`)** |
| `EX-050` | Pipe Head Loss & Minor Losses | `SHARED -> ENG-031` | `DUP-OF-KEY-ENG031-DARCY-COLEBROOK` | `src/app/(calculators)/pipe-friction/` (`ENG-031` yerel kayıp $\sum K$ görünümü) | `src/tests/pipe-friction-standards.test.ts` | Crane TP-410 & Darcy-Weisbach — `EX-049` (`ENG-031`) ile ortak | **Ortak Motor (`L=0`)** |
| `EX-051` | Thin & Thick-Walled Pressure Vessel | **`ENG-032`** | `KEY-ENG032-ASME-BPVC-UG27` | `src/app/(calculators)/pressure-vessel/` (`calculatePressureVesselStress`) | `src/tests/thermal-fluid-aero-standards.test.ts` | ASME BPVC Section VIII Div.1 (UG-27) & Lamé Teğetsel/Radyal Gerilme | **Benzersiz (`L=1`)** |
| `EX-052` | HVAC Heating & Cooling Thermal Load | **`ENG-033`** | `KEY-ENG033-ASHRAE-TS825-HVAC` | `src/app/(calculators)/hvac-load/` (`calculateHvacThermalLoad`) | `src/tests/thermal-fluid-aero-standards.test.ts` | ASHRAE Fundamentals & TS 825 İletim + Havalandırma + İç Kazanç | **Benzersiz (`L=1`)** |
| `EX-053` | Gearbox Thermal Capacity & Lubrication | **`ENG-034`** | `KEY-ENG034-ISO14179-LUBRICATION` | `src/app/(calculators)/reducer-lubrication/` (`calculateGearboxThermalRating`) | `src/tests/reducer-single-source-truth.test.ts` | ISO/TR 14179-2 Isı Yayılımı ($Q_{diss} = k \cdot A \cdot \Delta T$) & ISO VG Seçimi | **Benzersiz (`L=1`)** |
| `EX-054` | Wind Tunnel Aerodynamic Drag & Lift | **`ENG-035`** | `KEY-ENG035-AERO-DRAG-LIFT-POLAR` | `src/app/(calculators)/wind-tunnel/` (`calculateAerodynamicForces`) | `src/tests/thermal-fluid-aero-standards.test.ts` | Anderson Fundamentals of Aerodynamics ($F_D, F_L, C_{Di} = C_L^2/(\pi e AR)$) | **Benzersiz (`L=1`)** |
| `EX-055` | Atmospheric Flight Dynamics | **`ENG-036`** | `KEY-ENG036-ICAO7488-ISA-FLIGHT` | `src/modules/mechanical/AerospaceDynamics/index.tsx` (`calculateIsaAndFlightEnvelope`) | `src/tests/thermal-fluid-aero-standards.test.ts` | ICAO Doc 7488 ISA Atmosfer Modeli, Mach, Stall Hızı & Breguet Menzil | **Benzersiz (`L=1`)** |
| `EX-056` | Three-Phase AC Power & Power Factor | **`ENG-037`** | `KEY-ENG037-IEEE1459-3PHASE` | `src/app/(calculators)/three-phase-power/` (`calculateThreePhasePower`) | `src/tests/calculation-engine.test.ts` | IEEE 1459 Üç Fazlı Aktif/Reaktif/Görünür Güç ($P, Q, S$) & Kompanzasyon | **Benzersiz (`L=1`)** |
| `EX-057` | Ohm's Law & DC/AC Circuit Solver | **`ENG-038`** | `KEY-ENG038-RLC-IMPEDANCE-SOLVER` | `src/app/(calculators)/ohms-law/` (`solveDcAcImpedanceCircuit`) | `src/tests/calculation-engine.test.ts` | Kompleks Empedans ($Z = R + j(\omega L - 1/(\omega C))$) & Kirchhoff Çözücüsü | **Benzersiz (`L=1`)** |
| `EX-058` | Cable Sizing & Voltage Drop | **`ENG-039`** | `KEY-ENG039-IEC60364-VOLTDROP` | `src/app/(calculators)/voltage-drop/` (`calculateCableVoltageDrop`) | `src/tests/calculation-engine.test.ts` | IEC 60364-5-52:2009 Kablo Kesiti, Gerilim Düşümü ($\%e$) ve Isıl Akım | **Benzersiz (`L=1`)** |
| `EX-059` | Transformer Winding & Core Sizing | **`ENG-040`** | `KEY-ENG040-IEC60076-TRANSFORMER` | `src/app/(calculators)/transformer-calculation/` (`calculateTransformerCoreWinding`) | `src/tests/calculation-engine.test.ts` | IEC 60076-1 Boucherot Denklemi ($E = 4.44 f N \Phi_m$), Çekirdek & Kayıplar | **Benzersiz (`L=1`)** |
| `EX-060` | Active & Passive Analog Filter Design | **`ENG-041`** | `KEY-ENG041-BUTTERWORTH-SALLENKEY` | `src/app/(calculators)/filter-design/` (`calculateAnalogFilterTransfer`) | `src/tests/calculation-engine.test.ts` | Butterworth / Sallen-Key Kesim Frekansı ($f_c$), $Q$-Faktörü & Bode Kazancı | **Benzersiz (`L=1`)** |
| `EX-061` | Aerodynamic Lift & Drag Coefficients | `SHARED -> ENG-035` | `DUP-OF-KEY-ENG035-AERO-DRAG-LIFT-POLAR` | `src/app/(calculators)/lift-coefficient/` (`ENG-035` $C_L, C_D$ alt görünümü) | `src/tests/thermal-fluid-aero-standards.test.ts` | Aerodinamik $C_L / C_D$ — `EX-054` (`ENG-035`) ile ortak çekirdek | **Ortak Motor (`L=0`)** |
| `EX-062` | Scientific CAS & Unit Calculator | **`ENG-042`** | `KEY-ENG042-AST-CAS-PARSER` | `src/lib/formula-parser.ts` & `src/lib/math-core.ts` (`evaluateSymbolicExpression`) | `src/tests/math-core.test.ts` | Shunting-Yard AST İfade Çözücüsü & Matris/Kompleks Sayı Cebiri | **Benzersiz (`L=1`)** |
| `EX-063` | Hardness & Engineering Unit Converter | **`ENG-043`** | `KEY-ENG043-ISO18265-NIST-UNITS` | `src/lib/kernel/types.ts` & `src/app/(calculators)/unit-converter/` | `src/tests/cad-units-and-i18n.test.ts` & `g1-quality-gates-v12.test.ts` | ISO 18265:2013 Sertlik (HV/HB/HRC–$R_m$) & NIST SP 811 SI Birim Dönüşümü | **Benzersiz (`L=1`)** |
| `EX-064` | Computational Physics & Classical Mechanics | **`ENG-044`** | `KEY-ENG044-NEWTON-EULER-DYNAMICS` | `src/app/(calculators)/physics-solver/` (`solveClassicalMechanicsSystem`) | `src/tests/physics-engine.test.ts` | Newton-Euler Çok Cisimli Dinamik, Çarpışma & Korunum Denklemleri | **Benzersiz (`L=1`)** |
| `EX-065` | 1D/2D Kinematics & Projectile Motion | **`ENG-045`** | `KEY-ENG045-BALLISTIC-2D-TRAJECTORY` | `src/modules/science/PhysicsKinematics/index.tsx` (`solveProjectileTrajectory`) | `src/tests/physics-engine.test.ts` | 2D Balistik Yörünge, Hava Dirençli Hareket & Kinematik Denklemler | **Benzersiz (`L=1`)** |
| `EX-066` | High-Cycle Fatigue & Goodman/Gerber Life | **`ENG-046`** | `KEY-ENG046-GOODMAN-BASQUIN-SN` | `src/app/(calculators)/fatigue-analysis/` (`calculateFatigueLifeGoodman`) | `src/tests/stress-analysis.test.ts` | Marin Faktörlü Wöhler S-N, Modifiye Goodman, Gerber & Soderberg | **Benzersiz (`L=1`)** |
| `EX-067` | Multi-Axial Fatigue Life & S-N Curves | `SHARED -> ENG-046` | `DUP-OF-KEY-ENG046-GOODMAN-BASQUIN-SN` | `src/app/(calculators)/fatigue-advanced/` (`ENG-046` Basquin/S-N görünümü) | `src/tests/stress-analysis.test.ts` | Basquin S-N & Palmgren-Miner — `EX-066` (`ENG-046`) ile ortak çekirdek | **Ortak Motor (`L=0`)** |
| `EX-068` | Machine Failure & Reliability Prediction | **`ENG-047`** | `KEY-ENG047-IEC61649-WEIBULL` | `src/modules/mechanical/FailurePrediction/engine.ts` (`calculateWeibullReliability`) | `src/tests/topPagesOmniUpgrade.test.ts` | IEC 61649 Weibull Dağılımı ($R(t) = e^{-(t/\eta)^\beta}$), MTBF & Hazard Oranı | **Benzersiz (`L=1`)** |
| `EX-069` | Chemical Stoichiometry & Reaction Balance | **`ENG-048`** | `KEY-ENG048-IUPAC-STOICHIOMETRY` | `src/modules/science/ChemistryReactions/index.tsx` (`balanceReactionMatrix`) | `src/tests/math-core.test.ts` | IUPAC Atom Korunumu Matrisi, Sınırlayıcı Reaktif & Teorik Verim | **Benzersiz (`L=1`)** |
| `EX-071` | Population Genetics (Hardy-Weinberg) | **`ENG-049`** | `KEY-ENG049-HARDY-WEINBERG-CHI2` | `src/modules/science/BiologyGenetics/index.tsx` (`calculateHardyWeinberg`) | `src/tests/math-core.test.ts` | Hardy-Weinberg Alel Dengesi ($p^2 + 2pq + q^2 = 1$) & $\chi^2$ Uyum Testi | **Benzersiz (`L=1`)** |
| `EX-074` | Hooke's Law & Elastic Spring Deformation | `SHARED -> ENG-009` | `DUP-OF-KEY-ENG009-EN13906-SPRING` | `src/app/(calculators)/hooke-law/` (`ENG-009` $F=kx, U=\frac{1}{2}kx^2$ alt formülü) | `src/tests/physics-engine.test.ts` | Lineer Elastik Yay ($F=kx$) — `EX-018` (`ENG-009`) ile ortak çekirdek | **Ortak Motor (`L=0`)** |
| `EX-075` | Ideal Gas Law & Thermodynamic State | **`ENG-050`** | `KEY-ENG050-VDW-IDEALGAS-STATE` | `src/app/(calculators)/ideal-gas-law/` (`solveThermodynamicGasState`) | `src/tests/thermal-fluid-aero-standards.test.ts` | İdeal Gaz ($PV=nRT$), Van der Waals Gerçek Gaz & Politropik Hal Değişimi | **Benzersiz (`L=1`)** |
| `EX-076` | Solution Molarity, Molality & Dilution | **`ENG-051`** | `KEY-ENG051-IUPAC-MOLARITY-PH` | `src/app/(calculators)/chemical-molarity/` (`calculateSolutionConcentration`) | `src/tests/math-core.test.ts` | IUPAC Çözelti Derişimi ($M = n/V$, $C_1V_1 = C_2V_2$, pH/İyonik Kuvvet) | **Benzersiz (`L=1`)** |
| `EX-077` | Radioactive Decay & Isotope Half-Life | **`ENG-052`** | `KEY-ENG052-RUTHERFORD-DECAY` | `src/app/(calculators)/radioactive-decay/` (`calculateRadioactiveDecay`) | `src/tests/physics-engine.test.ts` | Rutherford-Soddy Üstel Bozunma ($N(t)=N_0 e^{-\lambda t}$), Aktivite (Bq) | **Benzersiz (`L=1`)** |
| `EX-078` | Reynolds Number & Flow Regime | `SHARED -> ENG-031` | `DUP-OF-KEY-ENG031-DARCY-COLEBROOK` | `src/app/(calculators)/reynolds-number/` (`ENG-031` $Re = \rho v D/\mu$ alt adımı) | `src/tests/pipe-friction-standards.test.ts` | Reynolds Sayısı — `EX-049` (`ENG-031`) akışkan motorunun alt adımı | **Ortak Motor (`L=0`)** |
| `EX-079` | Tsiolkovsky Rocket Equation & Delta-V | **`ENG-053`** | `KEY-ENG053-TSIOLKOVSKY-DELTAV` | `src/app/(calculators)/rocket-equation/` (`calculateTsiolkovskyDeltaV`) | `src/tests/thermal-fluid-aero-standards.test.ts` | Tsiolkovsky ($\Delta v = I_{sp} g_0 \ln(m_0/m_f)$) & Çok Kademeli Kütle Oranı | **Benzersiz (`L=1`)** |
| `EX-080` | Centripetal Force & Rotational Dynamics | **`ENG-054`** | `KEY-ENG054-ROTATIONAL-CENTRIPETAL` | `src/app/(calculators)/centripetal-force/` (`calculateRotationalDynamics`) | `src/tests/physics-engine.test.ts` | Merkezcil Kuvvet ($F_c = m\omega^2 r$), Dönel Kinetik Enerji & Eğimli Viraj | **Benzersiz (`L=1`)** |
| `EX-081` | Kinetic Energy & Work-Energy Theorem | `SHARED -> ENG-044` | `DUP-OF-KEY-ENG044-NEWTON-EULER-DYNAMICS` | `src/app/(calculators)/kinetic-energy/` (`ENG-044` $E_k = \frac{1}{2}mv^2$ alt formülü) | `src/tests/physics-engine.test.ts` | İş-Enerji Teoremi — `EX-064` (`ENG-044`) mekanik çözücüsüyle ortak | **Ortak Motor (`L=0`)** |
| `EX-082` | Newton's Second Law Dynamic Force | `SHARED -> ENG-044` | `DUP-OF-KEY-ENG044-NEWTON-EULER-DYNAMICS` | `src/app/(calculators)/newton-second-law/` (`ENG-044` $\sum F = ma$ alt formülü) | `src/tests/physics-engine.test.ts` | Newton 2. Yasası — `EX-064` (`ENG-044`) mekanik çözücüsüyle ortak | **Ortak Motor (`L=0`)** |
| `EX-083` | Material Specific Gravity & Relative Density | **`ENG-055`** | `KEY-ENG055-ASTMD891-ARCHIMEDES` | `src/app/(calculators)/specific-gravity/` (`calculateBuoyancyAndSpecificGravity`) | `src/tests/physics-engine.test.ts` | ASTM D891 Özgül Ağırlık ($SG = \rho/\rho_{H2O}$), API Gravite & Arşimet Kaldırma | **Benzersiz (`L=1`)** |

---

## 2. Üretim Katmanı Doğrulaması ve G1 Teknik Borç İzleme Kaydı (`V13-07`, `V14-06`, `V14-07`)

[src/tests/g1-quality-gates-v12.test.ts](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/tests/g1-quality-gates-v12.test.ts) içindeki tüm test-içi yardımcı fonksiyonlar kaldırılmış; test dosyası **yalnızca gerçek üretim modüllerini** (`src/lib/...`) import edecek şekilde yeniden yazılmıştır. **Bu testler G1 kalite kapısının üretim kanıtıdır; G3 geliştirmesini başlatmak için gerekçe olarak kullanılmaz:**

| Kalite Kapısı | Çağrılan Gerçek Üretim Modülü ve Fonksiyonu | Doğrulanan Üretim Davranışı | G1 Yeniden Açılmadan Kaydedilen Teknik Borç (`TD-G1-xx`) |
|---|---|---|---|
| **G1-02 (Birim & Boyut Denetimi)** | [`src/lib/kernel/types.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/lib/kernel/types.ts) (`createVal`, `convert`, `assertUnitMatch`) | `0.24 m -> 240 mm`, `210 GPa -> 210000 MPa` dönüşümü; `mm <-> MPa` ve `mm <-> kN` boyut uyuşmazlığında `Error("Unit mismatch")` fırlatılması. | **`TD-G1-01`:** `src/lib/kernel/types.ts` ve `execution.ts` Flow/Kernel katmanında birim kontrolü yapıyor; ancak eski bağımsız UI hesaplayıcılarının (`src/app/(calculators)/...`) tamamı henüz `createVal`/`assertUnitMatch` sarmalayıcısından geçmiyor. |
| **G1-06 (Trace & Hash Replay)** | [`src/lib/engineering/calculationReplay.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/lib/engineering/calculationReplay.ts) (`buildCalculationTrace`) & [`src/lib/engineering/auditTrail.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/lib/engineering/auditTrail.ts) (`createAuditEntry`) | SKF 32210 + DIN 743 + VDI 2230 üretim motorlarıyla deterministik iz (`CalculationTrace`) oluşturulması; aynı girdide aynı `ENG-xxxx` özeti ve 64-hex SHA-256, girdi değiştiğinde (`67.6 -> 75.0 MPa`) farklı hash üretilmesi. | **`TD-G1-02`:** 55 tekil mevcut motorun tamamında tek tip `EngineMetadata` + `createAuditEntry` SHA-256 zarfının standartlaştırılması G6/G8 aşamalarında tamamlanacak. |
| **G1-07 (PDF & DXF Çıktı Doğrulaması)** | [`src/lib/DXFGenerator.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/lib/DXFGenerator.ts), [`src/lib/dxf/dxfGeometry.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/lib/dxf/dxfGeometry.ts), [`src/lib/pdfReportEngine.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/lib/pdfReportEngine.ts) & [`src/lib/report/pdfBranding.ts`](file:///c:/Users/apo_q/OneDrive/Documents/alucalculator/src/lib/report/pdfBranding.ts) | `DXFGenerator` kapalı `LWPOLYLINE` (`OUTER_CONTOUR`/`INNER_CUTOUT`), `INSUNITS_TO_MM` ve `polylinePoints` yay (bulge) ayrıştırması; `PDFReportEngine` gerçek PDF üretimi (`pdfReportEngine.ts` satır 128–131'de `30+65+30+65 = 190 mm > 182 mm` A4 tablo taşması `30+61+30+61 = 182 mm` olarak düzeltildi). | **`TD-G1-03`:** `pdfBranding.ts` içindeki `pdfSafe()` fonksiyonu WinAnsi kısıtı nedeniyle `ğ, ş, ı, İ` harflerini ASCII'ye dönüştürüyor; tam gömülü UTF-8 Türkçe font ve görsel PDF/DXF regresyonu G4/G9 kapılarında tamamlanacak. |

---

## 3. `G3-A` İlk 4 Mimarlık Hesaplayıcısı (`NEW-001`, `NEW-002`, `NEW-010`, `NEW-011`) ve Yeni Otopark Adayı (`NEW-253`) İçin Güncel Mevzuat Şartnamesi (`G3A_V14_KANONIK` & `V15_G2_Bagimsiz`)

### 3.1. `G3-A` Kanonik İlk 4 Mimarlık Hesaplayıcısı (`NEW-001`, `NEW-002`, `NEW-010`, `NEW-011`)

#### 1) `NEW-001` (`Aday_252!C5`) — Brüt-Net Kat Alanı ve Kullanım Oranı (`arch-gross-net-floor-area`)
* **Kalıcı ID & Kanonik Ad:** `NEW-001` — **Brüt-Net Kat Alanı ve Kullanım Oranı** (`G3-A`, `DÜŞÜK RİSK`)
* **Desteklenen Ülke / Bölge Mevzuat Profilleri (`JurisdictionProfile` — Ayrı Seçimli):**
  1. **`TR_PAIY_2026_KONSOLIDE` (Türkiye):** *Planlı Alanlar İmar Yönetmeliği* (RG: 03.07.2017 / 30113; **01.07.2026 tarihli ve 33297 sayılı Resmî Gazete Değişikliği dahil konsolide metin** — `https://www.resmigazete.gov.tr/eskiler/2026/07/20260701-7.htm`), Madde 4 (Bağımsız bölüm brüt alanı, net alanı, eklenti ve ortak alan tanımları), yürürlük/geçiş hükümleri (`applicationDate` / kazanılmış hak kontrolü) ve yerel belediye imar planı notu parametreleri.
  2. **`DE_DIN277_2021` (Almanya — DIN 277:2021-08 `NRF` Terminolojisi):** *DIN 277:2021-08 — Grundflächen und Rauminhalte im Hochbau*:
     - **Ana Alan Ayrımı (`V15-08`):** Eski 2005 sürümündeki `NGF` terimi yerine 2016/2021 standardının ana ayrımı olan **`NRF` (*Nettoraumfläche*)** kullanılır (`NGF` ile karıştırılmaz):
       $$\text{BGF (Bruttogrundfläche)} = \text{KGF (Konstruktions-Grundfläche)} + \text{NRF (Nettoraumfläche)}$$
       $$\text{NRF (Nettoraumfläche)} = \text{NUF (Nutzungsfläche, NUF 1..7)} + \text{TF (Technikfläche)} + \text{VF (Verkehrsfläche)}$$
     - Ayrıca `Regelfall` (tüm yönlerden kapalı, üstü örtülü hacimler) ve `Sonderfall` (tam kapalı olmayan ancak üstten örtülü alanlar: balkon, sundurma, loggia) ayrı alt toplamlar olarak raporlanır.
  3. **`INT_ISO9836_2017` (Uluslararası / BIM):** *ISO 9836:2017 — Performance standards in building — Definition and calculation of area and space indicators* (Madde 5.1.3 Brüt Kat Alanı $A_{\text{GFA}}$, Madde 5.1.5 İç Net Alan $A_{\text{NFA}}$, Yapı Elemanı Alanı $A_{\text{CA}}$).
* **Matematiksel Model ve IFC Çift Sayım (`overlapGuard`) Koruması:**
  - Brüt/net tanım farkları seçilen profile göre ayrı hesaplanır (`TR_PAIY_2026_KONSOLIDE` içinde süpürgelik/iç sıva yüzünden ölçülen net alan ve kapı eşiği/balkon kuralları; `DE_DIN277_2021` içinde `BGF = KGF + NRF` ve `NRF = NUF + TF + VF`).
  - Aynı `spaceId` veya kesişen 2D poligon koordinatları (`polygonIntersectionArea > 1e-4 m²`) tespit edildiğinde motor `INVALID_OVERLAPPING_SPACES` hatası döndürür ve çift sayımı engeller.

---

#### 2) `NEW-002` (`Aday_252!C6`) — Emsal/TAKS/KAKS Senaryo Hesabı (`arch-zoning-taks-kaks-far`)
* **Kalıcı ID & Kanonik Ad:** `NEW-002` — **Emsal/TAKS/KAKS Senaryo Hesabı** (`G3-A`, `ORTA RİSK`)
* **Kapsam Etiketi:** `[SCREENING — Ön İmar Etüdü; Bağlayıcı Ruhsat Görüşü Değildir]`
* **Desteklenen Ülke / Bölge Mevzuat Profilleri (`JurisdictionProfile` — Birbirinden Bağımsız):**
  1. **`TR_PAIY_2026_KONSOLIDE` (Türkiye — 1 Temmuz 2026 / 33297 Değişikliği + Yürürlük/Geçiş + Yerel Plan Notu):**
     - **Mevzuat Kaynağı:** *Planlı Alanlar İmar Yönetmeliği* (RG: 03.07.2017 / 30113) + **01.07.2026 tarihli ve 33297 sayılı Resmî Gazete Yönetmelik Değişikliği** (`https://www.resmigazete.gov.tr/eskiler/2026/07/20260701-7.htm`), Madde 5/8, Madde 20 (TAKS), Madde 21 (KAKS/Emsal), Madde 22 (Katlar Alanı Hesabına Dahil Edilmeyen Kullanımlar) ve Geçici Maddeler (yürürlük/geçiş hükümleri).
     - **Madde Bazlı Ayrım ve Yürürlük/Geçiş Koşulları (`V15-07`):**
       - Hesaplayıcı tüm emsal dışı alanları körlemesine tek bir `%30` tavanına indirgemez; **başvuru/yürürlük rejimi** (`regime`: `POST_2026_07_01` | `PRE_2026_TRANSITIONAL` | `CUSTOM_MUNICIPAL_PLAN_NOTE`) ve **madde bazlı muafiyet kalemleri** ayrı ayrı değerlendirilir:
         1. **Tam Muaf Emsal Dışı Alanlar ($A_{\text{muaf,tam}}$ — %30 Tavanına Girmeyenler):** Zorunlu otopark alanları, sığınak, asansör boşlukları, yangın güvenlik holü / kaçış merdivenleri, ortak teknik/mekanik tesisat odaları ve 01.07.2026/33297 değişikliği kapsamındaki özel kamu/ortak kullanım muafiyetleri.
         2. **Oransal Tavana Tabi Emsal Dışı Alanlar ($A_{\text{muaf,tavanlı}}$ — Madde 22/5/8 Kapsamı):** Balkonlar, açık çıkmalar, kat bahçeleri, ortak sirkülasyon holleri vb. için yönetmelik varsayılan tavanı ($c_{\text{muaf}} = 0.30$) ile büyükşehir/ilçe belediyesi **Uygulama İmar Planı Plan Notları** override parametreleri (`localPlanNoteExemptionCapRatio`, `localPlanNoteBalconyRule`, `localPlanNoteBasementExemption`) ayrı ayrı test edilir:
            $$A_{\text{emsal,max}} = A_{\text{parsel,net}} \times \text{KAKS}_{\text{limit}}, \qquad A_{\text{muaf,kabul}} = \min\!\left(A_{\text{muaf,tavanlı}},\; c_{\text{muaf}} \cdot A_{\text{emsal,max}}\right)$$
            $$A_{\text{emsal,kullanılan}} = A_{\text{toplam inşaat}} - A_{\text{muaf,tam}} - A_{\text{muaf,kabul}}$$
  2. **`DE_BAUNVO_2023` (Almanya):** *Baunutzungsverordnung (BauNVO) §§ 16–21a* (`GRZ` — *Grundflächenzahl* ve `§ 19 Abs. 4` uyarınca otopark/yan tesislerle $+\%50$ artırılarak en çok `0.80` tavan kontrolü; `GFZ` — *Geschossflächenzahl*).
  3. **`US_IBC_ZONING_FAR` (ABD):** Belediye Zoning `FAR` (*Floor Area Ratio*) ve `Lot Coverage Ratio` (`LCR`) hesabı; eyalet/şehir imar koduna göre seçilebilir mekanik kat, otopark ve şaft düşümleri.
* **Zorunlu Uyarı:** Ekranda ve PDF çıktısında *"Bu hesap ön imar senaryo etüdüdür; yürürlük/geçiş hükümleri, ilgili belediyenin yürürlükteki Uygulama İmar Planı Plan Notları ve resmî İmar Durum Belgesi esastır"* uyarısı zorunludur.

---

#### 3) `NEW-010` (`Aday_252!C14`) — Merdiven Rıht-Basamak Geometrisi (`arch-stair-blondel-geometry`)
* **Kalıcı ID & Kanonik Ad:** `NEW-010` — **Merdiven Rıht-Basamak Geometrisi** (`G3-A`, `ORTA RİSK`)
* **Saf Geometri ve Mevzuat Denetimi Ayrımı:** Motor önce ülke bağımsız saf geometrik değerleri ($n_r, h, n_b, b, B = 2h+b, \alpha, L_{\text{toplam}}, H_{\text{clear}}$) hesaplar; ardından seçilen ülke/bölge profiline göre sınır denetimi yapar:
  1. **`TR_PAIY_BYKHY` (Türkiye):** *Planlı Alanlar İmar Yönetmeliği* Madde 31 (01.07.2026/33297 güncel metin dahil: konut içi/ortak merdiven rıht yüksekliği $h \le 175\text{ mm}$, umumi binalarda $h \le 160\text{ mm}$, basamak genişliği $b \ge 270\text{–}280\text{ mm}$, baş kurtarma yüksekliği $H_{\text{clear}} \ge 2100\text{ mm}$) ve *BYKHY* Madde 38–41 (kaçış merdivenleri $100\text{ mm} \le h \le 175\text{ mm}$, $b \ge 250\text{ mm}$).
  2. **`DE_DIN18065_2020` (Almanya):** *DIN 18065:2020-08* ($590\text{ mm} \le 2h + b \le 650\text{ mm}$, hedef $630\text{ mm}$; konut dışı binalarda $140\text{ mm} \le h \le 190\text{ mm}$, $260\text{ mm} \le b \le 370\text{ mm}$, en çok 18 rıhtta bir ara sahanlık).
  3. **`US_IBC_2024` (ABD):** *IBC 2024 Section 1011* ($102\text{ mm} \le h \le 178\text{ mm}$ [4–7 in], $b \ge 279\text{ mm}$ [11 in], baş kurtarma $\ge 2032\text{ mm}$ [80 in], sahanlıklar arası dikey yükselti $\Delta H_{\text{flight}} \le 3658\text{ mm}$ [12 ft]).

---

#### 4) `NEW-011` (`Aday_252!C15`) — Erişilebilir Rampa Eğimi (`arch-accessible-ramp-slope`)
* **Kalıcı ID & Kanonik Ad:** `NEW-011` — **Erişilebilir Rampa Eğimi** (`G3-A`, `ORTA RİSK`)
* **Desteklenen Ülke / Bölge Mevzuat Profilleri (`JurisdictionProfile` — Otopark Kurallarından Bağımsız, Ayrı Rampa Profilleri):**
  1. **`TR_TS9111_PAIY` (Türkiye):** *TS 9111:2011* & *Planlı Alanlar İmar Yönetmeliği* Madde 33 ($\Delta H \le 150\text{ mm} \Rightarrow \le \%10$; $150 < \Delta H \le 500\text{ mm} \Rightarrow \le \%8$; $\Delta H > 500\text{ mm} \Rightarrow \le \%6$ [TS 9111 önerilen $\%5$]; maksimum kol boyu $L_{\text{kol}} \le 9000\text{ mm}$; dinlenme/manevra sahanlığı $\ge 1500 \times 1500\text{ mm}$; net genişlik $\ge 1000\text{–}1200\text{ mm}$; $700/900\text{ mm}$ çift kademeli küpeşte ve $\ge 50\text{ mm}$ tekerlek koruma bordürü).
  2. **`DE_DIN18040_2010` (Almanya):** *DIN 18040-1:2010-10 Clause 4.3.8* (Maksimum eğim $\le \%6$, enine eğim $\%0$, maksimum kol uzunluğu $L_{\text{kol}} \le 6000\text{ mm}$, ara/dönüş sahanlığı $\ge 1500\text{ mm}$, net genişlik $\ge 1200\text{ mm}$, tekerlek koruma bordürü $\ge 100\text{ mm}$).
  3. **`US_ADA_2010_CH4_405` (ABD — Rampa Profili):** *2010 ADA Standards for Accessible Design Chapter 4, Section 405* (`https://www.access-board.gov/ada/chapter/ch04/` & `https://www.ada.gov/law-and-regs/design-standards/2010-stds/` — Maksimum rampa kol eğimi $1:12$ [$\%8.33$], enine eğim $\le 1:48$, tek kolda maksimum dikey yükselti $\Delta h_{\text{run}} \le 760\text{ mm}$ [30 in], sahanlık uzunluğu $\ge 1525\text{ mm}$ [60 in], dönüş sahanlığı $\ge 1525 \times 1525\text{ mm}$, korkuluklar arası net genişlik $\ge 915\text{ mm}$ [36 in]).

---

### 3.2. `G3-A` Dışında Kalıcı Sicile (`Aday_252!A257`) Kaydedilen Yeni Otopark Adayı: `NEW-253` (`V15-04`, `V15-05`, `V15-09`)

Otopark hesabı `G3-A` ilk 4 mimarlık aracının (`NEW-001`, `NEW-002`, `NEW-010`, `NEW-011`) içinde değildir ve `NEW-001`..`NEW-252` kimliklerini değiştirmez. Bu aday **`Aday_252!A257` satırına `NEW-253` kalıcı kimliğiyle** kaydedilmiş (böylece toplam aday `252 + 1 = 253`, benzersiz aday `188 + 1 = 189`, potansiyel havuz `55 + 189 = 244` olmuştur) ve ülke profilleri rampa hesabından bağımsız olarak tanımlanmıştır:

* **Kalıcı ID & Sicil Satırı:** **`NEW-253`** (`Aday_252!A257`) — **Otopark Kapasite, Dönüş Yarıçapı ve Erişilebilir Park Yeri Hesabı** (`G3 Sonraki Mimari Paket — KİLİTLİ, N257 = 0`)
* **Ülke / Bölge Profilleri (Sabit %5 Evrensel Kural Olarak Uygulanmaz!):**
  1. **`US_ADA_2010_208_2` (ABD — 2010 ADA Standards §208.2 & §502 Tesis Bazlı Kademeli Tablo):**
     - Kaynak: `https://www.access-board.gov/ada/chapter/ch02/#208`
     - **Bağımsız Otopark Alanı (Facility-by-Facility) Kuralı (§208.2):** Birden fazla otopark alanı veya otopark yapısı (`parking facility` / `lot` / `garage`) varsa, **Table 208.2 her bir otopark tesisi için ayrı ayrı** hesaplanır; tüm kampüs toplamına tek seferde uygulanmaz:

| Tesis Başına Toplam Park Yeri ($N_{\text{facility}}$) | Minimum Erişilebilir Park Yeri ($N_{\text{ADA}}$) | Van-Erişilebilir Minimum ($\text{ §208.2.4: } \lceil N_{\text{ADA}} / 6 \rceil$) |
|---|---|---|
| `1 – 25` | **`1`** | `1` |
| `26 – 50` | **`2`** | `1` |
| `51 – 75` | **`3`** | `1` |
| `76 – 100` | **`4`** | `1` |
| `101 – 150` | **`5`** | `1` |
| `151 – 200` | **`6`** | `1` |
| `201 – 300` | **`7`** | `2` |
| `301 – 400` | **`8`** | `2` |
| `401 – 500` | **`9`** | `2` |
| `501 – 1000` | **Toplamın `%2`'si** ($\lceil 0.02 \times N_{\text{facility}} \rceil$) | $\lceil N_{\text{ADA}} / 6 \rceil$ |
| `1001 ve üzeri` | **`20 + (1000 üzerindeki her 100 veya kesri için 1)`** ($20 + \lceil (N_{\text{facility}} - 1000)/100 \rceil$) | $\lceil N_{\text{ADA}} / 6 \rceil$ |

     - **Özel Kullanım İstisnaları (§208.2.1 – §208.2.3):**
       - *§208.2.2.1 Hastane Ayakta Tedavi (Hospital Outpatient Facilities):* Toplam hasta/ziyaretçi park yerlerinin **`%10`'u** ($\lceil 0.10 \times N \rceil$).
       - *§208.2.2.2 Rehabilitasyon ve Fizik Tedavi Tesisleri (Rehabilitation & Outpatient Physical Therapy):* Toplam hasta/ziyaretçi park yerlerinin **`%20`'si** ($\lceil 0.20 \times N \rceil$).
       - *§208.2.3 Konut Tesisleri (Residential Facilities):* Konut birimlerine tahsisli park yerlerinde erişilebilir konut birimi başına en az `1` park yeri; ziyaretçi park yerlerinde Table 208.2 uygulanır.
       - *§208.1 İstisnası:* Yalnızca otobüs, kamyon, teslimat araçları, kolluk kuvvetleri veya araç çekme parklarına (kamuya açık yaya erişimi olmayanlara) Table 208.2 uygulanmaz (yolcu indirme bölgesi varsa §209 uygulanır).
     - **Boyutlar (§502):** Standart erişilebilir park yeri $\ge 2440\text{ mm}$ (`96 in`) + erişim koridoru $\ge 1525\text{ mm}$ (`60 in`); van-erişilebilir park yeri $\ge 3355\text{ mm}$ (`132 in`) + $\ge 1525\text{ mm}$ (`60 in`) koridor (veya $2440\text{ mm}$ park + $2440\text{ mm}$ koridor) ve düşey net yükseklik $\ge 2490\text{ mm}$ (`98 in`).
  2. **`TR_OTOPARK_2018` (Türkiye):** *Otopark Yönetmeliği* (RG: 22.02.2018 / 30340, güncel değişiklikler dahil) — Umuma açık ve bina otoparklarında toplam park yeri sayısının $\%5$'inden az olmamak üzere en az `1` engelli park yeri ($\max(1, \lceil 0.05 \times N_{\text{toplam}} \rceil)$), binek araç birimi $2.50 \times 5.00\text{ m}$, engelli park yeri $\ge 3.50 \times 5.00\text{ m}$, $90^\circ$ parkta manevra koridoru $\ge 6.00\text{ m}$.
  3. **`DE_EAR23_GARVO` (Almanya):** *FGSV EAR 23 (Empfehlungen für Anlagen des ruhenden Verkehrs)* & Eyalet *Garagenverordnungen (GarVO)* — Tasarım aracı genişliği $2.50\text{ m}$ (standart) / $3.50\text{ m}$ (engelli), yerel eyalet tablosuna göre $\%1\text{–}\%3$ (veya $\ge 1$) engelli park yeri profili.

---

## 4. 253 Toplam Adayın (`NEW-001`..`NEW-253`) 64 Çakışma ve 189 Benzersiz Aday Özeti

`Aday_252` sayfasındaki `252` başlangıç adayından mevcut 55 benzersiz motor + 3 stüdyo solver ile çakışan **64 aday** (`NEW-003, 018, 020..022, 024, 028..031, 036, 056..058, 064..065, 073..075, 081..082, 086, 088, 095, 104..105, 109..111, 113..114, 117..119, 126, 129..133, 135..136, 141, 146..152, 155..156, 162, 165, 174, 179, 182, 196, 199..200, 203, 212, 216, 220`) `Aday_252!I` sütununda `"ÇAKIŞMA: EX-xxx (ENG-xxx)"` olarak işaretlenmiş ve yeni motor sayacından (`N=0`) kesin olarak çıkarılmıştır. Geriye kalan `188` benzersiz aday ile `Aday_252!A257` satırına kaydedilen **`NEW-253` (Otopark)** birlikte **189 geliştirilmemiş benzersiz aday** havuzunu oluşturmaktadır (`55 + 189 = 244` **potansiyel** havuz; doğrulanmış mevcut motor sayısı **`55`**, 200 hedefi için kalan **`145`**).
