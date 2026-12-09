# Continuous integration

The `CI` workflow (`.github/workflows/ci.yml`) runs on every pull request, in the merge queue (`merge_group`) and on every push to
`main`. Every action is pinned to a commit SHA with its version in a trailing comment, the workflow token is read-only, and only the
release and publishing jobs have write permissions.

## How the pipeline is built

```
pull request / merge queue / main
├── lint-actions
├── test-go
├── test-ui
├── test-ui-browser
├── lint-chart
├── review-dependencies (pull requests and merge queue)
├── build-image
├── test-e2e            (starts its environment at once, then waits for the image of build-image)
└── test-e2e-postgres   (the same)
                                                        │
main only, after every check above passed:              ▼
release ──► publish-image ──► publish-chart
```

- **Each job runs only for the changes it tests.** Every job starts at once and keeps its name (each is a required check). Its
  first step lists the paths it tests (`dorny/paths-filter`, from the pull request's list of changed files); when a pull request
  changes none of them, the job's other steps are skipped and it passes in seconds. Pushes to `main`, the merge queue, the release
  pull request (a branch named `release-please--…`) and changes to the pipeline itself (`ci.yml`, `.github/actions`, the
  `Makefile`) run every job. GitHub's workflow-level `paths:` filter is not used: a workflow it skips leaves its required checks
  pending, which blocks the merge.
- **The integration jobs do not wait for the build to start.** `test-e2e` and `test-e2e-postgres` start the cluster, Vault and
  the sign-in stand-in at once (`make it-env`), wait for the image artifact of `build-image` (failing at once if that job ends
  without one), then start Kubelook (`hack/it-kubelook.sh install`) and test it. `build-image` hands the image over before it
  scans it; a failed scan still fails the build.
- **Build once, without compiling in Docker.** `build-image` compiles the binary on the runner (Go cross-compiles it with CGO off,
  using the job's Go cache) and builds the image from it: the build context `build` replaces the Dockerfile's build stage, so the
  image build only copies the binary in. Pull requests build amd64, which the later jobs test; `main` also builds arm64 for the
  multi-architecture image it publishes. Each image is scanned, the amd64 one smoke-tested, and both are kept as an artifact, so
  what is published is what was tested.
- **Kubelook as a user meets it, on SQLite.** `test-e2e` runs the image as a container next to real Vault, the sign-in stand-in
  and one kind cluster (`hack/it-up.sh`). Vault mounts that cluster twice, as `alpha` and `beta`, so Kubelook sees two clusters
  with different roles. The browser suite and the Go integration suite run against it; the last Go test installs the Helm chart
  into the cluster and upgrades it.
- **What two replicas share, on PostgreSQL.** `test-e2e-postgres` starts the same environment with two Kubelook replicas on
  PostgreSQL (`IT_DATABASE=postgres`) and runs the Go tests with the build tag `itpostgres`: sessions and opened clusters across
  replicas, a replica that stops or dies, a job of a killed replica, the database roles and the key change. The store's queries
  on PostgreSQL are tested by `test-go`, which runs the store and audit tests a second time against a PostgreSQL service.
- **Only Kubelook is tested.** The suites check what Kubelook does with Kubernetes, Vault and PostgreSQL, not those systems
  themselves: one Kubernetes version, no tests of Helm's or Kubernetes' own behaviour, and timings that Kubelook's unit tests
  prove with a fake clock are not waited for in real time.
- **Verified publishing.** After pushing, the publishing jobs verify the signature and the attestations from the registry, run the
  published image, and pull the published chart back and render it.

## Jobs and what each proves

| Job ID | Name in the checks list | Proves |
| --- | --- | --- |
| `lint-actions` | Lint GitHub Actions workflows | actionlint finds no error in the workflows; zizmor finds no security problem (template injection, excessive permissions, unpinned actions) |
| `test-go` | Lint & test Go code | `golangci-lint` is clean; Go unit tests pass with `-race` and shuffled order; total statement coverage meets the Go threshold; the store and audit tests also pass on PostgreSQL; `govulncheck` finds no reachable vulnerability |
| `test-ui` | Lint & test UI code | ESLint, Prettier and the TypeScript checks pass; web unit tests pass; coverage meets the web thresholds; `npm audit` finds no high or critical production advisory |
| `test-ui-browser` | UI tests in Chrome | The built web app works in a real browser, with the API answered by the tests (`web/ui`) |
| `lint-chart` | Lint & render Helm chart | The chart lints and renders with every values file in `deploy/helm/kubelook/ci`; the rendered objects have the required properties; the rendered `config.yaml` loads with the application's strict loader; invalid combinations fail; `ct lint` is clean |
| `build-image` | Build & scan image | The image builds from the binary compiled on the runner, runs `version`, runs as `65532:65532`, has no shell, and has no fixable HIGH or CRITICAL vulnerability (Trivy); amd64 on pull requests, amd64 and arm64 on `main` |
| `test-e2e` | Integration & e2e tests | Kubelook (one replica on SQLite) works against real Vault and a real Kubernetes cluster: sign-in, the Vault path, kubeconfig clusters, live data and day-2 operations, Helm jobs, the browser suite, and the Helm chart installs, becomes ready and rolls out a configuration change |
| `test-e2e-postgres` | Integration tests on PostgreSQL | Two replicas on PostgreSQL share sessions and opened clusters, survive the other one stopping or dying, interrupt a dead replica's job with a retry offer; the database roles and the key change work |
| `review-dependencies` | Review dependency changes | The change adds no dependency with a high-severity advisory (pull requests and the merge queue; not on pushes to `main`) |
| `release` | Prepare release | On `main` only, after every check passed: keeps the release pull request up to date, or creates the tag and the GitHub release when that pull request was merged ([releasing.md](releasing.md)) |
| `publish-image` | Publish container image | On `main` only: pushes the tested amd64 and arm64 builds as one image (`main`, `sha-<commit>`, and the version tags on a release), signs it, attests provenance and an SBOM per architecture, and verifies all of it from the registry |
| `publish-chart` | Publish Helm chart | On `main` only: publishes the chart pinned to that image's digest, pulls it back and renders it, and on a release attaches it to the GitHub release |

There is no aggregate gate job: branch protection requires the check jobs directly, and `release` lists them in `needs`.
Adding or renaming a required job means updating both.

Locally: `make it-up && make e2e && make it` runs the real-system tests on SQLite with one replica (needs Docker with cgroup v2;
`make it-down` removes the environment); `IT_DATABASE=postgres make it-up it` runs the two-replica tests on PostgreSQL, and
`make verify` runs lint, unit tests with coverage and the build.

## Other workflows

- `netshoot` (`.github/workflows/netshoot.yml`): on a push to `main` that changes `build/netshoot/**`, publishes
  `ghcr.io/bdnix/kubelook-netshoot:<tag>` for `linux/amd64` and `linux/arm64`, with a report-only Trivy scan and a provenance
  attestation. A new netshoot release arrives as a Dependabot pull request on the `FROM` line.

## Coverage rules

Coverage is enforced by the configuration, which is the only source of truth: `.testcoverage.yml` for Go (total statement coverage,
and the excluded paths) and `web/vite.config.ts` for the web app (thresholds and excluded paths). Each exclusion has its reason in a
comment there; a new exclusion needs one too.

## Updating a pinned action

Resolve the commit of a tag, using the `^{}` line when it exists (annotated tags):

```bash
git ls-remote https://github.com/<owner>/<repo> 'refs/tags/<tag>^{}' 'refs/tags/<tag>'
```

Then write `uses: <owner>/<repo>@<sha> # <tag>`. Dependabot rewrites both the SHA and the comment; keep that format exactly.

## Repository-owner settings

These cannot be applied from the repository and must be set by an owner:

- Protect `main`; require pull requests, and turn on the merge queue (the workflow runs on `merge_group`).
- Require these checks: `Lint GitHub Actions workflows`, `Lint & test Go code`, `Lint & test UI code`,
  `UI tests in Chrome`, `Lint & render Helm chart`, `Build & scan image`, `Integration & e2e tests`, `Integration tests on
  PostgreSQL` and `Review dependency changes`.
- Keep the secret `GH_PAT` (the token release-please uses) as an environment secret of `production` ([releasing.md](releasing.md)).
- Keep the environment `production` restricted to `main`; the release and publishing jobs and the `netshoot` workflow use it.
- Restrict who can push to `main`, and disallow force pushes to it.
- Enable the dependency graph and Dependabot alerts (`review-dependencies` fails without the dependency graph).
- Set the default workflow permissions of GitHub Actions to read-only.
