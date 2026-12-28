# Spike findings

Written answers to the spec's "To confirm in the spike" list. Each section has the result, how it was checked, the date and the consequence for the plan. A row marked **open** is answered by the step named in it.

## Helm 3 release managed by Kubelook (Helm 4)

- **Result:** works on both kind clusters (Kubernetes 1.35 and 1.37). A release installed with the Helm 3.22.1 CLI is listed by Kubelook with its notes, masked manifest and values; an upgrade through Kubelook (revision 2) stays on client-side apply (no field moved to a server-side-apply manager); a rollback through Kubelook to revision 1 gives revision 3; the Helm 3 CLI then shows revision 3 `deployed`, three history entries and `greeting: one`; an uninstall through Kubelook removes it.
- **How it was checked:** `TestHelm_ReleasesMadeByHelm3_AreManagedThroughKubelookAndStayManageableByHelm3` in the `test-e2e` job (Helm 4.3.1 SDK, Helm 3.22.1 CLI).
- **Date:** 2026-11-20
- **Consequence for the plan:** none; this was required (A31) and it holds. The same run found that the Helm 4 SDK refuses to run an action without a wait strategy; the adapter now sets the CLI default (hooks only).

## YAML save conflict rate on a busy object

- **Result:** not measured. How often the Kubernetes API answers 409 is a property of Kubernetes and of the cluster's load, not of
  Kubelook, so no test records it. What Kubelook does with a 409 is tested: the save is refused with a conflict banner and the user
  reloads or diffs (`internal/httpapi` and `web/src/features/editor` unit tests).
- **Date:** 2026-11-24
- **Consequence for the plan:** behaviour is not changed: a full PUT with a conflict banner.

## Trivy rescans after report deletion

- **Result:** answered for all twelve kinds from the source of the Trivy Operator v0.37.0. Deleting a report makes the operator scan again for nine of them, and not for three.

  | Kind | Scanned again after a delete? | Why |
  | --- | --- | --- |
  | `VulnerabilityReport`, `ExposedSecretReport` | yes | The workload controller owns them, looks for reports of the current pod spec and submits a scan job when one is missing and none is running (the exposed-secret check only when that scanner is on) |
  | `ConfigAuditReport`, `RbacAssessmentReport`, `InfraAssessmentReport`, `ClusterConfigAuditReport`, `ClusterRbacAssessmentReport`, `ClusterInfraAssessmentReport` | yes | The resource and node controllers own them and look for a report before scanning (read on 2026-11-20 from the `main` branch) |
  | `ClusterVulnerabilityReport` | yes, while the cluster's SBOM report exists | The operator's cluster controller owns it through the `ClusterSbomReport` of the cluster, finds it missing and submits a scan job (`pkg/operator/cluster.go`, `reconcileKbom`) |
  | `SbomReport` | no | The workload controller owns it, so a delete wakes it, but it looks only for vulnerability and exposed-secret reports and stops when it finds them (`pkg/vulnerabilityreport/controller/workload.go`). The SBOM comes back with the workload's next vulnerability scan |
  | `ClusterSbomReport` | no | A missing one is ignored. That of the cluster comes back when a node or a core component changes or the operator restarts; one of an image with the next scan that writes it |
  | `ClusterComplianceReport` | no | A missing one is ignored (`pkg/compliance/clustercompliancereport.go`). The object also holds the benchmark's definition (`spec`), so a delete removes that too, until the operator's manifests or chart are applied again |

  `ClusterExposedSecretReport` is not a kind of the operator, so it is not offered.
- **How it was checked:** read from `aquasecurity/trivy-operator`: v0.37.0 on 2026-12-28, for the kinds of the first row and the last four; `main` on 2026-11-20 for the other six. No rescan was watched in a cluster: the scan jobs need the vulnerability database.
- **Date:** 2026-12-28
- **Consequence for the plan:** the dialog's "Not confirmed for this kind: the operator may not create the report again." is right for three kinds and too careful for `ClusterVulnerabilityReport`. Open for the owner: Rescan should not be offered for `ClusterComplianceReport`, because it deletes the benchmark's definition.

## Where Kyverno reports violations

- **Result:** in `PolicyReport` and `ClusterPolicyReport` of `wgpolicyk8s.io/v1alpha2`, as the console assumes (A24): one report per object, named by the object's UID, with the policy's name in `results[].policy` and `result: fail`. The same with Kyverno 1.19.2 (`ClusterPolicy` of `kyverno.io`) and 1.20.0 (`ValidatingPolicy` of `policies.kyverno.io`).
- **How it was checked:** both versions ran in a kind cluster with one policy that a pod violates, and the reports were read back. Those of 1.19.2 are the fixtures of `test/integration/testdata/ecosystem/kyverno`, which `TestPolicies_KyvernoAndGatekeeperViolations` and the browser suite read.
- **Date:** 2026-12-28
- **Consequence for the plan:** the violations are right. But Kyverno 1.20 no longer executes the policies of `kyverno.io` and refuses to create them, and the console lists only those. On a cluster with Kyverno 1.20 the Permissions and policy page shows no policies. Open for the owner: list the kinds of `policies.kyverno.io` too.

## Flux: a failed object is also reconciling

- **Result:** when a reconciliation fails, Flux's controllers set `Ready=False` and leave `Reconciling=True` with the reason `ProgressingWithRetry` until a retry succeeds.
- **How it was checked:** source-controller and kustomize-controller v1.10.3 run in the integration cluster with an OCIRepository and a Kustomization that fail (`test/integration/testdata/ecosystem/flux/reconciled.yaml`).
- **Date:** 2026-12-28
- **Consequence for the plan:** a bug was fixed: such objects were shown as Reconciling, and the dashboard counted them as in progress, never as failed.

## Open watch or shell after credential expiry

- **Result:** answered by Kubelook's own behaviour, which is unit-tested with fakes and the fake clock; how a real API server treats
  an expired token is a property of Kubernetes and is not tested. A cluster credential is re-minted before it expires
  (`TestToken_NearExpiry_RemintsAndAudits`, `TestRunRefresher_RemintsActiveClustersAndStopsAfterSessionEnds`). When the API server
  still answers 401, the watch hub backs off and reconnects with a fresh client instead of failing the view
  (`TestHub_WatchErrorEventUnauthorized_BacksOffAndReconnectsWithoutFailing`, `TestHub_ListUnauthorized_RetriesAfterTheBackoff`); a
  shell whose stream ends shows the standard message and offers a new shell (`web/src/features/shell/shell.test.tsx`).
- **Date:** 2026-11-24
- **Consequence for the plan:** a bug was fixed: a 401 used to fail the watch for good, because it was mapped to "forbidden".

## Cluster mounts in a Vault namespace

- **Result:** open — the owner must answer; not applicable to the test Vault.
- **How it was checked:** not checkable here.
- **Date:** —
- **Consequence for the plan:** if yes, add `vault.namespace` (sent as `X-Vault-Namespace`) in a follow-up step using the same TDD pattern as Step 2.5.

## U1: minting credentials on Vault 2.2.1

- **Result:** works. Vault 2.2.1 mints service account tokens on both kind clusters (Kubernetes 1.35 and 1.37) through `kubernetes/<cluster>/creds/<role>`, with a role bound to `cluster-admin` and one bound to `view`. The two policy results of plan §2 held too: a token lists only the mounts its policies allow, and a `create`-only grant does not count as `update`.
- **How it was checked:** `hack/vault-setup.sh` (it runs on every `make it-up`) and `TestVault_Discovery_…`, `TestVault_Open_…`, `TestVault_ViewerRole_…` and `TestVault_Remint_…` in the `test-e2e` job.
- **Date:** 2026-11-20
- **Consequence for the plan:** none. Mounts need the `itops` namespace to exist in the cluster, or minting fails.

## OCI install

- **Result:** works. Kubelook installs a chart from an OCI registry (`oci://…` and a version) as a job; a version the registry does not have fails the job and installs nothing.
- **How it was checked:** `TestHelm_InstallFromAnOCIRegistry` against the registry container of the integration environment (Distribution 3.1.5, https with a CA that Kubelook's containers trust). Registries that need a login are not tested.
- **Date:** 2026-12-28
- **Consequence for the plan:** none. Helm speaks only https to a registry, so one with a private CA needs that CA in Kubelook's trust store (`SSL_CERT_DIR` or `SSL_CERT_FILE`).
