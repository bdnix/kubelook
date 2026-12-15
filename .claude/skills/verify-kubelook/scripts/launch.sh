#!/usr/bin/env bash
# Builds the working tree into the skill's stack (stack/compose.yaml) under the compose project kubelook-verify and waits until the console
# is usable: PostgreSQL migrated, Vault configured with the kubernetes/demo mount and the userpass users, the kind
# cluster ready with the shop workloads, the sign-in stand-in primed with alice, and /readyz answering 200.
# First run: about 5-10 minutes (image builds, kind cluster). Later runs: about 1-2 minutes.
set -euo pipefail
. "$(dirname "$0")/lib.sh"

docker info >/dev/null 2>&1 || die "Docker is not running (on macOS: open -a OrbStack, or start Docker Desktop)"

for p in 8080 8200 8300; do
  owner="$(port_owner "$p")"
  case "$owner" in "" | "$PROJECT"-*) ;; *) die "port $p is published by $owner; ask the user before stopping it" ;; esac
  if [ -z "$owner" ] && lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; then die "port $p is taken by a host process: $(lsof -nP -iTCP:"$p" -sTCP:LISTEN | tail -1)"; fi
done

mkdir -p "$STATE"
# The kind cluster can predate this run. Remember whether this run created it, so cleanup deletes only that.
if ! docker inspect "$NODE" >/dev/null 2>&1 && [ ! -f "$STATE/created-cluster" ]; then touch "$STATE/created-cluster"; fi
touch "$STATE/started"

export VERIFY_COMMIT; VERIFY_COMMIT="$(current_commit)"
say "building and starting $PROJECT at $VERIFY_COMMIT"
compose up -d --build --wait --wait-timeout 900
echo "$VERIFY_COMMIT" > "$STATE/commit"

say "waiting for /readyz"
for _ in $(seq 1 120); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' "$URL/readyz")" = 200 ] && break
  sleep 1
done
[ "$(curl -s -o /dev/null -w '%{http_code}' "$URL/readyz")" = 200 ] || die "/readyz never answered 200; see: compose logs kubelook"

"$(dirname "$0")/doctor.sh"
say "READY at http://localhost:8080"
