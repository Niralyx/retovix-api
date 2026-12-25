#!/usr/bin/env bash
# Every database into its own encrypted file, so that one shop can be restored without the others.
. "$(dirname "$0")/common.sh"
: "${BACKUP_PUBLIC_KEY:?}"
folder="$(date +%Y-%m-%d_%H%M)"

save() {
  mongodump --quiet --config="$work/mongo.yml" --db="$1" --archive --gzip | age -r "$BACKUP_PUBLIC_KEY" | rclone rcat "$STORE/$folder/$1.age"
}

# The platform first: every shop that it knows is then in the list below.
save "$PLATFORM_DB"
ask 'db.tenants.find({}, { dbName: 1 }).forEach((t) => print(t.dbName))' > "$work/shops"
shops=0
while read -r name; do
  [ -n "$name" ] || continue
  save "$name" < /dev/null
  shops=$((shops + 1))
done < "$work/shops"

# A folder without this file is not complete.
echo "$shops shops" | rclone rcat "$STORE/$folder/COMPLETE"
rclone delete "$STORE" --min-age "${KEEP_DAYS:-30}d" --rmdirs
echo "Backup $folder is complete: platform and $shops shops"
if [ -n "${BACKUP_HEARTBEAT_URL:-}" ]; then curl -fsS -m 20 --retry 3 -o /dev/null "$BACKUP_HEARTBEAT_URL"; fi
