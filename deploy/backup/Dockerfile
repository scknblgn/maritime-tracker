FROM alpine:3.20
RUN apk add --no-cache postgresql16-client rclone curl tzdata bash
ENV TZ=Europe/Istanbul
COPY backup.sh /usr/local/bin/backup.sh
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/*.sh
CMD ["/usr/local/bin/entrypoint.sh"]
