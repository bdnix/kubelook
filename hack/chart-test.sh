#!/usr/bin/env bash
# Tests of the Helm chart (docs/plans/20261126-021417-plan.md Step 8.2): lint, render and assert, with no cluster needed.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; export PATH="$ROOT/bin:$PATH"
CHART="$ROOT/deploy/helm/kubelook"
CI="$CHART/ci"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

fail() { echo "CHART FAIL: $*" >&2; exit 1; }

# render <values file> [helm args...]: the manifests of the chart as release "kubelook" in namespace "kubelook".
render() { local f="$1"; shift; helm template kubelook "$CHART" -n kubelook -f "$f" "$@"; }

# docs <Kind>: from the manifests on stdin, only the documents of that kind.
docs() { awk -v k="$1" 'BEGIN { RS = "\n---\n" } $0 ~ ("(^|\n)kind: " k "(\n|$)") { print $0; print "\n---" }'; }

# count <Kind>: how many documents of that kind.
count() { docs "$1" | grep -c '^kind: ' || true; }

# has <file> <extended regex> <message>
has() { grep -Eq -- "$2" "$1" || fail "$3 (missing: $2)"; }
lacks() { ! grep -Eq -- "$2" "$1" || fail "$3 (found: $2)"; }

[ -f "$CHART/Chart.yaml" ] || fail "no chart at deploy/helm/kubelook"

for f in "$CI"/*.yaml; do
  helm lint "$CHART" -f "$f" >/dev/null || { helm lint "$CHART" -f "$f" >&2; fail "helm lint $f"; }
  render "$f" > "$TMP/$(basename "$f")" || fail "helm template $f"
done

# --- Minimal: the database is a file on the chart's volume.
S="$TMP/minimal-values.yaml"
docs Deployment < "$S" > "$TMP/s-deploy"
[ "$(count Deployment < "$S")" = 1 ] || fail "minimal: expected one Deployment"
has "$TMP/s-deploy" 'type: Recreate' "minimal: strategy Recreate (one pod at a time uses the volume)"
has "$TMP/s-deploy" 'replicas: 1$' "minimal: one replica"
has "$TMP/s-deploy" 'mountPath: /data\}' "minimal: the volume is mounted where the default database file is"
lacks "$TMP/s-deploy" 'KUBELOOK_DATABASE_URL' "minimal: no database URL (the default file is used)"
[ "$(count PersistentVolumeClaim < "$S")" = 1 ] || fail "minimal: expected a PersistentVolumeClaim"
[ "$(count Job < "$S")" = 0 ] || fail "minimal: no migrate Job"
[ "$(count CronJob < "$S")" = 0 ] || fail "minimal: no CronJob when retentionDays is 0"
[ "$(count PodDisruptionBudget < "$S")" = 0 ] || fail "minimal: no PodDisruptionBudget for one replica"
# The debug image is pinned to a digest by hack/pin-netshoot.sh (Step 8.1).
has "$S" 'image: "?ghcr\.io/bdnix/kubelook-netshoot@sha256:[0-9a-f]{64}"?$' "the default debug.image is pinned to a digest"


# --- Minimal with audit cleanup: the CronJob mounts the volume of the console and runs on its node.
docs CronJob < <(render "$CI/minimal-values.yaml" --set audit.retentionDays=7) > "$TMP/s-cron"
has "$TMP/s-cron" 'claimName: kubelook-data' "minimal: the CronJob mounts the PersistentVolumeClaim"
has "$TMP/s-cron" 'podAffinity:' "minimal: the CronJob runs on the node of the console"
lacks "$TMP/s-cron" 'KUBELOOK_AUDIT_CLEANUP_DATABASE_URL' "minimal: no separate cleanup URL"

# --- External database: a server reached by its URL, two replicas, migrations by hook, cleanup with its own credentials.
P="$TMP/external-database-values.yaml"
docs Deployment < "$P" > "$TMP/p-deploy"
docs Job < "$P" > "$TMP/p-job"
docs CronJob < "$P" > "$TMP/p-cron"
docs ConfigMap < "$P" > "$TMP/p-config"
has "$TMP/p-deploy" 'replicas: 2$' "external database: two replicas"
has "$TMP/p-deploy" 'type: RollingUpdate' "external database: RollingUpdate"
has "$TMP/p-deploy" 'name: KUBELOOK_DATABASE_URL' "external database: the Deployment gets the database URL"
lacks "$TMP/p-deploy" 'mountPath: /data' "external database: no data volume"
has "$TMP/p-config" 'migrateOnStart: false' "external database: the server does not migrate when the hook does"
[ "$(count PodDisruptionBudget < "$P")" = 1 ] || fail "external database: expected a PodDisruptionBudget"
[ "$(count PersistentVolumeClaim < "$P")" = 0 ] || fail "external database: no PersistentVolumeClaim"
has "$TMP/p-job" 'helm.sh/hook: pre-install,pre-upgrade' "external database: migrate hook"
has "$TMP/p-job" 'helm.sh/hook-delete-policy' "external database: migrate hook delete policy"
has "$TMP/p-job" 'name: KUBELOOK_MIGRATE_DATABASE_URL' "external database: the migrate Job gets the migration URL"
has "$TMP/p-cron" 'name: KUBELOOK_AUDIT_CLEANUP_DATABASE_URL' "external database: the CronJob gets the cleanup URL"
lacks "$TMP/p-cron" 'podAffinity:' "external database: the CronJob may run on any node"

# --- Full values: every setting reaches the configuration the application loads.
F="$TMP/full-values.yaml"
docs ConfigMap < "$F" | awk '
  /^  config.yaml: \|/ { on = 1; next }
  on && /^    / { sub(/^    /, ""); print; next }
  on { exit }' > "$TMP/rendered-config.yaml"
[ -s "$TMP/rendered-config.yaml" ] || fail "full: no config.yaml in the ConfigMap"
(cd "$ROOT" && KUBELOOK_TEST_CHART_CONFIG="$TMP/rendered-config.yaml" go test -count=1 ./internal/config -run TestLoad_RenderedChartConfig) \
  || fail "full: the rendered configuration does not load to the values that were set"
has "$F" 'GOMEMLIMIT' "full: GOMEMLIMIT"
has "$F" 'value: "400MiB"' "full: goMemLimit"
has "$F" 'hostnames:' "full: hostAliases"
has "$F" 'kind: Ingress' "full: Ingress"
has "$F" 'kind: NetworkPolicy' "full: NetworkPolicy"
has "$F" 'sessionAffinity: ClientIP' "full: sessionAffinity"
has "$F" 'name: KUBELOOK_GOOGLE_CLIENT_SECRET' "full: Google secret reference"
has "$F" 'name: KUBELOOK_GITHUB_CLIENT_SECRET' "full: GitHub secret reference"
has "$F" 'example.org/kubelook:1\.2\.3' "full: image"

# --- Schema failures: each of these must make the install fail.
expect_fail() {
  local why="$1" base="$2"; shift 2
  if helm template kubelook "$CHART" -n kubelook -f "$base" "$@" >/dev/null 2>&1; then fail "schema: accepted ($why)"; fi
}
expect_fail "empty encryption.keySecret" "$CI/minimal-values.yaml" --set-string encryption.keySecret=
expect_fail "replicaCount > 1 with the volume" "$CI/minimal-values.yaml" --set replicaCount=2
expect_fail "no volume and no database URL" "$CI/minimal-values.yaml" --set persistence.enabled=false
expect_fail "a migration hook with the volume" "$CI/minimal-values.yaml" --set-string database.migrationSecret=x
expect_fail "helm.version 3" "$CI/minimal-values.yaml" --set helm.version=3

# --- Every rendered manifest
for f in "$TMP"/*-values.yaml; do
  lacks "$f" 'automountServiceAccountToken: true' "$(basename "$f"): the token of the service account is not mounted"
  lacks "$f" 'hostPath' "$(basename "$f"): no hostPath"
  lacks "$f" 'privileged: true' "$(basename "$f"): no privileged container"
  lacks "$f" 'allowPrivilegeEscalation: true' "$(basename "$f"): no privilege escalation"
done
has "$TMP/s-deploy" 'automountServiceAccountToken: false' "the Deployment does not mount the service account token"
has "$TMP/s-deploy" 'readOnlyRootFilesystem: true' "read-only root filesystem"
has "$TMP/s-deploy" 'runAsUser: 65532' "runs as 65532"
has "$TMP/s-deploy" 'runAsNonRoot: true' "runs as non-root"
has "$TMP/s-deploy" 'path: /healthz,' "liveness probe"
has "$TMP/s-deploy" 'path: /readyz,' "readiness probe"
has "$TMP/s-deploy" 'checksum/config:' "the pod restarts when the configuration changes"

echo "CHART OK"
