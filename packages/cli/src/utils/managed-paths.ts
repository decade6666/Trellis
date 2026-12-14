import fs from "node:fs";
import path from "node:path";

import { isManagedPath, isManagedRootDir } from "../configurators/index.js";

export const TRELLIS_BLOCK_START = "<!-- TRELLIS:START -->";
export const TRELLIS_BLOCK_END = "<!-- TRELLIS:END -->";

/**
 * Directories this fork retired: paths Trellis used to install for other AI
 * platforms. `0.6.18-lean.1` deletes the files, and these roots exist so the
 * empty-dir cleanup still runs inside them and `trellis update` snapshots them
 * before the retirement migration removes anything.
 *
 * `.github` itself is never listed — only the Trellis-owned subdirectories,
 * because the rest of `.github` belongs to the user's repo.
 */
export const RETIRED_PLATFORM_DIRS = [
  ".agent",
  ".agents",
  ".codebuddy",
  ".codex",
  ".cursor",
  ".devin",
  ".dsh",
  ".factory",
  ".gemini",
  ".grok",
  ".kilocode",
  ".kimi-code",
  ".kiro",
  ".omp",
  ".opencode",
  ".pi",
  ".qoder",
  ".reasonix",
  ".snow",
  ".trae",
  ".zcode",
  ".github/agents",
  ".github/copilot",
  ".github/hooks",
  ".github/prompts",
  ".github/skills",
  ".agent/workflows",
  ".devin/workflows",
  ".kiro/skills",
  ".snow/skills",
] as const;

/** True when `dirPath` is (or sits under) a retired platform directory. */
export function isRetiredPlatformPath(dirPath: string): boolean {
  const normalized = dirPath.replace(/\\/g, "/");
  return RETIRED_PLATFORM_DIRS.some(
    (d) => normalized === d || normalized.startsWith(d + "/"),
  );
}

/** Remove empty managed parents without deleting a managed root directory. */
export function cleanupEmptyDirs(cwd: string, dirPath: string): void {
  const dirPosix = dirPath.replace(/\\/g, "/");
  const segments = dirPosix.split("/");

  if (
    path.posix.isAbsolute(dirPosix) ||
    segments.some(
      (segment) => segment === "" || segment === "." || segment === "..",
    ) ||
    (!isManagedPath(dirPosix) && !isRetiredPlatformPath(dirPosix)) ||
    isManagedRootDir(dirPosix)
  ) {
    return;
  }

  const canonicalCwd = fs.realpathSync(cwd);
  const fullPath = path.resolve(canonicalCwd, ...segments);
  const relative = path.relative(canonicalCwd, fullPath);
  if (
    relative === "" ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    return;
  }
  if (!fs.existsSync(fullPath)) return;

  try {
    const canonicalFullPath = fs.realpathSync(fullPath);
    const canonicalRelative = path.relative(canonicalCwd, canonicalFullPath);
    if (
      canonicalRelative === "" ||
      canonicalRelative === ".." ||
      canonicalRelative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(canonicalRelative)
    ) {
      return;
    }

    const stat = fs.lstatSync(fullPath);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return;

    if (fs.readdirSync(fullPath).length === 0) {
      fs.rmdirSync(fullPath);
      const parent = path.posix.dirname(dirPosix);
      if (parent !== "." && parent !== dirPosix && !isManagedRootDir(parent)) {
        cleanupEmptyDirs(cwd, parent);
      }
    }
  } catch {
    // Cleanup is best-effort; permission/race failures leave the directory.
  }
}
