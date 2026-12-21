import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  buildManagedFileInventory,
  createFileSystemManagedFileStateProvider,
  getCanonicalMethodologyAssets,
  resolveManagedFileConflicts,
  substituteCanonicalAssetVersion,
  type ManagedFileConflict,
  type ManagedFileExpectation,
  type ManagedFileStateProvider,
} from "@goulart-sdd/core";
import { OPENCODE_ADAPTER_ASSET_MANIFEST } from "./manifest.js";
import { OPENCODE_ADAPTER_VERSION } from "./version.js";

/**
 * Explicit per-file resolution choices for a user-modified adapter asset
 * (opencode-adapter spec "Existing adapter files are handled safely": the
 * user chooses between overwriting, keeping the existing file, or skipping).
 */
export const OPENCODE_ADAPTER_CONFLICT_RESOLUTIONS = [
  "overwrite",
  "keep",
  "skip",
] as const;

/** One explicit per-file resolution for a modified adapter asset. */
export type OpenCodeAdapterConflictResolution =
  (typeof OPENCODE_ADAPTER_CONFLICT_RESOLUTIONS)[number];

/**
 * Injectable per-file decision seam for modified adapter assets (task 6.4).
 *
 * The adapter never prompts directly and never overwrites a modified file
 * without an explicit decision: the orchestrator (the init CLI confirmation
 * flow, task 7.x) presents the choice for one specific modified file and
 * returns the user's decision. The conflict evidence carries the core
 * managed-file conflict type (content hashes, never timestamps).
 */
export type OpenCodeAdapterConflictPrompt = (
  conflict: ManagedFileConflict,
) =>
  | Promise<OpenCodeAdapterConflictResolution>
  | OpenCodeAdapterConflictResolution;

/** One recorded per-file conflict decision from one install pass. */
export interface OpenCodeAdapterFileResolution {
  /** Root-relative POSIX path of the modified adapter file. */
  readonly relativePath: string;
  /** The explicit decision obtained for that file. */
  readonly resolution: OpenCodeAdapterConflictResolution;
}

/** Options for {@link installOpenCodeAdapterAssets}. */
export interface InstallOpenCodeAdapterAssetsOptions {
  /** Absolute path of the target repository root being initialized. */
  readonly targetRoot: string;
  /**
   * Injected per-file decision seam (task 6.4). When absent, modified files
   * are only reported as conflicts and never overwritten (the basic flow
   * frozen by task 6.1).
   */
  readonly conflictPrompt?: OpenCodeAdapterConflictPrompt;
  /**
   * Injected managed-file content-hash state provider; defaults to the
   * filesystem provider rooted at {@link targetRoot}. Filesystem timestamps
   * are never part of conflict detection (core safe-init policy).
   */
  readonly stateProvider?: ManagedFileStateProvider;
}

/**
 * Deterministic result of one adapter installation pass. Reported paths are
 * manifest target paths relative to the target root, in manifest order.
 *
 * Installation is content-hash driven through the core task 4.1 managed-file
 * policy: absent targets are written from canonical bytes, byte-identical
 * targets are left untouched, and user-modified targets are never overwritten
 * silently. With an injected {@link InstallOpenCodeAdapterAssetsOptions.conflictPrompt},
 * each modified file receives one explicit per-file decision (overwrite/
 * keep/skip) recorded in `resolutions`; without it, modified files are only
 * reported in `conflicts`.
 */
export interface OpenCodeAdapterInstallResult {
  /** Target paths written from canonical payloads during this call. */
  readonly written: readonly string[];
  /** Target paths that already held byte-identical canonical content. */
  readonly unchanged: readonly string[];
  /**
   * Target paths that exist with different content and were not overwritten:
   * modified files without an explicit overwrite decision (kept, skipped, or
   * undecided).
   */
  readonly conflicts: readonly string[];
  /**
   * Explicit per-file decisions obtained through the conflict prompt, in
   * manifest order. Empty for the basic flow (no prompt injected).
   */
  readonly resolutions: readonly OpenCodeAdapterFileResolution[];
}

async function writeCanonicalPayload(
  targetPath: string,
  payload: Uint8Array,
): Promise<void> {
  await mkdir(dirname(targetPath), { recursive: true });
  await writeFile(targetPath, payload);
}

/**
 * Renders one canonical core payload into its installed form: the single
 * centralized adapter-version substitution (`substituteCanonicalAssetVersion`)
 * resolves the `__GOULART_ADAPTER_VERSION__` token embedded by the canonical
 * skill payloads to the installed adapter version BEFORE any write or
 * content-hash comparison (opencode-adapter "Installed skills use a
 * persistent pinned bridge invocation"; design.md "Persistent bridge
 * invocation after `npx init`": installed and repository-local payloads
 * remain byte-identical rendered payloads). Token-free payloads render
 * byte-identically, so installation stays deterministic and idempotent.
 */
function renderCanonicalPayload(
  canonicalPayload: Uint8Array,
): Uint8Array {
  const rendered = substituteCanonicalAssetVersion(
    new TextDecoder().decode(canonicalPayload),
    OPENCODE_ADAPTER_VERSION,
  );
  return new TextEncoder().encode(rendered);
}

/**
 * Installs the canonical Goulart commands and skills at OpenCode's native
 * `.opencode/commands` and `.opencode/skills` locations (task 6.1;
 * opencode-adapter spec "OpenCode adapter files are installed" and "OpenCode
 * native locations remain the v0.2 target"; TP-058, TP-059, TP-066) under the
 * core safe modified-file policy (task 6.4; opencode-adapter "Existing
 * adapter files are handled safely"; TP-065).
 *
 * Payload bytes come exclusively from the core-owned canonical asset set —
 * the adapter contributes only the manifest path mapping, never methodology
 * content. Each canonical payload is rendered through the single centralized
 * adapter-version substitution before being written or hashed, so installed
 * payloads are version-pinned (the bridge locator resolves to the installed
 * adapter version) and byte-identical to the repository rendered mirrors.
 * Modified-file detection is content-hash based through the core
 * task 4.1 managed-file policy (`adapter-asset` kind): absent files are
 * created, byte-identical files stay untouched, and user-modified files are
 * preserved until the injected {@link OpenCodeAdapterConflictPrompt} records
 * an explicit per-file decision (overwrite/keep/skip). The interactive CLI
 * confirmation flow that drives the prompt belongs to task 7.x.
 */
export async function installOpenCodeAdapterAssets(
  options: InstallOpenCodeAdapterAssetsOptions,
): Promise<OpenCodeAdapterInstallResult> {
  const canonicalAssets = getCanonicalMethodologyAssets();
  const stateProvider =
    options.stateProvider ??
    createFileSystemManagedFileStateProvider(options.targetRoot);

  // 1. Build the core managed-file inventory for the adapter assets: every
  //    manifest target is an `adapter-asset` expectation carrying its
  //    rendered canonical content, hashed deterministically by the core
  //    policy. The installed payload is the canonical payload rendered
  //    through the single centralized adapter-version substitution before
  //    the write and the content-hash comparison, so the installed bytes are
  //    version-pinned and byte-identical to the repository rendered mirrors.
  const expectations: ManagedFileExpectation[] = [];
  const payloadByTargetPath = new Map<string, Uint8Array>();
  for (const mapping of OPENCODE_ADAPTER_ASSET_MANIFEST) {
    const canonicalPayload = canonicalAssets[mapping.sourceLogicalPath];
    if (canonicalPayload === undefined) {
      throw new Error(
        `Canonical core methodology asset is missing: ${mapping.sourceLogicalPath}`,
      );
    }
    const payload = renderCanonicalPayload(canonicalPayload);
    payloadByTargetPath.set(mapping.targetPath, payload);
    expectations.push({
      relativePath: mapping.targetPath,
      kind: "adapter-asset",
      expectedContent: payload,
    });
  }
  const inventory = buildManagedFileInventory(expectations);

  // 2. Resolve every conflict by content hash before any write (core policy):
  //    absent files may be created, clean files stay canonical, and modified
  //    files require an explicit decision.
  const conflictReport = await resolveManagedFileConflicts(
    inventory,
    stateProvider,
  );
  const decisionsByPath = new Map(
    conflictReport.decisions.map((decision) => [
      decision.relativePath,
      decision,
    ]),
  );
  const conflictsByPath = new Map(
    conflictReport.conflicts.map((conflict) => [
      conflict.relativePath,
      conflict,
    ]),
  );

  // 3. Apply the decisions in deterministic manifest order.
  const written: string[] = [];
  const unchanged: string[] = [];
  const conflicts: string[] = [];
  const resolutions: OpenCodeAdapterFileResolution[] = [];

  for (const mapping of OPENCODE_ADAPTER_ASSET_MANIFEST) {
    const decision = decisionsByPath.get(mapping.targetPath);
    if (decision === undefined) {
      throw new Error(
        `internal error: no conflict decision for managed adapter file ${mapping.targetPath}`,
      );
    }
    const payload = payloadByTargetPath.get(mapping.targetPath);
    if (payload === undefined) {
      throw new Error(
        `internal error: no canonical payload for managed adapter file ${mapping.targetPath}`,
      );
    }

    if (decision.action === "create") {
      await writeCanonicalPayload(
        join(options.targetRoot, mapping.targetPath),
        payload,
      );
      written.push(mapping.targetPath);
      continue;
    }

    if (decision.action === "reconcile") {
      // The observed content hash equals the canonical hash: the file already
      // carries the exact expected bytes and stays untouched.
      unchanged.push(mapping.targetPath);
      continue;
    }

    // requires-confirmation: a user-modified file, never overwritten
    // silently (safe-initialization "User changes are preserved").
    const conflict = conflictsByPath.get(mapping.targetPath);
    if (conflict === undefined) {
      throw new Error(
        `internal error: no conflict evidence for modified adapter file ${mapping.targetPath}`,
      );
    }
    if (options.conflictPrompt === undefined) {
      // Basic flow (task 6.1): report the conflict and preserve the file.
      conflicts.push(mapping.targetPath);
      continue;
    }

    const resolution = await options.conflictPrompt(conflict);
    if (!OPENCODE_ADAPTER_CONFLICT_RESOLUTIONS.includes(resolution)) {
      throw new Error(
        `unknown conflict resolution "${String(resolution)}" for ` +
          `${mapping.targetPath} (allowed: ` +
          `${OPENCODE_ADAPTER_CONFLICT_RESOLUTIONS.join(", ")})`,
      );
    }
    resolutions.push({ relativePath: mapping.targetPath, resolution });
    if (resolution === "overwrite") {
      await writeCanonicalPayload(
        join(options.targetRoot, mapping.targetPath),
        payload,
      );
      written.push(mapping.targetPath);
    } else {
      // "keep" and "skip" both preserve the user-modified file.
      conflicts.push(mapping.targetPath);
    }
  }

  return Object.freeze({
    written: Object.freeze(written),
    unchanged: Object.freeze(unchanged),
    conflicts: Object.freeze(conflicts),
    resolutions: Object.freeze(resolutions),
  });
}