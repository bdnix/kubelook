# Running with `docker run`

**Documented, not a supported deployment.** The supported deployment is the Helm chart ([deployment.md](deployment.md)). The commands
below show how the image is configured: it reads a YAML file and environment variables, however they are provided. Nothing here is
covered by a test of this repository, except that the build job runs `version` with `docker run` and the integration environment runs
`serve` with it (`hack/it-kubelook.sh`).

The image runs as `65532:65532` on a distroless base and has no shell.

## The console

```bash
docker volume create kubelook-data
docker run -d --name kubelook -p 8080:8080 \
  -v "$PWD/config.yaml:/etc/kubelook/config.yaml:ro" \
  -v kubelook-data:/data \
  --tmpfs /tmp \
  --read-only --cap-drop ALL --security-opt no-new-privileges \
  -e KUBELOOK_ENCRYPTION_KEY="$(cat kubelook.key)" \
  -e KUBELOOK_GOOGLE_CLIENT_SECRET=... \
  ghcr.io/bdnix/kubelook:<version> serve
```

Kubelook creates its database on the volume by itself ([database.md](database.md)). A named volume, as above, needs no preparation; a
directory of the host must be writable by the user `65532`. `config.yaml` is the file described in [configuration.md](configuration.md).
Put an HTTPS reverse proxy in front.

## Audit cleanup with cron

```bash
docker run --rm -v "$PWD/config.yaml:/etc/kubelook/config.yaml:ro" \
  -e KUBELOOK_ENCRYPTION_KEY="$(cat kubelook.key)" \
  -e KUBELOOK_DATABASE_URL=postgres://kubelook:...@db/kubelook \
  ghcr.io/bdnix/kubelook:<version> audit-cleanup
```

A crontab line that runs it every night at 03:17 (put the command in a script, `cleanup.sh`, so the quoting stays simple):

```
17 3 * * * /usr/local/bin/cleanup.sh >> /var/log/kubelook-cleanup.log 2>&1
```

With the built-in database, mount the same volume (`-v kubelook-data:/data`) instead of passing the database URL. The command takes
`audit.retentionDays` from the configuration.
