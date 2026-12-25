#!/usr/bin/env bash
# Restores one database under a NEW name. It never overwrites one.
#   docker compose run --rm -T backup ./restore.sh                                   lists the backups
#   docker compose run --rm -T backup ./restore.sh <folder> <database> <new name> < private-key.txt
. "$(dirname "$0")/common.sh"
if [ $# -ne 3 ]; then
  rclone lsf -R --files-only "$STORE"
  exit
fi
cat > "$work/key"
export TARGET="$3"
[ "$(ask 'print(db.getSiblingDB(process.env.TARGET).getCollectionNames().length)')" = 0 ] || { echo "$3 exists already. Choose a new name." >&2; exit 1; }
rclone cat "$STORE/$1/COMPLETE" > /dev/null || { echo "Backup $1 does not exist or is not complete." >&2; exit 1; }
rclone cat "$STORE/$1/$2.age" | age -d -i "$work/key" | mongorestore --quiet --config="$work/mongo.yml" --archive --gzip --nsFrom="$2.*" --nsTo="$3.*"
ask 'const d = db.getSiblingDB(process.env.TARGET); d.getCollectionNames().sort().forEach((n) => print(n, d[n].countDocuments()))'
echo "Restored $2 of $1 as $3"
