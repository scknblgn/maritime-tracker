#!/bin/bash
# Veritabanı yedeği: pg_dump -> /backups (7 gün) -> şifreli Google Drive kopyası (30 gün).
set -euo pipefail

export PGPASSWORD="$(cat "${PGPASSFILE_RAW:-/secrets/postgres_password}")"

# Ayarlar sayfasında girilen değerleri veritabanından oku
setting() { psql -d maritime -Atq -c "select value from app_settings where key='$1'" 2>/dev/null || true; }
RESEND_API_KEY="$(setting RESEND_API_KEY)"
ALERT_EMAIL="$(setting ALERT_EMAIL)"
RCLONE_GDRIVE_TOKEN="$(setting RCLONE_GDRIVE_TOKEN)"
BACKUP_ENCRYPTION_PASSWORD="$(setting BACKUP_ENCRYPTION_PASSWORD)"

STAMP=$(date +%Y-%m-%d_%H%M)
FILE="/backups/maritime_${STAMP}.dump"
LOCAL_KEEP_DAYS=7
REMOTE_KEEP_DAYS=30

alert() {
  echo "[backup] HATA: $1" >&2
  if [ -n "${RESEND_API_KEY:-}" ] && [ -n "${ALERT_EMAIL:-}" ]; then
    curl -s -X POST https://api.resend.com/emails \
      -H "Authorization: Bearer ${RESEND_API_KEY}" -H "Content-Type: application/json" \
      -d "{\"from\":\"VPS Alarm <alarm@sbmship.com>\",\"to\":[\"${ALERT_EMAIL}\"],\"subject\":\"[VPS] Yedekleme hatası\",\"text\":\"$1\"}" >/dev/null || true
  fi
}

trap 'alert "Yedekleme ${STAMP} başarısız oldu. Sunucu loglarına bakın."' ERR

pg_dump -Fc -d maritime -f "$FILE"
SIZE=$(du -h "$FILE" | cut -f1)
echo "[backup] yerel yedek tamam: $FILE ($SIZE)"
find /backups -name 'maritime_*.dump' -mtime +${LOCAL_KEEP_DAYS} -delete

if [ -z "${RCLONE_GDRIVE_TOKEN:-}" ] || [ -z "${BACKUP_ENCRYPTION_PASSWORD:-}" ]; then
  echo "[backup] Google Drive ayarlanmamış (Ayarlar sayfası), sadece sunucuda yerel yedek alındı"
  exit 0
fi

export RCLONE_CONFIG_GDRIVE_TYPE=drive
export RCLONE_CONFIG_GDRIVE_SCOPE=drive.file
export RCLONE_CONFIG_GDRIVE_TOKEN="${RCLONE_GDRIVE_TOKEN}"
export RCLONE_CONFIG_GCRYPT_TYPE=crypt
export RCLONE_CONFIG_GCRYPT_REMOTE="gdrive:VPS-Yedekler/maritime"
export RCLONE_CONFIG_GCRYPT_PASSWORD=$(rclone obscure "${BACKUP_ENCRYPTION_PASSWORD}")

rclone copy "$FILE" gcrypt: --quiet
rclone delete gcrypt: --min-age ${REMOTE_KEEP_DAYS}d --quiet || true
echo "[backup] Google Drive'a şifreli kopya gönderildi"
date -Iseconds > /backups/last_success
