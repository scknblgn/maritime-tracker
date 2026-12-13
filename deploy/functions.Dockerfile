FROM denoland/deno:alpine-2.1.4
WORKDIR /app
COPY server/ ./
RUN rm -f shared/outreachTemplate.ts
COPY web/src/lib/outreachTemplate.ts shared/outreachTemplate.ts
# Bağımlılıkları imaj içinde önceden indir
RUN deno cache main.ts functions/*/index.ts && chown -R deno:deno /deno-dir
USER deno
EXPOSE 8000
CMD ["deno", "run", "--allow-net", "--allow-env", "--allow-read=/app,/secrets", "main.ts"]
