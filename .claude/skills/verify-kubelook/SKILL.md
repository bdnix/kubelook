---
name: verify-kubelook
description: Drive the real Kubelook web console in a browser, the way a user does, against a local stack built from the working tree (console, PostgreSQL, Vault, a kind cluster, the GitHub sign-in stand-in), and capture proof. Use to prove a change to Kubelook's UI, API, credentials, live lists, logs, shells, files or YAML editing works end to end, beyond unit and `web/ui` browser tests.
---

# Verify Kubelook

The surface is the web console at `http://localhost:8080`. This skill builds the working tree into the repository's local
demo stack (`docker-compose.yaml`, `hack/demo/`) under its own Compose project, `kubelook-verify`, and drives it with
Playwright journeys in `journeys/`. Every script below is in `.claude/skills/verify-kubelook/scripts/` and runs from any
directory.

What the stack holds: Kubelook on PostgreSQL (`hack/demo/kubelook.yaml`), Vault in dev mode with the mount
`kubernetes/demo` and roles `devops-role` (cluster-admin) and `viewer-role` (view), the sign-in stand-in playing GitHub,
and the kind cluster `kubelook-demo` with the namespace `shop`: Deployments `web`, `orders` (JSON logs, `order processed`),
`worker` (busybox, `/data/hello.txt`), CronJob `report`, ConfigMap `shop-settings` (`region: eu-west`), Secret
`payment-gateway` (`apiKey: demo-not-a-real-key`). Users: `alice` (both roles) and `bob` (`viewer-role` only).

Other surfaces, not covered here: the CLI subcommands (`bin/kubelook migrate|audit-cleanup|version`), the Helm chart
(`make chart-test`, `make it-up`), and the Prometheus metrics endpoint.

## Isolation

- One instance per machine. The host ports `8080`, `8200` and `8300` are fixed, so `launch.sh` refuses to start when anything
  else publishes them. If the user's own demo (Compose project `kubelook-demo`) runs, it refuses and you ask the user. Never
  stop the user's demo yourself.
- The overlay `compose.verify.yaml` gives this skill its own network, PostgreSQL volume and image tags, so it never
  overwrites the user's demo images or database.
- The kind cluster `kubelook-demo` is shared with the user's demo: `hack/demo/toolbox.sh` hardcodes its name. Launch reuses
  it if it exists and records in `.state/created-cluster` only a cluster it created; cleanup deletes only that one. Journeys
  that change the cluster restore it in a `finally`.

## Launch

```bash
.claude/skills/verify-kubelook/scripts/launch.sh
```

It needs Docker running (on macOS: `open -a OrbStack`, then wait for `docker info`). It builds the images from the
working tree, with the commit (`<sha>` or `<sha>-dirty`) baked in, and runs `docker compose up --wait`. It waits until the
toolbox is healthy (kind cluster ready, `shop` workloads applied, Vault configured, the stand-in primed with alice) and
`/readyz` answers 200, then runs the doctor. It ends with `READY at http://localhost:8080`. The first run takes 5 to 10
minutes, and later runs 1 to 2. Launch again after every code change: the image is what gets driven, not your source.

## Doctor

```bash
.claude/skills/verify-kubelook/scripts/doctor.sh
```

Read-only. It checks Docker, that the user's demo is not up, that this skill started the instance, that each service is
running, that the toolbox is healthy, that port 8080 belongs to `kubelook-verify`, the kind node, `/readyz`, the Vault mount, and that the
running build (`/kubelook version`) matches the working tree's commit. It ends with `DOCTOR OK`, or `DOCTOR FAILED` after the
`FAIL` lines. Run it first whenever anything looks off. A build mismatch means: run `launch.sh` again. On a dirty tree a
match cannot tell old uncommitted edits from new ones, so relaunch after every edit.

## Drive

```bash
.claude/skills/verify-kubelook/scripts/drive.sh                                  # every journey
.claude/skills/verify-kubelook/scripts/drive.sh journeys/pod-logs.spec.ts        # one file
.claude/skills/verify-kubelook/scripts/drive.sh -g "kubeconfig"                  # by title
```

`drive.sh` installs `@playwright/test` and Chromium on first use, refuses to run when the doctor fails, and passes its
arguments to `playwright test`. The feature map in `features/` says which journey covers what. To prove a new change, add a
journey (or a test in an existing file) that does what a user does, using `journeys/helpers.ts`:

- `signIn(page, user)`, `signInWithToken(page, user)`: GitHub sign-in through the stand-in as `alice` or `bob`, then the
  user's Vault token pasted into the `Vault token` field.
- `openDemo(page)`: opens `demo` from the rail (`navigation` named `Clusters`).
- `openObject(page, "ns/shop/core/Pod/<name>")`: opens an object's details drawer (`complementary` named `Details`) by URL.
- `podOf("orders")`: the running pod of a `shop` Deployment.
- `kubectl(...)`, `demo("token"|"signin-as"|"kubeconfig", ...)`: the toolbox, for preconditions and for the second view
  of a side effect. The same is on the command line: `scripts/demo.sh kubectl -n shop get pods`.
- `proof(page, info, "step")`: a screenshot and an ARIA snapshot of the current page.
- `guardPage(page)`: collects uncaught page errors and CSP violations. Every journey asserts it is empty.

Prefer roles and accessible names (`getByRole("tab", { name: "YAML" })`), as `test/e2e/tests/journey.spec.ts` does. The
cluster URL prefix is `/c/v%3Ademo/` for the Vault cluster.

## Evidence

Each run writes to `.claude/skills/verify-kubelook/evidence/<run-id>/` (set `VERIFY_RUN_ID`, default the UTC time):
`doctor.txt` (the build that was driven), `run.log`, `proof/<journey>/<step>.png` and `.aria.yml`, `report/index.html`,
and `test-results/*/trace.zip` (`npx playwright show-trace <file>`, from the skill directory). `evidence/` is git-ignored
and cleanup never removes it.

Proof standards:

- Drive the real user path: the sign-in button, the rail, the drawer's tabs. Not the REST API, internal stores or the
  `web/ui` fixtures.
- Capture the action and the resulting state (a `proof` after each step that changes something), not only the final screen.
- Check the side effect from a second view: after a save, `kubectl` reads the object back; after a delete, the list
  updates without a reload.
- No mocks. The only stand-in is the identity provider, which the product's own integration tests also use.
- Report the run ID, the doctor's build line, and which journeys passed. A journey that fails because the seed data lacks
  something is a failure with that reason, never a reason to weaken the journey.

## Cleanup

```bash
.claude/skills/verify-kubelook/scripts/cleanup.sh            # containers, network, PostgreSQL volume; the kind cluster only if launch created it
.claude/skills/verify-kubelook/scripts/cleanup.sh --images   # and the kubelook-verify/* images
```

It removes only what `launch.sh` recorded in `.state/`, never the user's demo, and keeps `evidence/`. Run it after every
failed launch too. Leaving the stack up between journeys of one task is fine: re-run `launch.sh` after code changes.

## Gotchas

- `scripts/lib.sh` uses `BASH_SOURCE`: source it from `bash`, not `zsh` (`bash -c '. scripts/lib.sh; compose logs kubelook'`).
- Server logs: `bash -c '. .claude/skills/verify-kubelook/scripts/lib.sh; compose logs kubelook'`. They are JSON, and audit
  lines carry `"audit":true`, so an action's audit record is proof too.
- Screenshots show little layout styling (rail text overlaps). On 2026-12-02 the stylesheet loaded without CSP errors, so
  that was the app's own state then, not a broken run. If a change was meant to restyle, judge from the screenshots.
- A shell opened on a pod without bash (busybox, as `worker`) tries `/bin/bash`, then `/bin/sh`, but only if no key was sent
  before bash failed. A journey that types at once gets "The shell ended unexpectedly.", so wait for the prompt first.
- On macOS, `Control+Home` does not move Monaco's cursor. Click the line to edit (`.monaco-editor .view-line` with
  `hasText`) and do not count lines from the top. Monaco draws spaces as U+00A0, which `editorText` turns back into spaces.
- Escape closes the details drawer, so never press it to close Monaco's completion popup.
