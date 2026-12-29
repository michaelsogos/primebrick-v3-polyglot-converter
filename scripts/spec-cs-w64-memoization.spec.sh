#!/usr/bin/env bash
# spec-cs-w64-memoization — the end-user verification of CS-W64 (spec-suite
# pipeline memoization). The end-user result encoded executable:
#
#   the conversion pipeline — 31 targets, ~42s of pure CPU measured — runs
#   ONCE per suite process instead of once per test. Today every test in 33
#   spec files pays the full pipeline: a 3-test file measures ~127s of which
#   ~126s is the same generation repeated three times; the suite hit the
#   2400s timeout at 109/200 tests and one file alone burned 630s. After the
#   wave the suite cost collapses to one pipeline plus cheap assertions —
#   the probe file must show the memo shape: exactly one slow test (the one
#   that fills the memo), the rest fast.
#
#   Semantics is invariant by construction: same assertions, same timeouts,
#   same outcomes — the spec encodes outcome-preservation as a first-class
#   oracle, never just speed.
#
# Steps: structural scan (helper + migration completeness), typecheck, the
# dynamic probe with per-test duration shape, outcome preservation.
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
BBC=$(MSYS_NO_PATHCONV=1 docker run -d --name spec-w64-cs --label com.docker.compose.project=prime-bricks-specs -v "$WS_HOST":/ws -v "$WS_HOST":/hostws:ro -v //var/run/docker.sock:/var/run/docker.sock "${HOT_TMPFS[@]}" "$BB" sleep infinity)
trap 'docker rm -f "$BBC" >/dev/null 2>&1 || true' EXIT
ready=0
for _ in $(seq 1 60); do
  if MSYS_NO_PATHCONV=1 docker exec "$BBC" test -f /tmp/.testbox-ready 2>/dev/null; then ready=1; break; fi
  sleep 3
done
[ "$ready" = 1 ] || { echo "SPEC-FAIL: testbox never became ready"; exit 1; }
run_bb() { MSYS_NO_PATHCONV=1 docker exec -w "$1" "$BBC" bash -c "$2"; }
CONV=/ws/_lanes/cs/primebrick-v3-polyglot-converter

echo "== step 1 — the memoized pipeline helper exists with the memo shape"
if run_bb "$CONV" "test -f test/pipeline.ts"; then
  shape=$(run_bb "$CONV" "grep -c 'generatePipeline' test/pipeline.ts; grep -c 'if (!memoized)\|if (memoized)' test/pipeline.ts; grep -c 'generateAll' test/pipeline.ts" 2>&1)
  memo_guard=$(echo "$shape" | sed -n '2p')
  ga=$(echo "$shape" | sed -n '3p')
  if [ "${memo_guard:-0}" -ge 1 ] && [ "${ga:-0}" -ge 1 ]; then
    pass "test/pipeline.ts exists with memo guard + generateAll inside"
  else
    fail "test/pipeline.ts missing memo shape (guard=$memo_guard generateAll=$ga)"
  fi
else
  fail "test/pipeline.ts does not exist — the shared memoized helper is absent"
fi

echo "== step 2 — migration completeness: zero direct generateAll in specs, helper adopted"
residual=$(run_bb "$CONV" "grep -l 'generateAll' test/*.test.ts 2>/dev/null | wc -l" 2>&1)
adopted=$(run_bb "$CONV" "grep -l 'generatePipeline' test/*.test.ts 2>/dev/null | wc -l" 2>&1)
note "residual generateAll spec files: $residual — generatePipeline adopters: $adopted"
if [ "${adopted:-0}" -ge 30 ]; then
  pass "anti-vacuity: $adopted spec files adopt the helper (>= 30 — the scan is not empty)"
else
  fail "only $adopted adopters (< 30) — either unmigrated or the scan is vacuous"
fi
if [ "${residual:-99}" -eq 0 ]; then
  pass "zero residual direct generateAll invocations in spec files"
else
  fail "$residual spec files still invoke generateAll directly — partial migration leaks the full pipeline cost"
fi

echo "== step 3 — typecheck green in container (exit-code evidence)"
if run_bb "$CONV" "bun run typecheck >/dev/null 2>&1"; then
  pass "typecheck green in container"
else
  out=$(run_bb "$CONV" "bun run typecheck 2>&1 | tail -4" 2>&1)
  fail "typecheck nonzero: $out"
fi

echo "== step 4 — dynamic probe: the memo shape in per-test durations (one slow, rest fast)"
probe_log=/tmp/w64-probe.log
run_bb "$CONV" "bun test test/sequence-const-init.test.ts > $probe_log 2>&1; true" >/dev/null 2>&1
# the analysis runs in the spec's own shell on the extracted log text — never
# nested through docker exec quoting (the awk dollars died there in the RED
# run — measured defect, repaired by construction not by escaping).
probetext=$(run_bb "$CONV" "cat $probe_log" 2>&1)
testcount=$(printf '%s' "$probetext" | grep -cE '\((pass|fail)\)')
fastcount=$(printf '%s' "$probetext" | grep -E '\((pass|fail)\).*\[[0-9]+(\.[0-9]+)?ms\]' | awk -F'[][]' '{print $2}' | sed 's/ms//' | awk '$1 < 5000' | wc -l)
note "probe executed tests: $testcount — fast (<5s) tests: $fastcount"
if [ "${testcount:-0}" -eq 3 ]; then
  pass "anti-vacuity: the probe really ran 3 tests"
else
  fail "probe ran $testcount tests (expected 3) — infrastructure failure, never a green"
fi
if [ "${fastcount:-0}" -ge 2 ]; then
  pass "memo shape: >= 2 of 3 tests complete under 5s — the pipeline ran once, not per-test"
else
  fail "only $fastcount fast tests — every test still pays the full pipeline (baseline: all 3 at ~42s each)"
fi

echo "== step 5 — outcome preservation: the probe tally is byte-identical to the pre-wave baseline (3 pass 0 fail)"
tally=$(printf '%s' "$probetext" | grep -E '^ [0-9]+ (pass|fail)' | tr '\n' ' ')
note "probe tally: $tally"
case "$tally" in
  *"3 pass"*"0 fail"*) pass "outcome preserved — 3/3 green exactly like the unmigrated baseline" ;;
  *) fail "outcome drift (baseline: 3 pass 0 fail): $tally" ;;
esac

echo
if [ "$FAILURES" -eq 0 ]; then
  echo "SPEC GREEN — CS-W64 spec-suite memoization verification passed"
  exit 0
else
  echo "SPEC RED — $FAILURES failure class(es)"
  exit 1
fi
