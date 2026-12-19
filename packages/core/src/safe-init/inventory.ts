import { hashManagedFileContent } from "./hashing.js";
import { hasParentEscapeSegment, normalizeManagedFilePath } from "./paths.js";
import {
  MANAGED_FILE_KINDS,
  type ManagedFileEntry,
  type ManagedFileExpectation,
  type ManagedFileInventory,
} from "./types.js";

/**
 * Deterministic managed-file inventory construction.
 *
 * The inventory freezes the set of files the initializer manages for one
 * reconciliation: every expectation is validated, hashed through the shared
 * content hasher, and sorted by normalized path. Identical expectations always
 * produce an identical, JSON-serializable inventory.
 */

function comparePaths(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

/**
 * Build the managed-file inventory from canonical expectations.
 *
 * @throws {Error} when an expectation has an empty or root-escaping path, an
 *   unknown managed category, or duplicates another expectation's normalized
 *   path.
 */
export function buildManagedFileInventory(
  expectations: readonly ManagedFileExpectation[],
): ManagedFileInventory {
  const entriesByPath = new Map<string, ManagedFileEntry>();

  for (const expectation of expectations) {
    const relativePath = normalizeManagedFilePath(expectation.relativePath);
    if (relativePath === "") {
      throw new Error(
        "managed file expectations require a non-empty relativePath",
      );
    }
    if (hasParentEscapeSegment(relativePath)) {
      throw new Error(
        `managed file relativePath must not escape the project root: ${relativePath}`,
      );
    }
    if (!MANAGED_FILE_KINDS.includes(expectation.kind)) {
      throw new Error(
        `unknown managed file kind: ${String(expectation.kind)}`,
      );
    }
    if (entriesByPath.has(relativePath)) {
      throw new Error(
        `duplicate managed file expectation for ${relativePath}`,
      );
    }
    entriesByPath.set(relativePath, {
      relativePath,
      kind: expectation.kind,
      expectedHash: hashManagedFileContent(expectation.expectedContent),
    });
  }

  const entries = [...entriesByPath.values()].sort((left, right) =>
    comparePaths(left.relativePath, right.relativePath),
  );
  return Object.freeze({ entries: Object.freeze(entries) });
}
