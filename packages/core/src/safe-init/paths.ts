/**
 * Shared deterministic path normalization for the safe-initialization policy.
 *
 * The inventory builder and every state provider normalize managed-file paths
 * through this single function so expected and observed paths always compare
 * equal for the same logical file.
 */

/**
 * Normalize one managed-file relative path to its canonical POSIX form:
 * trimmed, forward slashes, no leading `./`, no repeated or trailing
 * separators.
 */
export function normalizeManagedFilePath(value: string): string {
  return value
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/\/{2,}/g, "/")
    .replace(/\/+$/, "");
}

/** True when a normalized path contains a parent-directory escape segment. */
export function hasParentEscapeSegment(normalizedPath: string): boolean {
  return normalizedPath.split("/").includes("..");
}
