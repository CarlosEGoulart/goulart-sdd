import { normalizeManagedFilePath } from "./paths.js";
import type {
  ManagedFileConflict,
  ManagedFileConflictReport,
  ManagedFileDecision,
  ManagedFileInventory,
  ManagedFileOverwriteDecision,
  ManagedFileOverwriteReport,
  ManagedFileStateProvider,
} from "./types.js";

/**
 * Per-file conflict resolution for managed files.
 *
 * Resolution compares each inventory entry's expected content hash with the
 * hash observed from the injected state provider — content hashes only, never
 * filesystem timestamps (safe-initialization "Modified files are detected by
 * content"). Clean files (`unmodified`) and absent files may be reconciled or
 * created; modified files are never overwritten silently and require the
 * orchestrator to obtain explicit user confirmation through
 * {@link authorizeManagedFileOverwrites}.
 *
 * Results are deterministic (inventory order), stable across repeated runs
 * with identical inputs, and JSON-serializable.
 */

/**
 * Resolve one inventory against observed content hashes into per-file
 * decisions.
 *
 * - `absent` → `create` (no confirmation needed).
 * - `unmodified` → `reconcile` (byte-identical rewrite is safe).
 * - `modified` → `requires-confirmation` (the file is preserved until the
 *   orchestrator records an explicit confirmation for that exact file).
 */
export async function resolveManagedFileConflicts(
  inventory: ManagedFileInventory,
  provider: ManagedFileStateProvider,
): Promise<ManagedFileConflictReport> {
  const decisions: ManagedFileDecision[] = [];
  const conflicts: ManagedFileConflict[] = [];

  for (const entry of inventory.entries) {
    const observedHash = await provider.readContentHash(entry.relativePath);

    if (observedHash === undefined) {
      decisions.push({
        relativePath: entry.relativePath,
        kind: entry.kind,
        state: "absent",
        action: "create",
        confirmationRequired: false,
      });
      continue;
    }

    if (observedHash === entry.expectedHash) {
      decisions.push({
        relativePath: entry.relativePath,
        kind: entry.kind,
        state: "unmodified",
        action: "reconcile",
        confirmationRequired: false,
      });
      continue;
    }

    decisions.push({
      relativePath: entry.relativePath,
      kind: entry.kind,
      state: "modified",
      action: "requires-confirmation",
      confirmationRequired: true,
    });
    conflicts.push({
      relativePath: entry.relativePath,
      kind: entry.kind,
      expectedHash: entry.expectedHash,
      observedHash,
    });
  }

  return Object.freeze({
    decisions: Object.freeze(decisions),
    conflicts: Object.freeze(conflicts),
    requiresConfirmation: conflicts.length > 0,
  });
}

/**
 * Match explicit orchestrator confirmations against the modified files of a
 * conflict report.
 *
 * Only files named in `confirmedRelativePaths` become
 * `overwrite-authorized`; every other modified file stays
 * `preserved-until-confirmed` and must not be overwritten silently. Clean and
 * absent files are not part of this report because they need no overwrite
 * authorization.
 */
export function authorizeManagedFileOverwrites(
  report: ManagedFileConflictReport,
  confirmedRelativePaths: readonly string[],
): ManagedFileOverwriteReport {
  const confirmed = new Set(
    confirmedRelativePaths.map(normalizeManagedFilePath),
  );

  const decisions: ManagedFileOverwriteDecision[] = report.conflicts.map(
    (conflict) => ({
      relativePath: conflict.relativePath,
      kind: conflict.kind,
      authorization: confirmed.has(conflict.relativePath)
        ? "overwrite-authorized"
        : "preserved-until-confirmed",
    }),
  );

  return Object.freeze({ decisions: Object.freeze(decisions) });
}
