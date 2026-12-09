#!/usr/bin/env bash
# Prints "true" when CI has to run the PostgreSQL and two-replica integration tests (IT_DATABASE=postgres), "false" when
# SQLite on one replica is enough. It reads the names of the changed files on standard input, and CI_EVENT and CI_HEAD_REF
# from the environment (GitHub's event name and pull request head branch). docs/ci.md says when each case applies.
#
# Pushes to main and the release pull request always run them. Any other change runs them when it touches what the
# replicas share (the store and its migrations, sessions, sign-in, opened clusters, the encryption key, the watch hub,
# the WebSocket layer, jobs, audit, configuration, the wiring in internal/app), how Kubelook is deployed (the chart, the
# image, the dependencies), the integration environment itself or this pipeline.
set -euo pipefail
if [ "${CI_EVENT:-}" = push ]; then echo true; exit 0; fi
case "${CI_HEAD_REF:-}" in release-please--*) echo true; exit 0 ;; esac
selected=false
while IFS= read -r f; do
  case "$f" in
    internal/store/*|internal/session/*|internal/auth/*|internal/cluster/*|internal/crypto/*) selected=true ;;
    internal/watch/*|internal/ws/*|internal/jobs/*|internal/audit/*|internal/config/*|internal/app/*) selected=true ;;
    deploy/*|Dockerfile|go.mod|go.sum) selected=true ;;
    test/integration/*|hack/it-*.sh|hack/vault-setup.sh|hack/ci-select-postgres.sh) selected=true ;;
    .github/workflows/ci.yml|.github/actions/*) selected=true ;;
  esac
done
echo "$selected"
