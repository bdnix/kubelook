# Kubelook

[![CI](https://github.com/bdnix/kubelook/actions/workflows/ci.yml/badge.svg?branch=main&event=push)](https://github.com/bdnix/kubelook/actions/workflows/ci.yml?query=branch%3Amain)
[![codecov](https://codecov.io/gh/bdnix/kubelook/branch/main/graph/badge.svg)](https://codecov.io/gh/bdnix/kubelook)

A Kubernetes console in the browser. Run it on your own computer with one command, or install it once for a whole team.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="web/ui/__screenshots__/app.ui.ts/overview-dark.png">
  <img alt="The overview of a cluster: nodes, pods and workloads, what needs attention, and CPU and memory over time" src="web/ui/__screenshots__/app.ui.ts/overview-light.png">
</picture>

- **See what is wrong.** Every cluster opens on an overview that names what fails and why. Lists are live.
- **Fix it there.** Logs, shells, a debug toolkit and a pod file browser; YAML editing with a preview of the change; scale, restart,
  roll back, cordon and drain.
- **The platform too.** Helm releases, Flux, a resource map, and pages for Karpenter, KEDA, External Secrets, the Vault Secrets
  Operator, cert-manager, Gateway API and the Trivy Operator where a cluster has them.
- **Your own rights, always.** Clusters come from your kubeconfigs or from your tokens of one or more Vaults. Kubelook has no cluster
  rights of its own, and records every change.

<table>
  <tr>
    <td>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="web/ui/__screenshots__/app.ui.ts/deployment-dark.png">
      <img alt="A Deployment with its replicas and its CPU and memory use by pod" src="web/ui/__screenshots__/app.ui.ts/deployment-light.png">
    </picture>
    </td>
    <td>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="web/ui/__screenshots__/app.ui.ts/dock-logs-dark.png">
      <img alt="The list of pods with the logs of one of them in the dock below" src="web/ui/__screenshots__/app.ui.ts/dock-logs-light.png">
    </picture>
    </td>
  </tr>
  <tr>
    <td>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="web/ui/__screenshots__/app.ui.ts/resource-map-dark.png">
      <img alt="The resource map: how Ingresses, Services, Deployments and pods belong together" src="web/ui/__screenshots__/app.ui.ts/resource-map-light.png">
    </picture>
    </td>
    <td>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="web/ui/__screenshots__/app.ui.ts/pod-yaml-dark.png">
      <img alt="The YAML editor of a pod" src="web/ui/__screenshots__/app.ui.ts/pod-yaml-light.png">
    </picture>
    </td>
  </tr>
</table>

The pictures show made-up data. They are the reference images of the screen tests, so they show the interface as it is.

## Try it on your computer

No sign-in, no configuration, nothing to install in a cluster. Each [release](https://github.com/bdnix/kubelook/releases) has one
program per system. Download yours and run it:

<!-- x-release-please-start-version -->
```bash
# macOS with Apple silicon. With Intel: kubelook-darwin-amd64.tar.gz
curl -fL https://github.com/bdnix/kubelook/releases/download/v0.1.0-rc.4/kubelook-darwin-arm64.tar.gz | tar xz
./kubelook local
```

```bash
# Linux on x86-64. On Arm: kubelook-linux-arm64.tar.gz
curl -fL https://github.com/bdnix/kubelook/releases/download/v0.1.0-rc.4/kubelook-linux-amd64.tar.gz | tar xz
./kubelook local
```

```powershell
# Windows on x86-64, in PowerShell. On Arm: kubelook-windows-arm64.zip
curl.exe -fLO https://github.com/bdnix/kubelook/releases/download/v0.1.0-rc.4/kubelook-windows-amd64.zip
tar -xf kubelook-windows-amd64.zip
.\kubelook.exe local
```
<!-- x-release-please-end -->

Your browser opens with the clusters of `~/.kube`. More in [Kubelook on your own computer](docs/local.md).

## Install it for a team

Kubelook runs as one container. The supported way to run it is the Helm chart, on Kubernetes 1.35 or newer. You need:

- a Vault with one Kubernetes secrets engine mount per cluster ([Vault policy](docs/vault-policy.md)), or only kubeconfig upload;
- an OAuth application for Google or GitHub, with the redirect address `<publicURL>/auth/google/callback` or
  `<publicURL>/auth/github/callback`;
- an `https://` address for the console, with WebSocket support.

<!-- x-release-please-start-version -->
```bash
kubectl create namespace kubelook
kubectl -n kubelook create secret generic kubelook-key --from-literal=key="$(head -c 32 /dev/urandom | base64)"
kubectl -n kubelook create secret generic kubelook-oauth --from-literal=google=<client secret>

cat > values.yaml <<'YAML'
encryption: {keySecret: kubelook-key}
server: {publicURL: https://kubelook.example.org}
auth:
  google:
    clientId: <client id>
    clientSecretRef: {name: kubelook-oauth, key: google}
    allowedDomains: [example.org]
vault:
  address: https://vault.example.org
  candidateRoles: [devops-role]
ingress:
  enabled: true
  hosts: [{host: kubelook.example.org, paths: [{path: /, pathType: Prefix}]}]
YAML

helm install kubelook oci://ghcr.io/bdnix/charts/kubelook --version 0.1.0-rc.4 -n kubelook -f values.yaml
```
<!-- x-release-please-end -->

This runs one replica, with the database as a file on the chart's volume. For several replicas on a database server, upgrades,
outbound traffic rules and the full list of settings, read [Deployment](docs/deployment.md), [Database](docs/database.md) and
[Configuration](docs/configuration.md). Releases and how to verify them are in [Releasing](docs/releasing.md).

## Using Kubelook

1. **Sign in** with Google or GitHub. Only accounts of your allow lists (`auth.google.allowedDomains`, `auth.github.allowedOrgs`) are
   admitted, unless you set `auth.restrictSignIn: false`. `kubelook local` signs you in by itself.
2. **Add a credential.** Paste a Vault token, and Kubelook lists exactly the clusters its policies allow; you can add several Vaults. Or
   upload a kubeconfig; `kubelook local` reads yours where they are. The browser keeps an encrypted copy that only the server can read,
   so you do not paste it again at your next sign-in in that browser.
3. **Open a cluster** from the list and pick a role if the token allows more than one. Every request to the cluster uses your own
   credential: the console has no cluster rights of its own.
4. **Work.** Resource lists update live. Open a row for its details (overview, YAML, events, logs, files, related objects). Edit YAML
   with a preview of the change before you save. Scale, restart and roll back workloads, cordon and drain nodes, stream logs, open a
   shell or a debug container, browse a pod's files, and manage Helm releases and Flux resources. Ecosystem modules (Karpenter, KEDA,
   External Secrets, Vault Secrets Operator, cert-manager, Gateway API, Trivy Operator) appear when their CRDs exist.
5. **Sign out.** Saved credentials stay in your browser; the session's decrypted credentials are deleted from the server.

Every action that changes something is written to the audit log with your account and the Vault identity behind it
([Operations](docs/operations.md)).

## Run the whole stack for development

The integration environment runs a server installation locally, against real systems.
It needs Docker on a cgroup v2 host, and Go.

```bash
make it-up        # one kind cluster, Vault, a database server, a sign-in stand-in and two replicas of the console at http://localhost:18080
make it           # the integration tests
make it-down
```

## Status

Release candidates only. Kubelook is tested against a real Vault and a real Kubernetes cluster on every change, with a stand-in for Google
and GitHub sign-in. It has not been used against a real organisation's Vault yet; that check is open
([security review](docs/security-review.md)) and comes before the first final version. Nobody outside the project has reviewed its
security.

## Documentation

- [Kubelook on your own computer](docs/local.md): `kubelook local`
- [Specification](docs/spec.md): goals, features, architecture and security model
- [Deployment](docs/deployment.md): prerequisites, Secrets, install with a database file or a database server, ingress, outbound traffic, upgrades
- [Configuration](docs/configuration.md): every setting, every environment variable, and the chart values
- [Vault policy](docs/vault-policy.md): what users' tokens and Vault roles need
- [Database](docs/database.md): the database URL, and upgrades, which update the schema by themselves
- [Operations](docs/operations.md): key rotation, restarts, metrics, logs, the audit record and known limits
- [Running with `docker run`](docs/docker-run.md) (documented, not supported)
- [Development](docs/development.md)
- [Security review](docs/security-review.md), [CI](docs/ci.md), [releasing](docs/releasing.md), [spike findings](docs/spike-findings.md)
- [Implementation plan](PLAN.md)

## Development

```bash
make tools && (cd web && npm ci)
make verify       # lint, unit tests with coverage, build: ends with VERIFY OK
```

[Development](docs/development.md) has the commands, the layout, the conventions and how to run the whole stack.

## License

[MIT](LICENSE) © 2026 bdnix
