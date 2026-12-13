#!/bin/bash
# Her gece 03:30 (İstanbul) yedek alır. Başlangıçta bir kez de dener.
set -u
echo "[backup] servis başladı"
sleep 60
/usr/local/bin/backup.sh || true
while true; do
  now=$(date +%s)
  next=$(date -d "$(date +%Y-%m-%d) 03:30" +%s 2>/dev/null || echo $((now + 86400)))
  [ "$next" -le "$now" ] && next=$((next + 86400))
  sleep $((next - now))
  /usr/local/bin/backup.sh || true
done
