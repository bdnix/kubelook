#!/usr/bin/env bash
# Runs a toolbox command of the demo inside the kubelook-verify stack:
#   scripts/demo.sh token [alice|bob]          a Vault token (alice: devops-role and viewer-role; bob: viewer-role)
#   scripts/demo.sh signin-as alice|bob        who the next "Sign in with GitHub" signs in as
#   scripts/demo.sh kubeconfig                 the cluster's kubeconfig, for upload in the console
#   scripts/demo.sh kubectl <args...>          kubectl against the demo cluster as cluster-admin
set -euo pipefail
. "$(dirname "$0")/lib.sh"
cmd="${1:?token|signin-as|kubeconfig|kubectl}"; shift
case "$cmd" in
  kubectl) compose exec -T toolbox kubectl "$@" ;;
  token | signin-as | kubeconfig) compose exec -T toolbox /demo/toolbox.sh "$cmd" "$@" ;;
  *) die "unknown command $cmd" ;;
esac
