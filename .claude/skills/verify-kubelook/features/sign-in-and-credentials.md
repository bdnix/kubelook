# Sign-in and credentials

A user signs in with GitHub, adds a Vault token or uploads a kubeconfig, and sees exactly the clusters the credential allows.
A reload keeps the session. Signing out ends it, and signing in again in the same browser restores the saved credentials
without pasting them again.

## Sub-features

- `signin-github` signs in through the GitHub button and lands on `Add your credentials`.
- `vault-token` adds a Vault token and lists the cluster `demo` in the rail.
- `vault-roles` offers a role choice when the token allows several roles, and none when it allows one.
- `kubeconfig-upload` adds a kubeconfig under a label, and its cluster opens.
- `session-reload` keeps the session across a reload.
- `signout-restore` signs out, then restores the saved token copy at the next sign-in.

## How to get to it (user POV)

- Open `http://localhost:8080` and choose `Sign in with GitHub`.
- On `Add your credentials`, choose the type `Vault token`, then paste a token into `Vault token` and choose `Add Vault token`.
- On the same page, choose the type `Kubeconfig`; in the form `Add a kubeconfig`, fill `Label` and `Kubeconfig` (or pick a `Kubeconfig file`) and choose
  `Add kubeconfig`.
- Open the user menu (the round button at the top right of any page) and choose `Sign out`.

## Driving it with Playwright

Preconditions:

- `scripts/doctor.sh` prints `DOCTOR OK`.
- The stand-in signs in the user `signIn` announces: `scripts/demo.sh signin-as alice|bob`.

- **Sign in.** `signIn(page, "alice")`. The heading `Add your credentials` appears.
- **Add a token.** Choose the button `Vault token`, fill `getByLabel("Vault token", { exact: true })` with `demo("token", "alice")` and choose the button
  `Add Vault token`. The `navigation` named `Clusters` has the link `demo`.
- **Roles.** The first time alice opens `demo`, it asks `Open demo as` with the buttons `devops-role` and `viewer-role`, and
  remembers the answer for good, also in the next session. The menu in the top bar shows the role and changes it. For bob
  it opens without asking.
- **Open.** `openDemo(page)`. The URL matches `/c/v%3Ademo` and no `Opening the cluster…` status stays.
- **Kubeconfig.** Choose the button `Kubeconfig`. In `getByRole("form", { name: "Add a kubeconfig" })`, fill `Label` with `verify-kc` and `Kubeconfig`
  (exact) with `demo("kubeconfig")`, then choose `Add kubeconfig`. The rail has the link
  `kind-kubelook-demo`. Opening it shows no `alert`.
- **Reload and sign out.** Reload: `demo` is still in the rail. Choose `Sign out` in the user menu: `Sign in with GitHub` shows and the rail is
  gone. Sign in again without pasting: `demo` is back.
- **Proof.** `proof()` on the empty credentials page, the opened cluster, bob's cluster, the signed-out page and the restored
  rail. Run: `scripts/drive.sh journeys/sign-in-and-credentials.spec.ts`.

## Gotchas

- The rail is one list without groups. A kubeconfig's clusters are named after its contexts (`kind-kubelook-demo`), and its
  label shows beside a name only when two clusters share that name.
- The toolbox re-announces its current user to the stand-in every 15 seconds. Choose the user with
  `demo("signin-as", user)` (what `signIn` does), not with a direct POST to `/admin/next`, which the toolbox would overwrite.
- Users are keyed by provider and subject. Every sign-in as alice is the same server-side user across journeys, and only
  the browser's saved credentials start fresh.
