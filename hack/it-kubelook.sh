#!/usr/bin/env bash
# Kubelook in the integration environment: the image under test (kubelook:dev) runs as two replicas on the kind network,
# sharing one database (the container kubelook-it-db) and one encryption key, next to Vault and the identity stand-in.
# They trust the CA of the integration environment's OCI registry (hack/it-registry.sh).
# Replica 1 answers on http://localhost:18080 (the public URL) and :18081, replica 2 on :18082.
#
#   it-kubelook.sh install          migrate the database, then (re)create both replicas and wait for them
#   it-kubelook.sh expose           start every stopped replica and wait until both answer
#   it-kubelook.sh kill <1|2>       kill that replica at once, without a graceful shutdown
#   it-kubelook.sh stop <1|2>       stop that replica with a graceful shutdown
#   it-kubelook.sh rekey [key]      recreate the replicas with another encryption key (default: the one of .it/app.env)
#   it-kubelook.sh uninstall        remove the replicas
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; export PATH="$ROOT/bin:$PATH"
source "$ROOT/hack/it-lib.sh"
mkdir -p "$ROOT/.it"

[ -f "$ROOT/.it/app.env" ] || { echo "KUBELOOK_ENCRYPTION_KEY=$(head -c 32 /dev/urandom | base64)" > "$ROOT/.it/app.env"; chmod 600 "$ROOT/.it/app.env"; }
# shellcheck disable=SC1091
source "$ROOT/.it/app.env"
DATABASE_URL="postgres://postgres:postgres@kubelook-it-db:5432/kubelook"

# step <text>: a timestamped line, so a slow step shows in the output the tests log.
step() { echo "$(date -u +%T) $*"; }

# kubelook <key> <docker run options...> -- <command>: a Kubelook container with the environment's configuration.
kubelook() {
  local key="$1"; shift
  local opts=()
  while [ "$1" != -- ]; do opts+=("$1"); shift; done
  shift
  docker run --network kind --read-only --tmpfs /tmp "${opts[@]}" \
    -v "$ROOT/test/integration/config/config.yaml:/etc/kubelook/config.yaml:ro" \
    -v "$ROOT/.it/ca:/etc/kubelook/ca:ro" -e SSL_CERT_DIR=/etc/kubelook/ca \
    -e "KUBELOOK_ENCRYPTION_KEY=$key" -e "KUBELOOK_DATABASE_URL=$DATABASE_URL" \
    -e KUBELOOK_GOOGLE_CLIENT_SECRET=it-secret -e KUBELOOK_GITHUB_CLIENT_SECRET=it-secret \
    kubelook:dev "$@"
}

# image: kubelook:dev from KUBELOOK_IMAGE_ARCHIVE (CI passes the archive its build job made), or built when missing.
image() {
  if [ -n "${KUBELOOK_IMAGE_ARCHIVE:-}" ]; then
    docker tag "$(docker load -q -i "$KUBELOOK_IMAGE_ARCHIVE" | sed -n 's/^Loaded image: //p')" kubelook:dev
  elif ! docker image inspect kubelook:dev >/dev/null 2>&1; then
    make -C "$ROOT" image
  fi
}

expose() {
  local n
  for n in 1 2; do container_running "kubelook-it-$n" || docker start "kubelook-it-$n" >/dev/null; done
  for n in 0 1 2; do wait_http "http://127.0.0.1:1808$n/readyz" 90; done
  step "both replicas answer"
}

install() {
  local key="${1:-$KUBELOOK_ENCRYPTION_KEY}" n
  image
  for n in 1 2; do
    remove_container "kubelook-it-$n"
    local ports=(-p "127.0.0.1:1808$n:8080")
    if [ "$n" = 1 ]; then ports+=(-p "127.0.0.1:18080:8080"); fi
    kubelook "$key" -d --name "kubelook-it-$n" "${ports[@]}" -- serve >/dev/null
  done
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
