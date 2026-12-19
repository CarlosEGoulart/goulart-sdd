import { Document, isMap, isScalar, parseDocument } from "yaml";
import { hashManagedFileContent } from "./hashing.js";
import type { ManagedFileAction } from "./types.js";

/**
 * Deterministic reconciliation of backend-owned configuration
 * (the engine-owned backend config file).
 *
 * Backend preparation must preserve user-authored `context`, `rules`,
 * `operations`, and other unmanaged configuration while reconciling only the
 * fields required by the current backend version (safe-initialization spec
 * "User backend context preserved"; design.md "Runtime manifest" and "OpenSpec
 * process execution and backend preparation"). This module is the pure policy
 * surface for that reconciliation: it models the managed/unmanaged key split
 * explicitly, enforces managed field values, preserves every unmanaged key,
 * and reuses the task 4.1 policy vocabulary and content hasher
 * ({@link ManagedFileAction} and {@link hashManagedFileContent}).
 *
 * Conflict semantics mirror the managed-file policy: an absent config is
 * `create`; a config whose managed values already match (with or without
 * user-authored unmanaged content) is `reconcile`; a config whose managed
 * values were user-modified is `requires-confirmation` and must not be
 * overwritten silently until the orchestrator records explicit confirmation.
 * Unmanaged keys never trigger confirmation and are never discarded.
 *
 * The filesystem/backend integration and CLI flow that drive this policy are
 * implemented by later tasks (4.3, 5.6, 7.x); this module stays pure,
 * synchronous, and injectable.
 */

/**
 * Top-level keys of the backend-owned config that the initializer owns and
 * reconciles. Every other key is unmanaged user configuration and is
 * preserved verbatim (design.md "Runtime manifest": backend preparation
 * reconciles "the schema selection" while preserving user-authored content).
 */
export const MANAGED_BACKEND_CONFIG_KEYS = ["schema"] as const;

/**
 * User-authored keys the safe-initialization spec calls out by name. The
 * preservation policy is general — every non-managed key is preserved — this
 * list documents the spec-named set (safe-initialization "User backend
 * context preserved"; design.md "OpenSpec process execution and backend
 * preparation": "preserving user-authored `context`, `rules`, and
 * `operations`").
 */
export const USER_BACKEND_CONFIG_KEYS = ["context", "rules", "operations"] as const;

/** Input for one backend-owned config reconciliation. */
export interface BackendConfigReconciliationRequest {
  /**
   * Current backend-owned config YAML content, or `undefined` when the file
   * is absent. Content is parsed but never mutated in place: the reconciled
   * output is produced as a new deterministic serialization.
   */
  readonly currentContent?: string;
  /**
   * Canonical values for managed backend config fields, e.g.
   * `{ schema: "goulart-sdd" }`. Only keys from
   * {@link MANAGED_BACKEND_CONFIG_KEYS} are accepted; unmanaged keys can
   * never be declared as managed.
   */
  readonly managedFields: Readonly<Record<string, unknown>>;
}

/** Outcome of one backend-owned config reconciliation. */
export interface BackendConfigReconciliationReport {
  /**
   * Policy decision using the task 4.1 managed-file action vocabulary:
   * `create` for an absent config, `reconcile` when only managed fields
   * needed (re)writing or nothing changed, and `requires-confirmation` when
   * a user-modified managed value would be overwritten.
   */
  readonly action: ManagedFileAction;
  /**
   * True only when a managed value was user-modified and overwriting it
   * requires explicit orchestrator confirmation (task 4.1 policy reuse).
   * Unmanaged user content never sets this flag.
   */
  readonly requiresConfirmation: boolean;
  /**
   * Deterministic reconciled YAML content: managed fields enforced to their
   * canonical values, all unmanaged keys and their content preserved, user
   * formatting retained for untouched parts. When no managed value changed,
   * the current content is returned verbatim so clean re-reconciliation is
   * byte-identical.
   */
  readonly reconciledContent: string;
  /**
   * Deterministic hex digest (SHA-256) of {@link reconciledContent} through
   * the shared safe-init content hasher.
   */
  readonly reconciledHash: string;
  /** Managed keys written by this reconciliation, sorted. */
  readonly updatedManagedKeys: readonly string[];
  /**
   * Subset of {@link updatedManagedKeys} whose existing value differed from
   * the canonical value and was user-modified; drives confirmation. Sorted.
   */
  readonly replacedManagedKeys: readonly string[];
  /**
   * Unmanaged top-level keys preserved from the current content (string
   * keys only), sorted. Empty for an absent config.
   */
  readonly preservedUserKeys: readonly string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isManagedBackendConfigKey(key: string): boolean {
  return (MANAGED_BACKEND_CONFIG_KEYS as readonly string[]).includes(key);
}

function compareKeys(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

/**
 * Normalize a YAML-representable value to a plain JSON-safe form so parsed
 * nodes (YAMLMap/Scalar) and caller-supplied plain values compare equal by
 * structure, independent of their in-memory representation.
 */
function normalizeComparableValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  return JSON.parse(JSON.stringify(value)) as unknown;
}

/** Structural equality for YAML-representable values, ignoring object key order. */
function yamlValuesEqual(left: unknown, right: unknown): boolean {
  if (left === right) {
    return true;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((item, index) => yamlValuesEqual(item, right[index]))
    );
  }
  if (isPlainObject(left) && isPlainObject(right)) {
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    if (leftKeys.length !== rightKeys.length) {
      return false;
    }
    return leftKeys.every(
      (key, index) =>
        key === rightKeys[index] &&
        yamlValuesEqual(left[key], right[key]),
    );
  }
  return false;
}

/** Collect the distinct top-level string keys of a parsed mapping. */
function collectTopLevelKeys(contents: unknown): string[] {
  if (!isMap(contents)) {
    return [];
  }
  const keys = new Set<string>();
  for (const pair of contents.items) {
    if (isScalar(pair.key) && typeof pair.key.value === "string") {
      keys.add(pair.key.value);
    }
  }
  return [...keys];
}

/**
 * Reconcile backend-owned configuration deterministically and purely.
 *
 * Managed fields from {@link MANAGED_BACKEND_CONFIG_KEYS} are enforced to
 * their canonical values; every unmanaged key — especially user-authored
 * `context`, `rules`, and `operations` — is preserved with its content and,
 * for untouched parts, its original formatting (safe-initialization "User
 * backend context preserved"). The result is idempotent: reconciling
 * already-reconciled content returns it byte-identically, and repeated runs
 * with identical inputs always produce identical output.
 *
 * @throws {Error} when a managed field name is not a managed key, when a
 *   managed value is `undefined`, or when the current content is not a valid
 *   YAML mapping.
 */
export function reconcileBackendConfig(
  request: BackendConfigReconciliationRequest,
): BackendConfigReconciliationReport {
  const managedKeys = Object.keys(request.managedFields).sort();
  for (const key of managedKeys) {
    if (!isManagedBackendConfigKey(key)) {
      throw new Error(
        `managed backend config field "${key}" is not a managed key ` +
          `(managed keys: ${MANAGED_BACKEND_CONFIG_KEYS.join(", ")})`,
      );
    }
    if (request.managedFields[key] === undefined) {
      throw new Error(
        `managed backend config field "${key}" must not be undefined`,
      );
    }
  }

  const currentContent = request.currentContent;

  if (currentContent === undefined) {
    // Absent config: create it with only the managed fields, in sorted key
    // order so the result is deterministic.
    const document = new Document();
    for (const key of managedKeys) {
      document.set(key, request.managedFields[key]);
    }
    const reconciledContent = document.toString();
    return Object.freeze({
      action: "create" satisfies ManagedFileAction,
      requiresConfirmation: false,
      reconciledContent,
      reconciledHash: hashManagedFileContent(reconciledContent),
      updatedManagedKeys: Object.freeze(managedKeys),
      replacedManagedKeys: Object.freeze([]),
      preservedUserKeys: Object.freeze([]),
    });
  }

  const document = parseDocument(currentContent);
  if (document.errors.length > 0) {
    throw new Error(
      `backend-owned configuration is not valid YAML: ` +
        `${document.errors[0]?.message ?? "unknown parse error"}`,
    );
  }

  // An empty document (null contents) is a valid starting point with no
  // user content to preserve; scalars/sequences cannot be reconciled.
  const contents = document.contents;
  if (contents !== null && !isMap(contents)) {
    throw new Error("backend-owned configuration must be a YAML mapping");
  }
  const contentsMap = isMap(contents) ? contents : null;

  const preservedUserKeys = collectTopLevelKeys(contents)
    .filter((key) => !isManagedBackendConfigKey(key))
    .sort(compareKeys);

  const updatedManagedKeys: string[] = [];
  const replacedManagedKeys: string[] = [];

  for (const key of managedKeys) {
    const expected = request.managedFields[key];
    const present = contentsMap !== null && contentsMap.has(key);

    if (
      present &&
      yamlValuesEqual(
        normalizeComparableValue(contentsMap.get(key)),
        normalizeComparableValue(expected),
      )
    ) {
      // Managed value already canonical: nothing to write.
      continue;
    }

    if (present) {
      // The user modified a managed value: overwriting it requires explicit
      // confirmation (task 4.1 conflict policy), recorded here for the
      // orchestrator.
      replacedManagedKeys.push(key);
    }
    updatedManagedKeys.push(key);
    document.set(key, expected);
  }

  if (updatedManagedKeys.length === 0) {
    // Everything managed is already canonical: return the current content
    // verbatim so clean re-reconciliation is byte-identical and user
    // formatting is never reformatted unnecessarily.
    return Object.freeze({
      action: "reconcile" satisfies ManagedFileAction,
      requiresConfirmation: false,
      reconciledContent: currentContent,
      reconciledHash: hashManagedFileContent(currentContent),
      updatedManagedKeys: Object.freeze([]),
      replacedManagedKeys: Object.freeze([]),
      preservedUserKeys: Object.freeze(preservedUserKeys),
    });
  }

  const reconciledContent = document.toString();
  const requiresConfirmation = replacedManagedKeys.length > 0;
  return Object.freeze({
    action: (requiresConfirmation
      ? "requires-confirmation"
      : "reconcile") satisfies ManagedFileAction,
    requiresConfirmation,
    reconciledContent,
    reconciledHash: hashManagedFileContent(reconciledContent),
    updatedManagedKeys: Object.freeze(updatedManagedKeys),
    replacedManagedKeys: Object.freeze(replacedManagedKeys),
    preservedUserKeys: Object.freeze(preservedUserKeys),
  });
}