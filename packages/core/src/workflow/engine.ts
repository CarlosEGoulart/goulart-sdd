import type {
  ArchiveResult,
  ArtifactInstructions,
  BackendPreparation,
  ChangeHandle,
  ChangeStatus,
  ChangeSummary,
  StoreSummary,
  ValidationResult,
  WorkflowContext,
} from "../contracts/payloads.js";

/**
 * Backend-neutral workflow engine contract.
 *
 * The interface deliberately exposes workflow-backend primitives only. Goulart
 * lifecycle sequencing and methodology-stage policy remain core responsibilities
 * and are implemented by `WorkflowService` in a later task; engines must not own
 * plan, review, apply, verify, or archive stage transitions.
 */

/** Requested scope before authoritative root/store resolution. */
export interface WorkflowScopeInput {
  /** Explicit planning-home directory requested by the caller. */
  root?: string;
  /** Explicitly selected registered store. */
  storeId?: string;
}

/**
 * Authoritative scope resolved once by an engine and propagated unchanged to
 * every subsequent operation. Implementations must not fall back to the process
 * current directory or a default store once an explicit root/store is supplied.
 */
export interface WorkflowScope {
  /** Authoritative planning root for every backend operation. */
  readonly rootPath: string;
  /** Explicit registered store selected for every backend operation. */
  readonly storeId?: string;
}

/** Stable error code for a missing or invalid authoritative scope. */
export const WORKFLOW_NO_SCOPE_ERROR_CODE = "NO_SCOPE";

/** Structured error returned when no authoritative planning scope can be used. */
export class WorkflowScopeError extends Error {
  /** Stable machine-readable error code. */
  readonly code = WORKFLOW_NO_SCOPE_ERROR_CODE;

  /** Actionable context about the rejected scope request. */
  readonly details: unknown;

  constructor(message: string, details: unknown = undefined) {
    super(message);
    this.name = "WorkflowScopeError";
    this.details = details;
  }
}

/**
 * Narrows and validates an already-resolved scope without mutating it.
 *
 * @throws {WorkflowScopeError} when the scope or its authoritative root is absent.
 */
export function assertWorkflowScope(
  scope: WorkflowScope | undefined,
): asserts scope is WorkflowScope {
  if (scope === undefined || scope.rootPath.trim() === "") {
    throw new WorkflowScopeError(
      "A workflow operation requires an authoritative planning root.",
      { scope: scope ?? null },
    );
  }
}

/** The ten backend primitives exposed by every `WorkflowEngine` implementation. */
export const WORKFLOW_ENGINE_METHODS = [
  "resolveScope",
  "prepareBackend",
  "getContext",
  "listStores",
  "createChange",
  "listChanges",
  "getStatus",
  "getInstructions",
  "validateArtifact",
  "archiveChange",
] as const;

/** A method name defined by the `WorkflowEngine` contract. */
export type WorkflowEngineMethod = (typeof WORKFLOW_ENGINE_METHODS)[number];

/**
 * Strategy interface for workflow-backend primitives.
 *
 * Every operation receives the same resolved `WorkflowScope`. Engine
 * implementations normalize backend output into the core contract-version-1
 * payload types and must not invent unavailable backend fields.
 */
export interface WorkflowEngine {
  /** Resolve and validate the authoritative planning root and optional store. */
  resolveScope(input: WorkflowScopeInput): Promise<WorkflowScope>;

  /** Create or reconcile backend-owned configuration and assets. */
  prepareBackend(scope: WorkflowScope): Promise<BackendPreparation>;

  /** Return the resolved planning root, project metadata, and store selection. */
  getContext(scope: WorkflowScope): Promise<WorkflowContext>;

  /** Return registered backend stores visible from the resolved scope. */
  listStores(scope: WorkflowScope): Promise<StoreSummary[]>;

  /** Scaffold a change from a schema in the resolved scope. */
  createChange(
    scope: WorkflowScope,
    name: string,
    schemaName: string,
  ): Promise<ChangeHandle>;

  /** Return changes with structural task status in the resolved scope. */
  listChanges(scope: WorkflowScope): Promise<ChangeSummary[]>;

  /** Return the artifact dependency graph and completion state. */
  getStatus(scope: WorkflowScope, changeName: string): Promise<ChangeStatus>;

  /** Return enriched instructions for one artifact in a change. */
  getInstructions(
    scope: WorkflowScope,
    changeName: string,
    artifactId: string,
  ): Promise<ArtifactInstructions>;

  /** Compose artifact readiness with strict change/delta-spec validation. */
  validateArtifact(
    scope: WorkflowScope,
    changeName: string,
    artifactId: string,
  ): Promise<ValidationResult>;

  /** Archive a completed change and return available synchronization results. */
  archiveChange(
    scope: WorkflowScope,
    changeName: string,
  ): Promise<ArchiveResult>;
}
