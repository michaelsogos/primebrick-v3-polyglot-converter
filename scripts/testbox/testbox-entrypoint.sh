#!/usr/bin/env bash
# testbox-entrypoint — container-native copies of the hot input trees, fresh
# at every container start.
#
# Why (measured 2026-12-24): the suite re-loads the reference type graphs
# once per test file — gigabytes of repeated small-file reads. The virtiofs
# bind mount re-fetches every read from the Windows host at ~460KB/s effective
# (cache=none): one conversion test measured 178s in-container vs seconds of
# real work, the full suite projected in hours. The hot inputs are READ-ONLY
# by doctrine (the TS references are never written by conversion), so copying
# them onto container-native tmpfs at start is correct BY CONSTRUCTION:
# no cache invalidation logic exists, because no cache persists — every start
# re-copies from the host tree of the moment. Targets (the cs repos, the
# converter sources, fabric-spec) stay bind-mounted: probe writes land on the
# host tree coherently.
#
# Required runtime shape (enforced, fail loud):
#   -v <host primebrick root>:/ws          the workspace bind (as always)
#   -v <host primebrick root>:/hostws:ro   the copy source — the same tree at
#                                          a second position, because the tmpfs
#                                          shadows hide the originals under /ws
#   --mount type=tmpfs,destination=...     at each hot position (below)
# Escape hatch: TESTBOX_SKIP_COPY=1 skips the copy (trivial probes only,
# never conversion measurement).
set -euo pipefail

# lane parameterization (GO-W03, additive — the cs defaults keep every
# pre-existing invocation byte-compatible): the pattern is lane-local by
# design, and the go lane runs the same physics on its own trees. TESTBOX_LANE
# selects the lane root; TESTBOX_TREES the reference repo list copied and
# dist-guarded (space-separated, lane-root-relative) — the go fragment-first
# emission measures against primebrick-v3-core alone in wave-1, copying
# dal/sdk/decimal would be dead weight.
LANE=/ws/_lanes/${TESTBOX_LANE:-cs}
SRC=/hostws/_lanes/${TESTBOX_LANE:-cs}
TREES="${TESTBOX_TREES:-primebrick-v3-core primebrick-dal-v3 primebrick-v3-sdk primebrick-decimal}"

if [ "${TESTBOX_SKIP_COPY:-0}" != "1" ]; then
  for pos in $TREES node_modules; do
    [ -d "$SRC/$pos" ] || { echo "testbox-entrypoint: copy source $pos missing — the /hostws bind is required" >&2; exit 1; }
  done

  copy_tree() {
    # $1 = tree path relative to the lane root; .git never participates in conversion
    tar -C "$SRC/$1" --exclude=./.git -cf - . 2>/dev/null | tar -C "$LANE/$1" -xf -
  }

  t0=$SECONDS
  for pos in $TREES; do
    copy_tree "$pos" &
  done
  copy_tree primebrick-v3-polyglot-converter/node_modules &

  # the pnpm store dominates (274MB) — parallelize inside it: symlink farms at
  # the root in one job, each .pnpm package shard across 8 workers
  (
    mkdir -p "$LANE/node_modules/.pnpm"
    (cd "$SRC/node_modules" && ls -A | grep -v '^\.pnpm$') | while read -r e; do
      cp -a "$SRC/node_modules/$e" "$LANE/node_modules/" 2>/dev/null || true
    done
    ls -A "$SRC/node_modules/.pnpm" | xargs -P 8 -I{} cp -a "$SRC/node_modules/.pnpm/{}" "$LANE/node_modules/.pnpm/"
  ) &

  wait

  # virtiofs junction translation repair — measured wave-2w: Windows junctions
  # present through the bind as symlinks whose targets are the host absolute
  # paths rewritten `/mnt/host/<drive>/git/primebrick/...` — unresolvable in-
  # container, where the workspace lives at /ws. The reference type graph
  # resolves cross-package through exactly these links (@primebrick/core → the
  # sibling repo): left broken, the ts-morph checker degrades silently to `any`
  # and conversion output shrinks without error (the wave-2w incident anatomy —
  # sequenceSpecFor evaporated, probe collapsed to a vacuous RAW 8). Rewrite
  # every such link to its /ws twin — fail-closed: only when the remapped
  # target exists in-container; anything else (relative pnpm links, targets
  # outside the workspace) is left exactly as copied.
  relinked=0
  while read -r link; do
    target=$(readlink "$link" 2>/dev/null) || continue
    case "$target" in
      /mnt/host/?/git/primebrick/*)
        remapped="/ws/${target#/mnt/host/?/git/primebrick/}"
        if [ -e "$remapped" ]; then
          ln -sfn "$remapped" "$link" && relinked=$((relinked + 1))
        fi
        ;;
    esac
  done < <(for pos in $TREES node_modules primebrick-v3-polyglot-converter/node_modules; do
    find "$LANE/$pos" -type l 2>/dev/null
  done)
  echo "testbox-entrypoint: virtiofs junction repair — $relinked links remapped to /ws twins"

  # dist completeness guard — measured anomaly 2026-12-24: an in-container
  # tsc build through virtiofs lost ops.js silently (the .js.map existed, the
  # .js never landed — write-loss, cause unresolved). Every src .ts (minus
  # tests/declarations) must have its dist .js or every conversion measurement
  # downstream is corrupted input — fail loud, never measure on quicksand.
  for repo in $TREES; do
    # mirrors the repos' tsconfig exclusion exactly — spec files inside
    # __tests__ never emit by design, counting them is a false mismatch
    srcn=$(find "$LANE/$repo/src" -name '*.ts' ! -name '*.d.ts' ! -name '*.test.ts' ! -path '*/__tests__/*' 2>/dev/null | wc -l)
    distn=$(find "$LANE/$repo/dist" -name '*.js' ! -name '*.js.map' 2>/dev/null | wc -l)
    if [ "$srcn" != "$distn" ]; then
      echo "testbox-entrypoint: DIST INCOMPLETE in $repo — src=$srcn dist=$distn — rebuild the references (chain order) before trusting any measurement" >&2
      exit 1
    fi
  done
  echo "testbox-entrypoint: hot input trees copied to container-native tmpfs in $((SECONDS - t0))s, dist completeness verified"
fi
# readiness gate: docker run -d returns immediately and exec steps would race
# the copy — consumers MUST poll for this marker before measuring anything.
touch /tmp/.testbox-ready

exec "$@"
