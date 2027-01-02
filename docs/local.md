# Kubelook on your own computer

One command runs Kubelook for you alone and opens it in your browser. There is no sign-in, no configuration file and nothing to
install in a cluster. It runs on macOS and Linux. On Windows, run Kubelook [with Docker](docker-run.md).

## Get it

```bash
curl -fsSL https://raw.githubusercontent.com/bdnix/kubelook/main/install.sh | sh
```

[The script](../install.sh) downloads the latest version for your system, checks it against the checksums of the release and puts
`kubelook` in `~/.local/bin`. It needs no root rights and changes nothing else; it tells you when that directory isn't in your `PATH`.
Run it again to update. To uninstall, delete the file. As long as there is no final version, the latest is a release candidate.

Two variables change what it does, for example `curl … | KUBELOOK_VERSION=<version> sh`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `KUBELOOK_VERSION` | the latest | The version to install |
| `KUBELOOK_INSTALL_DIR` | `~/.local/bin` | Where to put the program |

### By hand

Each [release](https://github.com/bdnix/kubelook/releases) has one archive per system:

| System | Archive |
| --- | --- |
| macOS, Apple silicon | `kubelook-darwin-arm64.tar.gz` |
| macOS, Intel | `kubelook-darwin-amd64.tar.gz` |
| Linux, x86-64 | `kubelook-linux-amd64.tar.gz` |
| Linux, Arm | `kubelook-linux-arm64.tar.gz` |

<!-- x-release-please-start-version -->
With the archive of your system:

```bash
curl -fL https://github.com/bdnix/kubelook/releases/download/v0.1.0-rc.5/kubelook-darwin-arm64.tar.gz | tar xz
./kubelook local
```
<!-- x-release-please-end -->

The program isn't signed with an Apple certificate. macOS refuses such a program when a browser downloaded it. Files downloaded with `curl` aren't marked for that check.

To check a download, compare it with `checksums.txt` of the release, or run
`gh attestation verify kubelook-darwin-arm64.tar.gz --repo bdnix/kubelook`.

## Use it

`kubelook local` prints a link and opens it. The link signs in one browser, once. Press Enter in the terminal for a new one, for
example for another browser, and Ctrl+C to stop.

**Your kubeconfigs.** Every kubeconfig directly in `~/.kube` is read, or the files in `KUBECONFIG` when it is set. Changes
to the files are used without a restart or a reload: Kubelook looks at the files whenever it uses a cluster, and when you come back to its
window. New clusters appear, removed ones go, and an open cluster whose address or credentials changed is connected again. Shells and logs
that are already open stay on their old connection. Credential plugins (`aws`, `gke-gcloud-auth-plugin`, `kubelogin` and others), certificate files and
clusters on your own computer work as with `kubectl`. A plugin can't ask for input in the terminal: when one needs you to log in,
do that first, for example with `aws sso login`. The old `auth-provider` entries aren't supported.

**Hidden tabs.** A tab that you have not looked at for 3 minutes is disconnected, and connects again when you come back. A shell in it ends; keep
Kubelook in a window of its own when you want to work elsewhere with a shell open.

**Vault.** Add a token under *Settings*, with the address of your Vault. You can have several. The address is filled in from
`--vault-url` or `VAULT_ADDR`. The token is only ever entered in the browser.

| Flag | Default | Meaning |
| --- | --- | --- |
| `--kube-dir` | the files in `KUBECONFIG`, or `~/.kube` | Directory with your kubeconfigs, or one kubeconfig |
| `--vault-url` | `VAULT_ADDR` | Vault address to fill in when you add a token |
| `--port` | `7654` | Port on this computer. Saved Vault tokens belong to the port they were saved on |
| `--data-dir` | `~/.config/kubelook`, on macOS `~/Library/Application Support/kubelook` | Kubelook's key, database and log |
| `--hidden-tab-timeout` | `3m` | How long a hidden tab stays connected, for example `30m` |
| `--no-browser` | off | Only print the link |

## What protects it

- It listens on `127.0.0.1` only and answers no other name, so neither other computers nor web pages you visit can use it.
- Whoever has no session gets nothing. A session comes only from the link, which only the terminal shows, and ends when Kubelook stops.
- The key, the database and the log are readable by your user only. Whoever can read your files can
  read them, as they can your kubeconfigs.
- A server (`kubelook serve`) has none of this: it reads no kubeconfigs from its disk and runs no credential plugins, whatever its
  configuration says.
