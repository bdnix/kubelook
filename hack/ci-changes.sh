#!/usr/bin/env bash
# Which CI jobs a change needs. Reads the names of the changed files on standard input, and CI_EVENT and CI_HEAD_REF
# from the environment (GitHub's event name and pull request head branch); prints one line per job group:
#   workflows  the workflow lint                 (lint-actions)
#   go         Go lint, unit tests, govulncheck  (test-go)
#   web        web lint, unit and UI tests       (test-ui, test-ui-browser)
#   chart      chart lint and render             (lint-chart)
#   image      the image and the integration and browser end-to-end tests on SQLite (build-image, test-e2e)
#   postgres   the two-replica tests on PostgreSQL (test-e2e-postgres; it needs the image too)
# Pushes to main and the release pull request run everything. docs/ci.md describes the jobs; hack/ci-changes-test.sh
# tests this script (make lint).
set -euo pipefail
workflows=false go=false web=false chart=false image=false postgres=false
all() { go=true web=true chart=true image=true postgres=true; }
if [ "${CI_EVENT:-}" = push ]; then workflows=true; all
else
  case "${CI_HEAD_REF:-}" in release-please--*) workflows=true; all ;; esac
fi
while IFS= read -r f; do
  case "$f" in
    .github/workflows/ci.yml|.github/actions/*) workflows=true; all ;;
    .github/*) workflows=true ;;
    Makefile|hack/ci-changes.sh) all ;;
  esac
  case "$f" in
    internal/store/*|internal/session/*|internal/auth/*|internal/cluster/*|internal/crypto/*|internal/watch/*|internal/ws/*|\
    internal/jobs/*|internal/audit/*|internal/config/*|internal/app/*|go.mod|go.sum)
      go=true image=true postgres=true ;;
    internal/*|cmd/*) go=true image=true ;;
    .golangci.yml|.testcoverage.yml|hack/install-tools.sh) go=true ;;
    web/*) web=true image=true ;;
    deploy/postgres/*) chart=true postgres=true ;;
    deploy/helm/*|hack/chart-test.sh|ct.yaml) chart=true image=true ;;
    hack/install-it-tools.sh) chart=true image=true postgres=true ;;
    Dockerfile|.dockerignore|test/integration/it/*|test/integration/fakeidp/*|test/integration/config/*|test/integration/kind/*|\
    test/integration/testdata/*|hack/it-*.sh|hack/vault-setup.sh)
      image=true postgres=true ;;
    test/integration/postgres_test.go) postgres=true ;;
    test/integration/*|test/e2e/*) image=true ;;
  esac
done
printf 'workflows=%s\ngo=%s\nweb=%s\nchart=%s\nimage=%s\npostgres=%s\n' "$workflows" "$go" "$web" "$chart" "$image" "$postgres"
