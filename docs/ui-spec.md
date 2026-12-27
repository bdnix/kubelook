# UI specification

The written companion to Kubelook's interface (`PLAN.md` §3.4). The interface is designed in code. The design is the
running screens and the gallery of components (`web/gallery.html`, served only to the UI tests). `web/demo.html` runs the whole app on made-up
data, for the UI tests and for clicking through without a cluster. The pictures of both are the committed screenshot
baselines in `web/ui/__screenshots__`. This file holds what a picture does not show.
`docs/spec.md` says what the product does.

The look is "slate" (decision D3): cool slate greys, a white or near-black page, one cobalt accent, and Inter.

## Tokens

Each value is written only in the Mantine theme, `web/src/theme/theme.ts`. This section says what each token is for.

| Token                                                                       | What it is for                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gray` palette                                                              | Borders, dimmed text, and the surfaces of the light scheme.                                                                                                                                                                                                                        |
| `dark` palette                                                              | The dark scheme: shade 0 is text, shade 7 the page, shade 6 the surfaces, shade 8 the bars.                                                                                                                                                                                        |
| `cobalt` palette, the primary colour                                        | The accent: the one primary button of a view, links, the selected item in a list or menu, the focus ring and progress. Nothing else uses it, so it always means "act here" or "you are here".                                                                                      |
| `red` palette                                                               | Danger buttons (delete, drain, uninstall) and error banners.                                                                                                                                                                                                                       |
| `yellow` palette (amber)                                                    | Warning banners.                                                                                                                                                                                                                                                                   |
| Status colours (`--kl-status-ok`, `warning`, `error`, `unknown`, `pending`) | The colour of a status, shown as text and icon. Each one reads at WCAG 2.2 AA (4.5:1) on every surface of its scheme, and a unit test checks that. A status always has an icon of its own shape and a text, so colour is never the only signal. Field errors use the error colour. |
| Surfaces                                                                    | The backgrounds that text sits on: the page, then cards, the drawer and inputs, then the bars.                                                                                                                                                                                     |
| Font, Inter                                                                 | All interface text.                                                                                                                                                                                                                                                                |
| Monospace font                                                              | Code, kubectl commands, YAML, logs and terminals.                                                                                                                                                                                                                                  |
| Radius, `xs` to `xl`                                                        | `sm` is the default for controls, `md` for cards, `xl` for avatars and round icons.                                                                                                                                                                                                |
| Row height (`--kl-row-height`, 32 px)                                       | The height of a table row.                                                                                                                                                                                                                                                         |

## Density

- A table row is 32 px, so a list shows about 24 rows at 1440×900.
- Controls are Mantine's `sm` size. A table's select boxes are `xs`.
- In a table cell, a usage bar shows only the bar and the percentage. Next to a heading, it also shows "2.6 cores of
  4.0 cores (65%)". A bar turns to the warning colour above 75%.
- Numbers and ages are right-aligned so their digits line up. Every column is as wide as its text needs, up to 220 px,
  and the name gets the room that is left. When room is short, long columns such as Node are
  shortened first; a name keeps enough to tell pods apart, and a status or a number is never cut. After that the table
  scrolls sideways and the row menu stays in view. Long text ends in an ellipsis, with the full text on hover.

## Keyboard

Everything is reachable with the keyboard, and focus is always visible (a cobalt ring).

| Where           | Keys                                                                                                                                                                                                                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anywhere        | `g` then `p` opens the pods of the open cluster. `/` focuses the list's filter. Ctrl+K or Cmd+K opens the command palette. `?` shows the keyboard help.                                                                                                                                         |
| Table           | The arrow keys move the active row; Home and End go to the first and last. Space selects or clears the active row; Shift+Space, or Shift with a click, selects every row from the last one chosen. Enter opens the row in the drawer. The active row is marked while the table has the focus.   |
| Menu            | Enter or a click opens it. The arrow keys move through the items, and Enter runs one. Escape closes it and gives the focus back to its button. A disabled item stays in the list and says why in its title.                                                                                     |
| Dialog          | Tab stays inside the dialog. Focus starts on Cancel in a confirmation, so Enter never confirms by accident, and on the first field in a form. Escape closes the dialog and goes no further, so the drawer or dock behind it stays open. Closing gives the focus back to what opened the dialog. |
| Tabs            | The arrow keys move between tabs and choose them.                                                                                                                                                                                                                                               |
| Command palette | Type to filter. The arrow keys move through the results, Enter opens one, and Escape closes the palette.                                                                                                                                                                                        |

## Empty, loading and error

- **Empty.** Name what is missing and where, say why, and offer what to do next. For example, "No pods in payments",
  then "Pods appear here when a Deployment, StatefulSet or Job starts them.", then "Show all namespaces" and "Create
  from YAML". When a filter hides everything, the text names the filter: "No pods match status=Failed".
- **Loading.** Placeholder lines as wide as the content they stand for. Screen readers hear "Loading…" or what is
  loading ("Loading the terminal…"). A list shows its real header over placeholder rows.
- **Error.** The API's message in an error banner, with a retry where retrying can help. A field's error sits under
  the field, in the error colour, and marks it invalid. Kubelook never echoes back what the user typed into a sign-in
  or credential form.
- **Results of actions.** A toast at the bottom right. A success uses the past tense and names the object ("Restarted
  deployment web"), may add what happens next ("Its 2 pods are being replaced."), and goes away after 6 seconds. A
  failure says what did not happen and why ("Could not drain node-a1", then the reason) and stays until it is closed.
- **Confirmation.** The title asks a question that names the object ("Delete pod web-6f8d2c4b7-q9tll?"). The body says
  what will happen and where. The kubectl command that does the same is shown with a copy button. A danger action is
  red.

## Home page

The home page is one table of the clusters the user can open: the name, the connection status and a direct "Open".
Favourites come first, with a star, then the others by name. Kubelook is for looking at clusters, so the list does not
say how the user gets into one (D18): no source, no role. Only clusters that share a name show the kubeconfig and context
beside it, to tell them apart. When the user has exactly one cluster, Kubelook opens that cluster's overview instead
(D4). The home page stays reachable from the logo and the first breadcrumb.

## The shell

Every page sits in the same frame. Sizes and collapsed parts are remembered per browser.

- **Top bar.** Where the user is (Clusters, the cluster, the page, the open object), then the namespace filter, the
  command palette, the cluster with the role it was opened with, and the user menu. The namespace filter shows only on
  the pages it narrows: lists of namespaced kinds and the resource map.
- **Cluster rail.** The same list as the home page, favourites first, without groups (D18). The state of a connection has its own shape
  as well as its colour: a filled circle is connected, a ring is not opened, a diamond is disconnected. A Vault cluster
  with more than one role has its role picker below it. Collapsed, the rail shows two letters per cluster, with the full
  name and state in a tooltip; roles and favourites are changed in the expanded rail.
- **Resource sidebar.** Shown inside a cluster. Each section opens and closes, and a button in the top bar hides the
  whole sidebar. A kind stays marked while one of its objects is open in the drawer.
- **Banners** sit above the page, one below the other, and stay in view while the page scrolls.
- **Details drawer.** 620 px wide, over the right side of the page, so the list behind it keeps its columns. Its left edge
  drags from 400 to 1100 px.
- **Dock.** Along the bottom, shown while a log, a shell or a job is there. Its bar starts with Jobs and how many are
  running or failed, then one tab per log or shell. Its top edge drags from 120 to 640 px. It collapses to its bar,
  streams keep running, and opening or choosing a tab opens it again. Starting a job opens the jobs.
- An edge that drags also takes the keyboard: the arrow keys move it by 10 px, with Shift by 50. A double click puts the
  default size back.

## Getting around

- **Settings, keyboard help and Sign out** are in the user menu, at the right of the top bar. **Jobs** is in the bar at
  the bottom. Settings and Jobs are also in the command palette.
- **The command palette** (Ctrl+K or Cmd+K, with a hint in the top bar) goes to any cluster, kind or page.
- **The browser title** names the page first, then the cluster, then Kubelook: `Pods · prod · Kubelook`. Pages outside
  a cluster leave the cluster out (`Settings · Kubelook`). The home page is `Kubelook`.

## Screens

One row per screen: what it reads from which API, and the click path from the
home page. REST paths start with `/api/v1`. "watch" means a `watch.open` subscription over the WebSocket `/api/v1/ws`.

| Screen                                                                                                                | Reads                                                                                                                                                | Click path                                                                                     |
| --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Sign-in                                                                                                               | `GET /auth/providers`, then the provider's `/auth/{provider}/login`                                                                                  | Open Kubelook while signed out.                                                                |
| Add credentials (first run)                                                                                           | `POST /credentials/vault`, `POST /credentials/kubeconfig`, `POST /credentials/restore`                                                               | Shown in place of the home page while the user has no credentials. Later: user menu, Settings. |
| Home                                                                                                                  | `GET /me`, `GET /clusters`, `GET /settings` (favourites)                                                                                             | The logo or the first breadcrumb.                                                              |
| Cluster overview                                                                                                      | `POST /clusters/{cluster}/open`, `GET …/discovery`, `GET …/modules`, watch of nodes, pods, events and Flux kinds, the Helm releases, `POST …/access` | Home, then "Open" on a cluster.                                                                |
| Resource list                                                                                                         | `GET …/discovery`, watch of the kind, `GET …/metrics/pods` or `…/metrics/nodes`, `GET /settings` (column presets, saved filters)                     | A cluster, then a kind in the sidebar.                                                         |
| Details drawer: Overview                                                                                              | The object from the list's watch, `GET …/metrics/history`, `POST …/access` (which actions are allowed)                                               | A row of a list, by click or Enter.                                                            |
| Details drawer: YAML                                                                                                  | The object, `GET …/openapi/{group}/{version}` (the schema), `POST …/apply` (dry run, then save)                                                      | The drawer, then the YAML tab.                                                                 |
| Details drawer: Events                                                                                                | Watch of events, filtered to the object                                                                                                              | The drawer, then the Events tab.                                                               |
| Details drawer: Logs                                                                                                  | `logs.open` and `logs.history` over the WebSocket                                                                                                    | The drawer of a pod or workload, then the Logs tab.                                            |
| Details drawer: Files                                                                                                 | `file.open`, `file.list`, `file.read`, `file.save`, `file.delete`, `file.download` over the WebSocket                                                | The drawer of a pod, then the Files tab.                                                       |
| Details drawer: Related and resource map                                                                              | Watch of the owners, children and related kinds                                                                                                      | The drawer, then the Related tab.                                                              |
| Create from YAML                                                                                                      | `GET …/openapi/{group}/{version}`, `POST …/apply` (dry run, then apply)                                                                              | A list's toolbar, then "Create from YAML".                                                     |
| Settings                                                                                                              | `GET /settings`, `PUT /settings`, `GET /me`, the credential endpoints above                                                                          | User menu, then Settings. Or the palette.                                                      |
| Jobs panel                                                                                                            | `GET /jobs`, `GET /jobs/{id}`, `POST /jobs/{id}/retry`                                                                                               | Jobs in the bar at the bottom. Or the palette.                                                 |
| Dock: logs                                                                                                            | `logs.open`, `logs.history`, `POST …/logs/downloads`                                                                                                 | "View logs" in the menu of a pod's row. Or the drawer's Logs tab, then "Open logs for" a pod.  |
| Dock: shell                                                                                                           | `exec.open`, `exec.stdin`, `exec.resize`, `exec.close`; `POST …/debug/pod` or `…/debug/node` for a debug shell                                       | "Open shell" in a pod's drawer.                                                                |
| Pod files page                                                                                                        | Watch of namespaces and pods, then the `file.*` messages                                                                                             | A cluster, then Pod Files in the sidebar.                                                      |
| Helm releases                                                                                                         | `GET …/helm` (releases, repositories, jobs), `POST …/helm/jobs`                                                                                      | A cluster, then Helm in the sidebar.                                                           |
| Helm release details                                                                                                  | `GET …/helm` (the release, its values, manifest, notes, hooks and history), `POST …/helm/jobs` (upgrade, rollback, test, uninstall)                  | Helm releases, then a release.                                                                 |
| Flux                                                                                                                  | Watch of the Flux kinds, `GET …/flux/inventory`                                                                                                      | A cluster, then FluxCD in the sidebar.                                                         |
| Resource map                                                                                                          | Watch of the kinds on the map, `GET /settings`                                                                                                       | A cluster, then Resource Map in the sidebar.                                                   |
| Karpenter                                                                                                             | Watch of nodes, NodePools, NodeClaims, overlays and events                                                                                           | A cluster, then Karpenter in the sidebar.                                                      |
| Each module: Gateway API, Vault Secrets Operator, KEDA, External Secrets, cert-manager, Trivy, Permissions and policy | `GET …/modules`, watch of the module's kinds; cert-manager also `POST …/secrets/certificates`                                                        | A cluster, then the module in the sidebar (Trivy and Permissions and policy under Security).   |
| Who can                                                                                                               | `GET …/discovery`, watch of Roles, ClusterRoles and their bindings                                                                                   | A cluster, then "Who can…" under Access Control in the sidebar.                                |
| Permissions of a ServiceAccount                                                                                       | Watch of the ServiceAccount, its bindings and roles                                                                                                  | The drawer of a ServiceAccount, then Permissions.                                              |
| Not found                                                                                                             | Nothing                                                                                                                                              | Any address that is not a page.                                                                |
| No access                                                                                                             | `POST /clusters/{cluster}/open` answers forbidden, or the cluster is not in `GET /clusters`                                                          | A link to a cluster the user's credentials do not reach.                                       |
