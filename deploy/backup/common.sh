# Used by the other scripts.
set -euo pipefail
umask 077
STORE="store:${BACKUP_PATH:?}/daily"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# The address without the name of a database, so that it fits every one of them.
[[ "${PLATFORM_DB_URI:?}" =~ ^(mongodb(\+srv)?://[^/]+)/([^?]+)(\?.*)?$ ]] || { echo "PLATFORM_DB_URI must name the platform database" >&2; exit 1; }
PLATFORM_DB="${BASH_REMATCH[3]}"
# In a file, because everybody on the machine can read the arguments of a program.
printf 'uri: "%s/%s"\n' "${BASH_REMATCH[1]}" "${BASH_REMATCH[4]:-}" > "$work/mongo.yml"

ask() { mongosh --nodb --quiet --eval "const db = connect(process.env.PLATFORM_DB_URI); $1"; }
