# Pod shell and files

A user opens an interactive shell in a pod's container in the dock and runs commands, and browses the pod's file system
in the details drawer.

## Sub-features

- `shell-open` opens a shell in the dock from `Open shell`.
- `shell-run` runs a typed command and shows its output.
- `files-list` lists the container's root directory in the `Files` tab.
- `files-browse` opens a directory and lists its files.

## How to get to it (user POV)

- Open a pod and choose `Open shell` (the `Container` select picks the container).
- Open a pod and choose the tab `Files`.

## Driving it with Playwright

Preconditions:

- `scripts/doctor.sh` prints `DOCTOR OK`.
- The `worker` pod is running, with `/data/hello.txt` holding `hello from the worker`.

- **Open a shell.** `openObject(page, "ns/shop/core/Pod/" + podOf("worker"))`, button `Open shell`. The `Dock` has a tab
  matching `/Shell/`, and its `.xterm` shows a prompt matching `/[#$] /`.
- **Run.** Click the terminal and type `echo verify-$((40+2)); cat /data/hello.txt` and Enter. The terminal shows
  `verify-42` and `hello from the worker`.
- **Files.** Tab `Files`. The `table` `Files` has the button `etc`. Choose the button `data`: `hello.txt` is listed.
- **Proof.** `proof()` of the terminal output and of the `/data` listing. Run:
  `scripts/drive.sh journeys/pod-shell-and-files.spec.ts`.

## Gotchas

- Wait for the prompt before typing. `worker` is busybox, with no bash. The console tries `/bin/bash` first and falls back to
  `/bin/sh` only if no input was sent before bash failed. Typing at once ends with "The shell ended unexpectedly." The
  server log line `shell ended unexpectedly` says why.
- The terminal is a canvas-backed xterm: assert with `toContainText` on `.xterm`, not with roles.
