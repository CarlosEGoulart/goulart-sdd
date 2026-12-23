/**
 * Contract version 1 workflow envelope and constructors.
 *
 * Every `goulart workflow` operation emits this versioned JSON envelope. The
 * shape is exactly the one required by `design.md` "Every operation uses this
 * envelope" and is locked by the golden JSON fixtures in
 * `packages/core/test/fixtures/contracts/envelopes/`.
 *
 * Successful operations return `ok: true` with a typed `data` value. Failures
 * return `ok: false` with a structured `error` (stable code + actionable
 * message) and no `data`.
 */

/** The frozen contract version emitted by every workflow envelope. */
export const WORKFLOW_CONTRACT_VERSION = 1;

/** A structured workflow operation error. */
export interface WorkflowOperationError {
  code: string;
  message: string;
  details?: unknown;
}

/** The versioned envelope shared by every workflow operation. */
export interface WorkflowEnvelope<T> {
  contractVersion: 1;
  operation: string;
  ok: boolean;
  data?: T;
  error?: WorkflowOperationError;
}

/**
 * Builds a successful versioned envelope for `operation` carrying `data`.
 * The result has `ok: true`, the frozen `contractVersion`, and no `error`.
 */
export function successEnvelope<T>(
  operation: string,
  data: T,
): WorkflowEnvelope<T> {
  return {
    contractVersion: WORKFLOW_CONTRACT_VERSION,
    operation,
    ok: true,
    data,
  };
}

/**
 * Builds a failed versioned envelope for `operation` carrying a structured
 * `error`. The result has `ok: false`, the frozen `contractVersion`, and no
 * `data`.
 */
export function errorEnvelope(
  operation: string,
  error: WorkflowOperationError,
): WorkflowEnvelope<never> {
  return {
    contractVersion: WORKFLOW_CONTRACT_VERSION,
    operation,
    ok: false,
    error,
  };
}