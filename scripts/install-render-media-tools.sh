#!/usr/bin/env bash
set -euo pipefail

version="${YTDLP_VERSION:-2026.11.23}"
if [[ ! "$version" =~ ^[0-9]{4}\.[0-9]{2}\.[0-9]{2}$ ]]; then
  echo "YTDLP_VERSION must be a stable release tag in YYYY.MM.DD format." >&2
  exit 1
fi

case "$(uname -m)" in
  x86_64|amd64) asset="yt-dlp_linux" ;;
  aarch64|arm64) asset="yt-dlp_linux_aarch64" ;;
  *)
    echo "Unsupported Render build architecture: $(uname -m)" >&2
    exit 1
    ;;
esac

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
install_dir="$repo_root/.render-tools"
temporary_dir="$(mktemp -d)"
trap 'rm -rf "$temporary_dir"' EXIT

release_url="https://github.com/yt-dlp/yt-dlp/releases/download/$version"
curl --fail --location --retry 3 "$release_url/$asset" --output "$temporary_dir/$asset"
curl --fail --location --retry 3 "$release_url/SHA2-256SUMS" --output "$temporary_dir/SHA2-256SUMS"

checksum_line="$(awk -v asset="$asset" '$2 == asset { print; found = 1; exit } END { if (!found) exit 1 }' "$temporary_dir/SHA2-256SUMS")"
printf '%s\n' "$checksum_line" | (cd "$temporary_dir" && sha256sum --check --status)

mkdir -p "$install_dir"
install -m 755 "$temporary_dir/$asset" "$install_dir/yt-dlp"
installed_version="$("$install_dir/yt-dlp" --version)"
if [[ "$installed_version" != "$version" ]]; then
  echo "Expected yt-dlp $version, but installed $installed_version." >&2
  exit 1
fi

for tool in ffmpeg ffprobe; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Required Render native tool '$tool' is not available on PATH." >&2
    exit 1
  fi
done

echo "Installed yt-dlp $installed_version ($asset); FFmpeg and FFprobe are available."
ffmpeg -version | head -n 1
ffprobe -version | head -n 1
