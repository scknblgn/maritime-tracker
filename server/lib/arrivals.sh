#!/bin/sh
# Bounded fallback for the public arrival tables only.
set -eu
case "${1:-}" in
  trabzon) host=b2b.trabzonport.com.tr ;;
  mardas) host=online.mardas.com.tr ;;
  *) exit 2 ;;
esac
exec /usr/bin/curl -q --proto '=https' --fail --silent --show-error \
  --max-time 45 --max-filesize 2000000 \
  "https://$host/GullsEyeWeb/View/WebPortal/VesselList.aspx"
