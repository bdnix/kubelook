# Kubelook verification map

The maintained source for verifying what a Kubelook user can do in the console. Read this index, then use the matching
feature file as the recipe. Each feature has a journey file in `../journeys/` that drives it.

## Baseline preconditions

- `scripts/launch.sh` has run on the current working tree and `scripts/doctor.sh` prints `DOCTOR OK`.
- The console is at `http://localhost:8080`, Compose project `kubelook-verify`, started by this skill (`.state/started`).
- The demo seed data is in place: namespace `shop` with `web`, `orders`, `worker`, `report`, `shop-settings`
  (`region: eu-west`) and `payment-gateway`; Vault users `alice` and `bob`.
- Never drive the user's own demo (Compose project `kubelook-demo`).

## Driving conventions

- Every journey starts in a fresh browser context: signed out, nothing saved in IndexedDB.
- Use roles and accessible names (`getByRole`, `getByLabel`), as the feature files name them.
- Change the cluster only through the console. Use `kubectl` (`scripts/demo.sh kubectl`) for preconditions and for reading the
  result back, and restore what a journey changed in a `finally`.
- Run journeys with `scripts/drive.sh`, never with a bare `npx playwright test` (it sets the run ID and checks the doctor).

## Proof and skip reporting

- `proof(page, info, step)` after each action that changes state, so the evidence shows the action and its result.
- A mutation is proven by a second view: `kubectl` reads it back, or a live list updates without a reload.
- Every journey asserts no uncaught page error and no CSP violation (`guardPage`).
- Report the run ID, the doctor's build line, and each feature ID with pass or fail. An entry point that was not driven
  is reported as not verified, never as verified through another path.

## Feature entry contract

Each feature file has an H1 title, one paragraph on the user-visible behaviour, and exactly four H2 sections in this order:
`Sub-features`, `How to get to it (user POV)`, `Driving it with Playwright`, `Gotchas`.

## Features

- [Sign-in and credentials](./sign-in-and-credentials.md): GitHub sign-in, Vault tokens and their roles, kubeconfig upload,
  reload, sign-out and the saved copy. Journey: `sign-in-and-credentials.spec.ts`.
- [Live resource lists](./resource-lists.md): the Pods list, filtering, and live add and remove. Journey: `resource-lists.spec.ts`.
- [Pod logs](./pod-logs.md): streaming logs in the dock and searching them. Journey: `pod-logs.spec.ts`.
- [Pod shell and files](./pod-shell-and-files.md): an interactive shell and the pod file browser. Journey:
  `pod-shell-and-files.spec.ts`.
- [YAML editing and Secrets](./yaml-and-secrets.md): edit, preview the diff, save, and reveal masked Secret values. Journey:
  `yaml-and-secrets.spec.ts`.

Not yet mapped: workload actions (scale, restart, rollback), node cordon and drain, debug containers, Helm releases, Flux,
the resource map, the ecosystem modules (none of their CRDs are installed in the demo cluster), and `Who can…`.
