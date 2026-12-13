# Arayüzü derler ve Caddy ile birlikte paketler
FROM node:22-alpine AS build
WORKDIR /app
COPY web/package.json web/package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund
COPY web/ ./
# Anahtar gizli değildir: Caddy bu başlığı siler, veritabanına "web_anon" rolüyle gidilir
ENV VITE_SUPABASE_PUBLISHABLE_KEY=public
RUN npm run build
# Mail şablonundaki katalog görseli (eski Lovable sitesinden bir kez alınır)
RUN mkdir -p dist/email-assets && \
    wget -q -O dist/email-assets/sbmarine-catalog.png https://sbmarine.lovable.app/email-assets/sbmarine-catalog.png \
    || echo "UYARI: katalog görseli indirilemedi"

FROM caddy:2-alpine
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv/web
