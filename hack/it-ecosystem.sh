#!/usr/bin/env bash
# The ecosystem components of the integration cluster, from test/integration/testdata/ecosystem:
#   - metrics-server and Flux's source-controller and kustomize-controller run for real (install.yaml);
#   - of every other component only the CRDs are installed (crds.yaml, made by hack/ecosystem-crds), with objects as its
#     controller writes them (objects.yaml, status included; reports.yaml, for kinds without a status subresource).
#     The first lines of each file say where they come from.
# Idempotent. Needs the cluster and, for Flux, the registry (hack/it-registry.sh) and the stand-in.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; export PATH="$ROOT/bin:$PATH"
cd "$ROOT/test/integration/testdata/ecosystem"
K() { kubectl --kubeconfig "$ROOT/.it/kubeconfig-alpha-host.yaml" "$@"; }

crds=(); objects=(); reports=()
while IFS= read -r f; do crds+=(-f "$f"); done < <(find . -name crds.yaml | sort)
while IFS= read -r f; do objects+=(-f "$f"); done < <(find . -name objects.yaml | sort)
while IFS= read -r f; do reports+=(-f "$f"); done < <(find . -name reports.yaml | sort)

K apply --server-side --force-conflicts "${crds[@]}" >/dev/null
K wait --for=condition=Established --timeout=60s "${crds[@]}" >/dev/null
K apply -f metrics-server/install.yaml -f flux/install.yaml >/dev/null

for ns in ecosystem flux-apps; do K create namespace "$ns" --dry-run=client -o yaml | K apply -f - >/dev/null; done
K -n flux-apps create secret generic registry-ca --from-file=ca.crt="$ROOT/.it/ca/ca.crt" --dry-run=client -o yaml | K apply -f - >/dev/null
K apply "${reports[@]}" "${objects[@]}" >/dev/null
K apply --server-side --force-conflicts --subresource=status "${objects[@]}" >/dev/null
K apply -f flux/reconciled.yaml >/dev/null

K -n kube-system rollout status deployment/metrics-server --timeout=180s >/dev/null
K wait --for=condition=Available --timeout=60s apiservice/v1beta1.metrics.k8s.io >/dev/null
K -n flux-apps wait --for=condition=Ready --timeout=180s kustomization/shop helmrepository/charts >/dev/null
echo "ECOSYSTEM OK"
