import {
  DEFAULT_WORKFLOW_ENGINE,
  type ArchiveResult,
  type ArtifactInstructions,
  type BackendPreparation,
  type ChangeHandle,
  type ChangeStatus,
  type ChangeSummary,
  type GoulartConfig,
  type StoreSummary,
  type ValidationResult,
  type WorkflowContext,
  type WorkflowEngine,
  type WorkflowEngineMethod,
  type WorkflowScope,
  type WorkflowScopeInput,
} from "@goulart-sdd/core";
import {
  resolveBackendDependency,
  type ResolveBackendDependencyOptions,
  type ResolvedBackendDependency,
} from "./backend/dependency.js";

/**
 * The OpenSpec workflow engine behind the core `WorkflowEngine` contract.
 *
 * This module establishes the engine seam and the pinned backend dependency
 * resolution (Task 5.1). Deterministic backend process execution lives in
 * `./backend/runner.js` (Task 5.2); the delegated operations are implemented
 * by the later engine tasks, and until then each operation reports a
 * structured unavailable error instead of silently succeeding or falling back
 * to any other backend.
 */

/** Stable error code for engine operations not yet implemented. */
export const ENGINE_OPERATION_UNAVAILABLE_ERROR_CODE =
  "ENGINE_OPERATION_UNAVAILABLE";

/** Structured error for engine operations scheduled in later engine tasks. */
export class EngineOperationUnavailableError extends Error {
  /** Stable machine-readable error code. */
  readonly code = ENGINE_OPERATION_UNAVAILABLE_ERROR_CODE;

  /** The `WorkflowEngine` method that is not implemented yet. */
  readonly operation: WorkflowEngineMethod;

  constructor(operation: WorkflowEngineMethod) {
    super(
      `The OpenSpec engine operation "${operation}" is not implemented yet and is scheduled in a later engine task.`,
    );
    this.name = "EngineOperationUnavailableError";
    this.operation = operation;
  }
}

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
}

/**
 * The OpenSpec implementation of the core `WorkflowEngine` contract.
 *
 * The engine owns the OpenSpec-specific dependency resolution; core, CLI, and
 * adapter code only ever see the backend-neutral contract. The resolved
 * backend dependency is memoized per instance so later execution tasks reuse
 * one verified resolution.
 */
export class OpenSpecEngine implements WorkflowEngine {
  private readonly backendOptions: ResolveBackendDependencyOptions;
  private resolvedBackend: ResolvedBackendDependency | undefined;

  constructor(options: OpenSpecEngineOptions = {}) {
    this.backendOptions = options.backend ?? {};
  }

  /** Resolve and memoize the pinned backend dependency for this engine. */
  resolveBackend(): ResolvedBackendDependency {
    if (this.resolvedBackend === undefined) {
      this.resolvedBackend = resolveBackendDependency(this.backendOptions);
    }
    return this.resolvedBackend;
  }

  private unavailable(operation: WorkflowEngineMethod): never {
    throw new EngineOperationUnavailableError(operation);
  }

  async resolveScope(_input: WorkflowScopeInput): Promise<WorkflowScope> {
    return this.unavailable("resolveScope");
  }

  async prepareBackend(_scope: WorkflowScope): Promise<BackendPreparation> {
    return this.unavailable("prepareBackend");
  }

  async getContext(_scope: WorkflowScope): Promise<WorkflowContext> {
    return this.unavailable("getContext");
  }

  async listStores(_scope: WorkflowScope): Promise<StoreSummary[]> {
    return this.unavailable("listStores");
  }

  async createChange(
    _scope: WorkflowScope,
    _name: string,
    _schemaName: string,
  ): Promise<ChangeHandle> {
    return this.unavailable("createChange");
  }

  async listChanges(_scope: WorkflowScope): Promise<ChangeSummary[]> {
    return this.unavailable("listChanges");
  }

  async getStatus(
    _scope: WorkflowScope,
    _changeName: string,
  ): Promise<ChangeStatus> {
    return this.unavailable("getStatus");
  }

  async getInstructions(
    _scope: WorkflowScope,
    _changeName: string,
    _artifactId: string,
  ): Promise<ArtifactInstructions> {
    return this.unavailable("getInstructions");
  }

  async validateArtifact(
    _scope: WorkflowScope,
    _changeName: string,
    _artifactId: string,
  ): Promise<ValidationResult> {
    return this.unavailable("validateArtifact");
  }

  async archiveChange(
    _scope: WorkflowScope,
    _changeName: string,
  ): Promise<ArchiveResult> {
    return this.unavailable("archiveChange");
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