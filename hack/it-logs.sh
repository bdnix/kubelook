#!/usr/bin/env bash
# Collects the logs of the integration environment into <dir> (CI uploads it when a test fails) and prints the end of the
# Kubelook log without audit records and request lines.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; export PATH="$ROOT/bin:$PATH"
dir="${1:?usage: it-logs.sh <dir>}"
mkdir -p "$dir"
for c in $(docker ps -a --format '{{.Names}}' | grep '^kubelook-it-'); do docker logs "$c" > "$dir/$c.log" 2>&1; done
kind export logs "$dir/kind-alpha" --name kubelook-it-alpha >/dev/null 2>&1
echo "--- last lines of the Kubelook log (without audit records and request lines)"
cat "$dir"/kubelook-it-[12].log 2>/dev/null | grep -v '"audit":true' | grep -v '"msg":"request"' | tail -60
exit 0
