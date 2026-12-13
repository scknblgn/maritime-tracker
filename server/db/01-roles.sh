#!/bin/bash
# İlk kurulumda (boş veritabanı) bir kez çalışır.
# PostgREST'in bağlandığı "authenticator" kullanıcısı ve iki rol:
#   web_anon     -> sitenin arayüzü (sadece okuma)
#   service_role -> sunucudaki fonksiyonlar (okuma/yazma)
set -euo pipefail
AUTH_PW="${AUTHENTICATOR_PASSWORD:-$(cat /secrets/authenticator_password)}"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -v auth_pw="$AUTH_PW" <<'SQL'
CREATE ROLE web_anon NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE ROLE authenticator LOGIN NOINHERIT PASSWORD :'auth_pw';
GRANT web_anon TO authenticator;
GRANT service_role TO authenticator;
SQL
