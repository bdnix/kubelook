#!/bin/sh
# Installs the latest kubelook, or updates it, on macOS and Linux (docs/local.md):
#
#   curl -fsSL https://raw.githubusercontent.com/bdnix/kubelook/main/install.sh | sh
#
# KUBELOOK_VERSION      a version to install in place of the latest, for example 0.1.0
# KUBELOOK_INSTALL_DIR  where to put the program (default: ~/.local/bin)
set -eu

REPO=bdnix/kubelook

fail() { echo "install: $*" >&2; exit 1; }

get() { curl -fsSL --proto '=https' "$@"; }

# archive_url <archive> <API path>: the first link to the archive in what the API answers, or nothing.
archive_url() {
  get "https://api.github.com/repos/$REPO/$2" | grep -o "https://[^\"]*/$1" | sed -n 1p
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d ' ' -f 1
}

# In a function, so that a download of this script that breaks off runs nothing.
main() {
  case "$(uname -s)" in
    Darwin) os=darwin ;;
    Linux) os=linux ;;
    *) fail "there is no program for $(uname -s). Use Docker: https://github.com/$REPO/blob/main/docs/docker-run.md" ;;
  esac
  case "$(uname -m)" in
    arm64 | aarch64) arch=arm64 ;;
    x86_64 | amd64) arch=amd64 ;;
    *) fail "there is no program for $(uname -m)" ;;
  esac
  archive="kubelook-$os-$arch.tar.gz"

  if [ -n "${KUBELOOK_VERSION:-}" ]; then
    url="https://github.com/$REPO/releases/download/v${KUBELOOK_VERSION#v}/$archive"
  else
    # The latest final version. While there is none, the newest release candidate that has the archive.
    url="$(archive_url "$archive" releases/latest 2>/dev/null)" || true
    [ -n "$url" ] || url="$(archive_url "$archive" releases)" || true
    [ -n "$url" ] || fail "found no release with $archive: https://github.com/$REPO/releases"
  fi
  release="${url%/*}"

  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  echo "Downloading $url"
  get -o "$tmp/$archive" "$url" || fail "could not download $url"
  get -o "$tmp/checksums.txt" "$release/checksums.txt" || fail "could not download $release/checksums.txt"
  want="$(grep " [ *]*$archive\$" "$tmp/checksums.txt" | cut -d ' ' -f 1)" || fail "checksums.txt has no $archive"
  [ "$(sha256 "$tmp/$archive")" = "$want" ] || fail "the checksum of $archive is wrong; nothing was installed"
  tar -xzf "$tmp/$archive" -C "$tmp" kubelook

  dir="${KUBELOOK_INSTALL_DIR:-$HOME/.local/bin}"
  mkdir -p "$dir"
  # Renamed into place, so that a kubelook that is running keeps its own file.
  cp "$tmp/kubelook" "$dir/.kubelook.new"
  chmod 755 "$dir/.kubelook.new"
  mv -f "$dir/.kubelook.new" "$dir/kubelook"

  echo "Installed kubelook ${release##*/} in $dir"
  case ":$PATH:" in
    *":$dir:"*) echo "Start it with: kubelook local" ;;
    *)
      echo "$dir is not in your PATH. Start it with: $dir/kubelook local"
      echo "To type only kubelook, add this line to the profile of your shell: export PATH=\"$dir:\$PATH\""
      ;;
  esac
}

main
