#!/usr/bin/env bash
# docker-shim — the sibling-container path translator for in-container execution.
#
# Why this exists (lane doctrine 2026-12-24, user decision D1-b: the converter
# executes inside the container): tests running inside the buildbox spawn
# SIBLING containers through the host docker socket. The daemon interprets
# bind-mount sources in the HOST filesystem (Windows: D:/git/primebrick),
# while a process inside the buildbox computes paths in its own namespace
# (/ws/...). Every -v/--volume bind source starting with /ws/ is rewritten
# to the host view; anything else passes through untouched (host-shaped
# literals like D:/git/primebrick are already correct — measured empirically:
# the daemon accepts them from a linux client through the socket).
#
# Rewrite rule, precisely: the argument following -v/--volume (or the value
# of --volume=...) is a bind spec `source:dest[:flags]`; if and only if it
# starts with /ws/ AND contains a colon (i.e. it is a bind spec, never a
# bare anonymous-volume path), the /ws/ prefix becomes D:/git/primebrick/.
# Everything after the source — dest, flags — is preserved byte-exact.
set -euo pipefail

rewrite_spec() {
  case "$1" in
    /ws/*:*)
      printf 'D:/git/primebrick/%s' "${1#/ws/}"
      ;;
    *)
      printf '%s' "$1"
      ;;
  esac
}

out=()
expect_value=false
for arg in "$@"; do
  if $expect_value; then
    out+=("$(rewrite_spec "$arg")")
    expect_value=false
    continue
  fi
  case "$arg" in
    -v|--volume)
      out+=("$arg")
      expect_value=true
      ;;
    --volume=*)
      out+=("--volume=$(rewrite_spec "${arg#--volume=}")")
      ;;
    *)
      out+=("$arg")
      ;;
  esac
done

exec /usr/local/bin/docker-real "${out[@]}"
