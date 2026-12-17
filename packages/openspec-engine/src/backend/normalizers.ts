import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import type { PlanningHome, StoreSummary } from "@goulart-sdd/core";

/**
 * Pure normalizers translating real OpenSpec 1.13.0 output into the core
 * contract-version-1 payload shapes (Task 5.3).
 *
 * These functions are total, side-effect free, and mirror only fields the
 * backend actually exposes: the engine normalizes backend-specific output
 * into the core contract and never invents unavailable fields (design.md
 * "Stable adapter bridge"; workflow-engine spec "Context delegation").
 */

/** One structured diagnostic from a backend `status` array. */
export interface BackendStatusDiagnostic {
  readonly severity?: string;
  readonly code?: string;
  readonly message?: string;
  readonly target?: string;
  readonly fix?: string;
}

const DIAGNOSTIC_KEYS = [
  "severity",
  "code",
  "message",
  "target",
  "fix",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function toDiagnostic(entry: Record<string, unknown>): BackendStatusDiagnostic {
  const collected: Record<string, string> = {};
  for (const key of DIAGNOSTIC_KEYS) {
    const value = optionalString(entry[key]);
    if (value !== undefined) {
      collected[key] = value;
    }
  }
  // Every declared field is an optional string; the collected record only
  // ever contains those keys, so the narrowing is exact.
  return collected as BackendStatusDiagnostic;
}

/**
 * Extract the structured `status` diagnostics from a parsed backend payload.
 * Malformed or missing status arrays yield an empty list; entries are kept
 * verbatim so callers can preserve the backend's own error facts.
 */
export function extractBackendDiagnostics(
  payload: unknown,
): BackendStatusDiagnostic[] {
  if (!isRecord(payload)) {
    return [];
  }
  const status = payload["status"];
  if (!Array.isArray(status)) {
    return [];
  }
  const diagnostics: BackendStatusDiagnostic[] = [];
  for (const entry of status) {
    if (isRecord(entry)) {
      diagnostics.push(toDiagnostic(entry));
    }
  }
  return diagnostics;
}

/**
 * Normalization outcome of a backend `context --json` payload root.
 *
 * `resolved` carries the authoritative root the backend actually returned
 * (`root.path`, plus `root.store_id` when a store was selected). `absent`
 * covers `root: null` and any payload without a usable root object; the
 * caller then classifies the failure from the payload diagnostics.
 */
export type ContextRootNormalization =
  | { readonly kind: "resolved"; readonly rootPath: string; readonly storeId?: string }
  | { readonly kind: "absent" };

/** Normalize the root of a parsed `context --json` payload. */
export function normalizeContextRootPayload(
  payload: unknown,
): ContextRootNormalization {
  if (!isRecord(payload)) {
    return { kind: "absent" };
  }
  const root = payload["root"];
  if (!isRecord(root)) {
    return { kind: "absent" };
  }
  const rootPath = root["path"];
  if (typeof rootPath !== "string" || rootPath === "") {
    return { kind: "absent" };
  }
  const storeId = optionalString(root["store_id"]);
  return storeId === undefined
    ? { kind: "resolved", rootPath }
    : { kind: "resolved", rootPath, storeId };
}

/**
 * Normalize a parsed `store list --json` payload into core `StoreSummary`
 * items. The backend store output exposes exactly `id`, `root`, and optional
 * `metadata_path`; the public contract mirrors those facts (design.md
 * "Stable adapter bridge"). Returns `null` when the payload shape is not a
 * store list, so the caller can classify the failure.
 */
export function normalizeStoreSummaries(payload: unknown): StoreSummary[] | null {
  if (!isRecord(payload)) {
    return null;
  }
  const stores = payload["stores"];
  if (!Array.isArray(stores)) {
    return null;
  }
  const summaries: StoreSummary[] = [];
  for (const entry of stores) {
    if (!isRecord(entry)) {
      return null;
    }
    const id = entry["id"];
    const root = entry["root"];
    if (typeof id !== "string" || id === "") {
      return null;
    }
    if (typeof root !== "string" || root === "") {
      return null;
    }
    const metadataPath = optionalString(entry["metadata_path"]);
    summaries.push(
      metadataPath === undefined ? { id, root } : { id, root, metadataPath },
    );
  }
  return summaries;
}

/** Normalized project metadata from the backend-owned project config. */
export interface NormalizedBackendProjectConfig {
  /** Project context string; empty when the backend config has none. */
  readonly projectContext: string;
  /** Artifact rules keyed by artifact id; empty when the config has none. */
  readonly rules: Record<string, unknown>;
}

const EMPTY_PROJECT_CONFIG: NormalizedBackendProjectConfig = {
  projectContext: "",
  rules: {},
};

/**
 * Normalize backend-owned project config content (`openspec/config.yaml`).
 *
 * Mirrors the backend's own `readProjectConfig` normalization: `context` is
 * used only when it is a non-blank string, and `rules` keeps only artifact
 * keys with at least one non-empty string rule. Absent, unreadable, or
 * unparseable content normalizes to empty values, exactly as the backend
 * treats a missing/unparseable project config (no invented content).
 */
export function normalizeBackendProjectConfig(
  content: string | undefined,
): NormalizedBackendProjectConfig {
  if (content === undefined) {
    return EMPTY_PROJECT_CONFIG;
  }
  let parsed: unknown;
  try {
    parsed = parseYaml(content);
  } catch {
    return EMPTY_PROJECT_CONFIG;
  }
  if (!isRecord(parsed)) {
    return EMPTY_PROJECT_CONFIG;
  }
  const context = parsed["context"];
  const projectContext =
    typeof context === "string" && context.trim() !== "" ? context : "";
  const rules: Record<string, unknown> = {};
  const rulesRaw = parsed["rules"];
  if (isRecord(rulesRaw)) {
    for (const [artifactId, value] of Object.entries(rulesRaw)) {
      if (!Array.isArray(value)) {
        continue;
      }
      const validRules = value.filter(
        (item): item is string => typeof item === "string" && item !== "",
      );
      if (validRules.length > 0) {
        rules[artifactId] = validRules;
      }
    }
  }
  return { projectContext, rules };
}

/**
 * Build the repo-shaped planning home for a resolved OpenSpec root.
 *
 * Fact (OpenSpec 1.13.0 root selection): the planning home is always
 * repo-shaped and changes live at `<root>/openspec/changes` — the backend's
 * own `makeRoot`/`toPlanningHome` derivation. This is engine-owned backend
 * path knowledge (design.md "Runtime manifest"), not invented backend data.
 */
export function buildRepoPlanningHome(rootPath: string): PlanningHome {
  return {
    kind: "repo",
    root: rootPath,
    changesDir: join(rootPath, "openspec", "changes"),
  };
}