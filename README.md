# Maritime Tracker (SB Marine)

Dünya genelinden gelen AIS sefer bildirimlerinde Türkiye varışlı gemileri takip eder, firma ve e-posta bilgilerini
toplar ve tanıtım maillerini gönderir. Lovable + Supabase'den Hostinger VPS'e taşındı.

Adres: https://tracker.sbmship.com (parola ile korunur)

## Yapı

| Klasör | İçerik |
|---|---|
| `web/` | Arayüz (React + Vite). Supabase istemcisi aynı kalır, API aynı alan adındadır. |
| `server/main.ts` | Fonksiyon sunucusu: eski Edge Functions, zamanlanmış işler, 7/24 AIS toplayıcı, giriş ve Ayarlar sayfası |
| `server/functions/` | Supabase'den alınan fonksiyonlar (küçük uyarlamalarla) |
| `server/supabase-original/` | Fonksiyonların Supabase'deki orijinal hali (karşılaştırma için) |
| `server/db/` | Veritabanı şeması |
| `deploy/` | Dockerfile'lar, Caddy ayarı, `docker-compose.yml` |

## Servisler (VPS)

- **db**: PostgreSQL 16
- **postgrest**: veritabanı API'si (`/rest/v1`)
- **functions**: Deno fonksiyon sunucusu (`/functions/v1`, `/auth`, `/admin`)
- **web**: Caddy (HTTPS, giriş koruması, arayüz dosyaları)
- **backup**: her gece 03:30 veritabanı yedeği (sunucuda 7 gün, Google Drive'da şifreli 30 gün)
- **secrets-init**: ilk açılışta sunucu içi parolaları üretir

## Ayarlar

API anahtarları (Equasis, Resend, Google Drive) ve otomatik işler
sitedeki **Ayarlar** sayfasından girilir. Değerler sadece sunucudaki veritabanında durur.

İlk açılışta giriş parolası yoktur: sunucu loglarındaki 6 haneli kurulum koduyla parola belirlenir.

## Güncelleme

`main` dalına gönderilen her değişiklik GitHub Actions ile imajlara dönüştürülür.
`HOSTINGER_API_TOKEN` secret'ı tanımlıysa VPS otomatik güncellenir. Ayrıntılar: `AGENTS.md`.

## Türkiye varış filtresi

AISStream dünya genelinden yalnızca ShipStaticData gönderir. Sunucu ve arayüz aynı liman eşleştiricisini kullanır (`web/src/lib/turkishPorts.ts`, sunucuda `shared/turkishPorts.ts`). Kaynak [UN/LOCODE](https://github.com/datasets/un-locode/blob/main/data/code-list.csv) Türkiye liman kodları ve yaygın AIS yazımlarıdır. Varış beyanı liman girişi garantisi vermez. Bildirim gelmeyen gemiler görünmez. “Son sinyal” son sefer bildiriminin zamanıdır.

`/status` sayfasındaki `ais.turkeyReports` eşleşen mesajları, `ais.outsidePreviousRegion` ise bunların eski bölge dışında konum bildirenlerini sayar. Bunlar servis başlangıcından itibaren sayılan mesajlardır. Test için `deno test server/lib/ais-collector_test.ts` çalıştırın.
