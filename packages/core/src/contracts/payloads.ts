/**
 * Contract version 1 operation payload types.
 *
 * These types freeze the data shape of every `goulart workflow` operation
 * (prepare, context, stores, create, list, status, instructions, validate,
 * lifecycle, archive). The shapes are exactly the fields required by
 * `design.md` "Contract version 1 freezes these required payload fields" and
 * are locked by the golden JSON fixtures in
 * `packages/core/test/fixtures/contracts/payloads/`.
 *
 * Core owns this contract. Engines normalize backend-specific output into it
 * and MUST NOT invent unavailable backend fields.
 */

/** Planning-home identity shared by context and status payloads. */
export interface PlanningHome {
  kind: string;
  root: string;
  changesDir: string;
}

/** Backend identity (name + resolved version) reported by context. */
export interface BackendIdentity {
  name: string;
  version: string;
}

/** `prepare` operation payload: backend reconciliation result. */
export interface BackendPreparation {
  rootPath: string;
  schemaName: string;
  managedFiles: string[];
  contextPreserved: boolean;
}

/** `context` operation payload: resolved planning root and project metadata. */
export interface WorkflowContext {
  rootPath: string;
  storeId?: string;
  planningHome: PlanningHome;
  projectContext: string;
  rules: Record<string, unknown>;
  backend: BackendIdentity;
}

/** `stores` operation item: a registered backend store. */
export interface StoreSummary {
  id: string;
  root: string;
  metadataPath?: string;
}

/** `create` operation payload: the scaffolded change handle. */
export interface ChangeHandle {
  name: string;
  changeRoot: string;
  schemaName: string;
}

/** Structural task-completion status of a change. */
export type ChangeTaskStatus = "no-tasks" | "in-progress" | "complete";

/** `list` operation item: a change with structural status. */
export interface ChangeSummary {
  name: string;
  status: ChangeTaskStatus;
  completedTasks: number;
  totalTasks: number;
  lastModified?: string;
}

/** Artifact graph node status. */
export type ArtifactStatus = "missing" | "ready" | "done" | "blocked";

/** Resolved output paths for a single artifact. */
export interface ArtifactPathEntry {
  outputPath: string;
  resolvedOutputPath: string;
  existingOutputPaths: string[];
}

/** Action context describing what the current scope permits. */
export interface ActionContext {
  mode: string;
  sourceOfTruth: string;
  planningArtifacts: string[];
  linkedContext: unknown[];
  allowedEditRoots: string[];
  requiresAffectedAreaSelection: boolean;
  constraints: string[];
}

/** `status` operation payload: artifact dependency graph and completion state. */
export interface ChangeStatus {
  name: string;
  schemaName: string;
  planningHome: PlanningHome;
  changeRoot: string;
  artifactPaths: Record<string, ArtifactPathEntry>;
  artifactStatuses: Record<string, ArtifactStatus>;
  actionContext: ActionContext;
  isPlanningComplete: boolean;
}

/** Project + artifact rules attached to artifact instructions. */
export interface ArtifactRules {
  project: Record<string, unknown>;
  artifact: string[];
}

/** A single artifact dependency and its readiness. */
export interface ArtifactDependency {
  done: boolean;
  path: string;
  description: string;
}

/** `instructions` operation payload: enriched artifact instructions. */
export interface ArtifactInstructions {
  artifactId: string;
  instruction: string;
  template: string;
  context: string;
  rules: ArtifactRules;
  dependencies: Record<string, ArtifactDependency>;
  skipped?: boolean;
  warnings: string[];
}

/** A single validation issue. */
export interface ValidationIssue {
  code: string;
  message: string;
  path?: string;
}

/**
 * `validate` operation payload: composed artifact readiness from the backend
 * status graph with strict change/delta-spec validation. `artifactReady` and
 * `deltaSpecsValid` are distinct; the result does not claim backend validation
 * of artifact prose.
 */
export interface ValidationResult {
  changeName: string;
  artifactId: string;
  artifactReady: boolean;
  deltaSpecsValid: boolean;
  issues: ValidationIssue[];
}

/** Available spec-sync totals reported by archive (no fabricated file list). */
export interface SpecSyncTotals {
  added: number;
  modified: number;
  removed: number;
  renamed: number;
}

/** Spec synchronization outcome reported by archive. */
export interface SpecSync {
  updated: boolean;
  totals?: SpecSyncTotals;
}

/** `archive` operation payload: structured archive result. */
export interface ArchiveResult {
  changeName: string;
  archivedPath?: string;
  specSync: SpecSync;
  completed: boolean;
  warnings: string[];
}

/** The versioned Goulart lifecycle stages. */
export type LifecycleStage =
  | "planning"
  | "plan-review"
  | "planning-complete"
  | "implementation"
  | "code-review"
  | "verification"
  | "archive-ready"
  | "archived";

/** An unresolved lifecycle gate with optional evidence path. */
export interface UnresolvedGate {
  id: string;
  message: string;
  evidencePath?: string;
}

/**
 * `lifecycle` operation payload: the current stage, allowed next Goulart
 * actions, unresolved gates, and an evidence summary. Derived from artifact
 * state; it does not infer human acceptance.
 */
export interface LifecycleDecision {
  changeName: string;
  stage: LifecycleStage;
  allowedActions: string[];
  unresolvedGates: UnresolvedGate[];
  evidence: Record<string, unknown>;
}