/**
 * Safe-initialization managed-file policy contract.
 *
 * Re-initialization must never silently overwrite files the user modified
 * (safe-initialization spec "User changes are preserved") and must detect
 * modification by content hash rather than filesystem timestamps
 * (safe-initialization spec "Modified files are detected by content";
 * design.md "Runtime manifest" and its risk mitigation "Use content hashing
 * rather than timestamps").
 *
 * The policy covers the three managed categories of the runtime manifest:
 * the Goulart config (`.goulart/config.yaml`), adapter assets
 * (`.opencode/commands`, `.opencode/skills`), and backend assets
 * (the engine-owned backend config file, the Goulart schema, and its
 * templates).
 *
 * This module is the pure policy surface: it models hashing inputs, the
 * managed-file inventory, per-file conflict decisions, and explicit
 * orchestrator confirmations. Filesystem access and the CLI/backend
 * integration that drives it live in separate modules and tasks.
 */

/** Managed-file categories covered by the conflict policy. */
export const MANAGED_FILE_KINDS = [
  "goulart-config",
  "adapter-asset",
  "backend-asset",
] as const;

/** One managed-file category from the runtime manifest. */
export type ManagedFileKind = (typeof MANAGED_FILE_KINDS)[number];

/** Canonical content the initializer wants a managed file to have. */
export interface ManagedFileExpectation {
  /** Root-relative POSIX path of the managed file. */
  readonly relativePath: string;
  /** Managed category deciding which conflict surface the file belongs to. */
  readonly kind: ManagedFileKind;
  /**
   * Exact canonical content the managed file should have after
   * reconciliation. Hashed deterministically into {@link
   * ManagedFileEntry.expectedHash}.
   */
  readonly expectedContent: Uint8Array | string;
}

/** One managed file with its deterministic expected content hash. */
export interface ManagedFileEntry {
  /** Normalized root-relative POSIX path. */
  readonly relativePath: string;
  /** Managed category of the file. */
  readonly kind: ManagedFileKind;
  /**
   * Deterministic hex digest (SHA-256) of
   * {@link ManagedFileExpectation.expectedContent} produced by the shared
   * safe-init content hasher.
   */
  readonly expectedHash: string;
}

/** Deterministic inventory of every managed file for one reconciliation. */
export interface ManagedFileInventory {
  /** Entries sorted by normalized `relativePath`. */
  readonly entries: readonly ManagedFileEntry[];
}

/**
 * Existence/content state of one managed file against its expectation:
 * - `absent` — the file does not exist on disk.
 * - `unmodified` — the observed content hash equals the expected hash.
 * - `modified` — the observed content hash differs from the expected hash.
 */
export type ManagedFileState = "absent" | "unmodified" | "modified";

/**
 * Per-file policy decision:
 * - `create` — an absent file may be written.
 * - `reconcile` — a clean file may be rewritten byte-identically.
 * - `requires-confirmation` — a modified file is preserved until the
 *   orchestrator obtains and records explicit user confirmation.
 */
export type ManagedFileAction =
  | "create"
  | "reconcile"
  | "requires-confirmation";

/** Evidence for one modified managed file. */
export interface ManagedFileConflict {
  /** Normalized root-relative POSIX path. */
  readonly relativePath: string;
  /** Managed category of the file. */
  readonly kind: ManagedFileKind;
  /** Expected content hash from the inventory. */
  readonly expectedHash: string;
  /** Observed content hash of the current file content. */
  readonly observedHash: string;
}

/** Deterministic per-file conflict decision. */
export interface ManagedFileDecision {
  /** Normalized root-relative POSIX path. */
  readonly relativePath: string;
  /** Managed category of the file. */
  readonly kind: ManagedFileKind;
  /** Content state observed for the file. */
  readonly state: ManagedFileState;
  /** Policy decision for the file. */
  readonly action: ManagedFileAction;
  /**
   * True only for modified files awaiting explicit orchestrator
   * confirmation; never true for clean or absent files.
   */
  readonly confirmationRequired: boolean;
}

/** Full per-file conflict report for one reconciliation pass. */
export interface ManagedFileConflictReport {
  /** Decisions for every inventory entry, sorted by `relativePath`. */
  readonly decisions: readonly ManagedFileDecision[];
  /** Subset of entries for modified files, sorted by `relativePath`. */
  readonly conflicts: readonly ManagedFileConflict[];
  /** True when at least one file requires explicit confirmation. */
  readonly requiresConfirmation: boolean;
}

/**
 * Source of current managed-file content hashes.
 *
 * The provider reports content hashes only; filesystem timestamps are never
 * part of the contract (safe-initialization "Modified files are detected by
 * content"). Implementations must return `undefined` for absent files and
 * must never mutate the file they read.
 */
export interface ManagedFileStateProvider {
  /**
   * Deterministic hex digest of the current content at the managed path, or
   * `undefined` when the file is absent.
   */
  readContentHash(relativePath: string): Promise<string | undefined>;
}

/**
 * Explicit orchestrator authorization state for a modified managed file:
 * - `overwrite-authorized` — the orchestrator confirmed overwriting this
 *   exact file.
 * - `preserved-until-confirmed` — no confirmation exists; the file is
 *   preserved and must not be overwritten silently.
 */
export type ManagedFileOverwriteAuthorization =
  | "overwrite-authorized"
  | "preserved-until-confirmed";

/** One explicit overwrite authorization outcome for a modified file. */
export interface ManagedFileOverwriteDecision {
  /** Normalized root-relative POSIX path. */
  readonly relativePath: string;
  /** Managed category of the file. */
  readonly kind: ManagedFileKind;
  /** Authorization state derived from explicit confirmations. */
  readonly authorization: ManagedFileOverwriteAuthorization;
}

/**
 * Result of matching explicit confirmations against modified files.
 * Files without an explicit confirmation stay preserved.
 */
export interface ManagedFileOverwriteReport {
  /** One decision per modified conflict, sorted by `relativePath`. */
  readonly decisions: readonly ManagedFileOverwriteDecision[];
}
