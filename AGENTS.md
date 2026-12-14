# AGENTS.md — Maritime Tracker

Bu dosya, bu repoda çalışan yapay zekâ ajanları (Codex, Claude Code vb.) ve geliştiriciler içindir.
Önce bunu okuyun. Proje sahibi teknik konularda yeni başlayan biri; ona Türkçe ve sade anlatın.

## Ne yapar

SB Marine için gemi takip ve tanıtım maili aracı:
- Dünya genelindeki Türkiye varışlı gemileri AISStream üzerinden 7/24 dinler (`server/lib/ais-collector.ts`).
- Gemilerin sahip/işletmeci firmalarını Equasis ile bulur (`server/functions/enrich-vessel`, `auto-enrich`).
- Bu firmalara Resend ile tanıtım maili gönderir; abonelikten çıkma ve engel listesi vardır.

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
  zamanlanmış işleri yürütür, `/auth/*` (giriş) ve `/admin` (Ayarlar) sayfalarını sunar.
- `server/functions/`: Supabase'den alınan fonksiyonlar, küçük uyarlamalarla. Orijinalleri `server/supabase-original/`.
- `web/`: React + Vite arayüzü. Supabase JS istemcisi kullanılmaya devam eder ama aynı alan adındaki PostgREST'e bağlanır.
- `web/src/lib/outreachTemplate.ts` hem arayüzde hem sunucuda kullanılır (`server/shared/` sembolik bağ).

## Gizli bilgiler — KURALLAR

**Bu repo herkese açıktır (public).** Repoya hiçbir zaman şifre, API anahtarı, token, müşteri verisi
ya da `.env` dosyası koymayın.

- Sunucu içi parolalar VPS'te otomatik üretilir (`secrets` birimi), repoda yoktur.
- API anahtarları (Equasis, Resend, Google Drive token, yedek şifreleme parolası)
  sitenin **Ayarlar** (`/admin`) sayfasından girilir ve veritabanındaki `app_settings` tablosunda durur.
  Bu sayfa değerleri asla geri göstermez.
- Kullanıcıdan anahtarları sohbete yapıştırmasını istemeyin; Ayarlar sayfasına girmesini söyleyin.
- Equasis iki hesap arasında geçiş (`EQUASIS_ROTATION`) kapalıdır. Equasis kullanım şartlarının buna izin
  verdiği sahip tarafından doğrulanmadan açmayın.

## Değişiklik nasıl yayına çıkar

1. `main` dalına push.
2. GitHub Actions (`.github/workflows/build.yml`) 4 imajı derler ve ghcr.io'ya `:latest` ve `:<sha>` olarak yükler.
3. `deploy` işi, repo secret'ı `HOSTINGER_API_TOKEN` tanımlıysa Hostinger API ile
   `POST /api/vps/v1/virtual-machines/2270769/docker/maritime/update` çağırır: VPS yeni imajları çeker,
   veriler (birimler) korunur.

Notlar:
- `update` çağrısı imajları yeniler; **compose dosyasındaki değişiklikleri** (yeni servis, port, ortam değişkeni)
  uygulamak için projenin Hostinger panelinden (Docker Manager) yeniden dağıtılması gerekir.
- Derleme başarısızsa VPS'e dokunulmaz. Actions sekmesinden logu kontrol edin.
- Veritabanı şeması (`server/db/02-schema.sql`) sadece veritabanı **ilk kez** oluşurken çalışır.
  Şema değişikliği için ayrı, geriye uyumlu bir migration yolu ekleyin (ör. `server/main.ts` açılışında
  `CREATE TABLE IF NOT EXISTS` / `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` çalıştıran bir adım);
  mevcut veriyi silecek bir işlem yapmayın.

## Yerelde geliştirme

Gerekenler: Git, Node.js 22, Deno 2.1. Repo: `git clone https://github.com/scknblgn/maritime-tracker`.

- Arayüz: `cd web && npm ci && npm run build` (veya `npm run dev`). TypeScript kontrolü: `npx tsc --noEmit`.
- Sunucu: Deno 2.1 ile `deno check server/main.ts`.
- Uçtan uca test için yerelde PostgreSQL 16, PostgREST 12 ve Caddy çalıştırılabilir; ortam değişkenleri
  `deploy/docker-compose.yml` içindeki `functions` servisindekilerle aynıdır.

## Mevcut durum (2026-12-14)

- VPS'te tüm servisler çalışıyor, HTTPS aktif, sahip giriş parolasını belirledi.
- Supabase'den taşınan veri: 403 gemi, 2.491 mail kaydı.
- **Google Drive yedeği henüz çalışmıyor.** Sunucu yedekleri yerelde alınıyor ama `backup` logu
  "Google Drive ayarlanmamış" diyor. Ayarlar sayfasında iki alan birlikte dolu olmalı:
  `RCLONE_GDRIVE_TOKEN` (`rclone authorize "drive"` çıktısı, `{"access_token":...}`) ve
  `BACKUP_ENCRYPTION_PASSWORD`.
- Otomatik yayın (`HOSTINGER_API_TOKEN` secret'ı) kuruldu ve test edildi: push → derleme → VPS güncellemesi
  çalışıyor, veriler korunuyor.
- `AUTO_ENRICH_ENABLED` ve `AUTO_SEND_ENABLED` VPS'te **kapalı**: eski Supabase işleri hâlâ çalışıyor,
  aynı firmaya iki kez mail gitmesin diye.

## Hangi ajan neye erişebilir

Kod tarafını her ajan yapabilir. Şu işler ek erişim ister (Hostinger hesabı, Supabase hesabı veya Resend paneli);
ajanın bu erişimi yoksa sahibe ne yapması gerektiğini adım adım yaz:
- VPS servis durumu ve logları (Hostinger paneli → VPS → Docker Manager → `maritime` projesi)
- Eski Supabase projesindeki işler ve veriler
- Resend webhook ayarı

## Açık işler

1. `email_suppression` (engel listesi) tablosundaki 1 kayıt eski Supabase'den taşınmadı (anon rolü okuyamıyor).
   Elle taşınmalı.
2. Eski abonelikten çıkma linkleri Supabase fonksiyon adresine ve Supabase'deki `UNSUBSCRIBE_SECRET`'a bağlı.
   Supabase'deki `unsubscribe` fonksiyonu kapatılmamalı ya da VPS'e yönlendiren bir vekile çevrilmeli.
3. Resend webhook adresi `https://tracker.sbmship.com/functions/v1/resend-webhook` olarak güncellenmeli.
4. Yeni sistem doğrulandıktan sonra, **sahibin onayıyla**: eski Supabase projesindeki pg_cron işleri durdurulur
   (`auto-enrich`, `collect-ais-every-minute`, `auto-send-outreach`, `cleanup-cron-logs`), ardından Ayarlar
   sayfasında otomatik zenginleştirme ve otomatik gönderim açılır.
5. Arayüz paketi ~690 kB; kod bölme (code splitting) ile küçültülebilir.

## Eski sistem (referans)

- Supabase projesi: `cmqaagwanyibvqovlxfp` (organizasyon "Sbmarine Vessel Project", Sidney bölgesi).
- Lovable projesi: Maritime Tracker (eski arayüz).
Taşıma tamamlanıp sahip onaylayana kadar bunlar silinmemeli.
