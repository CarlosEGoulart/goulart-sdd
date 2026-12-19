import type { LifecycleDecision } from "../contracts/payloads.js";
import type { LifecycleEvidence } from "./evidence.js";
import { LIFECYCLE_STAGES, LIFECYCLE_TRANSITIONS } from "./transitions.js";

/**
 * Read-only lifecycle resolver.
 *
 * Evaluates the structural evidence for one change against the deterministic
 * transition contract and produces the contract-version-1 `LifecycleDecision`:
 * the current stage, allowed next Goulart actions, unresolved gates, and an
 * evidence summary. The resolver never mutates artifacts, never reads the
 * filesystem, and never infers acceptance from missing or malformed evidence.
 */
export function evaluateLifecycle(evidence: LifecycleEvidence): LifecycleDecision {
  for (const transition of LIFECYCLE_TRANSITIONS) {
    const gates = transition.gatesWhen(evidence);
    if (gates === null) {
      continue;
    }
    const definition = LIFECYCLE_STAGES[transition.stage];
    return {
      changeName: evidence.changeName,
      stage: transition.stage,
      allowedActions: [...definition.allowedActions],
      unresolvedGates: [...gates],
      evidence: summarizeEvidence(evidence),
    };
  }

  // LIFECYCLE_TRANSITIONS ends with an unconditional archive-ready rule, so
  // the loop always returns. This invariant guard keeps the return total.
  throw new Error(
    "Lifecycle evaluation matched no transition; the transition table is incomplete.",
  );
}

/**
 * Deterministic evidence summary embedded in the decision. The summary copies
 * structural facts only; it never aliases mutable input state.
 */
function summarizeEvidence(
  evidence: LifecycleEvidence,
): Record<string, unknown> {
  return {
    changeExists: evidence.changeExists,
    planningArtifacts: { ...evidence.planningArtifacts },
    completedTasks: evidence.taskState.checked,
    totalTasks: evidence.taskState.total,
    planReviewVerdict: evidence.planReview?.verdict ?? null,
    codeReviewVerdict: evidence.codeReview?.verdict ?? null,
    verifyDecision: evidence.verify?.decision ?? null,
    verifyFresh: evidence.verify?.fresh ?? false,
    archived: evidence.archive !== null && evidence.archive.completed,
  };
}
