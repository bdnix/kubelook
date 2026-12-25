#!/usr/bin/env bash
# Runs the browser UI tests (web/ui) inside the Playwright image of the version web/package.json pins, the way CI
# runs them, and compares their screenshots. Screenshot baselines are made only here, so they match CI.
#
#   hack/ui-image.sh                       run the UI tests and compare screenshots
#   hack/ui-image.sh --update-snapshots    the same, and rewrite the baselines that differ
#
# Arguments go to `playwright test`. Needs Docker. The image is amd64 on every machine, as on CI's runners, because
# Chromium draws text slightly differently on arm64.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
version=$(sed -n 's/.*"@playwright\/test": "\([^"]*\)".*/\1/p' "$root/web/package.json")
[ -n "$version" ] || { echo "ui-image: no @playwright/test version in web/package.json" >&2; exit 1; }

# The whole repository is mounted (a UI test reads the server's CSP from internal/httpapi); node_modules is a volume
# of its own, so the image installs Linux packages without touching the host's.
exec docker run --rm --init --ipc=host --platform linux/amd64 \
  -e CI -e KUBELOOK_SCREENSHOTS=1 \
  -v "$root:/repo" -v /repo/web/node_modules -w /repo/web \
  "mcr.microsoft.com/playwright:v$version-noble" \
  bash -c 'npm ci --no-audit --no-fund --loglevel=error && npx playwright test "$@"' ui-image "$@"
