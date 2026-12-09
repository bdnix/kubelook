# Shared settings of the verify-kubelook scripts. Sourced, never run. Portable to macOS bash 3.
SKILL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO="$(cd "$SKILL_DIR/../../.." && pwd)"
PROJECT=kubelook-verify
STATE="$SKILL_DIR/.state"
NODE=kubelook-demo-control-plane
URL=http://127.0.0.1:8080

compose() {
  docker compose -p "$PROJECT" -f "$REPO/docker-compose.yaml" -f "$SKILL_DIR/compose.verify.yaml" "$@"
}

# The build the working tree would produce: the short HEAD, with -dirty when there are uncommitted changes
# outside .claude/ (the skill itself does not go into the image).
current_commit() {
  local c; c="$(git -C "$REPO" rev-parse --short HEAD)"
  if [ -n "$(git -C "$REPO" status --porcelain -- . ':(exclude).claude' 2>/dev/null)" ]; then c="$c-dirty"; fi
  echo "$c"
}

# Names of running containers of a compose project.
project_running() { docker ps --filter "label=com.docker.compose.project=$1" --format '{{.Names}}'; }

port_owner() { docker ps --filter "publish=$1" --format '{{.Names}}'; }

say() { echo "[verify-kubelook] $*"; }
die() { echo "[verify-kubelook] FAIL: $*" >&2; exit 1; }
