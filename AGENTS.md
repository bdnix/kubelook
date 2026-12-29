# Instructions for coding agents

## "Move on to the next step of the plan"

When the owner asks to move on to the next step of the plan (or the next pull request), do this, in order:

1. **Read the plan.** Read `PLAN.md` from the top: how to use it, its conventions (and the conventions it inherits from the archived plan it names), the owner decisions, the status board, and the steps of the next stage. The next stage is the first one on the status board whose status is not `done` and whose dependencies are `done`; check `git log` and the open pull requests to confirm. If the previous stage is not merged, or a decision it needs is still open, stop and say so.
2. **Do the work.** Follow the plan step by step: Red, Green, Refactor, with the commit convention the plan names. Run `make verify` after every step; it must end with `VERIFY OK`. Push after every step. **Keep the status fields current** in the same branch: the stage goes to `in progress` in its first commit, each step to `done` when it is pushed, and the status board must always match the stage's own `Status` line.
3. **Create the pull request** when the last step of the stage is done, titled and described as the plan says, and set the stage to `in review`. Do not put session URLs in commits, the pull request or the code.
4. **Make every build green.** Watch the CI jobs of the pull request. When one fails, read its log, fix the cause, push, and watch again. Never skip or disable a test, and never lower a threshold, to get green. Keep going until every required check is green.
5. **Stop and wait for the owner.** Do not merge. Report the pull request link, the CI result and anything that deviates from the plan, and wait for the owner to review and merge it. Start the next pull request only when asked again.

## When the whole plan is finished

The plan is finished when its last stage (or pull request) is complete, as the plan itself defines. In that last pull request, as its final commit, archive the plan:

1. Create `docs/plans/` if it does not exist.
2. Move `PLAN.md` there with `git mv`, so history is kept, and name it with the UTC time of the move so the completed plans sort in time order: `docs/plans/YYYYMMDD-HHMMSS-plan.md`, for example `docs/plans/20261120-143005-plan.md` (`date -u +%Y%m%d-%H%M%S`).
3. Check that nothing else points at `PLAN.md` (`grep -rn PLAN.md .`) and fix any link to the new path.
4. Run `make verify`, push, and keep going until CI is green, as above. Then wait for the owner to review and merge.

Do this only when the whole plan is done, not after each pull request.

## Docker in the Claude Code cloud environment

The cloud container has Docker Engine installed (`docker`, `dockerd`, `containerd`) and runs as root, but the daemon is not started for you. Each new session starts a fresh container, so start the daemon once per session before any `docker` command:

```sh
# Start the daemon in the background if it is not already running, and wait until it answers.
if ! docker info >/dev/null 2>&1; then
  nohup dockerd >/tmp/dockerd.log 2>&1 &
  for i in $(seq 1 30); do docker info >/dev/null 2>&1 && break; sleep 1; done
fi
docker info --format '{{.ServerVersion}} {{.Driver}}'   # fails if the daemon did not come up
```

If `docker info` still fails, read `/tmp/dockerd.log`.

Then pull and run images as usual. Docker Hub pulls work through the environment's proxy:

```sh
docker run --rm hello-world
```

Notes:

- Before the daemon starts, `docker` commands fail with `failed to connect to the docker API at unix:///var/run/docker.sock`. That means the daemon is not running. Docker is installed.
- The daemon checked on 2026-11-19 reported Docker 29.10.0, the `overlayfs` storage driver and cgroup v1.
- Images, containers and the daemon go away when the session's container is reclaimed. Do not rely on them between sessions.
- Checked on 2026-12-28: port publishing, container networks and privileged containers work, and so does kind with two extra settings (next section).

### The integration environment in the cloud container

`make it-up` refuses to create its cluster here, because the host has cgroup v1. It uses a cluster that exists already, so create one first, outside the repository's configuration:

```sh
make it-tools
cat > /tmp/kind-cloud.yaml <<'EOF'
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
nodes:
  - role: control-plane
    image: kindest/node:v1.37.0@sha256:a1ed56cfb0e7b93589bdf97c8cd566405a265939e3620fc4f5de89adff580ae5   # as in test/integration/kind/alpha.yaml
kubeadmConfigPatches:
  - |
    kind: KubeletConfiguration
    failCgroupV1: false                # the kubelet refuses cgroup v1 by default
containerdConfigPatches:
  - |-
    [plugins."io.containerd.cri.v1.runtime"]
      restrict_oom_score_adj = true    # the container may not lower oom_score_adj
EOF
bin/kind create cluster --name kubelook-it-alpha --config /tmp/kind-cloud.yaml --wait 100s
```

- The kind node cannot use the environment's proxy, so it pulls nothing. Pull each image with `docker pull` and import it: `docker save <image> | docker exec -i kubelook-it-alpha-control-plane ctr -n k8s.io images import --local -`, then `ctr -n k8s.io images tag` it to the exact name the manifest uses. The images are `busybox:1.37` and those of `test/integration/testdata/ecosystem/*/install.yaml`; the `pause` image is in the node already.
- On 2026-12-28 the environment's network settings did not allow `registry.k8s.io` and `quay.io`, nor the host GHCR serves layers from. Flux's images are on Docker Hub too (`fluxcd/…`, same digests); metrics-server was built from its Go module.
- The image was built as CI does, without compiling in Docker (`make image`, which `make it-up` falls back to, was not tried): `make build-frontend`, then `make build-backend BIN=<dir>/out` and `docker build --build-context build=<dir> -t kubelook:dev .`.
- For the browser tests set `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/opt/pw-browsers/chromium`.
- `make it` expects a fresh environment: a second run finds the debug container of the first.
