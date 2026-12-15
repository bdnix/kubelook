# YAML editing and Secrets

A user edits an object's YAML in the details drawer, previews the change as a diff, saves it, and sees it in the cluster.
Secret values stay masked until the user reveals one.

## Sub-features

- `yaml-view` shows the object's YAML in the `YAML` tab.
- `yaml-preview` shows the change as a diff before saving.
- `yaml-save` saves the change to the cluster.
- `secret-masked` masks Secret values by default.
- `secret-reveal` reveals one value on request.

## How to get to it (user POV)

- Open an object (for example `/c/v%3Ademo/ns/shop/core/ConfigMap/shop-settings`), choose the tab `YAML`, edit, then
  `Preview` and `Save`.
- Open a Secret (`/c/v%3Ademo/ns/shop/core/Secret/payment-gateway`) and choose `Reveal <key>` in the region `Secret data`.

## Driving it with Playwright

Preconditions:

- `scripts/doctor.sh` prints `DOCTOR OK`.
- `kubectl -n shop get cm shop-settings -o jsonpath='{.data.region}'` prints `eu-west`.

- **Open YAML.** Tab `YAML`. `editorText(page)` contains `region: eu-west`, and the drawer no longer shows
  `You can read this object but not change it.`
- **Edit.** Click the `.monaco-editor .view-line` that has the text `region: eu-west`, press `End`, then `Shift+Home`, and
  type `region: verify-north`.
- **Preview.** Choose `Preview`. `getByLabel("Preview of the change")` contains `verify-north`. The screenshot shows `- region: eu-west`
  and `+ region: verify-north`.
- **Save.** Choose `Save`: `Saved.` shows. `kubectl` reads `region` back as `verify-north`. The journey restores
  `eu-west` in a `finally`.
- **Secret.** The `region` `Secret data` shows `••••••••`, and `demo-not-a-real-key` is not on the page. Choose
  `Reveal apiKey`: the value shows.
- **Proof.** `proof()` of the preview, the saved state, and the masked and revealed Secret. Run:
  `scripts/drive.sh journeys/yaml-and-secrets.spec.ts`.

## Gotchas

- Click the target line. On macOS, `Control+Home` does not move Monaco's cursor, so counting lines from the top edits the
  wrong line. Preview then reports `The save would change nothing.`
- Keys typed before the access check answers are dropped: wait for the read-only notice to go first.
- Escape closes the drawer: never press it to dismiss Monaco's completion popup.
- If a journey dies before its `finally`, restore by hand:
  `scripts/demo.sh kubectl -n shop patch cm shop-settings -p '{"data":{"region":"eu-west"}}'`.
