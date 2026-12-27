/**
 * test/ws-docker — the lane-aware docker path resolution, single source.
 *
 * The pinned-container gates mount the host workspace at /ws. The lane-
 * isolation doctrine (user-ratified 2026-12-23: never work on the machine
 * checkouts) places every cs-lane repo under `_lanes/cs/` — the sibling
 * topology is a mirror of the machine layout, so every relative reference
 * (csproj ProjectReference, converter sibling resolution) holds identically.
 * What must NEVER be hardcoded is the position inside /ws: it derives from
 * the resolved host path, machine or lane alike — compute, never assume.
 */
import path from "node:path";

/** the host workspace root exactly as the docker run mounts it at /ws. */
export const HOST_WS = "D:/git/primebrick";

/** host absolute path → the same position inside the /ws mount.
 *  Pass-through for paths already in container form: inside the testbox the
 *  repo resolves as /ws/... and the child container mounts the host workspace
 *  at the same /ws — the path is already correct for the child verbatim. */
export function dockerPath(hostAbs: string): string {
  const normalized = hostAbs.split(path.sep).join("/");
  if (normalized.startsWith("/ws/")) return normalized;
  const rel = path.relative(HOST_WS, hostAbs).split(path.sep).join("/");
  return `/ws/${rel}`;
}

/** the standard full-workspace mount argument pair for chain gates. */
export const WS_MOUNT = ["-v", `${HOST_WS}:/ws`] as const;

/** the ARC naming doctrine for non-brick containers (user-ratified 2026-12-27):
 *  spec/test executors carry the `spec-<what>-cs` name and the compose-project
 *  label of the specs group — never a docker-assigned random name, never the
 *  brick group. A collision fails loud at launch: leftover debris surfaces,
 *  never hides behind a fresh random name. */
export const SPEC_GROUP_LABEL = "com.docker.compose.project=prime-bricks-specs";

/** the doctrine-compliant opening of a `docker run` argument vector —
 *  spread first, then append mounts/workdir/image/command. The slug must
 *  identify the measurement (`chain-dal`, `probe-core`, ...) — uniqueness
 *  across concurrently running specs is the caller's design duty. */
export function specRunArgs(slug: string): string[] {
  return ["run", "--rm", "--name", `spec-${slug}-cs`, "--label", SPEC_GROUP_LABEL];
}
