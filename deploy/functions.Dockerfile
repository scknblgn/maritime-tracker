FROM denoland/deno:alpine-2.1.4
RUN apk add --no-cache curl
WORKDIR /app
COPY server/ ./
RUN rm -f shared/outreachTemplate.ts shared/turkishPorts.ts shared/eta.ts shared/whatsapp.ts
COPY web/src/lib/outreachTemplate.ts web/src/lib/turkishPorts.ts web/src/lib/eta.ts web/src/lib/whatsapp.ts shared/
# Bağımlılıkları imaj içinde önceden indir
RUN deno cache main.ts functions/*/index.ts && chown -R deno:deno /deno-dir
USER deno
EXPOSE 8000
CMD ["deno", "run", "--allow-net", "--allow-run=/app/lib/yilport.sh,/app/lib/arrivals.sh", "--allow-env", "--allow-read=/app,/secrets", "main.ts"]
