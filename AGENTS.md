# AGENTS.md — Maritime Tracker

Bu dosya, bu repoda çalışan yapay zekâ ajanları (Codex, Claude Code, Antigravity vb.) ve geliştiriciler içindir.
Önce bunu okuyun. Proje sahibi teknik konularda yeni başlayan biri; ona Türkçe ve sade anlatın.

## Ne yapar

SB Marine için gemi takip, firma istihbarat ve otomatik tanıtım aracı:
- Dünya genelindeki Türkiye varışlı gemileri AISStream üzerinden 7/24 dinler (`server/lib/ais-collector.ts`), gelen seferleri kalıcı `vessel_visits` tablosunda biriktirir (`server/lib/vessel-visits.ts`).
- AB resmi gemi listesi (EMSA THETIS-MRV) verisini ayda bir otomatik eşitler (`server/lib/mrv-import.ts`) ve gemi-firma eşleştirmesini ortak `companies` havuzunda saklar (`server/lib/company-store.ts`).
- Sahip/işletmeci firma bilgilerini, e-posta adreslerini ve WhatsApp hatlarını Equasis + Gemini Google Arama + doğrudan şirket web sitesi tarayıcısı (`server/lib/website-crawler.ts`, `server/functions/enrich-vessel`, `auto-enrich`, `scan-whatsapp`) ile bulur.
- Resend ile tanıtım maili gönderir (`server/functions/send-outreach-email`, `auto-send-outreach`); abonelikten çıkma ve engel listesi (`email_suppression`, `resend-webhook`, `unsubscribe`) vardır.
- `/reports` sayfasından ve her sabah 09:00'da otomatik özet e-postasından (`server/lib/reports.ts`, `server/lib/daily-report-email.ts`) günlük/haftalık istatistikler ve 1/2/3 aylık tekrar gelen gemiler takip edilir.
- `/whatsapp` ve `/companies` sayfalarından bulunan WhatsApp numaralarına tek tıkla hazır kısa mesaj açılır (`web/src/lib/whatsapp.ts`).

Canlı adres: https://tracker.sbmship.com (giriş parolası ile korunur).

## Mimari

Tek bir Hostinger VPS (KVM 1, Ubuntu 24.04, Düsseldorf) üzerinde Docker Compose projesi `maritime`.
Tanım: `deploy/docker-compose.yml`.

| Servis | İmaj | Görevi |
|---|---|---|
| secrets-init | alpine | İlk açılışta sunucu içi parolaları `secrets` biriminde üretir |
| db | `ghcr.io/scknblgn/maritime-tracker-db` | PostgreSQL 16; şema `server/db/` |
| postgrest | postgrest/postgrest v12 | Veritabanı REST API'si (`/rest/v1`) |
| functions | `ghcr.io/scknblgn/maritime-tracker-functions` | Deno sunucusu: `server/main.ts` |
| web | `ghcr.io/scknblgn/maritime-tracker-web` | Caddy: HTTPS, giriş koruması (forward_auth), arayüz |
| backup | `ghcr.io/scknblgn/maritime-tracker-backup` | Her gece 03:30 (İstanbul) pg_dump; yerelde 7 gün, Google Drive'da (rclone crypt) 30 gün |

- `server/main.ts`: eski Supabase Edge Function'larını `/functions/v1/<ad>` altında çalıştırır,
  zamanlanmış işleri yürütür, `/auth/*` (giriş), `/admin` (Ayarlar) ve `/status` sayfalarını sunar.
- Zamanlanmış işler (`server/main.ts`):
  - `auto-enrich`: her 30 dakikada bir en fazla 1 gemi (`AUTO_ENRICH_ENABLED`).
  - `auto-send-outreach`: her 15 dakikada bir yeni gemilere ilk mail (`mode: "primary"`, `AUTO_SEND_ENABLED`).
  - `auto-send-followups`: her 15 dakikada bir kontrol eder; yalnızca ilk maili son 7 gün içinde atılmış gemilerin diğer adreslerine ilk mailden 2 saat sonra günde en fazla 3/gemi ve kurumsal domain başı max 3/gün mail atar (`mode: "followup"`, `AUTO_SEND_ENABLED`). Çalışma saatleri 07:00–20:00 (İstanbul), günlük toplam üst sınır 80.
  - `daily-summary-email`: her sabah 09:00'da dünün gemi ve mail özetini gönderir (`DAILY_REPORT_ENABLED`).
  - `mrv-auto-sync`: günde bir kontrol edip 30 günde bir EMSA THETIS-MRV listesini günceller.
  - `cleanup-old-vessels`: saatlik; 7 gündür görülmeyen gemileri `vessels` tablosundan temizler (`vessel_visits` geçmişi silinmez).
- Google Arama maliyeti: Gemini 3 her arama sorgusunu ayrı ücretlendirir (ayda ilk 5.000 ücretsiz). Bütün aramalar
  `server/lib/search-budget.ts` içindeki günlük sınırdan geçer (`GEMINI_DAILY_SEARCH_LIMIT`, varsayılan 100). Yeni bir
  `google_search` çağrısı eklerken bu sınırı atlamayın; sayaç `/status` sayfasında `geminiSearch` altında görünür.
- `server/lib/schema-migrate.ts`: sunucu açılışında `ensureSchema()` ile yeni tablo ve sütunları geriye uyumlu şekilde ekler.
- `server/functions/`: Supabase'den alınan fonksiyonlar, uyarlamalarla. Orijinalleri `server/supabase-original/`.
- `web/`: React + Vite arayüzü. Supabase JS istemcisi kullanılmaya devam eder ama aynı alan adındaki PostgREST'e bağlanır.
- Paylaşılan dosyalar (`web/src/lib/` -> `server/shared/` sembolik bağ, `deploy/functions.Dockerfile` içinde kopyalanır):
  `outreachTemplate.ts`, `turkishPorts.ts`, `eta.ts`, `whatsapp.ts`.
- Not: `coldmail` / `coldmail.sbmship.com` başka projeler ve kampanyalar için ayrı bir sistemdir; Maritime Tracker kapsamında değildir, dokunulmaz.

## Gizli bilgiler — KURALLAR

**Bu repo herkese açıktır (public).** Repoya hiçbir zaman şifre, API anahtarı, token, müşteri verisi
ya da `.env` dosyası koymayın.

- Sunucu içi parolalar VPS'te otomatik üretilir (`secrets` birimi), repoda yoktur.
- API anahtarları (`AISSTREAM_API_KEY`, `GEMINI_API_KEY`, `RESEND_API_KEY`, `ALERT_EMAIL`,
  `RCLONE_GDRIVE_TOKEN`, `BACKUP_ENCRYPTION_PASSWORD`) sitenin **Ayarlar** (`/admin`) sayfasından
  girilir ve veritabanındaki `app_settings` tablosunda durur. Bu sayfa değerleri asla geri göstermez.
- Kullanıcıdan anahtarları sohbete yapıştırmasını istemeyin; Ayarlar sayfasına girmesini söyleyin.
- Equasis iki hesap arasında geçiş (`EQUASIS_ROTATION`) kapalıdır. Equasis kullanım şartlarının buna izin
  verdiği sahip tarafından doğrulanmadan açmayın.

## Değişiklik nasıl yayına çıkar

1. `main` dalına push (büyük değişikliklerde ayrı dal + PR ile).
2. GitHub Actions (`.github/workflows/build.yml`) 4 imajı derler ve ghcr.io'ya `:latest` ve `:<sha>` olarak yükler.
3. `deploy` işi, repo secret'ı `HOSTINGER_API_TOKEN` tanımlıysa Hostinger API ile
   `POST /api/vps/v1/virtual-machines/2270769/docker/maritime/update` çağırır: VPS yeni imajları çeker,
   veriler (birimler) korunur.

Notlar:
- `update` çağrısı imajları yeniler; **compose dosyasındaki değişiklikleri** (yeni servis, port, ortam değişkeni)
  uygulamak için projenin Hostinger panelinden (Docker Manager) yeniden dağıtılması gerekir.
- Derleme başarısızsa VPS'e dokunulmaz. Actions sekmesinden logu kontrol edin.
- Veritabanı şeması (`server/db/02-schema.sql`) sadece veritabanı **ilk kez** oluşurken çalışır.
  Yeni tablo/sütun değişikliklerini mutlaka `server/lib/schema-migrate.ts` (`ensureSchema()`) içine de
  idempotent (`IF NOT EXISTS`) olarak ekleyin; mevcut veriyi silecek bir işlem yapmayın.

## Yerelde geliştirme

Gerekenler: Git, Node.js 22, Deno 2.1+. Repo: `git clone https://github.com/scknblgn/maritime-tracker`.

- Arayüz: `cd web && npm ci && npx tsc --noEmit && npm run build` (veya `npm run dev`).
- Sunucu kontrol ve testleri:
  `deno check --node-modules-dir=none server/main.ts`
  `deno test --node-modules-dir=none --allow-net=127.0.0.1 server/lib/`
- Uyumluluk: Docker imajı **Deno 2.1.4** kullanır; yeni TS sözdizimlerinden ve relative `.ts` dışı importlardan kaçının.
- PostgREST sayfalama notu: Büyük tablolarda (`vessels`, `email_outreach_log`, `vessel_visits`, `companies`)
  `.range()` yerine imleç sayfalaması (`.order("id", { ascending: true }).gt("id", lastId).limit(1000)`)
  kullanın; `.range()` 1.000'in tam katlarında HTTP 416 (`PGRST103`) verebilir.
- Uçtan uca test için yerelde PostgreSQL 16, PostgREST 12 ve Caddy çalıştırılabilir; ortam değişkenleri
  `deploy/docker-compose.yml` içindeki `functions` servisindekilerle aynıdır.

## Mevcut durum (2026-12-15)

- VPS'te tüm servisler çalışıyor, HTTPS aktif, otomatik yayın (`HOSTINGER_API_TOKEN`) aktif.
- Eski Supabase projesindeki 4 `pg_cron` işi (`collect-ais-every-minute`, `auto-enrich-vessels`,
  `auto-send-outreach-every-10-min`, `cleanup-cron-logs`) durduruldu.
- `/admin` üzerinde `AUTO_ENRICH_ENABLED`, `AUTO_SEND_ENABLED` ve `DAILY_REPORT_ENABLED` **açık**.
- Resend üzerinde `sbmship.com` alan adı doğrulandı (`SBMarine Istanbul <seckin@sbmship.com>`),
  Hostinger'dan `seckin@sbmship.com -> s.bilgin@sbmarine.tr` yönlendirmesi kuruldu ve
  Resend webhook `https://tracker.sbmship.com/functions/v1/resend-webhook` adresine bağlandı.
- Mail şablonu (`web/src/lib/outreachTemplate.ts`): tamamen Türkçe karaktersiz (ASCII) İngilizce,
  `Provisions` hariç kırmızı başlıklı 5 hizmet grubu, 4 görsel ve WhatsApp bağlantılı tasarım.
- EMSA THETIS-MRV (17.991 gemi), Firma Havuzu (`/companies`), Kalıcı Sefer Geçmişi ve Raporlar (`/reports`),
  WhatsApp rehberi (`/whatsapp`), 30+ gün eski ETA ayrımı ve çift kanallı mail temposu (07:00–20:00,
  15 dk yeni gemi + 2 saat arayla takip) canlıda.
- **Google Drive yedeği henüz bağlı değil:** Sunucu yedekleri yerelde alınıyor ama Drive için `/admin`
  sayfasında `RCLONE_GDRIVE_TOKEN` ve `BACKUP_ENCRYPTION_PASSWORD` birlikte girilmeli.

## Hangi ajan neye erişebilir

Kod tarafını her ajan yapabilir. Şu işler ek erişim ister (Hostinger hesabı, Supabase hesabı veya Resend paneli);
ajanın bu erişimi yoksa sahibe ne yapması gerektiğini adım adım yaz:
- VPS servis durumu ve logları (Hostinger paneli → VPS → Docker Manager → `maritime` projesi)
- Eski Supabase projesindeki veriler (`email_suppression`)
- Resend paneli ayarları

## Açık işler

1. Google Drive şifreli yedeğinin `/admin` sayfasından etkinleştirilmesi (`RCLONE_GDRIVE_TOKEN` + `BACKUP_ENCRYPTION_PASSWORD`).
2. Eski Supabase `email_suppression` (engel listesi) tablosundaki 1 kaydın elle yeni sisteme taşınması.
3. Eski maillerdeki abonelikten çıkma linkleri için eski Supabase `unsubscribe` fonksiyonunun bir süre daha korunması.
4. Arayüz ana paketi (~770 kB); isteğe bağlı kod bölme (`code splitting`) ile küçültülebilir.

## Eski sistem (referans)

- Supabase projesi: `cmqaagwanyibvqovlxfp` (organizasyon "Sbmarine Vessel Project", Sidney bölgesi).
- Lovable projesi: Maritime Tracker (eski arayüz).
Eski abonelikten çıkma linkleri ve 1 suppression kaydı taşınana kadar silinmemeli; zamanlı işler ise yeniden açılmamalı.
