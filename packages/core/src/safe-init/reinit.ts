import { parseGoulartConfig } from "../config/loader.js";
import {
  GOULART_CONFIG_DIRECTORY,
  GOULART_CONFIG_FILENAME,
  GoulartConfigError,
} from "../config/types.js";
import { resolveManagedFileConflicts } from "./conflicts.js";
import { normalizeManagedFilePath } from "./paths.js";
import type {
  ManagedFileConflictReport,
  ManagedFileInventory,
  ManagedFileStateProvider,
} from "./types.js";

/**
 * Safe re-initialization policy: deterministic existing-installation
 * detection, config compatibility classification, and the composed re-init
 * decision.
 *
 * The initializer must detect an existing Goulart installation and inform the
 * user before re-initializing (safe-initialization "Re-init detects existing
 * installation"), produce byte-identical state without prompts when nothing
 * changed ("Init is idempotent for unmodified state"), and never silently
 * reset an incompatible/older config — an incompatible config triggers an
 * explicit prompt/confirmation instead ("Config schema evolution is
 * acknowledged"; goulart-init "Config file preserved on re-init").
 *
 * This module is the pure policy surface: it reuses the task 4.1 managed-file
 * inventory, content hashes, and conflict policy, and the authoritative
 * config contract from the config module. Filesystem access stays isolated
 * behind the injected state provider; the CLI prompt flow and concrete
 * backend preparation that drive it belong to later tasks (5.6, 7.x). All
 * results are deterministic, JSON-serializable, and free of filesystem
 * timestamps.
 */

/** Canonical root-relative managed path of the authoritative Goulart config. */
export const GOULART_CONFIG_MANAGED_PATH = normalizeManagedFilePath(
  `${GOULART_CONFIG_DIRECTORY}/${GOULART_CONFIG_FILENAME}`,
);

/** Deterministic evidence about what an installation check observed. */
export interface InstallationDetectionEvidence {
  /** True when the authoritative `.goulart/config.yaml` marker exists. */
  readonly goulartConfigPresent: boolean;
  /**
   * Sorted normalized paths of managed files observed on disk, including the
   * config marker when present. Empty for a fresh repository.
   */
  readonly managedFilesPresent: readonly string[];
}

/** Result of the deterministic existing-installation detection. */
export interface InstallationDetectionResult {
  /**
   * True when the repository shows any evidence of a Goulart installation:
   * the authoritative config marker or at least one managed runtime artifact.
   * A partial installation is still detected so the user is informed before
   * re-initialization overwrites those artifacts.
   */
  readonly installed: boolean;
  /** What was observed; empty for a fresh repository. */
  readonly evidence: InstallationDetectionEvidence;
}

/**
 * Detect an existing Goulart installation from the managed-file inventory.
 *
 * Detection is content-based and deterministic: the injected state provider
 * reports content hashes only (never filesystem timestamps), so identical
 * disk state always produces an identical result.
 */
export async function detectExistingInstallation(
  inventory: ManagedFileInventory,
  provider: ManagedFileStateProvider,
): Promise<InstallationDetectionResult> {
  const managedFilesPresent = new Set<string>();

  for (const entry of inventory.entries) {
    const observedHash = await provider.readContentHash(entry.relativePath);
    if (observedHash !== undefined) {
      managedFilesPresent.add(entry.relativePath);
    }
  }

  // The authoritative config marker is checked independently of the
  // inventory so detection does not depend on how the caller built it.
  const configHash = await provider.readContentHash(GOULART_CONFIG_MANAGED_PATH);
  const goulartConfigPresent = configHash !== undefined;
  if (goulartConfigPresent) {
    managedFilesPresent.add(GOULART_CONFIG_MANAGED_PATH);
  }

  return Object.freeze({
    installed: goulartConfigPresent || managedFilesPresent.size > 0,
    evidence: Object.freeze({
      goulartConfigPresent,
      managedFilesPresent: Object.freeze([...managedFilesPresent].sort()),
    }),
  });
}

/**
 * Compatibility status of an existing `.goulart/config.yaml` against the
 * current package version's required field contract:
 * - `absent` — no config exists; re-init creates it without a prompt.
 * - `compatible` — the config satisfies the current contract (unknown extra
 *   fields stay forward compatible); re-init may reconcile it.
 * - `incompatible` — the config is missing fields required by the current
 *   package version, has invalid values, or is not a usable document
 *   (older/incompatible schema); re-init must prompt explicitly instead of
 *   silently resetting it.
 */
export type GoulartConfigCompatibilityStatus =
  | "absent"
  | "compatible"
  | "incompatible";

/** Deterministic compatibility classification of one config content. */
export interface GoulartConfigCompatibility {
  /** The classification status. */
  readonly status: GoulartConfigCompatibilityStatus;
  /**
   * Stable, deterministic issues explaining an incompatibility, emitted in
   * the config contract's own order; empty unless the status is
   * `incompatible`.
   */
  readonly issues: readonly string[];
}

/**
 * Classify existing Goulart config content against the current required field
 * contract by reusing the authoritative config parser and its structured
 * errors. The v0.2 initializer performs no automatic migration: an
 * incompatible config is reported so the orchestrator can prompt the user
 * before overwriting (safe-initialization "Config schema evolution is
 * acknowledged").
 */
export function checkGoulartConfigCompatibility(
  configContent: string | undefined,
): GoulartConfigCompatibility {
  if (configContent === undefined) {
    return Object.freeze({
      status: "absent" satisfies GoulartConfigCompatibilityStatus,
      issues: Object.freeze([]),
    });
  }

  try {
    parseGoulartConfig(configContent);
    return Object.freeze({
      status: "compatible" satisfies GoulartConfigCompatibilityStatus,
      issues: Object.freeze([]),
    });
  } catch (error) {
    if (error instanceof GoulartConfigError) {
      const issues =
        error.details.length > 0 ? [...error.details] : [error.message];
      return Object.freeze({
        status: "incompatible" satisfies GoulartConfigCompatibilityStatus,
        issues: Object.freeze(issues),
      });
    }
    throw error;
  }
}

/**
 * Stable reason codes for why a re-init requires explicit confirmation.
 * Sorted order is deterministic.
 */
export const SAFE_REINIT_CONFIRMATION_REASONS = [
  "config-incompatible",
  "modified-managed-files",
] as const;

/** One stable reason a re-init must prompt instead of proceeding silently. */
export type SafeReinitConfirmationReason =
  (typeof SAFE_REINIT_CONFIRMATION_REASONS)[number];

/** Input for one deterministic safe re-init decision. */
export interface SafeReinitPlanRequest {
  /** Managed-file inventory for the current package version. */
  readonly inventory: ManagedFileInventory;
  /** Content-hash state provider; never timestamp-based. */
  readonly provider: ManagedFileStateProvider;
  /**
   * Current `.goulart/config.yaml` content, or `undefined` when absent. The
   * orchestrator reads it through its isolated filesystem layer; the provider
   * contract exposes hashes only.
   */
  readonly goulartConfigContent?: string | undefined;
}

/** Composed, deterministic re-init decision for one reconciliation. */
export interface SafeReinitPlan {
  /** Existing-installation detection result. */
  readonly detection: InstallationDetectionResult;
  /** Compatibility classification of the existing Goulart config. */
  readonly configCompatibility: GoulartConfigCompatibility;
  /** Task 4.1 per-file managed-file conflict report. */
  readonly conflicts: ManagedFileConflictReport;
  /**
   * True when re-init must not proceed silently: an incompatible config or
   * modified managed files require explicit user confirmation.
   */
  readonly requiresConfirmation: boolean;
  /** Sorted stable reason codes; empty when no confirmation is required. */
  readonly reasons: readonly SafeReinitConfirmationReason[];
}

/**
 * Compose the safe re-init decision: detection, config compatibility, and the
 * managed-file conflict policy in one deterministic, JSON-serializable plan.
 *
 * A clean re-init (compatible or absent config, no modified managed files)
 * yields `requiresConfirmation: false` with every clean file marked
 * `reconcile`, so rewriting canonical content reproduces byte-identical state
 * without prompts. An incompatible/older config or modified managed files set
 * `requiresConfirmation: true` with stable reasons, so the orchestrator must
 * obtain explicit confirmation instead of silently resetting the installation.
 */
export async function planSafeReinit(
  request: SafeReinitPlanRequest,
): Promise<SafeReinitPlan> {
  const detection = await detectExistingInstallation(
    request.inventory,
    request.provider,
  );
  const configCompatibility = checkGoulartConfigCompatibility(
    request.goulartConfigContent,
  );
  const conflicts = await resolveManagedFileConflicts(
    request.inventory,
    request.provider,
  );

  const reasons: SafeReinitConfirmationReason[] = [];
  if (configCompatibility.status === "incompatible") {
    reasons.push("config-incompatible");
  }
  if (conflicts.requiresConfirmation) {
    reasons.push("modified-managed-files");
  }
  reasons.sort();

  return Object.freeze({
    detection,
    configCompatibility,
    conflicts,
    requiresConfirmation: reasons.length > 0,
    reasons: Object.freeze(reasons),
  });
}