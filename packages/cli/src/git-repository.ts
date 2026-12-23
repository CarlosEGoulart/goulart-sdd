import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/**
 * Git repository detection for `goulart init` target validation.
 *
 * Detection is isolated from the init command surface and the
 * orchestration seam: it walks up from the target directory looking for a
 * `.git` entry — a directory for a normal repository, a file for worktrees
 * and submodules — and reports whether the target is inside a git
 * repository. The check is filesystem-only and deterministic: no
 * subprocess is spawned and filesystem timestamps never influence the
 * decision.
 */
export function isGitRepository(targetPath: string): boolean {
  let current = resolve(targetPath);
  for (;;) {
    if (existsSync(join(current, ".git"))) {
      return true;
    }
    const parent = dirname(current);
    if (parent === current) {
      // Filesystem root reached without finding a .git entry.
      return false;
    }
    current = parent;
  }
}