#!/usr/bin/env bash
# The OCI registry of the integration environment (container kubelook-it-registry, https on port 5000 of the kind
# network, 127.0.0.1:15000 on this host) and what is in it: the demo chart, which the tests install through Kubelook, and
# the shop chart, whose plain manifests Flux applies. Its certificate comes from a CA made here (.it/ca/ca.crt): Helm
# talks to a registry only over https, so Kubelook's containers trust that CA (hack/it-kubelook.sh).
# Needs the packaged charts of hack/it-chartrepo.sh.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; export PATH="$ROOT/bin:$PATH"
source "$ROOT/hack/it-lib.sh"
NAME=kubelook-it-registry
CA="$ROOT/.it/ca"

if ! container_running "$NAME"; then
  remove_container "$NAME"
  rm -rf "$CA" "$ROOT/.it/registry"; mkdir -p "$CA" "$ROOT/.it/registry"
  openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=kubelook-it CA" \
    -keyout "$ROOT/.it/registry/ca.key" -out "$CA/ca.crt" 2>/dev/null
  openssl req -newkey rsa:2048 -nodes -subj "/CN=$NAME" \
    -keyout "$ROOT/.it/registry/tls.key" -out "$ROOT/.it/registry/tls.csr" 2>/dev/null
  printf 'subjectAltName=DNS:%s,DNS:localhost\n' "$NAME" > "$ROOT/.it/registry/san.ext"
  openssl x509 -req -days 30 -in "$ROOT/.it/registry/tls.csr" -CA "$CA/ca.crt" -CAkey "$ROOT/.it/registry/ca.key" \
    -CAcreateserial -extfile "$ROOT/.it/registry/san.ext" -out "$ROOT/.it/registry/tls.crt" 2>/dev/null
  chmod -R a+rX "$CA"
  docker run -d --name "$NAME" --network kind -p 127.0.0.1:15000:5000 -v "$ROOT/.it/registry:/certs:ro" \
    -e REGISTRY_HTTP_TLS_CERTIFICATE=/certs/tls.crt -e REGISTRY_HTTP_TLS_KEY=/certs/tls.key \
    registry:3.1.5@sha256:b16f50434f3fc0f545c4b340b166b0d80f229c027859729bff1407396d006586 >/dev/null
fi
curl -fs --cacert "$CA/ca.crt" --connect-timeout 2 --max-time 5 --retry 30 --retry-delay 1 --retry-max-time 30 \
  --retry-all-errors -o /dev/null https://localhost:15000/v2/

for chart in demo shop; do
  helm push "$ROOT/.it/charts/$chart-0.1.0.tgz" oci://localhost:15000/charts --ca-file "$CA/ca.crt" >/dev/null 2>&1 ||
    { echo "pushing the chart $chart failed" >&2; exit 1; }
done
echo "REGISTRY OK"
