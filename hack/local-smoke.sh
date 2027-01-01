#!/usr/bin/env bash
# Unpacks a release archive of Kubelook and checks that `kubelook local` works on this system: it starts, its link signs
# in, and it serves the web app. Runs on macOS, Linux and Windows (Git Bash).
#   hack/local-smoke.sh <kubelook-system.tar.gz|kubelook-system.zip>
set -euo pipefail
ARCHIVE="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
DIR="$(mktemp -d)"
cd "$DIR"
case "$ARCHIVE" in
  *.zip) unzip -q "$ARCHIVE" ;;
  *) tar -xzf "$ARCHIVE" ;;
esac
./kubelook version

mkdir kube
./kubelook local --no-browser --port 0 --kube-dir kube --data-dir data >out.txt 2>&1 </dev/null &
PID=$!
trap 'kill "$PID" 2>/dev/null || true' EXIT
fail() { echo "local-smoke: $1" >&2; cat out.txt >&2; cat data/kubelook.log >&2 2>/dev/null || true; exit 1; }

link=""
for _ in $(seq 1 60); do
  link="$(grep -oE 'http://127\.0\.0\.1:[0-9]+/auth/local/open\?key=[^[:space:]]+' out.txt | head -1 || true)"
  [ -z "$link" ] || break
  kill -0 "$PID" 2>/dev/null || fail "kubelook local ended"
  sleep 1
done
[ -n "$link" ] || fail "no link after 60 seconds"
base="${link%%/auth/*}"

curl -fsS -c cookies -o opened.html "$link" || fail "the link does not open"
curl -fsS -b cookies -o me.json "$base/api/v1/me" || fail "the link does not sign in"
curl -fsS -o index.html "$base/" || fail "the web app is not served"
script="$(grep -oE '/assets/[^"]+\.js' index.html | head -1)"
[ -n "$script" ] || fail "the web app has no script"
type="$(curl -fsS -o app.js -w '%{content_type}' "$base$script")" || fail "$script is not served"
[[ "$type" == text/javascript* ]] || fail "$script has the type $type"
[ -s data/kubelook.db ] || fail "no database in the data directory"
echo "LOCAL SMOKE OK"
