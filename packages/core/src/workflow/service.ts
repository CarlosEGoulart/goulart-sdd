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
import type { LifecycleDecision } from "../contracts/payloads.js";
import type { WorkflowEngine, WorkflowScope, WorkflowScopeInput } from "./engine.js";
import { assertAllowed as assertLifecycleAllowed } from "../lifecycle/gate.js";
import type { WorkflowMutatingOperation } from "../lifecycle/transitions.js";

/**
 * Public core entry point for workflow operations.
 *
 * The service delegates backend primitives to the configured `WorkflowEngine`
 * and remains independently substitutable with a mock backend. Goulart
 * lifecycle policy and stage enforcement are layered on this seam in later
 * tasks; this class deliberately does not import or select a concrete backend.
 */
export class WorkflowService {
  private readonly engine: WorkflowEngine;

  constructor(engine: WorkflowEngine) {
    this.engine = engine;
  }

  /**
   * Evaluate the single lifecycle gate before a mutating bridge operation.
   *
   * This method performs no backend or artifact mutation. The standalone
   * `assertAllowed` function remains the pure policy implementation; the
   * service exposes the documented `WorkflowService.assertAllowed` entry point.
   */
  assertAllowed(
    action: WorkflowMutatingOperation,
    decision: LifecycleDecision,
  ): void {
    assertLifecycleAllowed(action, decision);
  }

  /** Resolve the authoritative planning scope through the configured engine. */
  resolveScope(input: WorkflowScopeInput): Promise<WorkflowScope> {
    return this.engine.resolveScope(input);
  }

  /** Delegate backend preparation to the configured engine. */
  prepare(scope: WorkflowScope): Promise<BackendPreparation> {
    return this.engine.prepareBackend(scope);
  }

  /** Delegate planning-context discovery to the configured engine. */
  context(scope: WorkflowScope): Promise<WorkflowContext> {
    return this.engine.getContext(scope);
  }

  /** Delegate registered-store discovery to the configured engine. */
  stores(scope: WorkflowScope): Promise<StoreSummary[]> {
    return this.engine.listStores(scope);
  }

  /** Delegate change scaffolding to the configured engine. */
  create(
    scope: WorkflowScope,
    name: string,
    schemaName: string,
  ): Promise<ChangeHandle> {
    return this.engine.createChange(scope, name, schemaName);
  }

  /** Delegate change listing to the configured engine. */
  list(scope: WorkflowScope): Promise<ChangeSummary[]> {
    return this.engine.listChanges(scope);
  }

  /** Delegate artifact status discovery to the configured engine. */
  status(scope: WorkflowScope, changeName: string): Promise<ChangeStatus> {
    return this.engine.getStatus(scope, changeName);
  }

  /** Delegate artifact instruction retrieval to the configured engine. */
  instructions(
    scope: WorkflowScope,
    changeName: string,
    artifactId: string,
  ): Promise<ArtifactInstructions> {
    return this.engine.getInstructions(scope, changeName, artifactId);
  }

  /** Delegate composed validation to the configured engine. */
  validate(
    scope: WorkflowScope,
    changeName: string,
    artifactId: string,
  ): Promise<ValidationResult> {
    return this.engine.validateArtifact(scope, changeName, artifactId);
  }

  /** Delegate archive execution to the configured engine. */
  archive(scope: WorkflowScope, changeName: string): Promise<ArchiveResult> {
    return this.engine.archiveChange(scope, changeName);
  }
}
