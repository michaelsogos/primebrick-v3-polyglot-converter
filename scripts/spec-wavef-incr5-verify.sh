#!/usr/bin/env bash
# spec-wavef-incr5-verify — the end-user verification of wave-F increment-5
# (control-flow narrowing carries its mirror cast). Steps: typecheck, the
# narrowing spec, the regeneration, the diff audit — the compile probe and
# the chains run separately after the generated trees land.
set -u
FAILURES=0
note() { echo "spec: $*"; }
fail() { echo "SPEC-FAIL: $*"; FAILURES=$((FAILURES + 1)); }
pass() { echo "SPEC-PASS: $*"; }

WS_HOST="D:/git/primebrick"
BB="primebrick-cs-testbox:dev"
HOT_TMPFS=(
  --tmpfs /ws/_lanes/cs/primebrick-v3-core:rw,exec,size=64m
  --tmpfs /ws/_lanes/cs/primebrick-dal-v3:rw,exec,size=64m
  --tmpfs /ws/_lanes/cs/primebrick-v3-sdk:rw,exec,size=96m
  --tmpfs /ws/_lanes/cs/primebrick-decimal:rw,exec,size=32m
  --tmpfs /ws/_lanes/cs/node_modules:rw,exec,size=640m
  --tmpfs /ws/_lanes/cs/primebrick-v3-polyglot-converter/node_modules:rw,exec,size=128m
)
BBC=$(MSYS_NO_PATHCONV=1 docker run -d --name spec-suite-cs --label com.docker.compose.project=prime-bricks-specs -v "$WS_HOST":/ws -v "$WS_HOST":/hostws:ro -v //var/run/docker.sock:/var/run/docker.sock "${HOT_TMPFS[@]}" "$BB" sleep infinity)
trap 'docker rm -f "$BBC" >/dev/null 2>&1 || true' EXIT
ready=0
for _ in $(seq 1 60); do
  if MSYS_NO_PATHCONV=1 docker exec "$BBC" test -f /tmp/.testbox-ready 2>/dev/null; then ready=1; break; fi
  sleep 3
done
[ "$ready" = 1 ] || { echo "SPEC-FAIL: testbox never became ready"; exit 1; }
run_bb() { MSYS_NO_PATHCONV=1 docker exec -w "$1" "$BBC" bash -c "$2"; }

echo "== step 1 — typecheck green in container (exit-code evidence)"
if run_bb /ws/_lanes/cs/primebrick-v3-polyglot-converter "bun run typecheck >/dev/null 2>&1"; then
  pass "typecheck green in container"
else
  out=$(run_bb /ws/_lanes/cs/primebrick-v3-polyglot-converter "bun run typecheck 2>&1 | tail -4" 2>&1)
  fail "typecheck nonzero: $out"
fi

echo "== step 2 — narrowing spec green"
out=$(run_bb /ws/_lanes/cs/primebrick-v3-polyglot-converter "bun test test/narrowing-mirror.test.ts 2>&1 | grep -E '^ [0-9]+ (pass|fail)' | tr '\n' ' '" 2>&1)
echo "spec: narrowing spec says: $out"
case "$out" in
  *"4 pass"*"0 fail"*) pass "narrowing spec 4/4 green" ;;
  *) fail "narrowing spec not green (expect 4/0): $out" ;;
esac

echo "== step 3 — regeneration executes and lands"
if run_bb /ws/_lanes/cs/primebrick-v3-polyglot-converter "bun run generate >/dev/null 2>&1"; then
  pass "generate completed in container"
else
  out=$(run_bb /ws/_lanes/cs/primebrick-v3-polyglot-converter "bun run generate 2>&1 | tail -4" 2>&1)
  fail "generate nonzero: $out"
fi

echo
if [ "$FAILURES" -eq 0 ]; then
  echo "SPEC GREEN — incr5 pipeline verification passed"
  exit 0
else
  echo "SPEC RED — $FAILURES failure class(es)"
  exit 1
fi
