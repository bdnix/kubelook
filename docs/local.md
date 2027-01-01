# Kubelook on your own computer

One command runs Kubelook for you alone and opens it in your browser. There is no sign-in, no configuration file and nothing to
install in a cluster. It runs on macOS, Linux and Windows.

## Get it

Each [release](https://github.com/bdnix/kubelook/releases) has one archive per system:

| System | Archive |
| --- | --- |
| macOS, Apple silicon | `kubelook-darwin-arm64.tar.gz` |
| macOS, Intel | `kubelook-darwin-amd64.tar.gz` |
| Linux, x86-64 | `kubelook-linux-amd64.tar.gz` |
| Linux, Arm | `kubelook-linux-arm64.tar.gz` |
| Windows, x86-64 | `kubelook-windows-amd64.zip` |
| Windows, Arm | `kubelook-windows-arm64.zip` |

<!-- x-release-please-start-version -->
On macOS and Linux, with the archive of your system:

```bash
curl -fL https://github.com/bdnix/kubelook/releases/download/v0.1.0-rc.4/kubelook-darwin-arm64.tar.gz | tar xz
./kubelook local
```

On Windows, in PowerShell:

```powershell
curl.exe -fLO https://github.com/bdnix/kubelook/releases/download/v0.1.0-rc.4/kubelook-windows-amd64.zip
tar -xf kubelook-windows-amd64.zip
.\kubelook.exe local
```
<!-- x-release-please-end -->

The program isn't signed with an Apple or a Microsoft certificate. macOS refuses such a program when a browser downloaded it, and
Windows warns about it. Files downloaded with `curl` aren't marked for that check.

To check a download, compare it with `checksums.txt` of the release, or run
`gh attestation verify kubelook-darwin-arm64.tar.gz --repo bdnix/kubelook`.

## Use it

`kubelook local` prints a link and opens it. The link signs in one browser, once. Press Enter in the terminal for a new one, for
example for another browser, and Ctrl+C to stop.

**Your kubeconfigs.** Every kubeconfig directly in `~/.kube` is read, or the files in `KUBECONFIG` when it is set. Kubelook sees
changes to the files when you reload the page. Credential plugins (`aws`, `gke-gcloud-auth-plugin`, `kubelogin` and others), certificate files and
clusters on your own computer work as with `kubectl`. A plugin can't ask for input in the terminal: when one needs you to log in,
do that first, for example with `aws sso login`. The old `auth-provider` entries aren't supported.

**Vault.** Add a token under *Settings*, with the address of your Vault. You can have several. The address is filled in from
`--vault-url` or `VAULT_ADDR`. The token is only ever entered in the browser.

| Flag | Default | Meaning |
| --- | --- | --- |
| `--kube-dir` | the files in `KUBECONFIG`, or `~/.kube` | Directory with your kubeconfigs, or one kubeconfig |
| `--vault-url` | `VAULT_ADDR` | Vault address to fill in when you add a token |
| `--port` | `7654` | Port on this computer. Saved Vault tokens belong to the port they were saved on |
| `--data-dir` | `~/.config/kubelook`, on macOS `~/Library/Application Support/kubelook`, on Windows `%AppData%\kubelook` | Kubelook's key, database and log |
| `--no-browser` | off | Only print the link |

## What protects it

- It listens on `127.0.0.1` only and answers no other name, so neither other computers nor web pages you visit can use it.
- Whoever has no session gets nothing. A session comes only from the link, which only the terminal shows, and ends when Kubelook stops.
- The key, the database and the log are readable by your user only. On Windows they have the permissions of the directory they are in,
  and `%AppData%` is private to your user. Whoever can read your files can read them, as they can your
  kubeconfigs.
- A server (`kubelook serve`) has none of this: it reads no kubeconfigs from its disk and runs no credential plugins, whatever its
  configuration says.
