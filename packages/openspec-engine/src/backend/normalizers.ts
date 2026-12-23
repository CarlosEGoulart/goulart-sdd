import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import type {
  ActionContext,
  ArchiveResult,
  ArtifactDependency,
  ArtifactInstructions,
  ArtifactPathEntry,
  ArtifactStatus,
  ChangeHandle,
  ChangeStatus,
  ChangeSummary,
  ChangeTaskStatus,
  PlanningHome,
  SpecSyncTotals,
  StoreSummary,
  ValidationIssue,
} from "@goulart-sdd/core";

/**
 * Pure normalizers translating real OpenSpec 1.13.0 output into the core
 * contract-version-1 payload shapes (Tasks 5.3–5.5).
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

/** A non-negative integer, or `undefined` when the value is not one. */
function nonNegativeInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : undefined;
}

/**
 * A `string[]`, or `null` when the value is not an array of non-empty
 * strings. Empty arrays are valid (for example, no existing artifact
 * outputs).
 */
function stringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const result: string[] = [];
  for (const entry of value) {
    const item = optionalString(entry);
    if (item === undefined) {
      return null;
    }
    result.push(item);
  }
  return result;
}

/** The backend's structural change-task status, or `undefined`. */
function changeTaskStatus(value: unknown): ChangeTaskStatus | undefined {
  return value === "no-tasks" || value === "in-progress" || value === "complete"
    ? value
    : undefined;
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

/**
 * Normalize a parsed `new change <name> --json` payload into the core
 * `ChangeHandle` (Task 5.4). The real payload exposes `change.id`,
 * `change.path`, `change.metadataPath`, and `change.schema`; the frozen
 * contract handle keeps `name`, `changeRoot`, and `schemaName` (the
 * metadata path is not part of contract version 1). Returns `null` when the
 * payload is not a created-change shape (for example the `{ change: null }`
 * failure shape), so the caller can classify the failure.
 */
export function normalizeChangeHandle(payload: unknown): ChangeHandle | null {
  if (!isRecord(payload)) {
    return null;
  }
  const change = payload["change"];
  if (!isRecord(change)) {
    return null;
  }
  const name = optionalString(change["id"]);
  const changeRoot = optionalString(change["path"]);
  const schemaName = optionalString(change["schema"]);
  if (name === undefined || changeRoot === undefined || schemaName === undefined) {
    return null;
  }
  return { name, changeRoot, schemaName };
}

/**
 * Normalize a parsed `list --changes --json` payload into core
 * `ChangeSummary` items (Task 5.4). The backend already emits the contract's
 * structural status vocabulary (`no-tasks`, `in-progress`, `complete`), the
 * task counters, and an ISO `lastModified` timestamp; the normalizer mirrors
 * those facts without inventing any. Returns `null` when the payload is not
 * a change list, so the caller can classify the failure.
 */
export function normalizeChangeSummaries(payload: unknown): ChangeSummary[] | null {
  if (!isRecord(payload)) {
    return null;
  }
  const changes = payload["changes"];
  if (!Array.isArray(changes)) {
    return null;
  }
  const summaries: ChangeSummary[] = [];
  for (const entry of changes) {
    if (!isRecord(entry)) {
      return null;
    }
    const name = optionalString(entry["name"]);
    const status = changeTaskStatus(entry["status"]);
    const completedTasks = nonNegativeInteger(entry["completedTasks"]);
    const totalTasks = nonNegativeInteger(entry["totalTasks"]);
    if (
      name === undefined ||
      status === undefined ||
      completedTasks === undefined ||
      totalTasks === undefined
    ) {
      return null;
    }
    const lastModified = optionalString(entry["lastModified"]);
    summaries.push(
      lastModified === undefined
        ? { name, status, completedTasks, totalTasks }
        : { name, status, completedTasks, totalTasks, lastModified },
    );
  }
  return summaries;
}

/**
 * Normalize the backend planning-home summary to the frozen three-field
 * contract shape. Fact (OpenSpec 1.13.0 `summarizePlanningHome`): the summary
 * also carries `defaultSchema`, which is not part of contract version 1 and
 * is therefore not mapped.
 */
function normalizePlanningHomeSummary(value: unknown): PlanningHome | null {
  if (!isRecord(value)) {
    return null;
  }
  const kind = optionalString(value["kind"]);
  const root = optionalString(value["root"]);
  const changesDir = optionalString(value["changesDir"]);
  if (kind === undefined || root === undefined || changesDir === undefined) {
    return null;
  }
  return { kind, root, changesDir };
}

/** Normalize the backend `artifactPaths` map to the contract entry shape. */
function normalizeArtifactPaths(
  value: unknown,
): Record<string, ArtifactPathEntry> | null {
  if (!isRecord(value)) {
    return null;
  }
  const result: Record<string, ArtifactPathEntry> = {};
  for (const [artifactId, entry] of Object.entries(value)) {
    if (!isRecord(entry)) {
      return null;
    }
    const outputPath = optionalString(entry["outputPath"]);
    const resolvedOutputPath = optionalString(entry["resolvedOutputPath"]);
    const existingOutputPaths = stringArray(entry["existingOutputPaths"]);
    if (
      outputPath === undefined ||
      resolvedOutputPath === undefined ||
      existingOutputPaths === null
    ) {
      return null;
    }
    result[artifactId] = { outputPath, resolvedOutputPath, existingOutputPaths };
  }
  return result;
}

/**
 * Fact (OpenSpec 1.13.0 `formatChangeStatus`/`loadChangeContext`): artifact
 * statuses are `done`, `ready`, `blocked`, or `skipped` for a change that
 * declares `skip_specs`. The backend adds skipped artifacts to its own
 * completed set, so `done` is the contract-faithful normalization for
 * `skipped`; the do-not-create signal is preserved separately by the
 * instructions contract (`skipped` flag plus warning). Any other status is
 * not representable in contract version 1 and fails normalization.
 */
const ARTIFACT_STATUS_NORMALIZATION: Readonly<Record<string, ArtifactStatus>> = {
  done: "done",
  ready: "ready",
  blocked: "blocked",
  skipped: "done",
};

/** Normalize the backend `artifacts` graph array to the status record. */
function normalizeArtifactStatuses(
  value: unknown,
): Record<string, ArtifactStatus> | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const result: Record<string, ArtifactStatus> = {};
  for (const entry of value) {
    if (!isRecord(entry)) {
      return null;
    }
    const id = optionalString(entry["id"]);
    const raw = entry["status"];
    if (id === undefined || typeof raw !== "string") {
      return null;
    }
    const status = ARTIFACT_STATUS_NORMALIZATION[raw];
    if (status === undefined) {
      return null;
    }
    result[id] = status;
  }
  return result;
}

/** Normalize the backend `actionContext` payload to the contract shape. */
function normalizeActionContextPayload(value: unknown): ActionContext | null {
  if (!isRecord(value)) {
    return null;
  }
  const mode = optionalString(value["mode"]);
  const sourceOfTruth = optionalString(value["sourceOfTruth"]);
  const planningArtifacts = stringArray(value["planningArtifacts"]);
  const linkedContext = value["linkedContext"];
  const allowedEditRoots = stringArray(value["allowedEditRoots"]);
  const requiresAffectedAreaSelection = value["requiresAffectedAreaSelection"];
  const constraints = stringArray(value["constraints"]);
  if (
    mode === undefined ||
    sourceOfTruth === undefined ||
    planningArtifacts === null ||
    !Array.isArray(linkedContext) ||
    allowedEditRoots === null ||
    typeof requiresAffectedAreaSelection !== "boolean" ||
    constraints === null
  ) {
    return null;
  }
  return {
    mode,
    sourceOfTruth,
    planningArtifacts,
    linkedContext: [...linkedContext],
    allowedEditRoots,
    requiresAffectedAreaSelection,
    constraints,
  };
}

/**
 * Normalize a parsed `status --change <name> --json` payload into the core
 * `ChangeStatus` (Task 5.4). The real payload additionally carries
 * `isComplete`, `applyRequires`, `nextSteps`, and the resolved `root`; none
 * of those are part of contract version 1 and they are not mapped. Returns
 * `null` when the payload is not a single-change status shape (for example
 * the `{ status: [...] }` failure shape), so the caller can classify the
 * failure.
 */
export function normalizeChangeStatus(payload: unknown): ChangeStatus | null {
  if (!isRecord(payload)) {
    return null;
  }
  const name = optionalString(payload["changeName"]);
  const schemaName = optionalString(payload["schemaName"]);
  const changeRoot = optionalString(payload["changeRoot"]);
  const planningHome = normalizePlanningHomeSummary(payload["planningHome"]);
  const artifactPaths = normalizeArtifactPaths(payload["artifactPaths"]);
  const artifactStatuses = normalizeArtifactStatuses(payload["artifacts"]);
  const actionContext = normalizeActionContextPayload(payload["actionContext"]);
  const isPlanningComplete =
    typeof payload["isPlanningComplete"] === "boolean"
      ? payload["isPlanningComplete"]
      : undefined;
  if (
    name === undefined ||
    schemaName === undefined ||
    changeRoot === undefined ||
    planningHome === null ||
    artifactPaths === null ||
    artifactStatuses === null ||
    actionContext === null ||
    isPlanningComplete === undefined
  ) {
    return null;
  }
  return {
    name,
    schemaName,
    planningHome,
    changeRoot,
    artifactPaths,
    artifactStatuses,
    actionContext,
    isPlanningComplete,
  };
}

/**
 * One artifact node of the backend status graph, normalized for the Task 5.5
 * validation composition. Fact (OpenSpec 1.13.0 `formatChangeStatus`): every
 * graph entry carries `id`, `status`, and `requires`; `missingDeps` is
 * reported only for blocked artifacts. `skipped` normalizes to `done` exactly
 * as the status projection does (the backend counts skip_specs artifacts in
 * its completed set).
 */
export interface ArtifactGraphNode {
  readonly id: string;
  readonly status: ArtifactStatus;
  readonly requires: readonly string[];
  readonly missingDeps: readonly string[];
}

/**
 * Normalize the `artifacts` graph of a parsed `status --change <name> --json`
 * payload into a keyed node record (Task 5.5). Returns `null` when the
 * payload is not a status payload with a usable artifacts graph (for example
 * the `{ status: [...] }` failure shape), so the caller can classify the
 * failure.
 */
export function normalizeArtifactGraph(
  payload: unknown,
): Record<string, ArtifactGraphNode> | null {
  if (!isRecord(payload)) {
    return null;
  }
  const artifacts = payload["artifacts"];
  if (!Array.isArray(artifacts)) {
    return null;
  }
  const result: Record<string, ArtifactGraphNode> = {};
  for (const entry of artifacts) {
    if (!isRecord(entry)) {
      return null;
    }
    const id = optionalString(entry["id"]);
    const raw = entry["status"];
    if (id === undefined || typeof raw !== "string") {
      return null;
    }
    const status = ARTIFACT_STATUS_NORMALIZATION[raw];
    if (status === undefined) {
      return null;
    }
    const requires = stringArray(entry["requires"]);
    if (requires === null) {
      return null;
    }
    let missingDeps: readonly string[] = [];
    if (entry["missingDeps"] !== undefined) {
      const parsed = stringArray(entry["missingDeps"]);
      if (parsed === null) {
        return null;
      }
      missingDeps = parsed;
    }
    result[id] = { id, status, requires, missingDeps };
  }
  return result;
}

/**
 * Normalize the validated-change item of a parsed
 * `validate <change> --strict --json` report into the contract validation
 * facts (Task 5.5).
 *
 * Fact (OpenSpec 1.13.0 `printReport`): the report carries one `items` entry
 * per validated item with `id`, `type`, `valid`, `issues`
 * (`{ level, path, message }`), and `durationMs`; a non-zero process exit
 * accompanies `valid: false` while the report itself stays valid JSON. The
 * normalizer matches the item for `changeName` with type `change` (a report
 * item of another type — for example a same-named spec — is not a change
 * delta-spec validation) and maps each issue level verbatim into the contract
 * issue `code`: the backend exposes no per-issue code, and the level
 * (ERROR/WARNING/INFO) is its only structured discriminator. Returns `null`
 * when the payload is not a validation report for this change (for example
 * the `{ status: [...] }` failure shape), so the caller can classify the
 * failure.
 */
export function normalizeValidationReportItem(
  payload: unknown,
  changeName: string,
): { readonly valid: boolean; readonly issues: ValidationIssue[] } | null {
  if (!isRecord(payload)) {
    return null;
  }
  const items = payload["items"];
  if (!Array.isArray(items)) {
    return null;
  }
  for (const entry of items) {
    if (!isRecord(entry)) {
      return null;
    }
    if (entry["id"] !== changeName || entry["type"] !== "change") {
      continue;
    }
    const valid = entry["valid"];
    const rawIssues = entry["issues"];
    if (typeof valid !== "boolean" || !Array.isArray(rawIssues)) {
      return null;
    }
    const issues: ValidationIssue[] = [];
    for (const raw of rawIssues) {
      if (!isRecord(raw)) {
        return null;
      }
      const level = optionalString(raw["level"]);
      const message = raw["message"];
      if (level === undefined || typeof message !== "string") {
        return null;
      }
      const path = optionalString(raw["path"]);
      issues.push(
        path === undefined
          ? { code: level, message }
          : { code: level, message, path },
      );
    }
    return { valid, issues };
  }
  return null;
}

/**
 * Normalize the backend `dependencies` array into the contract keyed record.
 * Fact (OpenSpec 1.13.0 `getDependencyInfo`): entries carry `id`, `done`,
 * `path`, `description`, and an optional `skipped` marker; the frozen
 * contract dependency keeps `done`, `path`, and `description`. An empty
 * `description` is a real backend value (unknown dependency description) and
 * is preserved.
 */
function normalizeArtifactDependencies(
  value: unknown,
): Record<string, ArtifactDependency> | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const result: Record<string, ArtifactDependency> = {};
  for (const entry of value) {
    if (!isRecord(entry)) {
      return null;
    }
    const id = optionalString(entry["id"]);
    const done = entry["done"];
    const path = optionalString(entry["path"]);
    const description = entry["description"];
    if (
      id === undefined ||
      typeof done !== "boolean" ||
      path === undefined ||
      typeof description !== "string"
    ) {
      return null;
    }
    result[id] = { done, path, description };
  }
  return result;
}

/**
 * Normalize a parsed `instructions <artifact> --change <name> --json` payload
 * into the core `ArtifactInstructions` (Task 5.4).
 *
 * `projectRules` is the engine-normalized project rules map read from the
 * backend-owned project config (the same facts `getContext` reports): the
 * instructions payload carries only the artifact-specific rules, while the
 * contract's `rules.project` is the full project map. An absent `context`
 * normalizes to the contract's empty string and an absent artifact `rules`
 * to an empty array, exactly as the backend omits them when the project
 * config declares none. The optional `skipped` flag and the single backend
 * `warning` string are preserved; the payload's extra fields (`changeName`,
 * `schemaName`, `changeDir`, `planningHome`, output paths, `description`,
 * `unlocks`, `references`) are not part of contract version 1 and are not
 * mapped.
 */
export function normalizeArtifactInstructions(
  payload: unknown,
  projectRules: Record<string, unknown>,
): ArtifactInstructions | null {
  if (!isRecord(payload)) {
    return null;
  }
  const artifactId = optionalString(payload["artifactId"]);
  const instruction = optionalString(payload["instruction"]);
  const template = payload["template"];
  const context = payload["context"];
  const artifactRules = payload["rules"];
  const dependencies = normalizeArtifactDependencies(payload["dependencies"]);
  const skipped = payload["skipped"] === true;
  const warning = payload["warning"];
  if (
    artifactId === undefined ||
    instruction === undefined ||
    typeof template !== "string" ||
    dependencies === null
  ) {
    return null;
  }
  let artifactRulesList: string[];
  if (artifactRules === undefined) {
    artifactRulesList = [];
  } else {
    const parsed = stringArray(artifactRules);
    if (parsed === null) {
      return null;
    }
    artifactRulesList = parsed;
  }
  return {
    artifactId,
    instruction,
    template,
    context: typeof context === "string" ? context : "",
    rules: { project: projectRules, artifact: artifactRulesList },
    dependencies,
    ...(skipped ? { skipped: true } : {}),
    warnings:
      typeof warning === "string" && warning !== "" ? [warning] : [],
  };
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

/**
 * Normalized `schema validate <name> --json` outcome for backend preparation
 * verification (Task 5.6).
 */
export interface SchemaValidationReport {
  /** The backend's own validity verdict. */
  readonly valid: boolean;
  /**
   * Human-readable failure facts preserved from the report: the backend's
   * `error` message when present, plus every `issues[].level/message/path`
   * entry. Empty for a valid report without issues.
   */
  readonly issues: readonly string[];
}

/**
 * Normalize the real `schema validate <name> --json` payload (OpenSpec
 * 1.13.0): `{ name, path, valid, issues }` for a located schema,
 * `{ valid: false, error, available }` when the schema is not found, or
 * `{ valid: false, error }` on internal failure. The experimental notice is
 * emitted on stderr, so stdout is pure JSON. Payloads that are not a schema
 * validation report (no boolean `valid` field) normalize to `null` so the
 * caller can preserve them as an operation failure.
 */
export function normalizeSchemaValidationReport(
  payload: unknown,
): SchemaValidationReport | null {
  if (!isRecord(payload)) {
    return null;
  }
  const valid = payload["valid"];
  if (typeof valid !== "boolean") {
    return null;
  }

  const issues: string[] = [];
  const error = optionalString(payload["error"]);
  if (error !== undefined) {
    issues.push(error);
  }
  const rawIssues = payload["issues"];
  if (Array.isArray(rawIssues)) {
    for (const entry of rawIssues) {
      if (!isRecord(entry)) {
        continue;
      }
      const message = optionalString(entry["message"]) ?? "unknown issue";
      const level = optionalString(entry["level"]);
      const location = optionalString(entry["path"]);
      const prefix = level === undefined ? "" : `${level}: `;
      const suffix = location === undefined ? "" : ` (${location})`;
      issues.push(`${prefix}${message}${suffix}`);
    }
  }

  return Object.freeze({ valid, issues: Object.freeze(issues) });
}

/**
 * Normalize the real `archive <change> --yes --json` success payload into the
 * core contract-version-1 `ArchiveResult` (Task 5.7).
 *
 * Fact (OpenSpec 1.13.0 `ArchiveCommand.run`): the success payload is
 * `{ archive: { change, archivedAs, path, specsUpdated, totals?, warnings? },
 * root }`. Archive performs the main-spec synchronization internally and
 * exposes only the available sync counts (`totals`: added/modified/removed/
 * renamed) — it does not expose an authoritative synchronized-file list, so
 * the normalized result never fabricates one. `totals` is present whenever
 * the spec-sync path ran (the engine never passes `--skip-specs`) and may be
 * all zeroes when the specs were already in sync; when the backend omits it,
 * the optional contract field stays absent. `archivedAs` (the date-prefixed
 * archive folder name) and the payload `root` are not part of contract
 * version 1 and are not mapped. `completed` is `true`: the backend returns
 * this result only after the change was moved into the archive. Returns
 * `null` when the payload is not an archive success shape (for example the
 * `{ archive: null, status: [...] }` failure shape), so the caller can
 * classify the failure.
 */
export function normalizeArchiveResult(payload: unknown): ArchiveResult | null {
  if (!isRecord(payload)) {
    return null;
  }
  const archive = payload["archive"];
  if (!isRecord(archive)) {
    return null;
  }
  const changeName = optionalString(archive["change"]);
  const archivedPath = optionalString(archive["path"]);
  const specsUpdated = archive["specsUpdated"];
  if (
    changeName === undefined ||
    archivedPath === undefined ||
    typeof specsUpdated !== "boolean"
  ) {
    return null;
  }

  let totals: SpecSyncTotals | undefined;
  const rawTotals = archive["totals"];
  if (rawTotals !== undefined) {
    if (!isRecord(rawTotals)) {
      return null;
    }
    const added = nonNegativeInteger(rawTotals["added"]);
    const modified = nonNegativeInteger(rawTotals["modified"]);
    const removed = nonNegativeInteger(rawTotals["removed"]);
    const renamed = nonNegativeInteger(rawTotals["renamed"]);
    if (
      added === undefined ||
      modified === undefined ||
      removed === undefined ||
      renamed === undefined
    ) {
      return null;
    }
    totals = { added, modified, removed, renamed };
  }

  let warnings: string[] = [];
  const rawWarnings = archive["warnings"];
  if (rawWarnings !== undefined) {
    const parsed = stringArray(rawWarnings);
    if (parsed === null) {
      return null;
    }
    warnings = parsed;
  }

  return {
    changeName,
    archivedPath,
    specSync:
      totals === undefined
        ? { updated: specsUpdated }
        : { updated: specsUpdated, totals },
    completed: true,
    warnings,
  };
}