#!/usr/bin/env bash
# Runs journeys against the running instance and writes the evidence to evidence/<run-id>/.
#   scripts/drive.sh                                  every journey
#   scripts/drive.sh journeys/pod-logs.spec.ts        one journey file
#   scripts/drive.sh -g "kubeconfig"                  journeys whose title matches
# Any argument is passed to `playwright test`. Set VERIFY_RUN_ID to name the run.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
cd "$SKILL_DIR"
[ -d node_modules/@playwright/test ] || npm ci --no-audit --no-fund
[ -n "${PLAYWRIGHT_CHROMIUM_EXECUTABLE:-}" ] || npx playwright install chromium >/dev/null
export VERIFY_RUN_ID="${VERIFY_RUN_ID:-$(date -u +%Y%m%d-%H%M%S)}"
mkdir -p "evidence/$VERIFY_RUN_ID"
scripts/doctor.sh > "evidence/$VERIFY_RUN_ID/doctor.txt" ||
  { grep FAIL "evidence/$VERIFY_RUN_ID/doctor.txt" >&2; die "the instance is not ready to drive"; }
status=0
npx playwright test "$@" 2>&1 | tee "evidence/$VERIFY_RUN_ID/run.log" || status=$?
say "evidence in $SKILL_DIR/evidence/$VERIFY_RUN_ID (proof/, report/index.html, test-results/*/trace.zip)"
exit "$status"
