#!/usr/bin/env bash
# Tears down what launch.sh started: the kubelook-verify containers, network and PostgreSQL volume, and the kind
# cluster only if launch.sh created it. Never touches the user's demo (project kubelook-demo) and never deletes
# evidence/. Pass --images to also remove the kubelook-verify/* images (otherwise kept so the next build is fast).
set -euo pipefail
. "$(dirname "$0")/lib.sh"

if [ ! -f "$STATE/started" ]; then say "nothing to clean: no run of this skill is recorded"; exit 0; fi
if [ -f "$STATE/created-cluster" ] && docker inspect "$NODE" >/dev/null 2>&1; then
  say "deleting the kind cluster this run created"
  docker rm -f "$NODE" >/dev/null
fi
say "removing the $PROJECT containers, network and volume"
compose down -v --remove-orphans
# The toolbox disconnects the kind node from the network when it stops; if it was killed instead, do it here.
docker network rm kubelook-verify >/dev/null 2>&1 || true
if [ "${1:-}" = "--images" ]; then
  docker rmi kubelook-verify/kubelook:local kubelook-verify/signin:local kubelook-verify/toolbox:local >/dev/null 2>&1 || true
fi
rm -rf "$STATE"
say "CLEAN (evidence kept in $SKILL_DIR/evidence)"
