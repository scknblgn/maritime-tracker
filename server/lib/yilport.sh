#!/bin/sh
# The calendar closes Deno's TLS connection. Only allow the public Gebze calendar.
set -eu
url='https://www.yilport.corexportsandterminals.com/tr/online-services/TRGEB/vessel-calendar'
case "${1:-}" in
  1) ;;
  [2-9]|1[0-9]|20) url="$url/expected?page=$1" ;;
  *) exit 2 ;;
esac
exec /usr/bin/curl -q --proto '=https' --fail --silent --show-error --max-time 20 --max-filesize 2000000 "$url"
