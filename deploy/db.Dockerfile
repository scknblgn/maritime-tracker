FROM postgres:16-alpine
COPY server/db/ /docker-entrypoint-initdb.d/
