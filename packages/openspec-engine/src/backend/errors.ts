import type { WorkflowEngineMethod } from "@goulart-sdd/core";
import type { BackendStatusDiagnostic } from "./normalizers.js";

/**
 * Structured backend operation failures (Task 5.3).
 *
 * A delegated backend command can fail without invalidating the scope:
 * unparseable output, a non-zero exit without a structured diagnostic
 * payload, or a payload that cannot be normalized into the core contract.
 * Those failures are reported here with the full invocation context and any
 * structured backend diagnostics preserved. Scope/root/store resolution
 * failures instead surface as the core `WorkflowScopeError` (NO_SCOPE).
 */

/** Stable code for delegated backend command failures. */
export const BACKEND_OPERATION_ERROR_CODE = "BACKEND_OPERATION_FAILED";

/** Machine-readable branches of a delegated backend command failure. */
export type BackendOperationErrorReason =
  /** stdout could not be parsed as JSON. */
  | "invalid-json"
  /** The backend exited non-zero (optionally with diagnostics). */
  | "backend-failure"
  /** The backend exited zero but the payload has no usable result. */
  | "unexpected-payload";

/** Actionable structured details for a delegated backend command failure. */
export interface BackendOperationErrorDetails {
  /** The `WorkflowEngine` method whose delegated command failed. */
  readonly operation: WorkflowEngineMethod;
  /** Full child argument array: [resolved backend binary, ...command args]. */
  readonly args: readonly string[];
  /** Working directory used for the child process: the resolved scope root. */
  readonly cwd: string;
  readonly exitCode: number | null;
  readonly reason: BackendOperationErrorReason;
  /** Structured backend status diagnostics preserved from the payload. */
  readonly diagnostics?: readonly BackendStatusDiagnostic[];
  readonly jsonParseError?: string;
  readonly stderr?: string;
}

/** Structured, actionable delegated backend command failure. */
export class BackendOperationError extends Error {
  /** Stable machine-readable error code. */
  readonly code = BACKEND_OPERATION_ERROR_CODE;

  /** Actionable context identifying the invocation and failure branch. */
  readonly details: BackendOperationErrorDetails;

  constructor(message: string, details: BackendOperationErrorDetails) {
    super(message);
    this.name = "BackendOperationError";
    this.code = BACKEND_OPERATION_ERROR_CODE;
    this.details = details;
  }
}