# Pod logs

A user opens a pod's details, opens its logs in the dock at the bottom of the page, watches new lines stream in, and
searches them with highlighted matches.

## Sub-features

- `logs-open` opens the logs of a pod in the dock from the drawer's `Logs` tab.
- `logs-stream` shows lines as the container writes them.
- `logs-search` highlights matches of a search term.

## How to get to it (user POV)

- Open a pod (its row, or `/c/v%3Ademo/ns/shop/core/Pod/<name>`), choose the tab `Logs`, then `Open logs for <pod>`.
- In the dock, type into `Search`.

## Driving it with Playwright

Preconditions:

- `scripts/doctor.sh` prints `DOCTOR OK`.
- The `orders` pod is running. It writes `{"level":…,"msg":"order processed",…}` every 2 seconds.

- **Open.** `openObject(page, "ns/shop/core/Pod/" + podOf("orders"))`, tab `Logs`, button `Open logs for <pod>`. The
  `region` `Dock` has the tab `Logs: <pod>`.
- **Stream.** The dock shows `order processed`.
- **Search.** Fill the dock's `Search` with `processed`. The first `mark` in the dock reads `processed`.
- **Proof.** `proof(page, info, "logs-with-search")`. Run: `scripts/drive.sh journeys/pod-logs.spec.ts`.

## Gotchas

- `orders` takes its `REGION` from `shop-settings` only at start. A journey that edits the ConfigMap does not change the
  logs until the pod restarts.
