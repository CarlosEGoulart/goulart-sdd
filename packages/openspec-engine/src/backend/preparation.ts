import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  buildManagedFileInventory,
  createFileSystemManagedFileStateProvider,
  getCanonicalMethodologyAssets,
  hashManagedFileContent,
  reconcileBackendConfig,
  resolveManagedFileConflicts,
  type ManagedFileConflict,
  type ManagedFileExpectation,
  type ManagedFileStateProvider,
} from "@goulart-sdd/core";

/**
 * Direct, non-destructive backend preparation (Task 5.6; TP-071 through
 * TP-075).
 *
 * Fact (OpenSpec 1.13.0): `openspec init` against an existing root can run
 * legacy cleanup/migration side effects, so backend preparation never
 * executes it. Instead this module reconciles the backend-owned tree
 * directly (design.md "OpenSpec process execution and backend preparation"):
 *
 * - `openspec/config.yaml` is reconciled through the core backend-config
 *   policy: the managed schema selection is enforced while user-authored
 *   `context`, `rules`, `operations`, and every other unmanaged key is
 *   preserved (safe-initialization "User backend context preserved").
 * - The canonical Goulart schema and templates from the core asset tree are
 *   installed byte-identically under the content-hash conflict policy:
 *   absent files are created, clean files stay canonical, and user-modified
 *   managed files are preserved and reported instead of overwritten silently
 *   (safe-initialization "Modified backend assets preserved"; "Modified files
 *   are detected by content" — hashes, never timestamps).
 * - The required backend directories (`openspec/specs/`,
 *   `openspec/changes/archive/`) are ensured without ever removing existing
 *   content (openspec-engine spec "Existing legacy content is not removed").
 *
 * All conflict checks run before any write, so a conflicting preparation
 * leaves the root byte-identically untouched. Repeated runs with identical
 * inputs produce byte-identical output. The schema verification command
 * itself is executed by the engine through the deterministic Task 5.2 runner.
 */

/** Root-relative POSIX path of the backend-owned configuration file. */
export const BACKEND_CONFIG_MANAGED_PATH = "openspec/config.yaml";

/** Logical asset prefix of the canonical schema assets owned by core. */
const SCHEMA_ASSET_PREFIX = "openspec/schemas/";

/**
 * Backend directories that must exist after preparation. Creation is
 * additive only: existing directories and their content are preserved.
 */
export const REQUIRED_BACKEND_DIRECTORIES = [
  "openspec/specs",
  "openspec/changes/archive",
] as const;

/** Stable code for preserved-modified-file preparation conflicts. */
export const BACKEND_PREPARATION_CONFLICT_ERROR_CODE =
  "BACKEND_PREPARATION_CONFLICT";

/**
 * Actionable structured details for a backend preparation conflict: every
 * user-modified managed backend file that was preserved until the
 * orchestrator obtains explicit confirmation (task 4.1 conflict vocabulary).
 */
export interface BackendPreparationConflictErrorDetails {
  /** Authoritative scope root that owns the backend tree. */
  readonly rootPath: string;
  /** The Goulart schema being prepared. */
  readonly schemaName: string;
  /** Preserved modified managed files, config conflict first, then sorted. */
  readonly conflicts: readonly ManagedFileConflict[];
}

/**
 * Structured error raised when backend preparation would overwrite a
 * user-modified managed file. The conflicting files are preserved untouched;
 * the orchestrator must obtain explicit confirmation before re-running
 * preparation (safe-initialization "Modified backend assets preserved").
 */
export class BackendPreparationConflictError extends Error {
  /** Stable machine-readable error code. */
  readonly code = BACKEND_PREPARATION_CONFLICT_ERROR_CODE;

  /** Actionable context identifying the preserved modified files. */
  readonly details: BackendPreparationConflictErrorDetails;

  constructor(
    message: string,
    details: BackendPreparationConflictErrorDetails,
  ) {
    super(message);
    this.name = "BackendPreparationConflictError";
    this.code = BACKEND_PREPARATION_CONFLICT_ERROR_CODE;
    this.details = details;
  }
}

/** The canonical Goulart schema and its managed asset expectations. */
export interface CanonicalGoulartSchemaAssets {
  /** The Goulart schema name declared by the canonical asset tree. */
  readonly schemaName: string;
  /** Managed-file expectations sorted by normalized root-relative path. */
  readonly expectations: readonly ManagedFileExpectation[];
  /** Sorted root-relative POSIX paths of every canonical schema asset. */
  readonly relativePaths: readonly string[];
}

function comparePaths(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

/**
 * Derive the canonical Goulart schema from the core-owned methodology asset
 * tree: the single `openspec/schemas/<name>/` directory family carrying a
 * `schema.yaml`. The logical asset paths map identically onto backend file
 * paths (core assets.ts install mapping), so the derived relative paths are
 * the exact managed files prepared under the scope root.
 *
 * @throws {Error} when the canonical assets do not declare exactly one
 *   Goulart schema or that schema lacks `schema.yaml`.
 */
export function canonicalGoulartSchemaAssets(): CanonicalGoulartSchemaAssets {
  const assets = getCanonicalMethodologyAssets();
  const schemaNames = new Set<string>();
  const expectations: ManagedFileExpectation[] = [];

  for (const [logicalPath, content] of Object.entries(assets)) {
    if (!logicalPath.startsWith(SCHEMA_ASSET_PREFIX)) {
      continue;
    }
    const remainder = logicalPath.slice(SCHEMA_ASSET_PREFIX.length);
    const separator = remainder.indexOf("/");
    if (separator <= 0 || separator === remainder.length - 1) {
      throw new Error(
        `canonical schema asset "${logicalPath}" is not directly under a schema directory`,
      );
    }
    schemaNames.add(remainder.slice(0, separator));
    expectations.push({
      relativePath: logicalPath,
      kind: "backend-asset",
      expectedContent: content,
    });
  }

  if (schemaNames.size !== 1) {
    const found = [...schemaNames].sort().join(", ");
    throw new Error(
      `the canonical methodology assets must declare exactly one Goulart schema, found: ${found === "" ? "none" : found}`,
    );
  }
  const schemaName = [...schemaNames][0] as string;
  const schemaPath = `${SCHEMA_ASSET_PREFIX}${schemaName}/schema.yaml`;
  if (!expectations.some((expectation) => expectation.relativePath === schemaPath)) {
    throw new Error(
      `the canonical Goulart schema "${schemaName}" is missing ${schemaPath}`,
    );
  }

  expectations.sort((left, right) =>
    comparePaths(left.relativePath, right.relativePath),
  );
  return Object.freeze({
    schemaName,
    expectations: Object.freeze(expectations),
    relativePaths: Object.freeze(
      expectations.map((expectation) => expectation.relativePath),
    ),
  });
}

/** Options for {@link reconcileBackendAssets}. */
export interface ReconcileBackendAssetsRequest {
  /** Authoritative scope root that owns the backend tree. */
  readonly rootPath: string;
  /**
   * Injected managed-file content-hash state provider; defaults to the
   * filesystem provider rooted at {@link rootPath}. Filesystem timestamps are
   * never part of conflict detection.
   */
  readonly stateProvider?: ManagedFileStateProvider;
}

/** Outcome of one direct backend asset reconciliation. */
export interface ReconcileBackendAssetsResult {
  /** The Goulart schema that was reconciled and installed. */
  readonly schemaName: string;
  /** Sorted root-relative POSIX paths of every managed backend file. */
  readonly managedFiles: readonly string[];
  /**
   * True because preparation only returns when user-authored backend
   * configuration was preserved: any modified managed content raises
   * {@link BackendPreparationConflictError} instead of overwriting.
   */
  readonly contextPreserved: boolean;
}

/**
 * Reconcile the backend-owned assets directly and non-destructively.
 *
 * Deterministic order: reconcile the backend configuration through the core
 * policy, resolve every content-hash conflict (config managed value plus the
 * canonical schema/template assets), and only then write. A conflicting
 * preparation throws {@link BackendPreparationConflictError} before any
 * write, leaving the root byte-identically untouched. Existing unmanaged
 * content (legacy files, user configuration, prior changes/specs) is never
 * removed, and `openspec init` is never executed.
 *
 * @throws {BackendPreparationConflictError} when a user-modified managed
 *   backend file must not be overwritten without explicit confirmation.
 * @throws {Error} when the current backend configuration is not a valid YAML
 *   mapping (core policy rejection; the root is left untouched).
 */
export async function reconcileBackendAssets(
  request: ReconcileBackendAssetsRequest,
): Promise<ReconcileBackendAssetsResult> {
  const schema = canonicalGoulartSchemaAssets();
  const stateProvider =
    request.stateProvider ??
    createFileSystemManagedFileStateProvider(request.rootPath);

  // 1. Reconcile the backend-owned configuration through the core policy:
  //    the managed schema selection is enforced while user-authored
  //    `context`, `rules`, `operations`, and every unmanaged key is
  //    preserved verbatim.
  const configPath = join(request.rootPath, BACKEND_CONFIG_MANAGED_PATH);
  const currentConfigContent = existsSync(configPath)
    ? readFileSync(configPath, "utf8")
    : undefined;
  const configReport = reconcileBackendConfig({
    ...(currentConfigContent !== undefined
      ? { currentContent: currentConfigContent }
      : {}),
    managedFields: { schema: schema.schemaName },
  });

  // 2. Resolve every conflict before any write: modified managed files are
  //    preserved until the orchestrator obtains explicit confirmation, using
  //    content hashes only (never filesystem timestamps).
  const conflicts: ManagedFileConflict[] = [];
  if (configReport.requiresConfirmation) {
    conflicts.push({
      relativePath: BACKEND_CONFIG_MANAGED_PATH,
      kind: "backend-asset",
      expectedHash: configReport.reconciledHash,
      observedHash: hashManagedFileContent(currentConfigContent ?? ""),
    });
  }
  const inventory = buildManagedFileInventory(schema.expectations);
  const assetReport = await resolveManagedFileConflicts(inventory, stateProvider);
  conflicts.push(...assetReport.conflicts);

  if (conflicts.length > 0) {
    throw new BackendPreparationConflictError(
      `Backend preparation preserved user-modified backend files and requires explicit confirmation before overwriting them: ${conflicts
        .map((conflict) => conflict.relativePath)
        .join(", ")}. Modified managed files are never overwritten silently; re-run preparation through the Goulart init confirmation flow.`,
      {
        rootPath: request.rootPath,
        schemaName: schema.schemaName,
        conflicts: Object.freeze(conflicts),
      },
    );
  }

  // 3. Write the reconciled configuration: created when absent, rewritten
  //    only when the reconciled content differs (clean re-reconciliation is
  //    byte-identical and never reformats untouched user content).
  if (
    currentConfigContent === undefined ||
    configReport.reconciledHash !== hashManagedFileContent(currentConfigContent)
  ) {
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(configPath, configReport.reconciledContent, "utf8");
  }

  // 4. Install the canonical Goulart schema and templates byte-identically:
  //    absent files are created; files already canonical by content hash are
  //    left untouched.
  const expectationsByPath = new Map(
    schema.expectations.map((expectation) => [
      expectation.relativePath,
      expectation,
    ]),
  );
  for (const decision of assetReport.decisions) {
    if (decision.action !== "create") {
      // `unmodified` means the observed content hash equals the canonical
      // hash: the file already carries the exact expected bytes.
      continue;
    }
    const expectation = expectationsByPath.get(decision.relativePath);
    if (expectation === undefined) {
      throw new Error(
        `internal error: no canonical expectation for managed asset ${decision.relativePath}`,
      );
    }
    const targetPath = join(request.rootPath, decision.relativePath);
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, expectation.expectedContent);
  }

  // 5. Ensure the required backend directories exist. Creation is additive
  //    only; existing directories and their content are preserved.
  for (const directory of REQUIRED_BACKEND_DIRECTORIES) {
    mkdirSync(join(request.rootPath, directory), { recursive: true });
  }

  return Object.freeze({
    schemaName: schema.schemaName,
    managedFiles: Object.freeze(
      [BACKEND_CONFIG_MANAGED_PATH, ...schema.relativePaths].sort(comparePaths),
    ),
    contextPreserved: true,
  });
}