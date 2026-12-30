#!/usr/bin/env bash
# Creates the integration environment idempotently:
#   - one kind cluster, alpha (Kubernetes 1.37): the cluster Kubelook manages in the tests. Vault mounts it twice, as
#     kubernetes/alpha and kubernetes/beta, so the tests see two clusters with different roles (hack/vault-setup.sh);
#     It runs metrics-server and Flux for real and has the CRDs and fixture objects of the other ecosystem components
#     (hack/it-ecosystem.sh);
#   - Vault, a database server (PostgreSQL), the identity stand-in (which also serves the test chart repository) and an
#     OCI registry (hack/it-registry.sh) as containers;
#   - Kubelook as two replicas next to them, sharing that database (hack/it-kubelook.sh).
# The image under test is the archive in KUBELOOK_IMAGE_ARCHIVE (CI passes the one its build job made), or else the
# local kubelook:dev, built when missing (hack/it-kubelook.sh).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; export PATH="$ROOT/bin:$PATH"
source "$ROOT/hack/it-lib.sh"
mkdir -p "$ROOT/.it"

# Asked of the Docker daemon, whose host runs the kind nodes (on macOS and Windows that is a VM, not this machine). A
# cluster that exists already is used as it is (AGENTS.md says how the cloud container makes one on cgroup v1).
if ! kind get clusters 2>/dev/null | grep -qx kubelook-it-alpha && [ "$(docker info --format '{{.CgroupVersion}}' 2>/dev/null || true)" != "2" ]; then
  echo "The Docker host does not use cgroup v2, and the kubelet of Kubernetes 1.35 and later does not start on cgroup v1." >&2
  echo "Use a Docker host with cgroup v2 (check: docker info --format '{{.CgroupVersion}}' prints 2)." >&2
  exit 1
fi

# 1. The cluster, in the background: it takes longest.
if ! kind get clusters | grep -qx kubelook-it-alpha; then
  kind create cluster --name kubelook-it-alpha --config "$ROOT/test/integration/kind/alpha.yaml" --wait 180s >"$ROOT/.it/kind-alpha.log" 2>&1 &
  cluster=$!
fi

# 2. Vault, PostgreSQL and the identity stand-in, while the cluster starts. kind creates the Docker network "kind".
for _ in $(seq 1 120); do docker network inspect kind >/dev/null 2>&1 && break; sleep 1; done
docker network inspect kind >/dev/null 2>&1 || { cat "$ROOT/.it/kind-alpha.log" >&2; exit 1; }
container_running kubelook-it-vault || { remove_container kubelook-it-vault; docker run -d --name kubelook-it-vault --network kind --network-alias kubelook-it-vault-two --cap-add IPC_LOCK \
  -p 127.0.0.1:18200:8200 -e VAULT_DEV_ROOT_TOKEN_ID=root -e VAULT_DEV_LISTEN_ADDRESS=0.0.0.0:8200 \
  hashicorp/vault:2.2.2@sha256:dfa48c2fa2b0099ccb47681ec5c4804bf5aec9d6879ecfee07ad4b92a5427ad6 >/dev/null; }
container_running kubelook-it-db || { remove_container kubelook-it-db; docker run -d --name kubelook-it-db --network kind \
  -p 127.0.0.1:15432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=kubelook postgres:18.7-trixie >/dev/null; }
"$ROOT/hack/it-chartrepo.sh"
"$ROOT/hack/it-registry.sh"
# The stand-in is compiled here, with this machine's Go cache, for the Docker host's architecture; its Dockerfile only
# copies the binary in (the build context "build" replaces the Dockerfile's build stage).
mkdir -p "$ROOT/.it/fakeidp/out"
CGO_ENABLED=0 GOOS=linux GOARCH="$(docker version -f '{{.Server.Arch}}')" \
  go build -trimpath -o "$ROOT/.it/fakeidp/out/fakeidp" "$ROOT/test/integration/fakeidp"
docker build -q --build-context build="$ROOT/.it/fakeidp" -t kubelook-fakeidp:dev -f "$ROOT/test/integration/fakeidp/Dockerfile" "$ROOT/test/integration/fakeidp" >/dev/null
remove_container kubelook-it-fakeidp   # always recreated: the charts mount and the image may have changed
docker run -d --name kubelook-it-fakeidp --network kind -v "$ROOT/.it/charts:/charts:ro" \
  -p 127.0.0.1:8300:8300 kubelook-fakeidp:dev >/dev/null
wait_http http://127.0.0.1:18200/v1/sys/health 60
wait_pg kubelook-it-db 60
wait_http http://127.0.0.1:8300/healthz 30

if [ -n "${cluster:-}" ] && ! wait "$cluster"; then cat "$ROOT/.it/kind-alpha.log" >&2; exit 1; fi
kind get kubeconfig --name kubelook-it-alpha > "$ROOT/.it/kubeconfig-alpha-host.yaml"                  # kubectl on the host
kind get kubeconfig --name kubelook-it-alpha --internal > "$ROOT/.it/kubeconfig-alpha-internal.yaml"   # uploaded to Kubelook in tests

# 3. The ecosystem components, in the background: their images are pulled meanwhile. Vault content and the cluster's
#    fixtures, then Kubelook.
"$ROOT/hack/it-ecosystem.sh" >"$ROOT/.it/ecosystem.log" 2>&1 &
ecosystem=$!
"$ROOT/hack/vault-setup.sh"
"$ROOT/hack/it-kubelook.sh" install
if ! wait "$ecosystem"; then cat "$ROOT/.it/ecosystem.log" >&2; exit 1; fi
echo "IT UP"
