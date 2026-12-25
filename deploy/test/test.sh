#!/usr/bin/env bash
# Tries the whole server on this machine: HTTPS, API, worker, deploy, going back, backup, restore.
# Needs Docker. Removes everything it made.
set -euo pipefail
cd "$(dirname "$0")/.."
work="$(mktemp -d)"
cp -r . "$work/deploy"
[ -n "${SKIP_BUILD:-}" ] || { docker build -q -t ghcr.io/niralyx/retovix-api:test .. ; docker build -q -t ghcr.io/niralyx/retovix-backup:test backup; }
cd "$work/deploy"
export COMPOSE_FILE="compose.yml:test/compose.yml" COMPOSE_PATH_SEPARATOR=: SKIP_PULL=1 MSYS_NO_PATHCONV=1
trap 'code=$?; [ $code = 0 ] || { echo "FAILED in: $now"; docker compose logs --tail 8 api worker backup caddy; }; docker compose down -v --remove-orphans > /dev/null 2>&1; rm -rf "$work"; exit $code' EXIT
step() { now="$*"; echo "== $now"; }
# Counted, not `grep -q`: that ends early, which stops `docker compose logs` with an error.
called() { docker compose logs outside | grep -c "called $1" || true; }
mongo() { docker compose exec -T mongo mongosh --quiet live --eval "$1"; }

key="$(docker run --rm ghcr.io/niralyx/retovix-backup:test age-keygen 2> /dev/null)"
secret() { openssl rand -base64 32; }
printf 'VERSION=\nAPI_HOST=localhost\n' > .env
cat > api.env <<S
PLATFORM_DB_URI=mongodb://mongo:27017/live?replicaSet=rs0
WEB_ORIGIN=https://app.example.com
ADMIN_ORIGIN=https://admin.example.com
SITE_ORIGIN=https://example.com
JWT_USER_KEY=$(secret)
JWT_ADMIN_KEY=$(secret)
TOKEN_PEPPER=$(secret)
DATA_ENCRYPTION_KEY=$(secret)
PLATFORM_SMTP_HOST=outside
PLATFORM_SMTP_USER=nobody
PLATFORM_SMTP_PASS=pa\$\$word
PLATFORM_SMTP_FROM=test@example.com
ALERT_EMAIL=team@example.com
HEARTBEAT_URL=http://outside/worker
S
cat > backup.env <<S
PLATFORM_DB_URI=mongodb://mongo:27017/live?replicaSet=rs0
BACKUP_PUBLIC_KEY=$(sed -n 's/^# public key: //p' <<< "$key")
BACKUP_PATH=/store/live
BACKUP_HEARTBEAT_URL=http://outside/backup
TZ=Asia/Kolkata
RCLONE_CONFIG_STORE_TYPE=local
S

step "deploy the first version"
VERSION=test docker compose up -d --wait mongo outside
bash deploy.sh test
# Git Bash on Windows must translate /dev/null here.
call() { env -u MSYS_NO_PATHCONV curl -ksS --retry 5 --retry-all-errors -o /dev/null -w '%{http_code}' "https://localhost:18443$1"; }
[ "$(call /health/ready)" = 200 ]
[ "$(call /v1/organization/plans)" = 200 ]
[ "$(call /docs)" = 404 ]
[ "$(mongo 'print(db.releases.countDocuments())')" = 10 ]
docker compose exec -T api sh -c '[ "$PLATFORM_SMTP_PASS" = "pa\$\$word" ] && [ "$(id -u)" != 0 ]'

step "a version that does not start is taken back"
printf 'FROM ghcr.io/niralyx/retovix-api:test\nCMD ["node", "-e", "process.exit(1)"]\n' | docker build -q -t ghcr.io/niralyx/retovix-api:broken - > /dev/null
docker tag ghcr.io/niralyx/retovix-backup:test ghcr.io/niralyx/retovix-backup:broken
if WAIT=40 bash deploy.sh broken; then echo "a broken version went live"; exit 1; fi
grep -qx VERSION=test .env
[ "$(call /health/ready)" = 200 ]

step "the worker reports that it is well"
[ "$(called /worker)" -gt 0 ]

step "backup and restore"
mongo 'db.tenants.insertMany([{ _id: "a", slug: "a", orgNumber: "1", ownerUserId: "u", requestKey: "1", dbName: "t_a" }, { _id: "b", slug: "b", orgNumber: "2", ownerUserId: "u", requestKey: "2", dbName: "t_b" }]);
  db.getSiblingDB("t_a").sales.createIndex({ number: 1 }, { unique: true });
  for (let i = 0; i < 500; i++) db.getSiblingDB("t_a").sales.insertOne({ number: i, total: i * 100 })' > /dev/null
docker compose exec -T backup ./backup.sh
[ "$(called /backup)" = 1 ]
folder="$(docker compose exec -T backup ls /store/live/daily | tr -d '\r')"
docker compose exec -T backup sh -c "head -c 21 /store/live/daily/$folder/t_a.age" | grep -q '^age-encryption.org/v1'
restore() { docker compose run --rm -T backup ./restore.sh "$@"; }
restore "$folder" t_a t_a_restored <<< "$key" | grep -x 'sales 500'
[ "$(mongo 'print(db.getSiblingDB("t_a_restored").sales.getIndexes().length)')" = 2 ]
if restore "$folder" t_a t_a_restored <<< "$key" 2> /dev/null; then echo "it wrote over a database"; exit 1; fi
if restore "$folder" t_a t_other <<< "$(docker compose exec -T backup age-keygen 2> /dev/null)" 2> /dev/null; then echo "a wrong key opened the backup"; exit 1; fi

step "a backup that fails says nothing to the outside"
if docker compose exec -T -e BACKUP_PUBLIC_KEY=wrong backup ./backup.sh 2> /dev/null; then echo "a failed backup looked complete"; exit 1; fi
[ "$(called /backup)" = 1 ]
echo "All well."
