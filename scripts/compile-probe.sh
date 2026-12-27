#!/usr/bin/env bash
# compile-probe — the wave-F census instrument. Compiles the full generated
# perimeter of a cs target (csproj exclusions disarmed, restored in the SAME
# container cycle) and reports the deduplicated error census. Pure POSIX
# inside (the dev images carry no python). Usage: compile-probe.sh <target>.
set -u
TARGET="${1:?usage: compile-probe.sh <target-repo-name>}"
WS_HOST="D:/git/primebrick"

SHORT="${TARGET#primebrick-v3-}"
MSYS_NO_PATHCONV=1 docker run --rm -i --name "spec-probe-$SHORT" --label com.docker.compose.project=prime-bricks-specs -e TARGET="$TARGET" -v "$WS_HOST":/ws -v primebrick-nuget-cache:/nuget-cache -w "/ws/_lanes/cs/$TARGET" "$TARGET":dev bash << 'INNER'
set -u
CSPROJ=$(ls src/*/*.csproj 2>/dev/null | head -1)
[ -n "$CSPROJ" ] || { echo "probe: no csproj"; exit 1; }
cp "$CSPROJ" /tmp/probe-backup.csproj
BEFORE=$(grep -c 'Compile Remove="Generated' "$CSPROJ" || true)
sed -i '/<Compile Remove="Generated/d' "$CSPROJ"
AFTER=$(grep -c 'Compile Remove="Generated' "$CSPROJ" || true)
echo "disarmed $((BEFORE - AFTER)) exclusions"
dotnet build "$(dirname "$CSPROJ")" --no-incremental -v q > /tmp/probe-build.log 2>&1
cp /tmp/probe-build.log "/ws/_lanes/cs/probe-last-$TARGET.log" 2>/dev/null || true
cp /tmp/probe-backup.csproj "$CSPROJ"
echo "csproj restored: $(grep -c 'Compile Remove' "$CSPROJ") exclusions present"
# census — deduplicated by full error line; family distribution; nonvacuity.
RAW=$(grep -c "error CS" /tmp/probe-build.log || true)
UNIQ=$(grep "error CS" /tmp/probe-build.log | sed 's/^[^ ]*error/error/' | sort -u | wc -l)
echo "RAW: $RAW  UNICI: $UNIQ"
grep -oE "error CS[0-9]+" /tmp/probe-build.log | sort | uniq -c | sort -rn | head -14 | awk '{print "  " $3 " x" $1}'
GEN=$(grep -cE "Generated[\/][A-Za-z]+\.cs\([0-9]+,[0-9]+\): error" /tmp/probe-build.log || true)
echo "NONVACUITY: errors in Generated/ files: $GEN"
echo "primed specimens:"
grep -E "Generated[\/][A-Za-z]+\.cs\([0-9]+,[0-9]+\): error" /tmp/probe-build.log | sed -E 's/^.*(Generated[\/][A-Za-z]+\.cs)\(([0-9]+),[0-9]+\): error (CS[0-9]+).*/\3 \1:\2/' | sort -u | awk '!seen[$1]++' | sort | head -30 | awk '{print "  " $1 " " $2}'
INNER
