# Releasing

Releases are cut by [release-please](https://github.com/googleapis/release-please-action) from the Conventional Commit messages on
`main`. Merging the release pull request publishes a release; nothing else publishes. Kubelook is
deployed as a container (the image or the chart), and published as one binary per system for `kubelook local`. Nothing is published from pull requests,
the merge queue, other branches or tags.

## How a release happens

1. Every push to `main` runs the whole `CI` workflow. When every check passed, the `release` job ("Release: prepare") runs release-please. It opens or
   updates one **release pull request** that bumps `VERSION`, adds the changes since the last release to `CHANGELOG.md`, and writes the new
   version into the commands of `README.md` and `docs/local.md` (between the `x-release-please` comments).
2. You review that pull request like any other and merge it when you want to release. It goes through the same checks.
3. The build of that merge runs the checks again, then release-please creates the tag `v<version>` on the tested commit and the GitHub
   release with the changelog as its notes. The publishing jobs then publish the image, the chart and the binaries. The last job,
   "Release: check", fails when a file is missing from the GitHub release.

The `release` job runs only after every check passed, so a release is never cut from a commit whose checks failed.

## What a release publishes

Only a release publishes. Pull requests, the merge queue and builds of `main` that cut no release publish nothing.

| Artifact | What a release publishes |
| --- | --- |
| Image `ghcr.io/bdnix/kubelook` (amd64 and arm64) | tag `<version>`, and `<major>.<minor>` for a final version; a cosign signature, provenance, an SBOM per architecture |
| Chart `oci://ghcr.io/bdnix/charts/kubelook` | version `<version>`, with `image.digest` set to that image's digest; the archive is also attached to the GitHub release |
| Binaries for `kubelook local` (macOS, Linux and Windows, amd64 and arm64) | attached to the GitHub release as `kubelook-<system>.tar.gz`, for Windows `.zip`, with `checksums.txt` and provenance. They are not signed with an Apple or a Microsoft certificate |

The image that is published is the one the `build` job made and the tests used: the publishing job loads those archives and pushes
them; nothing is rebuilt. The same holds for the binaries, which the `binaries` job started on macOS, Linux and Windows before the
release. The jobs of the image and the chart then check what they published: the signature and the attestations are verified from the registry
(`cosign verify`, `gh attestation verify`), the image is pulled and run, and the chart is pulled back and rendered.

## Versions

`VERSION` holds the current version and `.release-please-manifest.json` the last released one; release-please updates both.
`release-please-config.json` makes every release a release candidate (`0.1.0-rc.2`, `0.1.0-rc.3`, …): versioning `prerelease`,
prerelease type `rc`, GitHub releases marked as pre-releases. A release candidate's notes and the chart's `README.md` start with "Release
candidate: the test against a real organisation's Vault is still open."

To cut the first final version, `0.1.0`, after the human gate in `docs/security-review.md` has passed: set `"prerelease": false` and
`"versioning": "default"` in `release-please-config.json`, and commit with a `Release-As: 0.1.0` footer. The next release pull request
proposes `0.1.0`.

Before merging a release pull request, check the version it proposes. After a commit marked as a breaking change (`feat!:`),
release-please proposed `1.0.0-rc.2` instead of `0.1.0-rc.3`; a `Release-As: <version>` footer on a commit sets the version.

## The token release-please needs

Pull requests and releases created with the workflow's own `GITHUB_TOKEN` do not trigger workflows, so the release pull request would
never get its checks and could not be merged. The `release` job therefore uses the secret `GH_PAT`: a fine-grained personal access
token limited to this repository, with read and write access to contents and pull requests. It is an environment secret of
`production`, so only the jobs that declare that environment can read it, and only on `main`. Without the secret the job falls back
to `GITHUB_TOKEN`; the release pull request then needs its checks started by hand (close and reopen it).

If the job fails while labelling its pull request, the token also needs read and write access to issues: release-please labels its
pull requests through the issues API.

## Verifying a release

```bash
cosign verify ghcr.io/bdnix/kubelook:<version> \
  --certificate-identity 'https://github.com/bdnix/kubelook/.github/workflows/ci.yml@refs/heads/main' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
gh attestation verify oci://ghcr.io/bdnix/kubelook:<version> --repo bdnix/kubelook \
  --signer-workflow bdnix/kubelook/.github/workflows/ci.yml
```

The publishing job runs both for every release.

## Rollback

A released version is never published again. Fix forward: merge the fix, and merge the next release pull request.

## Settings of the repository

- **The `production` environment.** The release and publishing jobs (`release`, `publish-image`, `publish-cli`, `publish-deployment`) and the `netshoot`
  workflow declare `environment: production`. Restrict it to the `main` branch (*Settings → Environments → production → Deployment
  branches and tags*), so that a workflow edited on another branch cannot publish. Optionally add required reviewers: every
  publishing run then waits for an approval.
- **A push to `main`** can publish a release, so protect `main` and require pull requests (see `docs/ci.md`).
