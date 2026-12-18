import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve as resolvePath } from "node:path";
import {
  DEFAULT_WORKFLOW_ENGINE,
  assertWorkflowScope,
  WorkflowScopeError,
  type ArchiveResult,
  type ArtifactInstructions,
  type BackendPreparation,
  type ChangeHandle,
  type ChangeStatus,
  type ChangeSummary,
  type GoulartConfig,
  type ManagedFileStateProvider,
  type StoreSummary,
  type ValidationIssue,
  type ValidationResult,
  type WorkflowContext,
  type WorkflowEngine,
  type WorkflowEngineMethod,
  type WorkflowScope,
  type WorkflowScopeInput,
} from "@goulart-sdd/core";
import {
  buildArchiveCommandArgs,
  buildContextCommandArgs,
  buildInstructionsCommandArgs,
  buildListChangesCommandArgs,
  buildNewChangeCommandArgs,
  buildSchemaValidateCommandArgs,
  buildStatusCommandArgs,
  buildStoreListCommandArgs,
  buildValidateCommandArgs,
} from "./backend/commands.js";
import {
  resolveBackendDependency,
  BACKEND_BINARY_NAME,
  type ResolveBackendDependencyOptions,
  type ResolvedBackendDependency,
} from "./backend/dependency.js";
import {
  BackendOperationError,
  type BackendOperationErrorDetails,
} from "./backend/errors.js";
import {
  buildRepoPlanningHome,
  extractBackendDiagnostics,
  normalizeArchiveResult,
  normalizeArtifactGraph,
  normalizeArtifactInstructions,
  normalizeBackendProjectConfig,
  normalizeChangeHandle,
  normalizeChangeStatus,
  normalizeChangeSummaries,
  normalizeContextRootPayload,
  normalizeSchemaValidationReport,
  normalizeStoreSummaries,
  normalizeValidationReportItem,
  type ArtifactGraphNode,
  type BackendStatusDiagnostic,
} from "./backend/normalizers.js";
import {
  evaluateArchiveTaskPreflight,
  evaluateArchiveValidationPreflight,
} from "./backend/preflight.js";
import { reconcileBackendAssets } from "./backend/preparation.js";

import {
  runBackendJson,
  type BackendJsonRunResult,
  type BackendRunPorts,
} from "./backend/runner.js";

/** Renders the leading backend diagnostic as an actionable message tail. */
function diagnosticSummary(
  diagnostic: BackendStatusDiagnostic | undefined,
  fallback: string,
): string {
  const message = diagnostic?.message ?? fallback;
  const fix = diagnostic?.fix === undefined ? "" : ` Fix: ${diagnostic.fix}`;
  return `${message}.${fix}`;
}

/**
 * Artifact readiness composed from the normalized backend status graph
 * (Task 5.5). Fact (OpenSpec 1.13.0 `formatChangeStatus`): `done` means the
 * artifact output exists, `ready` means all dependencies are done but the
 * artifact has no output yet, and `blocked` carries the `missingDeps` the
 * backend itself reports. The composition mirrors those facts and adds only
 * the design's explicit "exists with satisfied dependencies" check: a `done`
 * artifact whose graph `requires` are not all `done` is reported with the
 * unsatisfied dependencies named. No artifact prose is validated: the backend
 * has no artifact-specific validator for proposal, design, review, or task
 * Markdown.
 */
interface ArtifactReadiness {
  readonly ready: boolean;
  readonly issues: ValidationIssue[];
}

function composeArtifactReadiness(
  graph: Readonly<Record<string, ArtifactGraphNode>>,
  changeName: string,
  artifactId: string,
): ArtifactReadiness {
  const node = graph[artifactId];
  if (node === undefined) {
    return {
      ready: false,
      issues: [
        {
          code: "artifact-missing",
          message: `The backend status graph for change "${changeName}" does not report artifact "${artifactId}".`,
        },
      ],
    };
  }
  if (node.status === "blocked") {
    const dependencies =
      node.missingDeps.length > 0
        ? `: ${node.missingDeps.join(", ")}`
        : "";
    return {
      ready: false,
      issues: [
        {
          code: "artifact-dependencies-unsatisfied",
          message: `The backend status graph reports artifact "${artifactId}" of change "${changeName}" blocked by unsatisfied dependencies${dependencies}.`,
        },
      ],
    };
  }
  if (node.status === "ready") {
    return {
      ready: false,
      issues: [
        {
          code: "artifact-not-created",
          message: `The backend status graph reports artifact "${artifactId}" of change "${changeName}" ready to author (all dependencies done) but with no output yet.`,
        },
      ],
    };
  }
  // The artifact exists (`done`; `skipped` normalizes to `done`): the design
  // also requires satisfied dependencies, checked against the graph's own
  // requires facts.
  const unsatisfied = node.requires.filter(
    (dependency) => graph[dependency]?.status !== "done",
  );
  if (unsatisfied.length > 0) {
    return {
      ready: false,
      issues: [
        {
          code: "artifact-dependency-incomplete",
          message: `Artifact "${artifactId}" of change "${changeName}" exists, but its required dependencies are not done in the status graph: ${unsatisfied.join(", ")}.`,
        },
      ],
    };
  }
  return { ready: true, issues: [] };
}

/**
 * The OpenSpec workflow engine behind the core `WorkflowEngine` contract.
 *
 * This module establishes the engine seam, the pinned backend dependency
 * resolution (Task 5.1), deterministic backend process execution
 * (`./backend/runner.js`, Task 5.2), the scope/context/store delegation
 * (Task 5.3), the change creation/list/status/instructions delegation
 * (Task 5.4), the artifact validation composition (Task 5.5), the direct
 * non-destructive backend preparation (`./backend/preparation.js`, Task 5.6),
 * and the archive delegation with preflight and the single archive operation
 * (Task 5.7): each delegated operation runs the corresponding real OpenSpec
 * JSON command in the resolved scope and normalizes the real backend output
 * into the core contract-version-1 payloads without inventing unavailable
 * fields.
 */

/** Stable error code for a configured workflow engine that is not implemented. */
export const UNSUPPORTED_WORKFLOW_ENGINE_ERROR_CODE =
  "UNSUPPORTED_WORKFLOW_ENGINE";

/** Structured error for an unsupported configured workflow engine. */
export class UnsupportedWorkflowEngineError extends Error {
  /** Stable machine-readable error code. */
  readonly code = UNSUPPORTED_WORKFLOW_ENGINE_ERROR_CODE;

  /** The unsupported engine identifier from the configuration. */
  readonly engine: string;

  /** The engine identifiers this package can instantiate. */
  readonly supportedEngines: readonly string[];

  constructor(engine: string, supportedEngines: readonly string[]) {
    super(
      `The workflow engine "${engine}" is not supported. Supported engines: ${supportedEngines.join(", ")}.`,
    );
    this.name = "UnsupportedWorkflowEngineError";
    this.engine = engine;
    this.supportedEngines = supportedEngines;
  }
}

/** Injectable options for the OpenSpec engine. */
export interface OpenSpecEngineOptions {
  /** Backend dependency resolution options forwarded to the resolver. */
  readonly backend?: ResolveBackendDependencyOptions;
  /**
   * Injected process ports forwarded to the deterministic Task 5.2 runner;
   * unspecified ports fall back to real spawning. Used by tests to assert
   * the exact launch contract hermetically.
   */
  readonly ports?: Partial<BackendRunPorts>;
  /**
   * Injected managed-file content-hash state provider for backend
   * preparation conflict detection (Task 5.6); unspecified providers fall
   * back to the filesystem provider rooted at the scope root. Filesystem
   * timestamps never influence conflict detection.
   */
  readonly stateProvider?: ManagedFileStateProvider;
}

/**
 * The OpenSpec implementation of the core `WorkflowEngine` contract.
 *
 * The engine owns the OpenSpec-specific dependency resolution; core, CLI, and
 * adapter code only ever see the backend-neutral contract. The resolved
 * backend dependency is memoized per instance so every delegated operation
 * reuses one verified resolution. All delegated JSON commands share one
 * execution path ({@link OpenSpecEngine.runDelegatedJson} through the single
 * Task 5.2 runner), one command-builder module (`./backend/commands.js`),
 * and isolated normalizers (`./backend/normalizers.js`).
 */
export class OpenSpecEngine implements WorkflowEngine {
  private readonly backendOptions: ResolveBackendDependencyOptions;
  private readonly runPorts: Partial<BackendRunPorts>;
  private readonly stateProvider: ManagedFileStateProvider | undefined;
  private resolvedBackend: ResolvedBackendDependency | undefined;

  constructor(options: OpenSpecEngineOptions = {}) {
    this.backendOptions = options.backend ?? {};
    this.runPorts = options.ports ?? {};
    this.stateProvider = options.stateProvider;
  }

  /** Resolve and memoize the pinned backend dependency for this engine. */
  resolveBackend(): ResolvedBackendDependency {
    if (this.resolvedBackend === undefined) {
      this.resolvedBackend = resolveBackendDependency(this.backendOptions);
    }
    return this.resolvedBackend;
  }

  /**
   * The single JSON execution path for delegated backend commands: the
   * centrally built argument array from `./backend/commands.js` runs through
   * the deterministic Task 5.2 runner with the resolved scope root as cwd.
   */
  private runDelegatedJson(
    args: readonly string[],
    cwd: string,
  ): Promise<BackendJsonRunResult<unknown>> {
    return runBackendJson<unknown>({
      args,
      cwd,
      backend: this.resolveBackend(),
      ports: this.runPorts,
    });
  }

  /**
   * Read the backend-owned project config content for a resolved root.
   *
   * Fact (OpenSpec 1.13.0 project config): the config is `openspec/config.yaml`
   * with an `openspec/config.yml` fallback probe, exactly as the backend's own
   * `resolveConfigFilePath` does. Absent or unreadable content is reported as
   * `undefined`; the backend treats missing/unparseable project config as
   * absent rather than fatal.
   */
  private readBackendProjectConfig(rootPath: string): string | undefined {
    const yamlPath = join(rootPath, "openspec", "config.yaml");
    const configPath = existsSync(yamlPath)
      ? yamlPath
      : join(rootPath, "openspec", "config.yml");
    if (!existsSync(configPath)) {
      return undefined;
    }
    try {
      return readFileSync(configPath, "utf8");
    } catch {
      return undefined;
    }
  }

  /**
   * Classify a delegated JSON run failure into a structured error.
   *
   * Unparseable output is an operation failure. Structured backend
   * diagnostics during root/store discovery (`context --json`) mean the
   * authoritative scope is unavailable, so they preserve the core NO_SCOPE
   * error; the same diagnostics during store discovery are operation
   * failures. Everything else stays a structured operation failure carrying
   * the invocation context, exit code, diagnostics, and stderr.
   */
  private buildDelegatedFailure(
    operation: WorkflowEngineMethod,
    run: BackendJsonRunResult<unknown>,
    diagnosticsIndicateScopeFailure: boolean,
    requested?: Record<string, unknown>,
  ): Error {
    const stderr = run.stderr.trim() === "" ? undefined : run.stderr;
    const baseDetails: Omit<
      BackendOperationErrorDetails,
      "reason" | "diagnostics" | "jsonParseError" | "stderr"
    > = {
      operation,
      args: run.args,
      cwd: run.cwd,
      exitCode: run.exitCode,
    };

    if (run.json === null) {
      return new BackendOperationError(
        `The OpenSpec backend command for "${operation}" did not return parseable JSON output (exit code ${run.exitCode ?? "null"}). The backend output could not be normalized into the core contract; verify the installed backend package is intact.`,
        {
          ...baseDetails,
          reason: "invalid-json",
          ...(run.jsonParseError !== null
            ? { jsonParseError: run.jsonParseError }
            : {}),
          ...(stderr !== undefined ? { stderr } : {}),
        },
      );
    }

    const diagnostics = extractBackendDiagnostics(run.json);
    const [firstDiagnostic] = diagnostics;

    if (diagnostics.length > 0 && diagnosticsIndicateScopeFailure) {
      const summary = diagnosticSummary(
        firstDiagnostic,
        "the backend reported no authoritative scope",
      );
      return new WorkflowScopeError(
        `The OpenSpec backend could not resolve an authoritative scope for "${operation}": ${summary}`,
        { operation, ...(requested ?? {}), diagnostics },
      );
    }

    if (diagnostics.length > 0) {
      const summary = diagnosticSummary(
        firstDiagnostic,
        "the backend reported a structured failure",
      );
      return new BackendOperationError(
        `The OpenSpec backend command for "${operation}" failed: ${summary}`,
        {
          ...baseDetails,
          reason: "backend-failure",
          diagnostics,
          ...(stderr !== undefined ? { stderr } : {}),
        },
      );
    }

    return new BackendOperationError(
      `The OpenSpec backend command for "${operation}" produced no usable result (exit code ${run.exitCode ?? "null"}). The backend output could not be normalized into the core contract.`,
      {
        ...baseDetails,
        reason: run.exitCode !== 0 ? "backend-failure" : "unexpected-payload",
        ...(stderr !== undefined ? { stderr } : {}),
      },
    );
  }

  /**
   * Resolve the authoritative planning root and optional registered store by
   * delegating to the real OpenSpec context/store discovery command
   * (TP-076). The requested directory (or the process cwd when absent) is
   * the working directory of the delegated `context --json` run; the
   * backend's returned `root.path` and echoed `store_id` are authoritative.
   *
   * @throws {WorkflowScopeError} (NO_SCOPE) when the requested root is not an
   *   existing directory or the backend cannot resolve an authoritative
   *   root/store (e.g. `no_openspec_root`, `unknown_store`); the backend's
   *   structured diagnostics are preserved. No backend mutation occurs on
   *   failure.
   */
  async resolveScope(input: WorkflowScopeInput): Promise<WorkflowScope> {
    const requestedRoot =
      input.root !== undefined ? resolvePath(input.root) : process.cwd();
    const rootStats = statSync(requestedRoot, { throwIfNoEntry: false });
    if (rootStats === undefined || !rootStats.isDirectory()) {
      throw new WorkflowScopeError(
        `The requested planning root "${requestedRoot}" is not an existing directory, so no authoritative OpenSpec root can be resolved from it. Pass an existing planning-home directory, or run the backend initialization for it.`,
        {
          requested: { ...input },
          reason: "requested-root-missing",
          path: requestedRoot,
        },
      );
    }

    const run = await this.runDelegatedJson(
      buildContextCommandArgs(input.storeId),
      requestedRoot,
    );
    const normalized = normalizeContextRootPayload(run.json);
    if (normalized.kind === "resolved") {
      return normalized.storeId === undefined
        ? { rootPath: normalized.rootPath }
        : { rootPath: normalized.rootPath, storeId: normalized.storeId };
    }
    throw this.buildDelegatedFailure("resolveScope", run, true, {
      requested: { ...input },
    });
  }

  /**
   * Create or reconcile the backend-owned assets by direct, non-destructive
   * reconciliation (Task 5.6; TP-071 through TP-075), then verify the
   * installed Goulart schema with the real `schema validate <schema> --json`
   * command in the resolved scope.
   *
   * Fact (OpenSpec 1.13.0): `openspec init` against an existing root can run
   * legacy cleanup/migration side effects, so preparation never executes it.
   * Instead the engine reconciles `openspec/config.yaml` through the core
   * backend-config policy (managed schema selection enforced; user-authored
   * `context`, `rules`, `operations`, and every unmanaged key preserved),
   * installs the canonical Goulart schema/templates from the core asset tree
   * under the content-hash conflict policy (modified managed files are
   * preserved and reported instead of overwritten silently), ensures the
   * required backend directories, and never removes existing content.
   * Repeated runs without user changes are byte-identical.
   *
   * @throws {WorkflowScopeError} (NO_SCOPE) when the scope is invalid; no
   *   mutation and no backend execution occur for an invalid scope.
   * @throws {BackendPreparationConflictError} when a user-modified managed
   *   backend file must not be overwritten without explicit confirmation;
   *   the root is left byte-identically untouched.
   * @throws {BackendOperationError} when the schema validation command fails
   *   or reports an invalid/unresolvable schema; structured backend
   *   diagnostics are preserved.
   * @throws {BackendTransportError} when the backend process cannot run.
   */
  async prepareBackend(scope: WorkflowScope): Promise<BackendPreparation> {
    assertWorkflowScope(scope);

    // 1. Direct, non-destructive reconciliation of the backend-owned tree
    //    (config, schema, templates, required directories). Every
    //    content-hash conflict is resolved before any write.
    const reconciliation = await reconcileBackendAssets({
      rootPath: scope.rootPath,
      ...(this.stateProvider !== undefined
        ? { stateProvider: this.stateProvider }
        : {}),
    });

    // 2. Verify the installed schema with the real backend command. Fact
    //    (OpenSpec 1.13.0 CLI registration): `schema validate` has no
    //    `--store` selector, so the resolved store id is not forwarded.
    const run = await this.runDelegatedJson(
      buildSchemaValidateCommandArgs(reconciliation.schemaName),
      scope.rootPath,
    );
    const report = normalizeSchemaValidationReport(run.json);
    if (report === null) {
      throw this.buildDelegatedFailure("prepareBackend", run, false, { scope });
    }
    if (!report.valid) {
      const details =
        report.issues.length > 0 ? `: ${report.issues.join("; ")}` : "";
      throw new BackendOperationError(
        `The OpenSpec backend command for "prepareBackend" failed: the Goulart schema "${reconciliation.schemaName}" did not validate after preparation${details}. The reconciled backend assets could not be verified; inspect the installed schema and templates.`,
        {
          operation: "prepareBackend",
          args: run.args,
          cwd: run.cwd,
          exitCode: run.exitCode,
          reason:
            run.exitCode !== 0 ? "backend-failure" : "unexpected-payload",
        },
      );
    }

    // 3. Contract-version-1 BackendPreparation: only reachable when the
    //    reconciliation preserved all user-authored backend configuration.
    return {
      rootPath: scope.rootPath,
      schemaName: reconciliation.schemaName,
      managedFiles: [...reconciliation.managedFiles],
      contextPreserved: reconciliation.contextPreserved,
    };
  }

  /**
   * Return the resolved planning root, project metadata, and store selection
   * by delegating to the real OpenSpec `context --json` command in the
   * resolved scope root (TP-077), preserving the resolved store id when
   * present.
   *
   * The contract-version-1 `WorkflowContext` is normalized from real backend
   * facts only: the backend-returned root, the repo-shaped planning home the
   * backend itself derives (`<root>/openspec/changes`), the user-authored
   * `context`/`rules` from the backend-owned project config, and the resolved
   * backend identity. No unavailable field is invented.
   *
   * @throws {WorkflowScopeError} (NO_SCOPE) when the scope is invalid or the
   *   backend can no longer resolve the scope root/store.
   */
  async getContext(scope: WorkflowScope): Promise<WorkflowContext> {
    assertWorkflowScope(scope);

    const run = await this.runDelegatedJson(
      buildContextCommandArgs(scope.storeId),
      scope.rootPath,
    );
    const normalized = normalizeContextRootPayload(run.json);
    if (normalized.kind !== "resolved") {
      throw this.buildDelegatedFailure("getContext", run, true, { scope });
    }

    const backend = this.resolveBackend();
    const projectConfig = normalizeBackendProjectConfig(
      this.readBackendProjectConfig(scope.rootPath),
    );
    const storeId = normalized.storeId ?? scope.storeId;

    return {
      rootPath: normalized.rootPath,
      ...(storeId !== undefined ? { storeId } : {}),
      planningHome: buildRepoPlanningHome(normalized.rootPath),
      projectContext: projectConfig.projectContext,
      rules: projectConfig.rules,
      backend: { name: BACKEND_BINARY_NAME, version: backend.version },
    };
  }

  /**
   * Return the registered backend stores by delegating to the real OpenSpec
   * `store list --json` command in the resolved scope root (TP-077). The
   * command has no `--store` selector in OpenSpec 1.13.0. Store summaries
   * mirror the backend's real `id`, `root`, and optional `metadata_path`
   * fields without inventing any.
   *
   * @throws {WorkflowScopeError} (NO_SCOPE) when the scope is invalid.
   * @throws {BackendOperationError} when the backend command fails or its
   *   payload cannot be normalized; structured backend diagnostics are
   *   preserved.
   */
  async listStores(scope: WorkflowScope): Promise<StoreSummary[]> {
    assertWorkflowScope(scope);

    const run = await this.runDelegatedJson(
      buildStoreListCommandArgs(),
      scope.rootPath,
    );
    const summaries = normalizeStoreSummaries(run.json);
    if (summaries !== null) {
      return summaries;
    }
    throw this.buildDelegatedFailure("listStores", run, false, { scope });
  }

  /**
   * Scaffold a change from a schema in the resolved scope by delegating to
   * the real OpenSpec `new change <name> --schema <schema> --json` command
   * (TP-078), preserving the resolved store id when present. The backend
   * payload is normalized into the contract-version-1 `ChangeHandle`; the
   * backend's extra `metadataPath` fact is not part of the frozen contract.
   *
   * @throws {WorkflowScopeError} (NO_SCOPE) when the scope is invalid.
   * @throws {BackendOperationError} when the backend reports a structured
   *   failure (for example a duplicate change) or the payload cannot be
   *   normalized; structured backend diagnostics are preserved. A failed
   *   create performs no mutation beyond the failed backend operation.
   */
  async createChange(
    scope: WorkflowScope,
    name: string,
    schemaName: string,
  ): Promise<ChangeHandle> {
    assertWorkflowScope(scope);

    const run = await this.runDelegatedJson(
      buildNewChangeCommandArgs(name, schemaName, scope.storeId),
      scope.rootPath,
    );
    const handle = normalizeChangeHandle(run.json);
    if (handle !== null) {
      return handle;
    }
    throw this.buildDelegatedFailure("createChange", run, false, { scope });
  }

  /**
   * Return changes with structural task status in the resolved scope by
   * delegating to the real OpenSpec `list --changes --json` command (TP-078),
   * preserving the resolved store id when present. The backend already emits
   * the contract's structural status vocabulary and task counters; the
   * normalizer mirrors those facts without inventing any.
   *
   * @throws {WorkflowScopeError} (NO_SCOPE) when the scope is invalid.
   * @throws {BackendOperationError} when the backend command fails or its
   *   payload cannot be normalized; structured backend diagnostics are
   *   preserved.
   */
  async listChanges(scope: WorkflowScope): Promise<ChangeSummary[]> {
    assertWorkflowScope(scope);

    const run = await this.runDelegatedJson(
      buildListChangesCommandArgs(scope.storeId),
      scope.rootPath,
    );
    const summaries = normalizeChangeSummaries(run.json);
    if (summaries !== null) {
      return summaries;
    }
    throw this.buildDelegatedFailure("listChanges", run, false, { scope });
  }

  /**
   * Return the artifact dependency graph and completion state for a change by
   * delegating to the real OpenSpec `status --change <name> --json` command
   * (TP-078), preserving the resolved store id when present. The backend's
   * planning-home summary, artifact paths, artifact statuses, action context,
   * and planning-complete flag are normalized into the contract-version-1
   * `ChangeStatus`; backend-only fields (`isComplete`, `applyRequires`,
   * `nextSteps`, `root`) are not part of the frozen contract.
   *
   * @throws {WorkflowScopeError} (NO_SCOPE) when the scope is invalid.
   * @throws {BackendOperationError} when the backend command fails or its
   *   payload cannot be normalized; structured backend diagnostics are
   *   preserved.
   */
  async getStatus(
    scope: WorkflowScope,
    changeName: string,
  ): Promise<ChangeStatus> {
    assertWorkflowScope(scope);

    const run = await this.runDelegatedJson(
      buildStatusCommandArgs(changeName, scope.storeId),
      scope.rootPath,
    );
    const status = normalizeChangeStatus(run.json);
    if (status !== null) {
      return status;
    }
    throw this.buildDelegatedFailure("getStatus", run, false, { scope });
  }

  /**
   * Return enriched instructions for one artifact in a change by delegating to
   * the real OpenSpec `instructions <artifact> --change <name> --json` command
   * (TP-079), preserving the resolved store id when present. The enriched
   * instruction, template, context, rules, and dependency information are
   * normalized into the contract-version-1 `ArtifactInstructions`.
   *
   * The instructions payload carries only the artifact-specific rules, while
   * the contract's `rules.project` is the full project rules map; that map is
   * read from the backend-owned project config, the same facts `getContext`
   * reports. No unavailable field is invented.
   *
   * @throws {WorkflowScopeError} (NO_SCOPE) when the scope is invalid.
   * @throws {BackendOperationError} when the backend command fails or its
   *   payload cannot be normalized; structured backend diagnostics are
   *   preserved.
   */
  async getInstructions(
    scope: WorkflowScope,
    changeName: string,
    artifactId: string,
  ): Promise<ArtifactInstructions> {
    assertWorkflowScope(scope);

    const run = await this.runDelegatedJson(
      buildInstructionsCommandArgs(artifactId, changeName, scope.storeId),
      scope.rootPath,
    );
    const projectConfig = normalizeBackendProjectConfig(
      this.readBackendProjectConfig(scope.rootPath),
    );
    const instructions = normalizeArtifactInstructions(
      run.json,
      projectConfig.rules,
    );
    if (instructions !== null) {
      return instructions;
    }
    throw this.buildDelegatedFailure("getInstructions", run, false, { scope });
  }

  /**
   * Compose artifact readiness from the backend status graph with strict
   * change/delta-spec validation (Task 5.5; TP-083 through TP-086), exposing
   * `artifactReady` and `deltaSpecsValid` separately.
   *
   * Fact (OpenSpec 1.13.0): the backend has no artifact-specific validator
   * for proposal, design, review, or task Markdown, so this result never
   * claims prose validation. Artifact readiness comes from the real
   * `status --change <name> --json` graph (artifact existence and dependency
   * readiness); `deltaSpecsValid` comes from the real
   * `validate <change> --strict --json` report for the change's delta specs.
   * A non-zero exit code with a valid JSON validation report is a validation
   * result (`valid: false` with its issues preserved), not a transport
   * failure; only unparseable output, payloads that are not a validation
   * report for this change, and real process transport failures raise
   * structured errors with the backend diagnostics preserved.
   *
   * @throws {WorkflowScopeError} (NO_SCOPE) when the scope is invalid.
   * @throws {BackendOperationError} when the status or validation command
   *   fails or its payload cannot be normalized; structured backend
   *   diagnostics are preserved.
   * @throws {BackendTransportError} when the backend process cannot run.
   */
  async validateArtifact(
    scope: WorkflowScope,
    changeName: string,
    artifactId: string,
  ): Promise<ValidationResult> {
    assertWorkflowScope(scope);

    // 1. Artifact readiness from the backend status graph.
    const statusRun = await this.runDelegatedJson(
      buildStatusCommandArgs(changeName, scope.storeId),
      scope.rootPath,
    );
    const graph = normalizeArtifactGraph(statusRun.json);
    if (graph === null) {
      throw this.buildDelegatedFailure("validateArtifact", statusRun, false, {
        scope,
        changeName,
        artifactId,
      });
    }
    const readiness = composeArtifactReadiness(graph, changeName, artifactId);

    // 2. Strict change/delta-spec validation. A non-zero exit with a valid
    //    JSON validation report is already a result here; only payloads that
    //    are not a validation report for this change fail the operation.
    const validateRun = await this.runDelegatedJson(
      buildValidateCommandArgs(changeName, scope.storeId),
      scope.rootPath,
    );
    const report = normalizeValidationReportItem(validateRun.json, changeName);
    if (report === null) {
      throw this.buildDelegatedFailure("validateArtifact", validateRun, false, {
        scope,
        changeName,
        artifactId,
      });
    }

    return {
      changeName,
      artifactId,
      artifactReady: readiness.ready,
      deltaSpecsValid: report.valid,
      issues: [...readiness.issues, ...report.issues],
    };
  }

  /**
   * Archive a completed change through the single production route (Task
   * 5.7; TP-080 primary, TP-089/TP-090/TP-091 related).
   *
   * Fact (OpenSpec 1.13.0): `openspec archive <change> --yes --json` is the
   * single archive operation and performs the main-spec synchronization
   * internally; there is no separate sync command, and the engine never
   * invokes one. Before passing `--yes`, the preflight enforces the archive
   * requirements the backend itself skips with `--yes`: complete tasks
   * (from the same `getTaskProgressForChange` facts `list --changes --json`
   * reports) and a successful strict change/delta-spec validation. A
   * non-zero exit with a valid JSON validation report is a validation
   * result here, not a transport failure. A blocked preflight reports the
   * blocking condition and executes no archive operation; the archive result
   * normalizes the backend's real output into the contract-version-1
   * `ArchiveResult` with the available spec-sync totals and no fabricated
   * synchronized-file list.
   *
   * @throws {WorkflowScopeError} (NO_SCOPE) when the scope is invalid.
   * @throws {ArchivePreflightBlockedError} when the preflight blocks: tasks
   *   incomplete, strict validation invalid, or the change is not active.
   *   The archive operation is not executed and no mutation occurs.
   * @throws {BackendOperationError} when a preflight or the archive command
   *   fails or its payload cannot be normalized; structured backend
   *   diagnostics are preserved.
   * @throws {BackendTransportError} when the backend process cannot run.
   */
  async archiveChange(
    scope: WorkflowScope,
    changeName: string,
  ): Promise<ArchiveResult> {
    assertWorkflowScope(scope);

    // 1. Preflight (read-only): task completion from the real change list.
    //    With `--yes` the backend no longer blocks on incomplete tasks, so
    //    the isolated preflight evaluation is the enforcement point.
    const listRun = await this.runDelegatedJson(
      buildListChangesCommandArgs(scope.storeId),
      scope.rootPath,
    );
    const summaries = normalizeChangeSummaries(listRun.json);
    if (summaries === null) {
      throw this.buildDelegatedFailure("archiveChange", listRun, false, {
        scope,
        changeName,
      });
    }
    const taskBlock = evaluateArchiveTaskPreflight(summaries, changeName);
    if (taskBlock !== null) {
      throw taskBlock;
    }

    // 2. Preflight (read-only): strict change/delta-spec validation. A
    //    non-zero exit with a valid JSON report is already a validation
    //    result; only payloads that are not a validation report for this
    //    change fail the operation.
    const validateRun = await this.runDelegatedJson(
      buildValidateCommandArgs(changeName, scope.storeId),
      scope.rootPath,
    );
    const report = normalizeValidationReportItem(validateRun.json, changeName);
    if (report === null) {
      throw this.buildDelegatedFailure("archiveChange", validateRun, false, {
        scope,
        changeName,
      });
    }
    const validationBlock = evaluateArchiveValidationPreflight(
      report,
      changeName,
    );
    if (validationBlock !== null) {
      throw validationBlock;
    }

    // 3. The single archive operation: OpenSpec performs the spec
    //    synchronization internally, so no separate sync command exists or
    //    runs.
    const archiveRun = await this.runDelegatedJson(
      buildArchiveCommandArgs(changeName, scope.storeId),
      scope.rootPath,
    );
    const result = normalizeArchiveResult(archiveRun.json);
    if (result !== null) {
      return result;
    }
    throw this.buildDelegatedFailure("archiveChange", archiveRun, false, {
      scope,
      changeName,
    });
  }
}

/**
 * Resolve the configured workflow engine from authoritative Goulart config.
 *
 * The v0.2 default engine is `openspec`; any other identifier is rejected
 * with a structured actionable error instead of a silent fallback. This is
 * the engine-selection seam used by the composition root; core and adapters
 * never import the concrete backend directly.
 */
export function resolveWorkflowEngine(
  config: Pick<GoulartConfig, "workflowEngine">,
  options: OpenSpecEngineOptions = {},
): WorkflowEngine {
  if (config.workflowEngine === DEFAULT_WORKFLOW_ENGINE) {
    return new OpenSpecEngine(options);
  }
  throw new UnsupportedWorkflowEngineError(config.workflowEngine, [
    DEFAULT_WORKFLOW_ENGINE,
  ]);
}