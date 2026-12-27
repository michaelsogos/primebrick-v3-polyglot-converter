#!/usr/bin/env bash
# spec-post-release-realignment — the end-user result of the post-release
# lane realignment task (arch-polyglot-csharp-microservices.md, TIC 2026-12-24),
# encoded executable BEFORE the implementation (spec-first doctrine).
#
# The end-user result, measured never assumed:
#   1. the lane's TS reference worktrees sit at origin/develop tip — the
#      conversion pipeline mirrors the current truth of the TS world, never
#      a frozen past
#   2. the converter pipeline (typecheck/generate/verify) executes INSIDE the
#      buildbox container — zero host bun executions, and the regeneration is
#      byte-identical to the committed generated output (the conversion delta
#      of the realignment is ZERO, per the unchanged-surfaces census)
#   3. the test suite is green in-container at the ratified baseline
#      (91 pass / 3 designed-red oracle fail)
#   4. the cs chains still pass — the realignment never touches the target
#      repos' compilable state
#
# Every check prints SPEC-PASS/SPEC-FAIL with evidence; the script exits
# non-zero on the first failure class. Runs FROM the host (it orchestrates
# docker) — the measured workloads all execute inside containers.
set -u
FAILURES=0
note() { echo "spec: $*"; }
fail() { echo "SPEC-FAIL: $*"; FAILURES=$((FAILURES + 1)); }
pass() { echo "SPEC-PASS: $*"; }

LANE_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
HOST_ROOT="$(cd "$LANE_ROOT/.." && pwd)"
# the docker mount root: the primebrick parent that contains _lanes — on the
# lane host it is two levels up from the converter repo.
WS_HOST="D:/git/primebrick"
BB="primebrick-cs-testbox:dev"
# the testbox is the lane-local buildbox derivative (scripts/testbox/): docker
# CLI + the sibling-path shim — tests spawn sibling containers (chain gates,
# harness testees) through the host docker socket, bind-mounted here.

# the hot input trees (TS references, pnpm store, converter deps) are tmpfs-
# shadowed and re-copied fresh per container by the testbox entrypoint — the
# virtiofs bind re-reads every small file from the Windows host at ~460KB/s
# measured (cache=none), which priced one conversion test at 178s and the full
# suite in hours; copies are coherent by construction (no cache persists).
# tmpfs via the legacy flag form — the only one exposing exec: the --mount
# form defaults to noexec (measured), which kills node_modules/.bin shims.
HOT_TMPFS=(
  --tmpfs /ws/_lanes/cs/primebrick-v3-core:rw,exec,size=64m
  --tmpfs /ws/_lanes/cs/primebrick-dal-v3:rw,exec,size=64m
  --tmpfs /ws/_lanes/cs/primebrick-v3-sdk:rw,exec,size=96m
  --tmpfs /ws/_lanes/cs/primebrick-decimal:rw,exec,size=32m
  --tmpfs /ws/_lanes/cs/node_modules:rw,exec,size=640m
  --tmpfs /ws/_lanes/cs/primebrick-v3-polyglot-converter/node_modules:rw,exec,size=128m
)
# one long-lived testbox per spec run: the entrypoint copy (~80s measured) is
# paid ONCE, every step then docker-execs into container-native speed. The
# container is removed on exit whatever happens — nothing lane-local persists.
BBC=$(MSYS_NO_PATHCONV=1 docker run -d --name spec-suite-cs --label com.docker.compose.project=prime-bricks-specs -v "$WS_HOST":/ws -v "$WS_HOST":/hostws:ro -v //var/run/docker.sock:/var/run/docker.sock "${HOT_TMPFS[@]}" "$BB" sleep infinity)
trap 'docker rm -f "$BBC" >/dev/null 2>&1 || true' EXIT
# the entrypoint copy runs in background of the -d start — wait for the
# readiness marker before any measurement (else the trees are half-copied).
ready=0
for _ in $(seq 1 60); do
  if MSYS_NO_PATHCONV=1 docker exec "$BBC" test -f /tmp/.testbox-ready 2>/dev/null; then ready=1; break; fi
  sleep 3
done
[ "$ready" = 1 ] || { echo "SPEC-FAIL: testbox never became ready (copy did not complete)"; exit 1; }
run_bb() {
  MSYS_NO_PATHCONV=1 docker exec -w "$1" "$BBC" bash -c "$2"
}

echo "== check 1 — reference worktrees at origin/develop tip"
for repo in primebrick-v3-core primebrick-dal-v3 primebrick-v3-sdk; do
  # guard against the pre-doctrine relics in _lanes/ (same repo names, wrong
  # worktrees): the measured path MUST be the lane worktree itself.
  top=$(git -C "$LANE_ROOT/$repo" rev-parse --show-toplevel 2>/dev/null || echo missing)
  case "$top" in
    */_lanes/cs/$repo) ;;
    *) fail "$repo worktree guard — resolved toplevel is '$top', never the lane worktree"; continue ;;
  esac
  head_sha=$(git -C "$LANE_ROOT/$repo" rev-parse HEAD 2>/dev/null || echo missing)
  tip_sha=$(git -C "$LANE_ROOT/$repo" rev-parse origin/develop 2>/dev/null || echo missing)
  if [ "$head_sha" = "$tip_sha" ] && [ "$head_sha" != "missing" ]; then
    pass "$repo HEAD == origin/develop ($head_sha)"
  else
    fail "$repo HEAD=$head_sha but origin/develop=$tip_sha"
  fi
done

echo "== check 2 — pipeline executes in-container, regeneration byte-identical"
out=$(run_bb /ws/_lanes/cs/primebrick-v3-polyglot-converter "bun run verify 2>&1 | tail -1" 2>&1)
echo "spec: verify in-container says: $out"
case "$out" in
  *"GREEN"*) pass "verify byte-identical GREEN in container" ;;
  *) fail "verify in-container not green: $out" ;;
esac

echo "== check 3 — typecheck + suite green in-container at baseline"
if run_bb /ws/_lanes/cs/primebrick-v3-polyglot-converter "bun run typecheck >/dev/null 2>&1"; then
  pass "typecheck green in container (exit zero — positive evidence)"
else
  out=$(run_bb /ws/_lanes/cs/primebrick-v3-polyglot-converter "bun run typecheck 2>&1 | tail -3" 2>&1)
  fail "typecheck in-container nonzero exit: $out"
fi
out=$(run_bb /ws/_lanes/cs/primebrick-v3-polyglot-converter "bun test 2>&1 | grep -E '^ [0-9]+ (pass|fail)' | tr '\n' ' '" 2>&1)
echo "spec: suite in-container says: $out"
case "$out" in
  *"91 pass"*"3 fail"*) pass "suite baseline 91 pass / 3 designed-red fail in container" ;;
  *) fail "suite baseline mismatch in container: $out" ;;
esac

echo "== check 4 — cs chains green (dal-cs spot check, the largest consumer)"
out=$(MSYS_NO_PATHCONV=1 docker run --rm --name spec-chain-dal-cs --label com.docker.compose.project=prime-bricks-specs -v "$WS_HOST":/ws -v primebrick-nuget-cache:/nuget-cache -w /ws/_lanes/cs/primebrick-v3-dal-cs primebrick-v3-dal-cs:dev bash scripts/chain.sh 2>&1 | tail -1)
echo "spec: chain says: $out"
case "$out" in
  *"chain GREEN"*) pass "dal-cs chain green" ;;
  *) fail "dal-cs chain not green: $out" ;;
esac

echo
if [ "$FAILURES" -eq 0 ]; then
  echo "SPEC GREEN — post-release realignment end-user result achieved"
  exit 0
else
  echo "SPEC RED — $FAILURES check(s) failing"
  exit 1
fi
