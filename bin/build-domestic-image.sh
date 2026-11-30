#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
    echo 'Usage: sh bin/build-domestic-image.sh /path/to/domestic.env' >&2
    exit 2
fi
env_file=$1
case "$env_file" in
    /*) ;;
    *) env_file="$PWD/$env_file" ;;
esac

repo=$(CDPATH='' cd "$(dirname "$0")/.." && pwd)
revision=$(git -C "$repo" rev-parse --verify HEAD)
if [ -n "${DOMESTIC_VERSION:-}" ] && [ "$DOMESTIC_VERSION" != "$revision" ]; then
    echo 'DOMESTIC_VERSION does not match the checked-out commit' >&2
    exit 1
fi
if [ -n "$(git -C "$repo" status --porcelain --untracked-files=all)" ]; then
    echo 'Build the domestic release from a clean checkout' >&2
    exit 1
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/source"
git -C "$repo" archive --output="$tmp/source.tar" "$revision"
tar -xf "$tmp/source.tar" -C "$tmp/source"
DOMESTIC_VERSION="$revision" docker compose --env-file "$env_file" \
    -f "$tmp/source/compose.domestic.yml" build gateway
printf 'DOMESTIC_VERSION=%s\n' "$revision"
