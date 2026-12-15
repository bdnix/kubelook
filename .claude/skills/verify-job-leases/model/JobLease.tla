------------------------------ MODULE JobLease ------------------------------
(***************************************************************************)
(* The lease protocol of Kubelook's durable jobs, across replicas that    *)
(* share one database.                                                    *)
(*                                                                        *)
(* Code (every action names the code it stands for):                      *)
(*   internal/jobs/runner.go    Runner.Run, execute, lose, release        *)
(*   internal/jobs/lease.go     renewAll, steal, the three durations      *)
(*   internal/jobs/recovery.go  recover                                   *)
(*   internal/store/jobs.go     Renew, Finish, Steal, Classify, Expired:  *)
(*                              each one conditional UPDATE, so each is   *)
(*                              one atomic step here.                     *)
(*                                                                        *)
(* Time is a shared discrete clock of 5-second ticks (replicas' clocks    *)
(* are assumed in sync). Jobs start already running: Submit and Start are *)
(* not modelled. A job's terminal outcome is "succeeded" (Finish by its   *)
(* runner) or "classified" (Classify by a recovering replica).            *)
(*                                                                        *)
(* The flags below are read from the code by scripts/facts.sh; a flag     *)
(* that is FALSE means the code lost that guard.                          *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS
    Replicas, Jobs,
    InitOwner,          \* [Jobs -> Replicas]: the replica running each job at the start
    LeaseDur,           \* leaseDuration, in ticks
    RenewEvery,         \* renewEvery, in ticks
    ScanEvery,          \* scanEvery, in ticks
    MaxRecover,         \* the longest one Handler.Recover call takes, in ticks (the code sets no bound)
    FreePhase,          \* the one replica whose ticker phase varies; the others start at phase 0
    MaxTime, MaxCrashes,
    SharedLoop,         \* Run handles the renew and the scan ticker in one goroutine
    StealCAS,           \* Steal's UPDATE requires lease_expires_at = the expiry the scan saw
    RenewChecksOwner,   \* Renew's UPDATE requires lease_owner = this replica
    FinishChecksOwner,  \* Finish's UPDATE requires status = 'running' AND lease_owner = this replica
    ClassifyCAS,        \* Classify's UPDATE requires lease_owner and lease_expires_at = the claim
    ScanSkipsHeld,      \* recover skips the jobs this replica holds (r.isHeld)
    LoseOnRenewFail,    \* renewAll cancels a job whose renewal failed (r.lose)
    DbErrors            \* a Renew may fail with a database error

NoJob == "none"

VARIABLES
    now, offset, alive, crashes,
    loop,       \* [Replicas -> {"idle", "scanning", "recovering"}]: the goroutine of Runner.Run
    pendRenew,  \* a renew tick is waiting in the ticker's channel (it holds at most one)
    pendScan,   \* a scan tick is waiting
    held,       \* [Replicas -> SUBSET Jobs]: Runner.held
    handler,    \* [Replicas -> [Jobs -> {"none", "running", "cancelled", "done"}]]: a job's Handler.Run on that replica
    todo,       \* [Replicas -> SUBSET (Jobs \X Nat)]: the rows of the Expired snapshot still to go through
    claim,      \* [Replicas -> [job, until]]: the job this replica stole and is classifying
    recStart,   \* when the current Handler.Recover call began
    status, owner, leaseExp,   \* the jobs table: status, lease_owner, lease_expires_at
    outcomes    \* [Jobs -> Nat]: terminal writes that took effect

vars == <<now, offset, alive, crashes, loop, pendRenew, pendScan, held, handler, todo, claim, recStart,
          status, owner, leaseExp, outcomes>>

Active(j) == status[j] = "running"

Init ==
    /\ now = 0
    \* Each replica's tickers start when its process does, so their phases differ.
    \* Only the phase of the replica that may steal (FreePhase) relative to the others is varied.
    /\ offset \in {f \in [Replicas -> 0 .. (RenewEvery * ScanEvery - 1)] : \A r \in Replicas \ {FreePhase} : f[r] = 0}
    /\ alive = [r \in Replicas |-> TRUE]
    /\ crashes = 0
    /\ loop = [r \in Replicas |-> "idle"]
    /\ pendRenew = [r \in Replicas |-> FALSE]
    /\ pendScan = [r \in Replicas |-> FALSE]
    /\ held = [r \in Replicas |-> {j \in Jobs : InitOwner[j] = r}]
    /\ handler = [r \in Replicas |-> [j \in Jobs |-> IF InitOwner[j] = r THEN "running" ELSE "none"]]
    /\ todo = [r \in Replicas |-> {}]
    /\ claim = [r \in Replicas |-> [job |-> NoJob, until |-> 0]]
    /\ recStart = [r \in Replicas |-> 0]
    /\ status = [j \in Jobs |-> "running"]
    /\ owner = InitOwner
    /\ leaseExp = [j \in Jobs |-> LeaseDur]
    /\ outcomes = [j \in Jobs |-> 0]

\* A renew tick can be handled now: always with its own goroutine, only when idle with the shared loop.
CanRenew(r) == alive[r] /\ pendRenew[r] /\ (~SharedLoop \/ loop[r] = "idle")

(* Time passes only when no replica has quick work it would do at once: a tick it can handle, or the
   next row of a scan (one UPDATE). Only Handler.Recover and Handler.Run take time, Recover at most
   MaxRecover ticks. *)
Tick ==
    /\ now < MaxTime
    /\ \A r \in Replicas : alive[r] =>
         /\ ~CanRenew(r)
         /\ ~(pendScan[r] /\ loop[r] = "idle")
         /\ loop[r] # "scanning"
         /\ (loop[r] = "recovering" => now - recStart[r] < MaxRecover)
    /\ now' = now + 1
    /\ pendRenew' = [r \in Replicas |-> pendRenew[r] \/ (alive[r] /\ (now + 1 + offset[r]) % RenewEvery = 0)]
    /\ pendScan' = [r \in Replicas |-> pendScan[r] \/ (alive[r] /\ (now + 1 + offset[r]) % ScanEvery = 0)]
    /\ UNCHANGED <<offset, alive, crashes, loop, held, handler, todo, claim, recStart, status, owner, leaseExp, outcomes>>

(* lease.go renewAll: Store.Renew for every held job; a job whose renewal does not take effect is lost
   (Runner.lose cancels its handler). *)
RenewAll(r) ==
    /\ CanRenew(r)
    /\ \E failed \in SUBSET held[r] :
         /\ (DbErrors \/ failed = {})
         /\ LET ok(j) == j \notin failed /\ Active(j) /\ (~RenewChecksOwner \/ owner[j] = r)
            IN /\ leaseExp' = [j \in Jobs |-> IF j \in held[r] /\ ok(j) THEN now + LeaseDur ELSE leaseExp[j]]
               /\ handler' = IF LoseOnRenewFail
                               THEN [handler EXCEPT ![r] = [j \in Jobs |->
                                       IF j \in held[r] /\ ~ok(j) /\ handler[r][j] = "running"
                                       THEN "cancelled" ELSE handler[r][j]]]
                               ELSE handler
    /\ pendRenew' = [pendRenew EXCEPT ![r] = FALSE]
    /\ UNCHANGED <<now, offset, alive, crashes, loop, pendScan, held, todo, claim, recStart, status, owner, outcomes>>

\* recovery.go recover: Store.Expired(now), a snapshot of the active jobs whose lease ended.
ScanStart(r) ==
    /\ alive[r] /\ pendScan[r] /\ loop[r] = "idle"
    /\ todo' = [todo EXCEPT ![r] = {<<j, leaseExp[j]>> : j \in {k \in Jobs : Active(k) /\ leaseExp[k] <= now}}]
    /\ loop' = [loop EXCEPT ![r] = "scanning"]
    /\ pendScan' = [pendScan EXCEPT ![r] = FALSE]
    /\ UNCHANGED <<now, offset, alive, crashes, pendRenew, held, handler, claim, recStart, status, owner, leaseExp, outcomes>>

\* recover's loop, one row: skip a held job, else Store.Steal; the winner calls Handler.Recover.
ScanNext(r) ==
    /\ alive[r] /\ loop[r] = "scanning"
    /\ IF todo[r] = {}
       THEN /\ loop' = [loop EXCEPT ![r] = "idle"]
            /\ UNCHANGED <<todo, claim, recStart, owner, leaseExp>>
       ELSE \E e \in todo[r] :
              LET j == e[1]
                  seen == e[2]
              IN /\ todo' = [todo EXCEPT ![r] = @ \ {e}]
                 /\ IF ~(ScanSkipsHeld /\ j \in held[r]) /\ Active(j) /\ (~StealCAS \/ leaseExp[j] = seen)
                    THEN /\ owner' = [owner EXCEPT ![j] = r]
                         /\ leaseExp' = [leaseExp EXCEPT ![j] = now + LeaseDur]
                         /\ claim' = [claim EXCEPT ![r] = [job |-> j, until |-> now + LeaseDur]]
                         /\ recStart' = [recStart EXCEPT ![r] = now]
                         /\ loop' = [loop EXCEPT ![r] = "recovering"]
                    ELSE UNCHANGED <<claim, recStart, owner, leaseExp, loop>>
    /\ UNCHANGED <<now, offset, alive, crashes, pendRenew, pendScan, held, handler, status, outcomes>>

\* Handler.Recover has returned: Store.Classify writes the outcome if the claim still holds.
ClassifyDone(r) ==
    /\ alive[r] /\ loop[r] = "recovering"
    /\ LET j == claim[r].job
       IN IF Active(j) /\ (~ClassifyCAS \/ (owner[j] = r /\ leaseExp[j] = claim[r].until))
          THEN /\ status' = [status EXCEPT ![j] = "classified"]
               /\ outcomes' = [outcomes EXCEPT ![j] = @ + 1]
          ELSE UNCHANGED <<status, outcomes>>
    /\ claim' = [claim EXCEPT ![r] = [job |-> NoJob, until |-> 0]]
    /\ loop' = [loop EXCEPT ![r] = "scanning"]
    /\ UNCHANGED <<now, offset, alive, crashes, pendRenew, pendScan, held, handler, todo, recStart, owner, leaseExp>>

(* runner.go execute after Handler.Run returns: Store.Finish only if the context was not cancelled,
   then release drops the job from held. *)
HandlerReturn(r, j) ==
    /\ alive[r] /\ handler[r][j] \in {"running", "cancelled"}
    /\ handler' = [handler EXCEPT ![r][j] = "done"]
    /\ held' = [held EXCEPT ![r] = @ \ {j}]
    /\ IF handler[r][j] = "running" /\ Active(j) /\ (~FinishChecksOwner \/ owner[j] = r)
       THEN /\ status' = [status EXCEPT ![j] = "succeeded"]
            /\ outcomes' = [outcomes EXCEPT ![j] = @ + 1]
       ELSE UNCHANGED <<status, outcomes>>
    /\ UNCHANGED <<now, offset, alive, crashes, loop, pendRenew, pendScan, todo, claim, recStart, owner, leaseExp>>

\* The process dies: its handlers stop with it, its rows stay as they are.
Crash(r) ==
    /\ alive[r] /\ crashes < MaxCrashes
    /\ alive' = [alive EXCEPT ![r] = FALSE]
    /\ crashes' = crashes + 1
    /\ held' = [held EXCEPT ![r] = {}]
    /\ handler' = [handler EXCEPT ![r] = [j \in Jobs |-> IF @[j] = "none" THEN "none" ELSE "done"]]
    /\ loop' = [loop EXCEPT ![r] = "idle"]
    /\ pendRenew' = [pendRenew EXCEPT ![r] = FALSE]
    /\ pendScan' = [pendScan EXCEPT ![r] = FALSE]
    /\ todo' = [todo EXCEPT ![r] = {}]
    /\ claim' = [claim EXCEPT ![r] = [job |-> NoJob, until |-> 0]]
    /\ UNCHANGED <<now, offset, recStart, status, owner, leaseExp, outcomes>>

Next ==
    \/ Tick
    \/ \E r \in Replicas :
         \/ RenewAll(r) \/ ScanStart(r) \/ ScanNext(r) \/ ClassifyDone(r) \/ Crash(r)
         \/ \E j \in Jobs : HandlerReturn(r, j)

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* Properties. *)

\* While a live replica runs a job's handler and has not been told to stop, it holds the job's lease and no
\* other replica is classifying the job.
RunnerKeepsItsJob ==
    \A r \in Replicas, j \in Jobs :
        (alive[r] /\ handler[r][j] = "running") =>
            /\ owner[j] = r
            /\ ~\E s \in Replicas \ {r} : alive[s] /\ loop[s] = "recovering" /\ claim[s].job = j

\* A replica never classifies a job whose handler it is itself running (recover skips held jobs).
NoSelfRecover ==
    \A r \in Replicas : ~(alive[r] /\ loop[r] = "recovering" /\ handler[r][claim[r].job] = "running")

\* Of several replicas recovering at once, exactly one holds the claim on a job (lease.go steal).
OneClaim ==
    \A j \in Jobs : Cardinality({s \in Replicas : alive[s] /\ loop[s] = "recovering" /\ claim[s].job = j}) <= 1

\* A job shows an outcome only after every handler of it has stopped or been told to stop.
NoOutcomeWhileRunning ==
    \A j \in Jobs : ~Active(j) => ~\E r \in Replicas : alive[r] /\ handler[r][j] = "running"

\* A job gets at most one outcome.
OneOutcome == \A j \in Jobs : outcomes[j] <= 1

TypeOK ==
    /\ loop \in [Replicas -> {"idle", "scanning", "recovering"}]
    /\ handler \in [Replicas -> [Jobs -> {"none", "running", "cancelled", "done"}]]
    /\ status \in [Jobs -> {"running", "succeeded", "classified"}]
    /\ owner \in [Jobs -> Replicas]
=============================================================================
