#!/usr/bin/env bash
# Removes the integration environment.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; export PATH="$ROOT/bin:$PATH"
source "$ROOT/hack/it-lib.sh"
for n in kubelook-it-1 kubelook-it-2 kubelook-it-fakeidp kubelook-it-registry kubelook-it-db kubelook-it-vault; do
  remove_container "$n"
done
kind delete cluster --name kubelook-it-alpha || true
rm -rf "$ROOT/.it"
echo "IT DOWN"
