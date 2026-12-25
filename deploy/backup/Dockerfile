# mongodump and mongosh come with the image of the database.
FROM mongo:8.0
RUN apt-get update && apt-get install -y --no-install-recommends age ca-certificates curl rclone tzdata && rm -rf /var/lib/apt/lists/*
WORKDIR /backup
COPY *.sh ./
RUN chmod 755 *.sh
USER mongodb
ENV HOME=/tmp
ENTRYPOINT []
CMD ["bash", "nightly.sh"]
