#!/usr/bin/env bash
# Read-only: is the kubelook-verify instance worth driving? Exits 0 and prints DOCTOR OK only when it is.
set -uo pipefail
. "$(dirname "$0")/lib.sh"
bad=0
check() { if eval "$2" >/dev/null 2>&1; then echo "ok    $1"; else echo "FAIL  $1"; bad=1; fi; }

check "Docker answers" "docker info"
check "the user's demo (kubelook-demo) is not running" "[ -z \"\$(project_running kubelook-demo)\" ]"
check "this run started the instance (.state/started)" "[ -f '$STATE/started' ]"
for s in kubelook postgres vault kubelook-signin; do
  check "service $s is running" "[ \"\$(compose ps --status running -q $s)\" != '' ]"
done
check "toolbox is healthy (cluster, workloads, Vault and sign-in configured)" \
  "[ \"\$(docker inspect -f '{{.State.Health.Status}}' \$(compose ps -q toolbox))\" = healthy ]"
check "port 8080 belongs to $PROJECT" "port_owner 8080 | grep -q '^$PROJECT-kubelook-'"
check "kind node $NODE is running" "[ \"\$(docker inspect -f '{{.State.Running}}' $NODE)\" = true ]"
check "/readyz answers 200" "[ \"\$(curl -s -o /dev/null -w '%{http_code}' $URL/readyz)\" = 200 ]"
check "Vault has the kubernetes/demo mount" "compose exec -T toolbox vault secrets list | grep -q '^kubernetes/demo/'"

want="$(current_commit)"
have="$(compose exec -T kubelook /kubelook version 2>/dev/null | tr -d '\r')"
echo "info  running build: ${have:-unknown}; working tree: $want"
case "$have" in
  *"$want"*) echo "ok    the running build matches the working tree" ;;
  *) echo "FAIL  the running build does not match the working tree: run scripts/launch.sh again to rebuild"; bad=1 ;;
esac
case "$want" in *-dirty) echo "info  the tree is dirty: a match means it was built from uncommitted changes, maybe older ones; relaunch after every edit" ;; esac

[ "$bad" = 0 ] && echo "DOCTOR OK" || { echo "DOCTOR FAILED"; exit 1; }
