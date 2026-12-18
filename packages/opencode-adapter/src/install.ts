import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { getCanonicalMethodologyAssets } from "@goulart-sdd/core";
import {
  OPENCODE_ADAPTER_ASSET_MANIFEST,
  type OpenCodeAdapterAssetMapping,
} from "./manifest.js";

/** Options for {@link installOpenCodeAdapterAssets}. */
export interface InstallOpenCodeAdapterAssetsOptions {
  /** Absolute path of the target repository root being initialized. */
  readonly targetRoot: string;
}

/**
 * Deterministic result of one basic adapter installation pass. Reported paths
 * are manifest target paths relative to the target root, in manifest order.
 *
 * The basic flow is additive and idempotent: missing targets are written from
 * canonical bytes, identical targets are left untouched, and existing targets
 * with different content are reported as conflicts and never overwritten.
 * The versioned conflict policy and confirmation prompts belong to task 6.4.
 */
export interface OpenCodeAdapterInstallResult {
  /** Target paths written from canonical payloads during this call. */
  readonly written: readonly string[];
  /** Target paths that already held byte-identical canonical content. */
  readonly unchanged: readonly string[];
  /** Target paths that exist with different content and were not overwritten. */
  readonly conflicts: readonly string[];
}

async function readExistingFile(
  filePath: string,
): Promise<Buffer | undefined> {
  try {
    return await readFile(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

async function applyMapping(
  mapping: OpenCodeAdapterAssetMapping,
  payload: Uint8Array,
  targetRoot: string,
): Promise<"written" | "unchanged" | "conflict"> {
  const targetPath = join(targetRoot, mapping.targetPath);
  const existing = await readExistingFile(targetPath);
  if (existing === undefined) {
    await mkdir(dirname(targetPath), { recursive: true });
    await writeFile(targetPath, payload);
    return "written";
  }
  if (Buffer.from(payload).equals(existing)) {
    return "unchanged";
  }
  return "conflict";
}

/**
 * Installs the canonical Goulart commands and skills at OpenCode's native
 * `.opencode/commands` and `.opencode/skills` locations (task 6.1;
 * opencode-adapter spec "OpenCode adapter files are installed" and "OpenCode
 * native locations remain the v0.2 target"; TP-058, TP-059, TP-066).
 *
 * Payload bytes come exclusively from the core-owned canonical asset set —
 * the adapter contributes only the manifest path mapping, never methodology
 * content. Bridge payload rewriting (task 6.2) and adapter-version recording
 * with the safe conflict policy (task 6.4) are deliberately out of scope.
 */
export async function installOpenCodeAdapterAssets(
  options: InstallOpenCodeAdapterAssetsOptions,
): Promise<OpenCodeAdapterInstallResult> {
  const canonicalAssets = getCanonicalMethodologyAssets();
  const written: string[] = [];
  const unchanged: string[] = [];
  const conflicts: string[] = [];

  for (const mapping of OPENCODE_ADAPTER_ASSET_MANIFEST) {
    const payload = canonicalAssets[mapping.sourceLogicalPath];
    if (payload === undefined) {
      throw new Error(
        `Canonical core methodology asset is missing: ${mapping.sourceLogicalPath}`,
      );
    }

    const outcome = await applyMapping(mapping, payload, options.targetRoot);
    if (outcome === "written") {
      written.push(mapping.targetPath);
    } else if (outcome === "unchanged") {
      unchanged.push(mapping.targetPath);
    } else {
      conflicts.push(mapping.targetPath);
    }
  }

  return Object.freeze({
    written: Object.freeze(written),
    unchanged: Object.freeze(unchanged),
    conflicts: Object.freeze(conflicts),
  });
}
