# Continuous integration

The `CI` workflow (`.github/workflows/ci.yml`) runs on every pull request, in the merge queue (`merge_group`) and on every push to
`main`. Every action is pinned to a commit SHA with its version in a trailing comment, the workflow token is read-only, and only the
release and publishing jobs have write permissions.

## How the pipeline is built

```
pull request · merge queue · push to main
Plan ─┬─ Stage 1: Backend: lint and unit tests · Frontend: lint and unit tests · Deployment: lint and render
      │           Pipeline: lint · Dependencies: review
      │              └── Coverage: upload (after Backend and Frontend) ──► Codecov: codecov/project/backend,
      │                                                                    codecov/project/frontend, codecov/patch
      └─ after stage 1 passed: Build: image and scan ──► End-to-end: full stack
                               Frontend: browser tests
merge queue and main, after Build:  Binaries: run on each system
main, after every job passed:  Release: prepare ─┬─ Release: publish image ──► Release: publish deployment   (a release only)
                                                 ├─ Release: publish binaries
                                                 └─ after the three: Release: check
```

- **Plan decides what a change needs.** It lists the files a pull request changes (`dorny/paths-filter`) and says which jobs
  test them. A job that is not needed is skipped without starting a runner, and GitHub counts a skipped job as passed. Pushes to
  `main`, the merge queue, the release pull request (a branch named `release-please--…`) and changes to the pipeline itself
  (`.github/**`, `Makefile`, `hack/**`, `codecov.yml`) run every job. GitHub's workflow-level `paths:` filter is not used: a
  workflow it skips leaves its required checks pending, which blocks the merge.
- **Fail fast.** Stage 1 is the static checks and unit tests: no services, no browser. If any of it fails, nothing after it starts:
  no image is built, no browser starts, no environment comes up.
- **Coverage gates live in Codecov.** The Coverage job uploads the unit-test reports of the parts that were tested, under the flags
  `backend` and `frontend`, and asks Codecov to report. `codecov.yml` sets the gates: each part at least 90% of its lines
  (`codecov/project/backend`, `codecov/project/frontend`) and at least 90% of the lines a change adds or changes
  (`codecov/patch`). A part that was not tested keeps its last report (carryforward); a change that touches no backend or frontend code
  gets an empty upload that passes the statuses.
- **Build once, without compiling in Docker.** `build` compiles the binary on the runner (Go cross-compiles it with CGO off, using
  the job's Go cache) and builds the image from it: the build context `build` replaces the Dockerfile's build stage, so the image
  build only copies the binary in. Pull requests build amd64, which End-to-end tests; `main` also builds arm64 for the
  multi-architecture image a release publishes. Each image is smoke-tested and scanned before it is handed over, so what is
  published is what was tested.
- **The binaries of `kubelook local`** are built for macOS, Linux and Windows in the merge queue, on `main`, and on pull requests that
  change the pipeline. `binaries` then starts one of them on each system (`hack/local-smoke.sh`).
- **Kubelook as a user meets it.** `e2e` runs the image as two replicas sharing a database server, next to real Vault, the sign-in
  stand-in and one kind cluster (`hack/it-up.sh`). Vault mounts that cluster as `alpha` and `beta`, so Kubelook sees two
  clusters with different roles. In it metrics-server and Flux run for real; of the other ecosystem components (cert-manager, KEDA,
  External Secrets, the Vault Secrets Operator, Gateway API, Trivy Operator, Karpenter) it has the real definitions
  and objects as their controllers write them (`hack/it-ecosystem.sh`). The browser suite runs first; then `make it` runs the store's and the audit log's tests against
  that database server, and the Go integration suite, including what two replicas share (sessions and opened clusters, a replica
  that stops or dies, a job of a killed replica) and the key change. Its last test installs the Helm chart into the cluster and
  upgrades it.
- **Only Kubelook is tested.** The suites check what Kubelook does with Kubernetes, Vault and its database, not those systems
  themselves: one Kubernetes version, no tests of Helm's or Kubernetes' own behaviour, and timings that Kubelook's unit tests
  prove with a fake clock are not waited for in real time.
- **Only a release publishes**, with the release version ([releasing.md](releasing.md)). After pushing, the publishing jobs verify
  the signature and the attestations from the registry, run the published image, and pull the published chart back and render it.

## Jobs and what each proves

Job names name a part of the product or of the process, never a language or a tool, so a change of tools needs no rename.

| Job ID | Name in the checks list | Runs when | Proves |
| --- | --- | --- | --- |
| `plan` | Plan | always | Which jobs the change needs |
| `backend` | Backend: lint and unit tests | backend code, `go.mod`/`go.sum`, its lint config, or any Markdown changed | `golangci-lint` is clean; unit tests pass with `-race` and shuffled order; `govulncheck` finds no reachable vulnerability; the docs tests (`docs/docs_test.go`) find every configuration key and environment variable documented and every relative link valid |
| `frontend` | Frontend: lint and unit tests | `web/**` changed | ESLint, Prettier and the TypeScript checks pass; unit tests pass; `npm audit` finds no high or critical production advisory |
| `deployment` | Deployment: lint and render | `deploy/**`, `ct.yaml` or `internal/config/**` changed | The chart lints and renders with every values file in `deploy/helm/kubelook/ci`; the rendered objects have the required properties; the rendered `config.yaml` loads with the application's strict loader; invalid combinations fail; `ct lint` is clean |
| `pipeline` | Pipeline: lint | the pipeline changed | actionlint finds no error in the workflows; zizmor finds no security problem |
| `dependencies` | Dependencies: review | pull requests and the merge queue | The change adds no dependency with a high-severity advisory |
| `coverage` | Coverage: upload | after Backend and Frontend passed or were skipped | Codecov received the reports and was asked to report |
| `build` | Build: image and scan | after stage 1, when anything in the image or its tests changed | The image builds from the binary compiled on the runner, runs `version`, runs as `65532:65532`, has no shell, and has no fixable HIGH or CRITICAL vulnerability (Trivy) |
| `frontend-browser` | Frontend: browser tests | after stage 1, when `web/**` changed | The built web app works in a real browser, with the API answered by the tests (`web/ui`) |
| `e2e` | End-to-end: full stack | after Build | Kubelook, as two replicas sharing a database server, works against real Vault and a real Kubernetes cluster, and `kubelook local` against that cluster: sign-in, the Vault path, kubeconfig clusters, live data and day-2 operations, the platform features (metrics, resource map, Flux, every module), Helm jobs, also from an OCI registry, the browser suite, sessions and jobs shared by the replicas, the key change, the store's queries on the database server, and the Helm chart installs, becomes ready and rolls out a configuration change |
| `binaries` | Binaries: run on each system | after Build, in the merge queue, on `main` and when the pipeline changed | On macOS, Linux and Windows, the archive a release publishes unpacks, `kubelook local` starts, its link signs in, and it serves the web app |
| `release` | Release: prepare | push to `main`, after every job passed | Keeps the release pull request up to date, or creates the tag and the GitHub release when that pull request was merged ([releasing.md](releasing.md)) |
| `publish-image` | Release: publish image | a release was cut | Pushes the tested amd64 and arm64 builds as one image with the release version, signs it, attests provenance and an SBOM per architecture, and verifies all of it from the registry |
| `publish-cli` | Release: publish binaries | a release was cut | Attaches the binaries for macOS, Linux and Windows that Build made to the GitHub release, with checksums and provenance |
| `publish-deployment` | Release: publish deployment | a release was cut | Publishes the chart with the release version, pinned to that image's digest, pulls it back and renders it, and attaches it to the GitHub release |
| `check-release` | Release: check | a release was cut | Every binary, the checksums and the chart are attached to the GitHub release. It also runs when a publishing job was skipped |

`e2e` took 5 min 0 s on 2026-12-28, when the ecosystem components and their tests were added; before that, 3 min 20 s.

There is no aggregate gate job: branch protection requires the jobs directly, and `release` lists them in `needs`. Adding or
renaming a required job means updating both.

Locally: `make verify` runs lint, the unit tests (the docs tests included) with coverage, and the build;
`make it-up && make e2e && make it` runs the real-system tests (needs Docker with cgroup v2; `make it-down` removes the
environment).

## Other workflows

- `netshoot` (`.github/workflows/netshoot.yml`): on a push to `main` that changes `build/netshoot/**`, publishes
  `ghcr.io/bdnix/kubelook-netshoot:<tag>` for `linux/amd64` and `linux/arm64`, with a report-only Trivy scan and a provenance
  attestation. A new netshoot release arrives as a Dependabot pull request on the `FROM` line.

## Coverage rules

Codecov holds the gates (`codecov.yml`): at least 90% of each part's lines and of the lines a change adds or changes. What is not
product code is excluded there (Go) and in `web/vite.config.ts` (the web app), each exclusion with its reason in a comment; a new
exclusion needs one too.

## Updating a pinned action

Resolve the commit of a tag, using the `^{}` line when it exists (annotated tags):

```bash
git ls-remote https://github.com/<owner>/<repo> 'refs/tags/<tag>^{}' 'refs/tags/<tag>'
```

Then write `uses: <owner>/<repo>@<sha> # <tag>`. Dependabot rewrites both the SHA and the comment; keep that format exactly.

## Repository-owner settings

These cannot be applied from the repository and must be set by an owner:

- Protect `main`; require pull requests, and turn on the merge queue (the workflow runs on `merge_group`).
- Require these checks: `Plan`, `Backend: lint and unit tests`, `Frontend: lint and unit tests`, `Deployment: lint and render`,
  `Pipeline: lint`, `Dependencies: review`, `Coverage: upload`, `Build: image and scan`, `Frontend: browser tests`,
  `End-to-end: full stack`, `codecov/project/backend`, `codecov/project/frontend` and `codecov/patch`.
- Keep the secret `CODECOV_TOKEN` as an Actions secret and a Dependabot secret, so that Dependabot's pull requests upload too.
- Keep the secret `GH_PAT` (the token release-please uses) as an environment secret of `production` ([releasing.md](releasing.md)).
- Keep the environment `production` restricted to `main`; the release and publishing jobs and the `netshoot` workflow use it.
- Restrict who can push to `main`, and disallow force pushes to it.
- Enable the dependency graph and Dependabot alerts (`Dependencies: review` fails without the dependency graph).
- Set the default workflow permissions of GitHub Actions to read-only.
