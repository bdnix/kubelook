# Kubelook Helm chart

Deploys the Kubelook console: one Deployment, its configuration, a Service, and optionally an Ingress, a
PodDisruptionBudget, a NetworkPolicy, a migrate hook and an audit cleanup CronJob.

```bash
helm install kubelook oci://ghcr.io/bdnix/charts/kubelook --version <version> -n kubelook --create-namespace -f values.yaml
```

Read [docs/deployment.md](../../../docs/deployment.md) first: it lists the prerequisites and the Secrets to create.
Every setting is described in [docs/configuration.md](../../../docs/configuration.md).

## What you must set

| Value | Why |
| --- | --- |
| `encryption.keySecret` | Name of a Secret with the key `key` (32 random bytes, base64). The install fails without it |
| `server.publicURL` | The address users open; it is also the redirect address of the sign-in providers |
| `auth.google` / `auth.github` | `clientId`, `clientSecretRef` (`{name, key}` of an existing Secret) and the allow list (`allowedDomains` / `allowedOrgs`) |
| `vault.address` | The Vault that grants access to the clusters |

## The database

By default the database is a file on the chart's volume (`persistence`), and nothing else is needed. To use a database
server instead, set `database.existingSecret` (a Secret with the key `url`, for example
`postgres://user:password@host:5432/kubelook`) and turn the volume off (`persistence.enabled: false`). Optionally:

- `database.migrationSecret` (key `url`): credentials allowed to change the schema. A hook Job then migrates before every
  install and upgrade, and the server no longer migrates when it starts.
- `audit.cleanup.credentialsSecret` (key `url`): credentials allowed to delete audit records, for the cleanup CronJob.

Kubelook needs no particular database roles. [docs/database.md](../../../docs/database.md) describes how to give it
least-privilege credentials, if you want to.

The chart refuses to install when the key Secret is not named, when the volume is combined with more than one replica,
when there is neither the volume nor `database.existingSecret`, when a migration hook is combined with the volume, and
when `helm.version` is not 4. Secrets are never values of this chart: they are referenced by name.

## Notes

- With the volume, the chart runs one replica with the strategy `Recreate`: a database file can be used by one pod at a
  time. With a database server it allows several replicas (RollingUpdate and a PodDisruptionBudget).
- A WebSocket stays on its replica. `service.sessionAffinity: ClientIP` and the ingress annotations of your controller
  make REST calls prefer the same replica. A load balancer in front must not time out idle WebSockets in under 60 seconds.
- `goMemLimit` is about 90% of the memory limit in `resources`. Change both together.
- The default `debug.image` is pinned to a digest by `hack/pin-netshoot.sh`.
