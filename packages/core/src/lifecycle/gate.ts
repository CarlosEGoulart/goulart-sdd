import type {
  LifecycleDecision,
  LifecycleStage,
} from "../contracts/payloads.js";
import {
  IDEMPOTENT_SETUP_OPERATIONS,
  LIFECYCLE_STAGES,
  type WorkflowMutatingOperation,
} from "./transitions.js";

/**
 * The deterministic lifecycle gate check (design.md "Core ownership and
 * lifecycle state model"): the single precondition evaluated before a
 * mutating workflow operation.
 *
 * The action vocabulary and the permission table are the single centralized
 * definitions in `./transitions.js`, so policy exists in exactly one place.
 * The check is pure: it never mutates artifacts, never touches the backend,
 * and never infers permission from missing evidence.
 */

/** Stable error code for an operation rejected by the lifecycle gate. */
export const GATE_BLOCKED_ERROR_CODE = "GATE_BLOCKED";

/** Structured details attached to a GATE_BLOCKED rejection. */
export interface GateBlockedDetails {
  /** The rejected mutating operation. */
  readonly action: WorkflowMutatingOperation;
  /** The current lifecycle stage that rejected the operation. */
  readonly stage: LifecycleStage;
  /** Ids of the unresolved gates reported by the decision, in order. */
  readonly unresolvedGateIds: readonly string[];
}

/** The error thrown when a mutating operation fails the lifecycle gate. */
export class WorkflowGateError extends Error {
  /** Stable machine-readable error code. */
  readonly code = GATE_BLOCKED_ERROR_CODE;

  /** Actionable context identifying the rejection. */
  readonly details: GateBlockedDetails;

  constructor(message: string, details: GateBlockedDetails) {
    super(message);
    this.name = "WorkflowGateError";
    this.details = details;
  }
}

/**
 * Pure membership check: true when the stage definition for `decision.stage`
 * permits `action`, or when `action` is an idempotent setup operation that
 * remains available outside the stage change.
 */
export function isOperationAllowed(
  action: WorkflowMutatingOperation,
  decision: LifecycleDecision,
): boolean {
  if (IDEMPOTENT_SETUP_OPERATIONS.includes(action)) {
    return true;
  }
  return LIFECYCLE_STAGES[decision.stage].mutatingBridgeOperations.includes(
    action,
  );
}

/**
 * The single gate check used before a mutating workflow operation.
 *
 * `create` is permitted only in `planning` and `archive` only in
 * `archive-ready`, following the single stage table; `prepare` remains an
 * idempotent setup operation permitted at every stage.
 *
 * @throws {WorkflowGateError} with the stable `GATE_BLOCKED` code and the
 * rejected action, current stage, and unresolved gate ids when the operation
 * is not permitted. Rejection performs no mutation.
 */
export function assertAllowed(
  action: WorkflowMutatingOperation,
  decision: LifecycleDecision,
): void {
  if (isOperationAllowed(action, decision)) {
    return;
  }
  const unresolvedGateIds = decision.unresolvedGates.map((gate) => gate.id);
  const reportedGates =
    unresolvedGateIds.length > 0
      ? unresolvedGateIds.join(", ")
      : "none recorded";
  throw new WorkflowGateError(
    `Mutating operation "${action}" is blocked by the lifecycle gate at stage "${decision.stage}". Unresolved gates: ${reportedGates}.`,
    { action, stage: decision.stage, unresolvedGateIds },
  );
}