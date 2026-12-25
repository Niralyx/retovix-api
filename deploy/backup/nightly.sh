#!/usr/bin/env bash
# Runs backup.sh once a day at BACKUP_AT. Tries three times; after that the missing heartbeat raises the alarm.
set -uo pipefail
cd "$(dirname "$0")"
while true; do
  next="$(date -d "today ${BACKUP_AT:-02:30}" +%s)"
  [ "$next" -gt "$(date +%s)" ] || next="$(date -d "tomorrow ${BACKUP_AT:-02:30}" +%s)"
  echo "Next backup: $(date -d "@$next")"
  sleep $((next - $(date +%s)))
  for attempt in 1 2 3; do
    ./backup.sh && break
    echo "Backup failed, attempt $attempt" >&2
    sleep 600
  done
done
