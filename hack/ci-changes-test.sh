#!/usr/bin/env bash
# Tests of hack/ci-changes.sh: which changed files run which CI jobs.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
fails=0
# expect <flags> <file>...: the flags that are true for a pull request that changes exactly these files, in the script's
# order (workflows go web chart image postgres), space-separated; "-" for none.
expect() {
  local want="$1"; shift
  local got
  got="$(printf '%s\n' "$@" | CI_EVENT="${CI_EVENT:-pull_request}" CI_HEAD_REF="${CI_HEAD_REF:-}" "$ROOT/hack/ci-changes.sh" \
    | sed -n 's/=true$//p' | tr '\n' ' ' | sed 's/ $//')"
  [ -n "$got" ] || got="-"
  if [ "$got" != "$want" ]; then echo "FAIL: [$*] want '$want', got '$got'" >&2; fails=$((fails + 1)); fi
}

# what each kind of change runs
expect "go image" internal/kube/discovery.go
expect "go image" cmd/kubelook/main.go
expect "go image postgres" internal/store/db.go
expect "go image postgres" internal/store/migrations/0003_audit.sql
expect "go image postgres" internal/session/manager.go
expect "go image postgres" internal/jobs/runner.go
expect "go image postgres" internal/ws/mux.go
expect "go image postgres" internal/cluster/opener.go
expect "go image postgres" go.mod
expect "go image postgres" go.sum
expect "go" .golangci.yml
expect "web image" web/src/App.tsx
expect "web image" web/package-lock.json
expect "chart image" deploy/helm/kubelook/templates/deployment.yaml
expect "chart postgres" deploy/postgres/roles.sql
expect "image postgres" Dockerfile
expect "image" test/e2e/tests/journey.spec.ts
expect "image postgres" hack/vault-setup.sh
expect "postgres" test/integration/postgres_test.go
expect "image" test/integration/vault_test.go
expect "image postgres" test/integration/it/env.go
expect "image postgres" hack/it-kubelook.sh
expect "workflows go web chart image postgres" .github/workflows/ci.yml
expect "workflows go web chart image postgres" .github/actions/setup/action.yml
expect "workflows" .github/workflows/netshoot.yml
expect "go web chart image postgres" Makefile
expect "go web chart image postgres" hack/ci-changes.sh
# several files: the union
expect "go web image" README.md web/src/App.tsx internal/kube/discovery.go
# nothing that a job checks
expect "-" docs/ci.md
expect "-" README.md PLAN.md
expect "-" build/netshoot/Dockerfile
expect "-"

# pushes to main and the release pull request run everything, whatever changed
CI_EVENT=push expect "workflows go web chart image postgres" README.md
CI_HEAD_REF=release-please--branches--main expect "workflows go web chart image postgres" README.md

if [ "$fails" -ne 0 ]; then echo "CI CHANGES FAIL: $fails case(s)" >&2; exit 1; fi
echo "CI CHANGES OK"
