# Kubelook plan 2: from a working engine to a usable product

Written 2026-11-26. Source of truth for *what* the product is: [`docs/spec.md`](docs/spec.md). This file says what is
still to be done, in what order, and where each part stands. The first plan is archived in
[`docs/plans/20261126-021417-plan.md`](docs/plans/20261126-021417-plan.md); its conventions still apply (see §3).

## §1 Why this plan exists

All 11 pull requests of the first plan are merged. A review of the code and of the running console on 2026-11-26 found:

- **The engine is complete and sound.** Sign-in, Vault discovery and credential minting, kubeconfig upload, sessions on
  several replicas, the watch hub, logs, shells, the file browser, editing, actions, durable jobs, Helm, audit, redaction,
  telemetry and the Helm chart work, and the core of it is proven against real Vault and real kind clusters
  (63 integration tests, 9 browser tests of the whole stack).
- **There is no usable interface.** The spec describes the structure of the screen but not how it looks, and no step of
  the first plan designed it. The web app has 224 lines of CSS: a grid skeleton and the log viewer. Tables do not lay out
  as tables, the cluster rail is 4rem wide and overlaps the sidebar, the dock covers the sidebar, the home page is the
  placeholder "Choose a cluster", and Settings has no link. Every capability can be reached, but not comfortably.
- **One feature is only half wired.** After an OIDC kubeconfig's refresh token rotates, the server prepares a new sealed
  copy (`GET /api/v1/credentials/pending`, `POST /api/v1/credentials/pending/ack`), but the web app never fetches it, so the
  saved kubeconfig stops working at the next sign-in.
- **The platform features are proven only against fakes.** Resource map, cluster overview, metrics, Flux views, Karpenter,
  Gateway API, Vault Secrets Operator, cert-manager, KEDA and External Secrets views, Kyverno and Gatekeeper, taints,
  set image, CronJob trigger, PVC expand, bulk delete/restart/label, field filter, export, palette, node shell and Helm
  from OCI have unit and stand-in UI tests only.
- **Small leftovers:** code reachable only from tests, test fixtures inside `web/src`, one stale package name in
  `docs/development.md`, and a 404 on the StorageVersionMigration list seen on a Kubernetes 1.37 cluster.

The root cause of all of it is the same: every step was accepted on its own tests, and nothing checked the product as a
user meets it. This plan adds that check (§3.2) and fixes what it finds.

## §2 How to use this plan

1. Work through the stages in the order of the status board (§4). A stage is one pull request unless it says otherwise.
2. **Status is kept in this file.** Each stage and each step has a `Status` field with one of these values:

   | Status | Meaning |
   | --- | --- |
   | `todo` | Not started |
   | `in progress` | Work has started on the stage's branch |
   | `in review` | The pull request is open and CI is green; waiting for the owner |
   | `blocked` | Cannot go on; the reason is written next to the status |
   | `done` | Merged to `main` (steps: committed and pushed with `make verify` green) |
   | `dropped` | The owner decided against it; the reason is written next to the status |

   Update the status in the same pull request as the work: set the stage to `in progress` in its first commit, update each
   step as it is finished, and set the stage to `in review` when the pull request is marked ready. The owner (or the
   agent, when told the pull request was merged) sets `done` on `main`. The status board in §4 and the `Status` line of
   the stage must always agree.
3. Never start a stage before the stage it depends on is `done`, except where §4 says they may run side by side.
4. Decisions that are the owner's are listed in §5. A step that needs an open decision is `blocked` until it is made;
   do not guess.
5. When the last stage is `done`, archive this file as `AGENTS.md` describes.

## §3 Conventions

### 3.1 Inherited

Everything in §5 (Conventions) and §6 (Test strategy) of the archived plan still applies: test first (Red, Green,
Refactor, each committed), `make verify` must print `VERIFY OK` after every step, push after every step, Conventional
Commits, no fixed waits in tests, no lowered thresholds, no skipped tests, dependencies only as §3.3 below allows.
Step IDs in this plan are `<stage>.<step>` with the prefix `U` (for example `U3.2`), so commits read `test(U3.2): …`.
Pull request titles are `<type>(stage <n>): <what it delivers>`.

### 3.2 New: every stage is checked as a user meets it

The first plan's tests proved each piece separately. From now on a stage that changes what a user sees is finished only
when all of these hold:

1. **Screenshot tests.** Each screen the stage touches has a Playwright screenshot test in `web/ui` (stand-in API, fixed
   data, fixed viewport 1440×900, both themes). Baselines are generated in CI's container image, never on a laptop, with
   `make test-ui-update` (Stage 3 adds it), and committed in the same pull request. A changed baseline is reviewed as an
   image in the pull request.
2. **The user walkthrough.** The walkthrough of §6 is a set of Playwright tests in `web/ui` (stand-in API, fixed data),
   one test per step, each with a screenshot of the screen it ends on.
3. **No dead ends.** Every new screen is reachable by clicking from the home page; the pull request names the click path.
4. **Wiring check.** Every API endpoint and WebSocket channel the stage adds is called by the web app, and a browser
   test exercises that call (no endpoint that only unit tests reach).
5. **One review of finished screens (D17).** The owner is never shown a blank or half-built screen and does not approve
   screenshots one by one. When every screen of the stage is finished, the owner gets a version to click through on the
   stand-in data and one page with a picture of every screen in both themes, and answers with one list of changes.

### 3.4 New: the design lives in code

The interface is designed in code (D8, decided again 2026-12-14), not in a design tool or in Markdown wireframes:

- **The design is the running screen.** Each component, the shell and each screen is built with Mantine, run against the
  stand-in API of `web/ui` with the fixture names of §6, and shown as a Playwright screenshot at 1440×900 in both themes.
  What the owner approves is what ships.
- **The gallery.** A page outside the production bundle, served only to the UI tests (U2.1), shows the tokens (colours,
  status colours, type, spacing, radius) and every shared component in each of its states. Tokens and components are
  designed there before screens use them.
- **One source for the tokens.** The Mantine theme object in `web/src/theme/` is the only place a token's value is
  written. `docs/ui-spec.md` says what each token is for and does not copy the values.
- **`docs/ui-spec.md`** holds what a picture does not show: density, keyboard behaviour, empty, loading and error text,
  what each screen reads from which API, and the screen inventory with the click path to each screen. The committed screenshot baselines (§3.2.1) are the pictures; nothing is exported to `docs/`.
  `docs/spec.md` stays the source of truth for *what the product does*.
- **The owner reviews the finished interface once (D17)**, as §3.2.5 says. The look itself ("slate", D3) and the
  components of Stage 2 are approved already.
- **No design tool.** The Figma file made in U2.0 is no longer used, and nothing in the repository reads it.

### 3.3 Dependencies

The dependency rule of the archived plan holds: add or change a dependency only where a step names it and the owner has
agreed in §5. Advisory-driven bumps stay allowed as before. Agreed so far: `@mantine/core`, `@mantine/hooks` (D1a) and
`@fontsource-variable/inter` (D2) and `@tabler/icons-react` (D15) in U2.2.

## §4 Status board

| Stage | Title | Kind | Depends on | Status | Pull request |
| --- | --- | --- | --- | --- | --- |
| 0 | Housekeeping: archive plan 1, this plan | code + docs | – | done | [#42](https://github.com/bdnix/kubelook/pull/42) |
| 1 | Finish what is half done, remove leftovers | code | 0 | done | [#45](https://github.com/bdnix/kubelook/pull/45) |
| 2 | Design direction in code: screenshot tests, theme, components | code + docs | 0 | done | [#81](https://github.com/bdnix/kubelook/pull/81) |
| 3 | The whole interface: shell and every screen | code | 2 | done | [#84](https://github.com/bdnix/kubelook/pull/84) |
| 9 | Prove the platform features on real systems | code | 1 | done | [#86](https://github.com/bdnix/kubelook/pull/86) |
| 11 | Follow-ups to Stage 9: palette, Trivy, Kyverno | code + docs | 9 | done | [#87](https://github.com/bdnix/kubelook/pull/87) |
| 12 | Users bring their own Vaults | code + docs | 11 | done | [#88](https://github.com/bdnix/kubelook/pull/88) |
| 13 | `kubelook local`: run it on a laptop | code + docs | 12 | done | [#89](https://github.com/bdnix/kubelook/pull/89) |
| 10 | Documentation refresh, owner acceptance | code + docs | 3, 9, 11, 12, 13 | in progress | [#91](https://github.com/bdnix/kubelook/pull/91) |

Stages 1 and 9 do not touch the interface and may run side by side with stages 2 and 3 (on their own branches);
everything else runs in the order of the table. Stages 4–8 were folded into Stage 3 on 2026-12-25 (D17); their numbers
are not used again.

## §5 Owner decisions

| # | Decision | Needed by | Options | Status |
| --- | --- | --- | --- | --- |
| D1 | How the interface is styled | U2.2 | (a) plain CSS with custom properties, as the first plan chose (no new dependency); (b) a headless component library (for example Radix primitives) plus our CSS; (c) a full component library | **decided 2026-11-26: (c) a full component library**; which one is D1a |
| D1a | Which component library | U2.2 | Mantine, PatternFly, MUI, Chakra UI | **decided 2026-11-26: Mantine** (`@mantine/core`, `@mantine/hooks`, and further `@mantine/*` packages only where a step names them) |
| D2 | A self-hosted UI font for stable screenshots and a consistent look (for example Inter, OFL licence, served from the app because the CSP allows only `font-src 'self'`) | U2.2 | yes (one font package) / no (system fonts, screenshots tolerate font differences) | **decided 2026-11-26: yes, bundle Inter** (`@fontsource-variable/inter`) |
| D3 | Visual reference for the design | U2.2 | Freelens, Headlamp, the Kubernetes Dashboard, or "none, design from the spec" | **decided 2026-11-26: Headlamp; reversed 2026-12-14: Kubelook must not look like Headlamp. Decided 2026-12-24: "slate"**, a quiet developer tool: cool slate greys, white or near-black pages, one cobalt accent (`src/theme/theme.ts`). Chosen from three candidates (slate, Mantine's stock look, violet) after seeing each as a token sheet and as a mock of the pods screen |
| D4 | When the user has exactly one cluster, open it directly instead of showing the home page | U3.3 | yes / no | **decided 2026-11-26: yes**, land on that cluster's overview; the home page stays reachable from the logo and breadcrumb |
| D5 | Add `deadcode` (golang.org/x/tools) to CI so code reachable only from tests fails the build | U1.5 | yes / no | **decided 2026-11-26: no**; U1.3 removes today's leftovers and code review watches for new ones |
| D7 | Which ecosystem components the integration environment installs in Stage 9 (each adds minutes to CI) | U9.1 | CRDs + fixtures only; real where cheap; everything real; two tiers | **decided 2026-11-26: two tiers.** Every pull request: CRDs and fixture objects for every module, with metrics-server and Flux running for real. Before a release candidate: a separate job installs every component for real (Karpenter stays CRDs and fixtures) and runs the same tests |
| D8 | Where the interface is designed | U2.0 | in Figma / in Markdown wireframes under `docs/ui/` as the plan first said / in code | **decided 2026-11-26: in Figma; decided again 2026-12-14: in code (§3.4).** Figma allows a View seat on the Starter plan 20 MCP read calls a month, too few for one screenshot per approval; a paid Full seat was the other option |
| D8a | Where the Figma file lives | U2.0 | – | superseded 2026-12-14 by D8: the design is in code |
| D8b | Component library in Figma | U2.1 | – | superseded 2026-12-14 by D8: the design is in code |
| D8c | Map React components to Figma components with Code Connect | U3.3 | yes / no | superseded 2026-12-14 by D8: the design is in code |
| D9 | How much real infrastructure the integration tests stand up (reviewed against Argo CD, Freelens, Headlamp, Kubernetes Dashboard and k9s on 2026-11-26) | U1.2, U9.1 | keep it all / keep a thin real-cluster layer and use fixtures and fakes for the rest | **decided 2026-11-26: a thin layer.** Real kind clusters stay for Kubernetes API behaviour (discovery, RBAC, watch, exec, files, Helm), the chart install test and a few browser tests. The identity stand-in as a Kubernetes OIDC issuer, and real installs of ecosystem components, are not built; fixtures copied from the real controllers stand in. Heavy jobs run only when relevant paths change. Nothing new is added to the integration environment until the existing one has run reliably |
| D10 | Is a single Kubelook replica on SQLite enough, so PostgreSQL and the multi-replica tests can go | U1.6 | yes / no (keep PostgreSQL for several replicas) | **decided 2026-11-26: no, keep PostgreSQL support.** It stays in the code, the chart and the docs, but the PostgreSQL and multi-replica integration tests (PostgreSQL container, host cluster running the chart on two replicas) do not run on every pull request: they run when paths that can affect them change, and before a release candidate (U1.6) |
| D12 | Which cluster credentials Kubelook accepts | U1.1, U1.2, U1.7 | Vault and static kubeconfigs only / also OIDC `auth-provider` kubeconfigs | **decided 2026-12-08: Vault and static kubeconfigs only** (an embedded client certificate or bearer token). OIDC `auth-provider` kubeconfigs are not supported: their refresh path, the pending browser copies and U1.1 and U1.2 are removed (U1.7). The revert of 2026-11-26 that kept them (`76f9a01`) misrecorded the owner |
| D13 | How much CI runs on a pull request | – | – | **decided 2026-12-09: only what tests Kubelook, and only for the changes it tests.** No tests of Kubernetes, Vault, PostgreSQL or Helm themselves (one Kubernetes version, one kind cluster mounted twice in Vault, Kubelook as containers); each job checks its own paths in its first step and passes in seconds when unaffected (no separate detection job; GitHub's workflow `paths:` filter would leave required checks pending); the integration jobs start their environment while the image is built; the image is built from a natively compiled binary, arm64 only on `main`; the two-replica tests have their own job, and the store's queries are tested on PostgreSQL by the unit tests (docs/ci.md). Supersedes the single-job layout of U1.6 and the path trigger of D10 |
| D14 | How Kubelook treats its database | – | – | **decided 2026-12-09: as one SQL database reached through one URL.** `KUBELOOK_DATABASE_URL` (`sqlite:` for a file, the default; `postgres://` for a server) is the only database setting; `database.driver` and `database.sqlitePath` are gone, and nothing outside `store.Open` asks which database it is. The chart describes needs (a URL Secret, a volume for a file database), the integration environment always uses a database server with two replicas, and the same store tests run against a file or a server. Kubelook no longer creates database roles: the roles script and `database.rolesSecret` are removed, and docs/database.md gives least-privilege credentials as guidance |
| D15 | Which icon set the interface uses (the CSP forbids remote images, so icons are bundled) | U2.2 | Tabler icons (`@tabler/icons-react`, MIT, the set Mantine's docs use) / no new dependency (text glyphs and hand-drawn SVGs) / another set | **decided 2026-12-14: Tabler icons** |
| D16 | Whether the dock holds editor tabs, as `docs/spec.md` promised | U3.6 | build them (an object's YAML editor open in the dock, kept across navigation) / drop them (YAML is edited in the drawer) | **decided 2026-12-25: drop them.** No walkthrough step needs them (step 8 edits in the drawer) and they would enlarge U3.6; they can return as a feature of their own |
| D17 | How the rest of the interface is built and reviewed | U3 | six stages, each screenshot approved one at a time / everything in one pass, one review | **decided 2026-12-25: everything in one pass.** The staged plan showed the owner blank and half-built screens and made the owner the bottleneck. Stages 3–8 become one stage and one pull request; the owner reviews once, when every screen is finished |
| D18 | What the cluster lists show | U3.9 | grouped by where the access comes from / one list with the source in a column / clusters only | **decided 2026-12-27: clusters only.** Kubelook is for looking at clusters; how the user signs in to one is not the main thing. The home page and the rail are one list, favourites first, with no source and no role column. Where the role is chosen: D20 |
| D19 | The look of the overviews and charts | U3.9 | keep the lists of text / dashboards with icons, colours and charts | **decided 2026-12-27: dashboards with icons, colours and charts, and an overview for every kind.** Shown in the demo first, then built into the app. Charts over time read the cluster's Prometheus through `GET …/metrics/series`, which checks the user's right to list what is shown; a cluster without one shows the usage of the moment. The owner's clusters have a Prometheus |
| D20 | Where the role of a cluster with several Vault roles is chosen | U3.9 | in the cluster rail / asked when the cluster is opened | **decided 2026-12-27: asked when the cluster is opened**, before anything of it is read, also when it is the only cluster (D4); the rail has no role pickers. Asked once per user and cluster: the server keeps the answer for all later sessions, and a switch replaces it. The role in the top bar is a menu to switch later: the server drops what it knew of the old role and the app reads its lists again |
| D21 | The brand in the interface | U3.9 | – | **decided 2026-12-27.** The owner's assets are in `branding/`. The mark and the word are in the top bar and on the sign-in page, the patterns of the launch banners behind it, and the brand's navy, blues and teal take the place of the slate greys and cobalt of D3. The vector files are traced pictures of up to 3.5 MB, so the interface uses small cut-outs made from the originals |
| D22 | How credentials are added | U3.9 | both forms side by side / the type first, then its form | **decided 2026-12-27: the type first, then only the fields that type needs**, on the first run and in Settings |
| D23 | The interface font beside the logo | U3.9 | keep Inter and part the two / a font like the logo's | **decided 2026-12-27: Figtree in place of Inter (D2)**, the closest free typeface to the logo's letters that still reads well small (OFL, served from the app), and a line between the logo and the breadcrumbs |
| D24 | The light scheme | U3.9 | white / the blue of the logo | **decided 2026-12-27: the blue of the logo**: a navy-to-blue top bar, tinted rail and sidebar, a pale blue page with white cards |
| D25 | Who updates the database schema | U3.9 | a setting, a command and separate database users / the app alone | **decided 2026-12-27: the app alone, when it starts.** Upgrading is starting the new version. One database user, for audit records too; the built-in SQLite database takes no settings and Kubelook creates it; no `migrate` command, no hook Job, no `migrateOnStart`, no separate credentials, and never SQL to run by hand. Replicas that start together wait for the one that migrates |
| D26 | Whether the console offers a Trivy rescan | U11.2 | keep it / keep it for some kinds / remove it | **decided 2026-12-29: remove it.** The Trivy Operator has no such command; the button deleted the report and hoped for a new one. The console adds no features to third-party tools. Reports have the ordinary Delete |
| D27 | Whether Kyverno and Gatekeeper have a view of their own | U11.3 | follow Kyverno's new policy kinds / keep the views / none | **decided 2026-12-29: none.** Their policies, constraints and reports are custom resources like any other, under Custom Resources. The page they shared is now only about ServiceAccounts and is called Permissions |
| D28 | What the command palette offers | U11.1 | kinds and a few views / every page | **decided 2026-12-29: every page**: also Overview, Helm, Flux, Resource Map and the modules the cluster has |
| D29 | How Karpenter's events are shown | U11.4 | sorted into scale up, scale down, drift and errors / one plain list / not at all | **decided 2026-12-29: one plain list called Events.** The sorting guessed from words in the event's name. Karpenter, the Vault Secrets Operator and Gateway API keep their pages |
| D30 | Which Vaults users may use | U12.1 | the server's one / any, several at once | **decided 2026-12-29: any, several at once**, in every deployment. `vault.address` becomes the suggested one. A signed-in user may enter any address unless `vault.allowedAddresses` lists the permitted ones (off by default); addresses that are not the operator's, and the clusters found through them, are under the egress guard like kubeconfigs |
| D31 | Whether Kubelook runs on a laptop | U13 | a server only / also a local command | **decided 2026-12-29: also a local command**, `kubelook local`: no sign-in, no configuration file, reads the user's kubeconfig directory (configurable), and Vaults can be added in the browser |
| D32 | How Kubelook treats Istio | U10.1b | nothing / on the resource map / pages of its own | **decided 2026-12-30: on the resource map.** The owner routes with VirtualService, so the map shows Gateway, VirtualService and Service. No pages of its own, as for Kyverno (D27) |
| D33 | When a session ends | – | activity recorded by the server / a fixed time only / what the browser reports | **decided 2027-01-02:** after 30 minutes in which the user did nothing (`session.idleTimeout`), and 6 hours after sign-in at the latest (`session.maxLifetime`). The browser says with its answer to the ping how long the user has done nothing; the server decides, and keeps no state per user. Only visible tabs are connected: a hidden one is disconnected after 3 minutes (`session.hiddenTabTimeout`), without exceptions, so its shells end and file transfers are ordinary requests |
| D34 | Whether Kubelook watches over Vault | – | a health check and retries / neither | **decided 2027-01-02: neither.** Kubelook asks a Vault only for what a user does, as seldom as possible, and is no monitor of other people's systems |
| D35 | What a live list sends | – | whole objects / the fields it shows | **decided 2027-01-02: the fields it shows**, compressed. Each column names the fields it reads (`web/src/kinds`), and the whole object is read when somebody opens it |
| D36 | Where the state of a long action is kept | – | a copy in the database with leases and recovery / the cluster | **decided 2027-01-02: the cluster.** Helm changes, drains and bulk actions run on the replica of their tab, which hears of them over its connection. After a crash the release and the node themselves show what is left, with the way out of it. The jobs in the database, their leases, their recovery and the list that was asked for every 3 seconds are gone |

## §6 The user walkthrough

A person who has not used Kubelook before does these, without help, in a Kubelook of their own. The walkthrough tests of
§3.2.2 follow the same steps against the stand-in API, with the names below as fixture data, and every step produces a
screenshot (§3.2.2). Each step that needs a hint is a
defect of the stage that owns that screen.

1. Sign in.
2. Add a Vault token.
3. See which clusters the token gives, and open `prod`.
4. Find the pods of the namespace `shop` and tell which are healthy.
5. Read the logs of `orders`, show only the errors, and pause the stream.
6. Open a shell in `worker` and list `/data`.
7. Open `/data/hello.txt` in the file browser, change it and save it.
8. Edit the ConfigMap `shop-settings`, preview the change and save it.
9. Scale the Deployment `web` to 3, then restart it.
10. Reveal the value of the Secret `payment-gateway`.
11. Find the cluster overview and say whether anything is failing.
12. Find Settings, switch to the dark theme, and replace the Vault token.
13. Sign out.

---

# Stage 0 — Housekeeping

**Status:** done · **Pull request:** [#42](https://github.com/bdnix/kubelook/pull/42) · **Depends on:** –

**Goal.** Close the first plan properly and put this plan in place.

| Step | What | Status |
| --- | --- | --- |
| U0.1 | Archive the first plan with `git mv` to `docs/plans/20261126-021417-plan.md`; repoint the comments that cite its steps (`deploy/helm/kubelook/Chart.yaml`, `hack/docs-check.sh`, `hack/vault-setup.sh`, `hack/it-chartrepo.sh`, `hack/chart-test.sh`) | done |
| U0.3 | This plan as `PLAN.md` | done |
| U0.4 | `docs/development.md`: remove the package `internal/overview`, which does not exist, list `certs`, `apperr` and `version`; describe `PLAN.md` and `docs/plans/` | done |
| U0.5 | `AGENTS.md`: "the next pull request" is the first stage of §4 whose status is not `done`; keep the status board up to date as §2 says | done |
| U0.6 | Commit on a branch, push, open the pull request, CI green | done |

**Acceptance.** `make verify` → `VERIFY OK`; `hack/docs-check.sh` → `DOCS OK`; CI green.

---

# Stage 1 — Finish what is half done, remove leftovers

**Status:** done · **Pull request:** [#45](https://github.com/bdnix/kubelook/pull/45) · **Depends on:** 0

**Goal.** No feature is half wired, and no production code exists only for tests.

| Step | What | Status |
| --- | --- | --- |
| U1.1 | **Re-sealed kubeconfig copies reach the browser.** Red: a unit test of `useRestore` (or a new `usePendingCredentials`) that, after `GET /api/v1/credentials/pending` returns `{items:[{label, sealed}]}`, replaces the stored copy of that label in IndexedDB and then calls `POST /api/v1/credentials/pending/ack` with the labels; a UI test in `web/ui/credentials.ui.ts` where the stand-in API returns a pending item after a cluster opens, a reload follows, and the restore sends the new sealed copy. Green: fetch pending items after a cluster open and after restore, store, acknowledge. Decide in the step's test which moment fetches (after every `open` of a kubeconfig cluster, and once after restore) | dropped (D12): OIDC kubeconfigs are removed, so nothing re-seals a kubeconfig (U1.7) |
| U1.2 | **Integration proof of U1.1.** An OIDC kubeconfig against a kind cluster whose API server trusts the identity stand-in as an OIDC issuer (add `--oidc-issuer-url` and friends to the alpha cluster's kind config; the stand-in already issues ID tokens), with a refresh token the stand-in rotates. The test opens the cluster, forces a refresh, and checks that `GET /credentials/pending` returns a copy that restores in a new session. If the kind API server cannot reach the stand-in's issuer over HTTPS, mark this step `blocked` with the reason and keep U1.1's UI test as the proof | dropped (D12): removed with U1.1 (U1.7) |
| U1.3 | **Finish what is half done in the code, remove what is left over.** Whether a test reaches a piece of code says nothing about it. For each piece of code that no production path uses, find out from the spec and the first plan what it was meant for: if it is an unfinished feature, finish it (test first); if it is a leftover, delete it. When it is unclear, ask the owner and change nothing. Candidates found by the review: `cluster.Credentials.VaultToken`, `kube.Access.CanExec`, `kube.Discovery.Has`, `helm4.Adapter.WorkDir`, the droppable queue of `internal/ws` (`Conn.SendDroppable`, `Conn.Dropped`, `queue.pushDroppable`, `queue.evict`, `queue.dropped`) and its metric, web `lib/diff.ts` `hasChanges`, `state/csrf.ts` `useCsrf`, `state/theme.ts` `useTheme`, `lib/filter/evaluate.ts` `evaluate`; test helpers inside the production tree (`web/src/features/helm/fixtures.ts`, `web/src/kinds/testing.ts`) move under `web/src/test/`. Outcome: the droppable queue is finished (the resource map sends its graph frames droppable); `hasChanges` is finished (`SavePreview` uses it); `VaultToken`, `CanExec`, `Discovery.Has`, `WorkDir`, `useCsrf`, `useTheme` and `evaluate` were leftovers and are removed (`WorkDir` stays as a test accessor); the two helper files are moved. Review of #45: `SendDroppable` could drop the newest graph, so the droppable queue is replaced by latest frames (`Conn.SendLatest`): a newer graph replaces the one still queued and counts as dropped, nothing evicts it, and a full queue with none queued closes the channel as `slow_consumer` | done |
| U1.4 | **The StorageVersionMigration page.** Cause (read in the Kubernetes 1.37 source): `storagemigration.k8s.io` is a group the kube-apiserver serves itself (`v1` by default), but the web's list of built-in groups lacked it, and `lifecycle.k8s.io`. The sidebar offered its kinds under Custom Resources and the page looked up a CustomResourceDefinition that cannot exist, which answers 404. Red: a test that the kinds of every group of the 1.37 kube-apiserver are not custom resources. Green: both groups added to the built-in set | done |
| U1.5 | **Dead code check in CI** (needs D5). `hack/deadcode.sh` runs `deadcode` pinned in `hack/install-tools.sh` against `./cmd/...` and fails on any unreachable function outside `internal/testutil` and interface methods listed in an allowlist with a reason each; a `knip`-style check for `web/src` exports (only if D5 extends to web). Added to `make lint` | dropped (D5 = no) |
| U1.6 | **PostgreSQL and multi-replica tests off the default pull request path (D9, D10).** The integration environment has two sizes: `IT_DATABASE=sqlite` (default, one replica) and `postgres` (two replicas on PostgreSQL, with the Go tests carrying the build tag `itpostgres`). CI job `test-e2e` (no new job, no rename) runs the SQLite pass on every pull request, and it then runs the PostgreSQL pass as further steps on pushes to `main`, on the release-please pull request, and on a pull request that changes a path that can affect what the replicas share (`hack/ci-select-postgres.sh` decides, as D10 says). Updates `docs/ci.md`, `docs/development.md` and the README | done |
| U1.7 | **Remove OIDC kubeconfigs (D12).** Red: a kubeconfig with any `auth-provider` is rejected at upload with a clear message, as `exec` plugins are. Green: remove the OIDC refresh (`internal/cluster/oidc.go`), the pending browser copies (`GET /api/v1/credentials/pending`, `POST /api/v1/credentials/pending/ack`) and the web code of U1.1; update `docs/spec.md`, `docs/deployment.md` and `docs/security-review.md`. A saved OIDC kubeconfig is skipped on the server and dropped by the browser at the next restore, so no migration is needed | done |
| U1.8 | **The verify-kubelook skill carries its own stack.** The local demo is gone (`docker-compose.yaml`, `hack/demo/`), and the project skill `.claude/skills/verify-kubelook` was built on it. Its compose file and toolbox move into the skill, so the skill launches as before | done |

**Acceptance.** `make verify`, `make test-ui`, `make it` green; `hack/deadcode.sh` prints nothing (if D5 = yes); §3.2
wiring check holds for the pending-credentials endpoints.

---

# Stage 2 — Design direction in code

**Status:** done · **Pull request:** [#81](https://github.com/bdnix/kubelook/pull/81) · **Depends on:** 0 · **Needs:** D1, D1a, D2, D3, D8

**Goal.** Decide the look of Kubelook once and build it: the screenshot machinery, the Mantine theme in the direction of D3, and every shared component, each approved by the owner as a screenshot (§3.4), so that later stages build screens
from approved parts.

| Step | What | Status |
| --- | --- | --- |
| U2.0 | **The Figma file.** The file exists and the agent can write to it (checked 2026-11-26) | dropped (D8, 2026-12-14): a View seat on the Starter plan allows 20 Figma MCP read calls a month, so the design moved into code. The file stays in the owner's account, unused |
| U2.1 | **Screenshot machinery and the gallery.** `web/ui/screens.ui.ts`, with a helper `screen(page, name)` in `web/ui/screen.ts` that waits for fonts and network idle, disables animations, and calls `toHaveScreenshot` in both themes at 1440×900; `make test-ui-update` regenerates baselines inside the CI Playwright image (`mcr.microsoft.com/playwright:v<pinned>`), so baselines match CI; the `ui-tests` job uploads the diff images when a screenshot differs. The gallery (§3.4) is a second page of the Vite build that the UI tests open and the production bundle does not contain (a test checks the built `dist`) | done |
| U2.2 | **Mantine and the theme.** Add `@mantine/core`, `@mantine/hooks`, `@fontsource-variable/inter` and `@tabler/icons-react` (D15). `MantineProvider` with a theme in `web/src/theme/` in the visual direction of D3, with Inter (D2). The theme sets the density (rows per screen at 1440×900) and the status colours (ok, warning, error, unknown, pending) for both themes; a unit test checks their contrast ratios against WCAG AA. The user's light/dark setting drives Mantine's colour scheme (replacing `data-theme` in `theme.css`); a UI test serves the app and the gallery with the server's own CSP header and fails on any violation (no inline scripts; inline styles are allowed). The gallery shows the token sheet, which the owner approves in both themes | done: the owner chose slate (D3) from its token sheet and pods screen mock |
| U2.3 | **Components.** jsdom tests of Mantine components render inside a test provider (`web/src/test/render.tsx`). Re-implement the shared components on Mantine, keeping their props where callers depend on them so feature code changes little: button (primary, secondary, danger, icon), input, select, checkbox, tabs, `Field`, `Banner`, `StatusBadge`, usage bar, dialog and confirm dialog (`FocusTrap` users), menu, toast or inline result, and the new `EmptyState` and skeleton loader. `Table` keeps its virtualised core (1,000 pods under 2 s) with Mantine styling; its header, alignment by column type, truncation with tooltip, row selection, sort indicators and row hover are designed here and finished in Stage 4. Each appears in the gallery in its states (default, hover, focus, disabled, loading, error, empty) with a screenshot test, and the owner approves each one at a time. Existing unit tests keep passing or are rewritten for the same behaviour (keyboard, focus, ARIA). Remove the plain CSS the components replace | done. Approved 2026-12-24, in light and dark: the button, and every component on the pods screen mock (`src/gallery/PodsScreen.tsx`): text input, select, checkbox, icon button, badge, status icon, usage bar, the table's header, rows and selection, nav link, breadcrumbs, avatar, tooltip, keyboard hint and the app shell. Components are built to match it. The raw `<select>`s and checkboxes inside feature screens (34) move to `Select` and `Checkbox` in the stage that rebuilds each screen. The labelled field with hint and error was approved 2026-12-24 (gallery `form`). Approved 2026-12-24, on the pods screen in use (gallery `screen-pods-*`): tabs, banner, toast, menu, confirm dialog, empty state and skeleton. Every design of U2.3 is approved and built: button, field, select, checkbox, banner, status badge, error text, usage bar, empty state, loading, dialog (all seven dialogs), menu (all three menus), toast, tabs (four tab lists; the dock's in U7.1) and the table, each in the gallery with a screenshot test. Screenshots compare exactly (threshold 0) |
| U2.4 | **The written companion.** `docs/ui-spec.md` as §3.4 describes: what each token is for, density, keyboard behaviour, empty, loading and error text, and the screen inventory: sign-in, add credentials (first run), home, cluster overview, resource list, details drawer (each tab), create from YAML, settings, jobs panel, dock (logs, shell, editor), pod files page, Helm releases and release details, Flux, resource map, Karpenter, each module, who-can, permissions, not found, no access; for each, the stage that builds it, what it reads from which API, and the click path from the home page. Also what the home page shows (clusters by source with status and role, recent clusters, favourites; D4), how a user reaches Settings, jobs and help, and what the browser title says. Reference it from `docs/spec.md` "UI and UX" | done |

**Acceptance.** The owner has approved the token sheet and every component, one at a time (§3.4); §3.2 holds;
`make verify` and `make test-ui` green with the new screenshots.

---

# Stage 3 — The whole interface

**Status:** done · **Pull request:** [#84](https://github.com/bdnix/kubelook/pull/84) · **Depends on:** 2

**Goal.** Every screen finished in the approved look, delivered in one pull request and reviewed once (D17).

| Step | What | Status |
| --- | --- | --- |
| U3.1 | **The shell.** Top bar (breadcrumbs, namespace filter, palette hint, cluster and role, user menu), collapsible cluster rail and sidebar, banners, resizable drawer and dock, sizes saved per browser | done |
| U3.2 | **Shared pieces.** Page header, section, card, facts list, small table, toolbar: what the screens below are made of | done |
| U3.3 | **Home, first run, sign-in, settings, not found, no access.** One list of clusters with status and Open (D18); favourites; one cluster opens directly (D4); the type of the credentials first, then its form (D22); browser titles; Settings and keyboard help in the user menu, Jobs in the bar at the bottom | done |
| U3.4 | **Lists.** One toolbar row: title with count, search, field filter, saved filters, columns, export and download, create; bulk bar with a selection; loading, empty, error and paused states. The 1,000-row render test still passes. The static mock (`src/gallery/PodsScreen.tsx`) is deleted | done |
| U3.5 | **Details drawer, dialogs and forms.** Header with status and actions; Overview as sections; YAML with its save bar; Events, Related; Secrets; every dialog in one layout | done |
| U3.6 | **Logs, shell and files.** Log toolbar and structured lines; the terminal fills its tab; the file browser as a table with breadcrumbs; the jobs panel | done |
| U3.7 | **Platform pages.** Cluster overview, Helm, Flux, resource map, Karpenter, and every module, permissions and who-can | done |
| U3.8 | **Screens and walkthrough.** A screenshot test of every screen with realistic data; §6 steps 1–13 | done |
| U3.9 | **Review.** The click-through version and the page of pictures go to the owner; the owner's list of changes is worked in: clusters only (D18), dashboards, charts and an overview for every kind (D19), the role asked on opening (D20), the brand (D21), credentials by type (D22), the font (D23), blue in the light scheme (D24) | done |

**Acceptance.** §3.2 holds for every screen; every screen of `docs/ui-spec.md` is reachable by clicking from the home
page; `make test-ui` and `make verify` green; CI green; the owner has reviewed.

---

# Stage 9 — Prove the platform features on real systems

**Status:** done · **Pull request:** [#86](https://github.com/bdnix/kubelook/pull/86) · **Depends on:** 1 · **Needs:** D7

**Goal.** Every feature the spec lists has at least one test against a real system, not only against fakes.

| Step | What | Status |
| --- | --- | --- |
| U9.1 | **Per-pull-request tier (D7).** Into the alpha cluster in `hack/it-up.sh`, pinned by version and digest: **real** metrics-server and Flux (source and kustomize controllers, with a GitRepository or OCIRepository served by the identity stand-in); **CRDs and fixture objects** for cert-manager, KEDA, External Secrets, Gateway API, Kyverno, Gatekeeper, Trivy Operator, the ricoberger Vault Secrets Operator and Karpenter. Fixture objects are copied from what the real controllers write (status, conditions), kept under `test/integration/testdata/ecosystem/`, with the component version they were taken from in a comment. Beta keeps none of them, so the hiding rules stay tested. The integration job must stay within 5 minutes of its current time Outcome: as planned, with these differences. The definitions are the real ones of a pinned release, written by `hack/ecosystem-crds` (no descriptions, very large schemas collapsed). The objects were read back from the real controllers, except those of External Secrets and Karpenter and two of the three Trivy reports, which follow the components' source and documentation (each file says so). Alpha and beta are one cluster since D13, so the hiding rule is tested by taking one component's definition away. Kyverno is 1.19.2, the last release line that executes `ClusterPolicy`. Found and fixed: a kind that only a later version of its group serves was hidden (Karpenter's NodeOverlay, Flux's Alert and Provider) | done |
| U9.1b | **Release tier (D7).** `hack/it-up.sh --ecosystem=real` installs every component for real instead (cert-manager with a self-signed Issuer, KEDA with a cron trigger, External Secrets with the fake provider, Kyverno and Gatekeeper with one violating policy each, Trivy Operator scanning one small image, the Vault Secrets Operator against the test Vault, Gateway API with a controller; Karpenter stays CRDs and fixtures because it needs a cloud). A CI job `integration-tests-ecosystem` runs it with the same tests when a release-please pull request is opened, and must pass before a release candidate is published (`docs/releasing.md`). When it shows a fixture no longer matches the real controller, the fixture is updated in the same pull request | dropped (D9): the release tier of real component installs is not built; U9.1's fixtures are copied from the real controllers instead |
| U9.2 | **API-level integration tests** for: resource map graph (pod → ConfigMap, Secret, PVC; Service → pods; Helm release grouping), cluster overview data, metrics (pod and node usage from metrics-server), Flux dashboard counts and inventory, each module's list and details data, Kyverno and Gatekeeper violations, taints add and remove, set image, CronJob trigger, PVC expand (local-path does not expand: use a StorageClass that allows it, or assert the refusal), bulk delete, restart and label, field filter download, export with formula neutralisation, Helm install from an OCI registry (an OCI chart served by the stand-in or a registry container), node shell (with `nodeShell.enabled`) Outcome: `platform_test.go` and `operations_test.go`. The field filter's download and the export happen in the browser alone, so U9.3 tests them. Found and fixed: a drain failed when a pod's namespace was being deleted | done |
| U9.3 | **Browser tests of the whole stack** (`test/e2e`) for: cluster overview, resource map, Helm releases, Flux dashboard, one module page, the palette, field filter and export Outcome: `platform.spec.ts`, which also fails on any request the server answers with 400. Found and fixed: the sidebar asked for more than the 100 access checks one request may carry and then hid nothing; a Flux object that failed and is retried was shown and counted as in progress | done |
| U9.4 | Update `docs/spike-findings.md` with what the new tests answer (for example the Trivy rescan behaviour for the four unconfirmed report kinds) Outcome: the twelve Trivy kinds, where Kyverno reports violations, Flux's failed objects and the OCI install. Open for the owner: Kyverno 1.20's `policies.kyverno.io` kinds are not listed, and Rescan on a ClusterComplianceReport deletes the benchmark's definition | done |

**Acceptance.** `make it-up`, `make it`, `make e2e` green locally and in CI; CI time of `integration-tests` recorded in
the pull request (and in `docs/ci.md`).

---

# Stage 11 — Follow-ups to Stage 9

**Status:** done · **Pull request:** [#87](https://github.com/bdnix/kubelook/pull/87) · **Depends on:** 9

**Goal.** What the owner decided on the findings of Stage 9 (D26 to D28). Done before Stage 10, whose screenshots and
walkthrough show it.

| Step | What | Status |
| --- | --- | --- |
| U11.1 | **The palette opens every page (D28).** Overview, Helm releases, Flux dashboard, Resource Map and the modules, by the same rules as the sidebar: only what the cluster has and the user may list | done |
| U11.2 | **No Trivy rescan (D26).** The action is gone from the interface and the server; reports have the ordinary Delete | done |
| U11.3 | **No Kyverno and no Gatekeeper view (D27).** The sections and the claims on their kinds are gone, so policies, constraints and reports appear under Custom Resources; their fixtures leave the integration environment; the page is called Permissions | done |
| U11.4 | **Karpenter's events in one list (D29).** "Scaling decisions" becomes "Events": newest first, in Karpenter's words, each with a link to its object | done |

**Acceptance.** `make verify`, `make test-ui`, `make it`, `make e2e` green; CI green.

---

# Stage 12 — Users bring their own Vaults

**Status:** done · **Pull request:** [#88](https://github.com/bdnix/kubelook/pull/88) · **Depends on:** 11 · **Needs:** D30

**Goal.** A user adds tokens of any number of Vaults, each with its address, and sees all their clusters in one list.

| Step | What | Status |
| --- | --- | --- |
| U12.1 | **Several Vaults on the server.** A token is added with an address (none: `vault.address`) and, for that Vault only, optional role names, mount path and credentials namespace. Each Vault has its own expiry, Renew and Remove. `vault.allowedAddresses` limits the addresses. Addresses that are not the operator's, and the API servers of their clusters, are under the egress guard. A token is only ever sent to the address it was added for. An audit record names the identity of the Vault its cluster belongs to | done |
| U12.2 | **Role names are looked up.** Without configured or entered role names, Kubelook lists the roles of each mount where the token may; the configured ones are tried as well | done |
| U12.3 | **The interface.** The form asks for the address (filled in with the server's) and the token, with the optional settings folded away; Settings lists every Vault with its state, Renew, a new token and Remove; banners name the Vault; clusters of the same name show their Vault | done |
| U12.4 | **Whole-stack tests and documents.** An integration test with two Vault addresses, the chart, the spec, the configuration, Vault and security documents | done |

**Acceptance.** `make verify`, `make test-ui`, `make it`, `make e2e` green; CI green.

---

# Stage 13 — `kubelook local`: run it on a laptop

**Status:** done · **Pull request:** [#89](https://github.com/bdnix/kubelook/pull/89) · **Depends on:** 12 · **Needs:** D31

**Goal.** One command, and the browser shows the user's clusters. None of it can be switched on in `kubelook serve`.

| Step | What | Status |
| --- | --- | --- |
| U13.1 | **The command.** Listens on the loopback address only, makes its own key and database in the user's configuration directory, and opens the browser with a one-time private link instead of a sign-in | done |
| U13.2 | **The user's kubeconfigs.** Every kubeconfig of `~/.kube`, or of `--kube-dir` or `KUBECONFIG`, with credential plugins, certificate files and local addresses, which `kubelook serve` keeps refusing | done |
| U13.3 | **Vault.** `--vault-url` fills in the form of Stage 12; the token is only ever entered in the browser | done |
| U13.3b | **A cluster that cannot be reached says so.** Found while trying the command with a stopped cluster: its overview showed zeros and "Everything runs as it should". Every page of such a cluster now says that there is no connection, with Try again; `kubelook local` adds the cause | done |
| U13.4 | **Published** as one file for macOS and Linux with each release; tests and documents | done |

**Acceptance.** `make verify`, `make test-ui`, `make it`, `make e2e` green; CI green.

---

# Stage 10 — Documentation refresh, owner acceptance

**Status:** in progress · **Pull request:** [#91](https://github.com/bdnix/kubelook/pull/91) · **Depends on:** 3, 9, 11, 12, 13

| Step | What | Status |
| --- | --- | --- |
| U10.1 | README with screenshots of the main screens, taken from the screenshot baselines, and badges for the build and the coverage | done |
| U10.1b | **Istio on the resource map (D32).** Gateway, VirtualService and the Services it sends traffic to, by Istio's rule for hosts; the map also opens from the details of a VirtualService | done |
| U10.2 | **Owner acceptance.** The owner does the §6 walkthrough in a Kubelook of their own, against their own clusters, and lists anything that needs a hint; each item is fixed here or becomes a stage of a next plan | todo |
| U10.3 | Archive this plan as `AGENTS.md` describes | todo |

**Acceptance.** The owner accepts; `make verify`, `make test-ui`, `make it`, `make e2e` green; CI green.
