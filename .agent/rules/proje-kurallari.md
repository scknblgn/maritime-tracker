---
trigger: always_on
---

# Maritime Tracker — çalışma kuralları

Bu projede çalışmaya başlamadan önce repo kökündeki **AGENTS.md** dosyasını baştan sona oku.
Mimari, yayın akışı, mevcut durum ve açık işler orada yazılı.

Kısa özet (AGENTS.md her zaman önceliklidir):

- Proje sahibiyle **Türkçe** ve sade konuş; teknik konularda yeni başlayan biri.
- **Repo herkese açık (public).** Hiçbir şifre, API anahtarı, token, `.env` dosyası ya da müşteri verisi
  repoya girmez. Anahtarlar sitenin Ayarlar sayfasından (`/admin`) girilir; kullanıcıdan sohbete yapıştırmasını isteme.
- `main` dalına giden her commit GitHub Actions ile derlenir ve **canlı VPS otomatik güncellenir**
  (https://tracker.sbmship.com). Bu yüzden `main`'e sadece derlenen ve test edilen kod gönder; büyük
  değişikliklerde ayrı dal + Pull Request aç ve sahibin onayını bekle.
- Push'tan önce: `cd web && npm ci && npx tsc --noEmit && npm run build`, `deno check --node-modules-dir=none server/main.ts` ve `deno test --node-modules-dir=none --allow-net=127.0.0.1 server/lib/`.
- Veritabanını silen/sıfırlayan, Docker birimlerini (volume) kaldıran ya da eski Supabase projesini değiştiren
  bir işlemi sahibin açık onayı olmadan yapma.
- Equasis iki hesap rotasyonunu (`EQUASIS_ROTATION`) açma. Eski Supabase zamanlı işleri kapatıldığı için VPS otomasyonu açıktır; ancak eski Supabase projesinde zamanlı işleri yeniden açmayın (çift mail riski).
