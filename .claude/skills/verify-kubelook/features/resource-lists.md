# Live resource lists

A user opens a cluster, picks a kind in the `Resources` navigation, filters the list, and sees objects appear and disappear
as the cluster changes, without reloading.

## Sub-features

- `list-pods` lists the pods of every namespace.
- `list-filter` narrows the list by name.
- `list-live-add` shows a new pod without a reload.
- `list-live-remove` drops a deleted pod without a reload.

## How to get to it (user POV)

- Open `demo` from the rail, then choose `Pods` in the `Resources` navigation.
- Type into the searchbox `Filter Pods`.

## Driving it with Playwright

Preconditions:

- `scripts/doctor.sh` prints `DOCTOR OK`.
- No pod `verify-live-pod` in `shop` (the journey deletes a leftover one first).

- **Open the list.** `signInWithToken`, `openDemo`, then the link `Pods` inside `navigation` `Resources`. The `grid` named
  `Pods` shows `podOf("orders")`.
- **Filter.** Fill `searchbox` `/Filter Pods/` with `verify-live-pod`. The grid has no such row.
- **Live add.** `kubectl -n shop run verify-live-pod --image=busybox:1.37 --restart=Never -- sleep 3600`. The row appears.
- **Live remove.** `kubectl -n shop delete pod verify-live-pod --wait=false`. The row disappears (allow 60 s).
- **Proof.** `proof()` after each of the three states. Run: `scripts/drive.sh journeys/resource-lists.spec.ts`.

## Gotchas

- Use `busybox:1.37` for test pods: the kind node already has it, so the pod starts without a pull.
- Always delete the test pod in a `finally`: the kind cluster is shared with the user's demo.
