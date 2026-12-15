#!/usr/bin/env bash
# tlc.sh <args...>: runs TLC (TLA+ tools v1.7.4, checksum-pinned) in model/. Uses a local Java 11+ when there is
# one, else the pinned eclipse-temurin:21-jre image in Docker.
set -euo pipefail
SKILL="$(cd "$(dirname "$0")/.." && pwd)"
JAR="$SKILL/.cache/tla2tools-1.7.4.jar"
SHA=936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88   # recorded on first download, 2026-12-02
IMAGE=eclipse-temurin@sha256:6685f53f44eb3e4878625c6995e05384066e9d400df2eb18fcc7888740492ec7   # eclipse-temurin:21-jre
if [ ! -f "$JAR" ]; then
  mkdir -p "$SKILL/.cache"
  curl -fsSL -o "$JAR.part" https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar
  mv "$JAR.part" "$JAR"
fi
[ "$(shasum -a 256 "$JAR" | cut -d' ' -f1)" = "$SHA" ] || { echo "tla2tools.jar checksum mismatch; delete $JAR and retry" >&2; exit 1; }
if java -version >/dev/null 2>&1; then
  cd "$SKILL/model" && exec java -XX:+UseParallelGC -cp "$JAR" tlc2.TLC "$@"
fi
docker info >/dev/null 2>&1 || { echo "neither Java nor Docker is available (on macOS: open -a OrbStack)" >&2; exit 1; }
exec docker run --rm -v "$SKILL:/w" -w /w/model "$IMAGE" java -XX:+UseParallelGC -cp /w/.cache/tla2tools-1.7.4.jar tlc2.TLC "$@"
