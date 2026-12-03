#!/usr/bin/env bash
# The whole check, about 2 minutes: read the facts from the code, compare the covered code with the last sync,
# then run TLC on both configurations. Exit 0 = the model's verdict matches what this skill expects:
#   quick passes (every property holds when each Handler.Recover call is quick), and
#   slow reproduces finding F1 while Runner.Run still shares one goroutine (SharedLoop = TRUE), or passes once it does not.
# Output: out/facts.txt, out/quick.txt, out/slow.txt (TLC's full output, counterexample traces included).
set -uo pipefail
SKILL="$(cd "$(dirname "$0")/.." && pwd)"
cd "$SKILL"
mkdir -p out
scripts/facts.sh > out/facts.txt || { cat out/facts.txt; echo "CHECK FAILED: facts could not be read"; exit 1; }
cat out/facts.txt
echo
if [ "$(cat out/fingerprint)" != "$(cat model/covered.sha256)" ]; then
  echo "DRIFT  the covered code changed since the sync commit $(cat model/sync-commit). Re-read it against model/JobLease.tla"
  echo "       (SKILL.md, 'When the covered code changed') before you trust a pass."
else
  echo "ok     covered code unchanged since the sync commit $(cat model/sync-commit)"
fi

# run <cfg> [tlc flags]: PASS, VIOLATED <sorted invariant names>, or BROKEN (TLC did not finish).
run() {
  local cfg="$1"; shift
  scripts/tlc.sh -config "$cfg.cfg" -deadlock -workers auto "$@" MC.tla > "out/$cfg.txt" 2>&1
  local v; v="$(sed -n 's/^Error: Invariant \([A-Za-z]*\) is violated.*/\1/p' "out/$cfg.txt" | sort -u | tr '\n' ' ' | sed 's/ $//')"
  if [ -n "$v" ]; then echo "VIOLATED $v"
  elif grep -q 'No error has been found' "out/$cfg.txt"; then echo PASS
  else echo BROKEN; fi
}
bad=0
q="$(run quick)"; echo "quick  $q"
[ "$q" = PASS ] || { bad=1; echo "       a guard of the protocol is broken, or the model no longer parses: read out/quick.txt"; }
# slow runs to the end (-continue), so every property it breaks is listed, not only the first.
s="$(run slow -continue)"; echo "slow   $s"
shared="$(sed -n 's/^SharedLoop *= *\([A-Z]*\).*/\1/p' out/facts.txt)"
want="VIOLATED OneClaim"; [ "$shared" = TRUE ] && want="VIOLATED OneClaim RunnerKeepsItsJob"
if [ "$s" = "$want" ]; then
  [ "$shared" = TRUE ] && echo "       known finding F1 reproduced: a slow Recover starves this replica's own lease renewals"
  [ "$shared" = FALSE ] && echo "       F1 no longer reproduces (renewals no longer wait for recovery): update SKILL.md's findings"
  echo "       known finding F2 reproduced: a Recover longer than leaseDuration lets a second replica recover the same job"
else
  bad=1; echo "       expected: $want. Anything more is a new break; anything less means a finding was fixed: read out/slow.txt"
fi
[ "$bad" = 0 ] && echo "CHECK OK" || { echo "CHECK FAILED"; exit 1; }
