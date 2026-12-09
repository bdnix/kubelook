#!/usr/bin/env bash
# Kubelook in the integration environment: the image under test (kubelook:dev) runs as containers on the kind network,
# next to Vault, the identity stand-in and, with IT_DATABASE=postgres, PostgreSQL. Replica 1 answers on
# http://localhost:18080 (the public URL) and :18081; on PostgreSQL a second replica answers on :18082.
# IT_DATABASE (hack/it-lib.sh) chooses: sqlite (default) is one replica on SQLite; postgres is two replicas on PostgreSQL.
#
#   it-kubelook.sh install          (re)create the replicas (on PostgreSQL: migrate and apply the roles first) and wait for them
#   it-kubelook.sh expose           start every stopped replica and wait until all answer
#   it-kubelook.sh kill <1|2>       kill that replica at once, without a graceful shutdown
#   it-kubelook.sh stop <1|2>       stop that replica with a graceful shutdown
#   it-kubelook.sh rekey [key]      recreate the replicas with another encryption key (default: the one of .it/app.env)
#   it-kubelook.sh uninstall        remove the replicas
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; export PATH="$ROOT/bin:$PATH"
source "$ROOT/hack/it-lib.sh"
DATABASE="$(it_database)"
if [ "$DATABASE" = postgres ]; then REPLICAS=2; else REPLICAS=1; fi
mkdir -p "$ROOT/.it"

[ -f "$ROOT/.it/app.env" ] || { echo "KUBELOOK_ENCRYPTION_KEY=$(head -c 32 /dev/urandom | base64)" > "$ROOT/.it/app.env"; chmod 600 "$ROOT/.it/app.env"; }
# shellcheck disable=SC1091
source "$ROOT/.it/app.env"

# step <text>: a timestamped line, so a slow step shows in the output the tests log.
step() { echo "$(date -u +%T) $*"; }

# run_replica <n> <key>: a fresh container of replica n.
run_replica() {
  local n="$1" key="$2"
  local args=(-p "127.0.0.1:1808$n:8080")
  if [ "$n" = 1 ]; then args+=(-p "127.0.0.1:18080:8080"); fi
  if [ "$DATABASE" = postgres ]; then
    args+=(-e "KUBELOOK_DATABASE_URL=postgres://kubelook_app:app@kubelook-it-postgres:5432/kubelook")
  else
    args+=(--tmpfs /data:mode=1777)
  fi
  remove_container "kubelook-it-$n"
  docker run -d --name "kubelook-it-$n" --network kind --read-only --tmpfs /tmp "${args[@]}" \
    -v "$ROOT/test/integration/config/$DATABASE.yaml:/etc/kubelook/config.yaml:ro" \
    -e "KUBELOOK_ENCRYPTION_KEY=$key" -e KUBELOOK_GOOGLE_CLIENT_SECRET=it-secret -e KUBELOOK_GITHUB_CLIENT_SECRET=it-secret \
    kubelook:dev serve >/dev/null
}

expose() {
  local n
  for n in $(seq 1 "$REPLICAS"); do
    container_running "kubelook-it-$n" || docker start "kubelook-it-$n" >/dev/null
  done
  for n in $(seq 0 "$REPLICAS"); do wait_http "http://127.0.0.1:1808$n/readyz" 90; done
  step "$REPLICAS replica(s) answer"
}

# image: kubelook:dev from KUBELOOK_IMAGE_ARCHIVE (CI passes the archive its build job made), or built when missing.
image() {
  if [ -n "${KUBELOOK_IMAGE_ARCHIVE:-}" ]; then
    docker tag "$(docker load -q -i "$KUBELOOK_IMAGE_ARCHIVE" | sed -n 's/^Loaded image: //p')" kubelook:dev
  elif ! docker image inspect kubelook:dev >/dev/null 2>&1; then
    make -C "$ROOT" image
  fi
}

install() {
  local key="${1:-$KUBELOOK_ENCRYPTION_KEY}" n
  image
  if [ "$DATABASE" = postgres ]; then
    step "migrate, then the roles"
    "$ROOT/hack/it-pg.sh" oneoff migrate "KUBELOOK_MIGRATE_DATABASE_URL=postgres://postgres:postgres@kubelook-it-postgres:5432/kubelook" >/dev/null
    "$ROOT/hack/it-pg.sh" roles 1
  fi
  for n in $(seq 1 "$REPLICAS"); do run_replica "$n" "$key"; done
  expose
}

case "${1:-}" in
  install) install ;;
  expose) expose ;;
  kill) docker kill "kubelook-it-${2:?replica 1 or 2}" >/dev/null ;;
  stop) docker stop "kubelook-it-${2:?replica 1 or 2}" >/dev/null ;;
  rekey) step "rekey: the replicas restart with another key"; install "${2:-}" ;;
  uninstall) for n in 1 2; do remove_container "kubelook-it-$n"; done ;;
  *) echo "usage: it-kubelook.sh install|expose|kill <n>|stop <n>|rekey [key]|uninstall" >&2; exit 2 ;;
esac
