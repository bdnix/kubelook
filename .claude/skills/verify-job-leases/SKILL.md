---
name: verify-job-leases
description: Model-check (TLA+) the lease protocol of Kubelook's durable jobs (Helm installs, upgrades, rollbacks, uninstalls, node drains, bulk actions) across replicas sharing one database. Use when a change touches internal/jobs/runner.go, lease.go, recovery.go, or the Renew/Finish/Steal/Classify/Expired queries in internal/store/jobs.go, or the lease timings, to check that a job never runs on one replica while another takes it over or classifies it.
---

# Verify the job lease protocol

**The promise.** A durable job runs on at most one replica at a time. While a live replica runs a job's handler and has
not been told to stop, it keeps the job's lease and no other replica classifies the job. Of several replicas scanning for
orphaned jobs, exactly one takes each. Every job gets at most one outcome.

**The harm when it breaks.** Two replicas act on one Helm release or node at once. A job shows "interrupted, roll back?"
while its upgrade is still running, the user rolls back, and the two operations race on the release.

**Why a model, not tests.** The break needs a particular order of renew ticks, scan ticks, a crash and a slow cluster
across three replicas. The Go tests in `internal/jobs` drive single orders with a fake clock. TLC tries every order within
the bounds below.

## Run it

```bash
.claude/skills/verify-job-leases/scripts/check.sh
```

It takes about 30 seconds and needs Docker running (on macOS: `open -a OrbStack`), or a local Java 11+. It ends with
`CHECK OK` or `CHECK FAILED`. It does this:

1. `scripts/facts.sh` reads the protocol's facts from the code (the three durations, whether `Run` shares one goroutine,
   the `WHERE` conditions of `Renew`, `Finish`, `Steal`, `Classify`, the `isHeld` skip in `recover`, the `lose` call in
   `renewAll`). It prints them and writes `model/MC.tla`, `model/quick.cfg` and `model/slow.cfg`. A guard removed from the
   code becomes `FALSE` here, so the model checks the code as it is now.
2. It compares a fingerprint of the covered functions with `model/covered.sha256`. `DRIFT` means the covered code changed
   since the sync commit (below).
3. `scripts/tlc.sh` runs TLC (TLA+ tools v1.7.4, checksum-pinned, cached in `.cache/`) on two configurations:
   - `quick`: every `Handler.Recover` call returns within 5 s, and renewals may fail with database errors. **Must pass.**
   - `slow`: one `Handler.Recover` call may take up to 40 s. It runs to the end (`-continue`) and must violate exactly
     `OneClaim`, the open finding F2. `RunnerKeepsItsJob` there means F1 is back.

TLC's full output, with every counterexample trace, is in `out/quick.txt` and `out/slow.txt`. Read each result,
pass or fail, with the pstack `/statechart` skill. For a violation it gives the shortest path to the bad state in plain
words. For a pass it draws how the jobs move between states.

## Properties (`model/JobLease.tla`, bottom)

| Property | In words |
| --- | --- |
| `RunnerKeepsItsJob` | While a live replica runs a job's handler, uncancelled, it is the lease owner and no other replica is classifying the job. |
| `NoSelfRecover` | A replica never classifies a job whose handler it is itself running. |
| `OneClaim` | At most one replica is recovering a given job at a time. |
| `NoOutcomeWhileRunning` | A job shows an outcome only after every handler of it has stopped or been told to stop. |
| `OneOutcome` | A job gets at most one outcome. |
| `TypeOK` | The variables keep their types. |

## Findings at the sync commit

**F2 (open): a Recover longer than `leaseDuration` lets a second replica recover the same job.** The claim `steal` takes lasts
`leaseDuration`, and nothing renews it during `Handler.Recover`. When the call runs past it, another replica's scan sees the
job expired again, steals it, and recovers it at the same time (`OneClaim`). `Classify`'s conditional `UPDATE` still keeps
one outcome: the first replica's write fails. The harm is duplicated cluster reads and a discarded verdict. The
recovering calls have no deadline (`cluster/opener.go` `RESTConfig` sets `cfg.Timeout = 0`, and `recover` passes `Run`'s
context through), so nothing bounds how long a claim must last.

**F1 (fixed in #51, now a regression check): a slow recovery let another replica take over this replica's running
jobs.** `Runner.Run` used to serve the renew ticker and the scan ticker from one `select`, so while a scan waited in
`Handler.Recover` no lease of the replica was renewed. In steps (a tick is 5 s, `leaseDuration` 30 s, `renewEvery` 10 s,
`scanEvery` 15 s):

1. Replica r1 crashes while running job j1.
2. Replica r2's scan finds j1 expired, wins `Steal`, and calls `Handler.Recover(j1)` against a slow cluster.
3. r2's renew ticks wait behind that call, so the lease on r2's own running job j2 is not extended and expires.
4. Replica r3's scan finds j2 expired, wins `Steal`, and classifies j2, possibly offering a rollback, while r2's handler
   for j2 is still running, uncancelled. When r2 next renews, `Renew` fails and r2 cancels j2 part-way.

The model broke `RunnerKeepsItsJob` once one `Handler.Recover` call took about 20 s or more. Since #51, `Run` starts the
renew loop with `wg.Go`, `facts.sh` reads `SharedLoop = FALSE`, and `slow` no longer breaks `RunnerKeepsItsJob`. If a
change puts renewal back behind recovery, `slow` breaks it again and the check fails. The unit test
`TestLease_ASlowRecovery_DoesNotLetAnotherReplicaTakeOverARunningJob` (`internal/jobs/lease_test.go`) guards the same
case.

## Scope and assumptions

Verified: every interleaving of three replicas and two jobs over 70 s (14 ticks of 5 s), with at most one crash, every
relative ticker phase of the replica that steals, and, in `quick`, any renewal failing with a database error.

Assumed or left out:

- The replicas' clocks agree. `Expired(now)` on one replica compares with a lease another replica set by its own clock.
  Clock skew is not modelled.
- Each store method is one atomic conditional `UPDATE`, as `internal/store/jobs.go` writes them, on SQLite or PostgreSQL.
- Jobs start already running: `Submit`, `Start` and the queue (the Helm and other limits) are not modelled. Neither are
  `Retry`, `SetProgress`, or how quickly a cancelled handler actually returns. `cancelled` counts as told to stop.
- Time has a 5-second resolution and the run is 70 s long. Durations not a multiple of 5 s are refused by `facts.sh`.
- The model shows the protocol's ordering, not what a handler does to the cluster.

## When the check fails

- **`quick` violated, or `slow` lists a property beyond `OneClaim`:** the protocol lost a guard. Read the trace in
  `out/<cfg>.txt` with `/statechart`, then the facts at the top of the output: a `FALSE` names the guard the code lost.
  Report it as a bug, in the steps of the trace and in the code's names. Do not weaken a property or the model to make it
  pass, and do not change product code unless the owner asks.
- **`slow` passes:** F2 was fixed. Confirm the fix in the code, update "Findings" here, and update
  the expected set in `scripts/check.sh` (`want=`).
- **`BROKEN`:** TLC did not finish, usually a parse error in the model or a missing tool. Read the end of `out/<cfg>.txt`.
- **`facts: function ... not found`:** the code moved or a signature changed. Update the line prefixes in
  `scripts/facts.sh`.
- **A modelling error, not a bug:** a counterexample step that the code cannot take (for example two `UPDATE`s that the
  code does in one statement, or time passing while a replica has a tick it would handle at once). Fix the model so it
  says what the code does, cite the code next to the change, and say so in your report.

## When the covered code changed (`DRIFT`)

Read each covered function against the action of `model/JobLease.tla` that names it, and check that each indivisible step
in the model is still one in the code. If the model still describes the code, move the sync forward:

```bash
cd .claude/skills/verify-job-leases && git -C ../../.. rev-parse --short HEAD > model/sync-commit && cp out/fingerprint model/covered.sha256
```

Only after that reading, never just to silence `DRIFT`. If the change is intended and the model no longer describes it,
change the model (and `facts.sh` if a new guard appeared) first, then run the check, then move the sync.

## Coverage record

Sync commit: the one in `model/sync-commit` (bccf69c on 2027-01-02: a hook after a job's outcome, no change of the protocol). Fingerprint: `model/covered.sha256`.

| Code | Model |
| --- | --- |
| `internal/jobs/runner.go` `Runner.Run`, `every` | two loops, renew on its own goroutine (`SharedLoop = FALSE`: `RenewAll` runs whatever the scan does); `Tick` and `pendRenew`/`pendScan` are the tickers (one buffered tick each) |
| `internal/jobs/runner.go` `execute`, `lose`, `release` | `HandlerReturn`; `cancelled` in `handler`; `held` |
| `internal/jobs/lease.go` `renewAll`, `steal`, the three durations | `RenewAll`; `ScanNext`; `LeaseDur`, `RenewEvery`, `ScanEvery` |
| `internal/jobs/recovery.go` `recover` | `ScanStart` (the `Expired` snapshot), `ScanNext` (skip held, steal), `ClassifyDone` |
| `internal/store/jobs.go` `Renew`, `Finish`, `Steal`, `Classify`, `Expired` | the `WHERE` conditions in `RenewAll`, `HandlerReturn`, `ScanNext`, `ClassifyDone`, `ScanStart` |

## Files

- `model/JobLease.tla`: the model. `model/MC.tla` and `model/*.cfg` are generated, do not edit.
- `scripts/check.sh`: the check. `scripts/facts.sh`: facts from the code. `scripts/tlc.sh`: TLC, pinned (jar checksum
  recorded on first download from the v1.7.4 GitHub release, since the release publishes none; JRE image
  `eclipse-temurin:21-jre` pinned by digest).
- `.cache/`, `out/`: git-ignored.

How this was proven: on 2026-12-03, putting the single-loop `Runner.Run` from before #51 back as a scratch change made
`slow` break `RunnerKeepsItsJob` again and the check fail. On 2026-12-02 three real code breaks, each built with `go build ./internal/...` and then reverted,
each made `check.sh` fail. Removing `AND lease_expires_at = ?` from `Steal` broke `OneClaim` in `quick`. Removing the
`isHeld` skip from `recover` added `NoSelfRecover` and `NoOutcomeWhileRunning` to `slow`. Replacing `r.lose(h)` in
`renewAll` broke `RunnerKeepsItsJob` in `quick`.
