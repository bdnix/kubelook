# Development

How to build, test and change Kubelook. [`ci.md`](ci.md) says what each CI job proves; [`spec.md`](spec.md) says what the product is.

## What you need

| Tool | Version | Why |
| --- | --- | --- |
| Go | the `go` line of `go.mod` (1.27.5) | the server |
| Node.js | `web/.nvmrc` (26.15.1) | the web app and its tests |
| Docker | any recent | only for the image and the integration environment |
| A Docker host with cgroup v2 | `docker info --format '{{.CgroupVersion}}'` prints `2` | only for the integration environment: the kubelet of Kubernetes 1.35 and later does not start on cgroup v1 |
| Chromium | Playwright's, or any build | only for the browser tests |

`make tools` installs the two pinned developer tools into `bin/`, golangci-lint and govulncheck, both built from Go source. That is all
everyday development needs: no cluster, Vault, kind or Helm is installed on your machine. `make it-tools` installs kind, kubectl, Helm 4
and Helm 3 (one integration test) into `bin/`, each checked against a published checksum where one exists. Only `make it-up` and
`make chart-test` call it, so you meet it only when you run the integration environment or the chart tests. Then install the web
dependencies once:

```bash
make tools
cd web && npm ci
```

## The commands

| Command | What it does | Passing output ends with |
| --- | --- | --- |
| `make verify` | `lint`, `coverage`, `build`: run it before every push | `VERIFY OK` |
| `make lint` | golangci-lint, ESLint, Prettier check and `tsc` | `LINT OK` |
| `make test-backend PKG=./internal/x/...` | Go tests of one package with `-race -shuffle=on` | `ok` |
| `make test-frontend FILE=src/x.test.tsx` | Vitest, one file or all | `Test Files  N passed` |
| `make coverage` | all unit tests with coverage reports (`coverage.out`, `web/coverage/lcov.info`); Codecov gates them in CI | `COVERAGE OK` |
| `make build` | web build, embed in the Go binary, `bin/kubelook` | `BUILD OK` |
| `make test-ui` | browser tests of the built web app, with the API answered by the tests (`web/ui`), screenshots not compared | `N passed` |
| `make test-ui-screens` | the same inside the pinned Playwright image, as CI runs them, with screenshots compared (needs Docker) | `N passed` |
| `make test-ui-update` | the same, rewriting the screenshot baselines that differ | `N passed` |
| `make image` | the container image `kubelook:dev` | |
| `make it-up` / `make it` / `make it-down` | the integration environment (two Kubelook replicas sharing a database server, one kind cluster, Vault, a sign-in stand-in); the store's tests against that database and the integration tests; remove it | `IT UP` / `INTEGRATION OK` / `IT DOWN` |
| `make e2e` | the browser tests of the whole stack (`test/e2e`); needs `make it-up` | `E2E OK` |
| `make chart-test` | lint, render and assert the Helm chart; needs no cluster, but installs Helm (`make it-tools`) | `CHART OK` |

The web build rewrites `internal/webui/dist`, which the Go build embeds, so never run Make targets in parallel.

### Browser tests need a Chromium

`make test-ui` uses Playwright's Chromium: `cd web && npx playwright install --with-deps chromium`. Where a Chromium is already
installed elsewhere, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to it.

### Screenshots

The UI tests screenshot the gallery (`web/gallery.html`, every shared component in its states) and every screen of the
app on made-up data (`web/demo.html`) at 1440×900 in both themes (`screen()` in `web/ui/screen.ts`). Baselines live in `web/ui/__screenshots__/`. Another
machine draws fonts slightly differently, so screenshots are compared only inside the Playwright image of the version
`web/package.json` pins (`hack/ui-image.sh`), on amd64 everywhere, as CI runs them. After changing how something looks,
run `make test-ui-update`, look at every changed image, and commit them with the change. The gallery and the
demo are built only for the UI tests (`vite build --mode ui`, into `web/dist-ui/`); the production build contains
neither.

To click through the interface without a cluster:
`cd web && npx vite build --mode ui && npx vite preview --mode ui`, then open `/demo.html`.

## Repository layout

```
cmd/kubelook/        the entry point; it only calls internal/app
internal/            all Go code; one package per concern
  app/               command dispatch (local, serve, audit-cleanup, version), wiring, shutdown
  config/ clock/ crypto/ store/ audit/ session/ auth/    foundations
  vault/ kubeconfig/ cluster/ kube/ redact/              credentials and cluster access
  ws/ watch/ logs/ execs/ files/ jobs/ actions/          live data and day-two operations
  helm/ flux/ modules/ resourcemap/ metrics/ certs/      platform features
  telemetry/ egress/ httpapi/ webui/ testutil/           hardening, the HTTP layer, the embedded web app
  apperr/ version/                                       shared error values, the build version
web/                 the React single-page app (src/), its unit tests beside the code, and web/ui (browser tests)
deploy/helm/         the Helm chart
build/netshoot/      the debug image
test/                integration (build tag integration) and e2e (Playwright)
hack/                scripts: tools, the integration environment, chart and screenshot tests, the smoke test of the binaries
docs/                the documentation; docs/plans/ holds the finished implementation plans
PLAN.md              the current implementation plan, with the status of every stage
```

`internal/httpapi` may import any internal package. Handlers stay thin: decode the request, call a package, encode the answer.

## How to change code

- **Test first.** For each change write the failing test, see it fail for the right reason, write the smallest code that passes, then
  clean up. Commit those steps separately: `test(<id>): …`, `feat(<id>): …`, `refactor(<id>): …`, as Conventional Commits.
- **Go conventions.** Anything that depends on time, randomness, the network or another subsystem is an interface passed into a
  constructor (`New(deps Deps)`), and tests use hand-written fakes (`internal/testutil`), not mock frameworks. Time comes from
  `clock.Clock`: lint rejects `time.Now`, `time.Sleep` and tickers outside `internal/clock`. Wrap errors with `%w`, pass `ctx` first,
  and never log secrets, tokens, Secret values, file content or log lines. No package-level mutable state.
- **Tests are deterministic.** No sleeps and no fixed waits: use the fake clock and wait on channels. Maps never reach output in
  iteration order. Go tests run with `-race -shuffle=on`, and packages that start goroutines check for leaks (`goleak`). Integration
  tests wait with `it.Eventually`, never a bare sleep.
- **Web conventions.** Components are functions; shared state lives in `zustand` stores under `web/src/state`, server data goes
  through `@tanstack/react-query` hooks under `web/src/api`. Everything that touches `fetch`, `WebSocket`, `indexedDB`, `Date.now`
  or timers receives it through a parameter or a context, so tests pass fakes. Strings that come from a cluster are rendered as React
  text, never with `dangerouslySetInnerHTML` (an ESLint rule forbids it), and links are made only with `SafeLink`, which accepts
  only `http` and `https`. Monaco and xterm are used only inside `web/src/adapters`.
- **API conventions.** REST under `/api/v1`, JSON with `camelCase` fields, errors as `{"error":{"code","message"}}` through the one
  function `httpapi.writeError`, and an `X-CSRF-Token` on every request that is not `GET`, `HEAD` or `OPTIONS`.
- **Coverage.** Codecov gates it (`codecov.yml`): at least 90% of the backend's and of the frontend's lines, and of the lines a change
  adds or changes. Every exclusion has a reason in a comment next to it, and a new one needs one. Never lower a gate or skip a test to
  get green.
- **Dependencies.** Do not add or upgrade a dependency as part of a feature; Dependabot does upgrades. The exception is a published
  advisory that fails a required check: bump the affected dependency to the nearest fixed version in its own `fix(deps):` commit.

## Adding a configuration key

1. Add the field to `internal/config/config.go` (a `json` tag with the key name), its default in `applyDefaults`, its validation in
   `validate`, and the tests in `internal/config`.
2. Document the key in `docs/configuration.md`. The docs tests (`docs/docs_test.go`, part of the unit tests) fail when a key or an
   environment variable that the code reads is documented nowhere, or a relative link leads nowhere.
3. If the Helm chart should expose it, add a default to `deploy/helm/kubelook/values.yaml` when it needs one: the chart writes every
   top-level key it knows into `config.yaml`, and the strict loader refuses unknown keys. `make chart-test` checks the rendered file.

## Running it

### The whole stack, on your machine

`make it-up` builds the image (or loads the archive named by `KUBELOOK_IMAGE_ARCHIVE`) and starts everything the product talks
to: one kind cluster (`alpha`, Kubernetes 1.37), Vault with tokens, policies and three mounts of that cluster (`teams/alpha`, for the tests of a second Vault, `kubernetes/alpha` and
`kubernetes/beta`, so Kubelook sees two clusters with different roles), a database server (PostgreSQL), an OCI registry, and a
stand-in for Google and GitHub sign-in. Kubelook runs next to them as two replicas sharing that database: replica 1 at `http://localhost:18080` and
`:18081`, replica 2 at `:18082`. `hack/it-kubelook.sh` creates, restarts, stops and kills the
replicas for the tests.
Vault tokens for the test users are in `.it/tokens.env`; the Vault CLI runs inside the container `kubelook-it-vault`; the kubeconfig
of the cluster is `.it/kubeconfig-alpha-host.yaml`. `make it-down` removes it all. The console of this environment
admits the domain `corp.example` (Google) and the organisation `acme` (GitHub); the integration tests announce to the stand-in which
account signs in next (`test/integration/it`).

The cluster runs metrics-server and Flux's source-controller and kustomize-controller for real. The other ecosystem components
are in `test/integration/testdata/ecosystem/`, one directory each: `crds.yaml` holds the definitions of a pinned release, written by
`go run ./hack/ecosystem-crds` (never edited by hand), and `objects.yaml` and `reports.yaml` hold objects with the status their
controller writes; the first lines of each file say which version they come from and how. To move a component to a new version, change
it in `hack/ecosystem-crds/main.go`, run that, and check the objects against what the new version writes.
`hack/it-ecosystem.sh` applies all of it and may be run again at any time.

Run the browser suite before the Go suite (`make e2e && make it`), as CI does: the Go suite's drain test evicts every pod of the
cluster.

The store's and the audit log's tests give each test a database file of its own. With `KUBELOOK_TEST_DATABASE_URL` set to a
database server whose credentials may create databases, each test gets a fresh database there instead; the tests are the same.
`make it` runs them that way against the environment's database server.

### Only the web app

```bash
cd web
npm run dev          # Vite on :5173, proxying /api and /auth to a Kubelook server on :8080
```

Start a server for it with `bin/kubelook serve` (`make build` first), a configuration file and the environment variables of
[configuration.md](configuration.md); `KUBELOOK_CONFIG` points at the file. Sign-in needs an OAuth application or the stand-in of the
integration environment. Most screens are tested without any backend: `web/ui` answers the API calls itself (see
`web/ui/fixtures.ts`), so a new screen starts as a browser test there.

## Tests, by layer

| Layer | Where | Runs in CI as |
| --- | --- | --- |
| Go unit tests | next to the code, `x_test.go` in package `x_test` | `backend` |
| Web unit tests | next to the code, `X.test.tsx` | `frontend` |
| Browser tests of the web app | `web/ui/*.ui.ts` | `frontend-browser` |
| Integration: two replicas of Kubelook, real Vault, real Kubernetes, PostgreSQL | `test/integration` (build tag `integration`) | `e2e` |
| Browser tests of the whole stack | `test/e2e` | `e2e` |
| Helm chart: render and assert | `hack/chart-test.sh` | `deployment` |
| Helm chart: install, and an upgrade that changes the configuration | `test/integration/zzz_chart_test.go` | `e2e` |
| Image: build, smoke test and scan per architecture | `ci.yml` | `build` |
| Binaries of `kubelook local`, started on macOS, Linux and Windows | `hack/local-smoke.sh` | `binaries` |
| Workflows: actionlint and zizmor | `ci.yml` | `pipeline` |

A failing integration test is a product bug: the tests run against the real image, Vault and clusters, with one stand-in for the
identity providers.

## Pull requests

Branch from `main` and open a pull request; never push to `main`. A pull request title is `<type>(<scope>): <what it delivers>`,
and its body says what the change is and how it was verified. Do not put session or tool URLs in commits or pull requests. Every
required check must be green before a merge ([ci.md](ci.md) lists them). Only the merge of the
release pull request publishes anything ([releasing.md](releasing.md)).

`AGENTS.md` has the instructions for coding agents that work in this repository.
