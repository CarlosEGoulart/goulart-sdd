import { corePackageBoundary } from "@goulart-sdd/core";

/**
 * The single public composition surface of the OpenSpec engine package.
 *
 * OpenSpec-specific paths, formats, and backend process execution live only
 * inside this package (openspec-engine spec "OpenSpec-specific paths are
 * isolated"; Task 5.8, TP-087/TP-088, enforced by
 * `packages/openspec-engine/test/isolation.test.ts`). Core, CLI, and adapter
 * code composes through the backend-neutral `WorkflowEngine` contract owned
 * by core and reaches this package only through this entry point:
 *
 * - the engine contract composition: {@link OpenSpecEngine} implements
 *   core's `WorkflowEngine`, and `resolveWorkflowEngine` is the
 *   configuration-driven engine-selection seam;
 * - the engine-owned backend integration: pinned dependency resolution,
 *   deterministic backend process execution, command building, output
 *   normalization, archive preflight, and backend preparation are re-exported
 *   here so the package exposes one intentional surface instead of deep
 *   module paths.
 */
export const openspecEnginePackageBoundary = {
  core: corePackageBoundary,
  package: "@goulart-sdd/openspec-engine",
} as const;

// ---------------------------------------------------------------------------
// Engine contract composition (implements core's `WorkflowEngine`).
// ---------------------------------------------------------------------------
export {
  OpenSpecEngine,
  resolveWorkflowEngine,
  UnsupportedWorkflowEngineError,
  UNSUPPORTED_WORKFLOW_ENGINE_ERROR_CODE,
  type OpenSpecEngineOptions,
} from "./engine.js";

// ---------------------------------------------------------------------------
// Pinned backend dependency resolution (Task 5.1).
// ---------------------------------------------------------------------------
export {
  BACKEND_BINARY_NAME,
  BACKEND_PACKAGE_NAME,
  BACKEND_REQUIRED_VERSION,
  BackendDependencyError,
  resolveBackendDependency,
  type BackendDependencyErrorCode,
  type BackendDependencyErrorDetails,
  type BackendDependencyPorts,
  type BackendPackageManifest,
  type ResolveBackendDependencyOptions,
  type ResolvedBackendDependency,
} from "./backend/dependency.js";

// ---------------------------------------------------------------------------
// Deterministic backend process execution (Task 5.2): the only sanctioned
// backend process surface in the workspace.
// ---------------------------------------------------------------------------
export {
  BACKEND_TRANSPORT_ERROR_CODE,
  BackendTransportError,
  runBackend,
  runBackendJson,
  type BackendChildProcess,
  type BackendJsonRunResult,
  type BackendOutputChunkSource,
  type BackendRunPorts,
  type BackendRunResult,
  type BackendSpawnOptions,
  type BackendTransportErrorDetails,
  type BackendTransportErrorReason,
  type RunBackendOptions,
} from "./backend/runner.js";

// ---------------------------------------------------------------------------
// Backend command construction (the single argument-array source for every
// delegated OpenSpec command).
// ---------------------------------------------------------------------------
export {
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

// ---------------------------------------------------------------------------
// Backend output normalization into the core contract-version-1 payloads.
// ---------------------------------------------------------------------------
export {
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
  type ContextRootNormalization,
  type NormalizedBackendProjectConfig,
  type SchemaValidationReport,
} from "./backend/normalizers.js";

// ---------------------------------------------------------------------------
// Archive preflight (read-only gate before the single archive operation).
// ---------------------------------------------------------------------------
export {
  ARCHIVE_PREFLIGHT_BLOCKED_ERROR_CODE,
  ArchivePreflightBlockedError,
  evaluateArchiveTaskPreflight,
  evaluateArchiveValidationPreflight,
  type ArchivePreflightBlockReason,
  type ArchivePreflightBlockedErrorDetails,
  type ArchiveStrictValidationReport,
} from "./backend/preflight.js";

// ---------------------------------------------------------------------------
// Direct, non-destructive backend preparation.
// ---------------------------------------------------------------------------
export {
  BACKEND_CONFIG_MANAGED_PATH,
  BACKEND_PREPARATION_CONFLICT_ERROR_CODE,
  REQUIRED_BACKEND_DIRECTORIES,
  BackendPreparationConflictError,
  canonicalGoulartSchemaAssets,
  reconcileBackendAssets,
  type BackendPreparationConflictErrorDetails,
  type CanonicalGoulartSchemaAssets,
  type ReconcileBackendAssetsRequest,
  type ReconcileBackendAssetsResult,
} from "./backend/preparation.js";

// ---------------------------------------------------------------------------
// Backend operation errors (structured delegation failures).
// ---------------------------------------------------------------------------
export {
  BACKEND_OPERATION_ERROR_CODE,
  BackendOperationError,
  type BackendOperationErrorDetails,
  type BackendOperationErrorReason,
} from "./backend/errors.js";
