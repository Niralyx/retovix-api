#!/usr/bin/env bash
# Puts a version live, and goes back to the one before when it does not become healthy.
#   bash deploy.sh <commit>      the tag that GitHub Actions gave the images
set -euo pipefail
cd "$(dirname "$0")"
new="${1:?Which version? bash deploy.sh <commit>}"
old="$(sed -n 's/^VERSION=//p' .env)"

use() { sed -i "s/^VERSION=.*/VERSION=$1/" .env; }
start() { docker compose up -d --wait --wait-timeout "${WAIT:-120}"; }
go() {
  use "$new" &&
    # SKIP_PULL=1: the images are here already.
    { [ -n "${SKIP_PULL:-}" ] || docker compose pull --quiet; } &&
    # New collections and indexes. It never drops anything, so the version before keeps working.
    docker compose run --rm --no-deps -T api node dist/sync-indexes.js &&
    start
}

if go; then
  echo "$new is live."
elif [ -z "$old" ]; then
  echo "$new does not work, and there is no version before it. See: docker compose logs api worker" >&2
  exit 1
else
  echo "$new does not work. Going back to $old." >&2
  use "$old"
  start
  exit 1
fi
