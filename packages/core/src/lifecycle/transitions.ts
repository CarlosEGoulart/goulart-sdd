import type { LifecycleStage, UnresolvedGate } from "../contracts/payloads.js";
import {
  PLANNING_ARTIFACT_ORDER,
  type CodeReviewEvidence,
  type LifecycleEvidence,
  type PlanReviewEvidence,
  type PlanningArtifactId,
  type TaskCheckboxState,
  type VerifyEvidence,
} from "./evidence.js";

/**
 * The deterministic Goulart lifecycle transition contract (design.md
 * "Core ownership and lifecycle state model").
 *
 * `LIFECYCLE_STAGES` is the single definition of each stage's allowed next
 * Goulart actions and permitted mutating bridge operations. `LIFECYCLE_TRANSITIONS`
 * is the single ordered precedence over the structural evidence: the first
 * transition whose entry evidence holds determines the stage. Both are read by
 * `evaluateLifecycle` and by the `assertAllowed` gate check, so policy exists
 * in exactly one place.
 */

/**
 * The centralized vocabulary of mutating bridge operations evaluated by the
 * lifecycle gate check. `LIFECYCLE_STAGES` and `assertAllowed` both use this
 * single definition, so mutating action names exist in exactly one place.
 */
export const WORKFLOW_MUTATING_OPERATIONS = [
  "prepare",
  "create",
  "archive",
] as const;

/** A mutating bridge operation name from the centralized vocabulary. */
export type WorkflowMutatingOperation =
  (typeof WORKFLOW_MUTATING_OPERATIONS)[number];

/**
 * Operations that remain idempotent setup outside the change lifecycle: they
 * are permitted at every stage and never advance a stage (design.md:
 * "prepare remains an idempotent setup operation outside the change
 * lifecycle").
 */
export const IDEMPOTENT_SETUP_OPERATIONS: readonly WorkflowMutatingOperation[] =
  ["prepare"];

/** One stage entry of the single-source lifecycle stage definition. */
export interface LifecycleStageDefinition {
  readonly stage: LifecycleStage;
  /** Allowed next Goulart methodology actions reported in `allowedActions`. */
  readonly allowedActions: readonly string[];
  /** Mutating bridge operations the stage permits (gate-check input). */
  readonly mutatingBridgeOperations: readonly WorkflowMutatingOperation[];
}

/**
 * Single definition of the eight Goulart lifecycle stages and their allowed
 * actions, mirroring the design stage table row for row.
 */
export const LIFECYCLE_STAGES: Readonly<
  Record<LifecycleStage, LifecycleStageDefinition>
> = {
  planning: {
    stage: "planning",
    allowedActions: ["plan"],
    mutatingBridgeOperations: ["prepare", "create"],
  },
  "plan-review": {
    stage: "plan-review",
    allowedActions: ["review"],
    mutatingBridgeOperations: [],
  },
  "planning-complete": {
    stage: "planning-complete",
    allowedActions: ["apply"],
    mutatingBridgeOperations: [],
  },
  implementation: {
    stage: "implementation",
    allowedActions: ["apply"],
    mutatingBridgeOperations: [],
  },
  "code-review": {
    stage: "code-review",
    allowedActions: ["review"],
    mutatingBridgeOperations: [],
  },
  verification: {
    stage: "verification",
    allowedActions: ["verify"],
    mutatingBridgeOperations: [],
  },
  "archive-ready": {
    stage: "archive-ready",
    allowedActions: ["archive"],
    mutatingBridgeOperations: ["archive"],
  },
  archived: {
    stage: "archived",
    allowedActions: [],
    mutatingBridgeOperations: [],
  },
};

/** Stable unresolved-gate identifiers reported by the resolver. */
export const LIFECYCLE_GATE_IDS = {
  NO_CHANGE: "NO_CHANGE",
  PLAN_REVIEW_NOT_PERMISSIVE: "PLAN_REVIEW_NOT_PERMISSIVE",
  CODE_REVIEW_NOT_PERMISSIVE: "CODE_REVIEW_NOT_PERMISSIVE",
  VERIFY_NOT_PERMISSIVE: "VERIFY_NOT_PERMISSIVE",
  TASKS_PENDING: "TASKS_PENDING",
  TASKS_MISSING: "TASKS_MISSING",
  TASKS_STATE_INVALID: "TASKS_STATE_INVALID",
} as const;

/** Gate-id token per planning artifact, e.g. `testPlan` -> `TEST_PLAN`. */
const ARTIFACT_GATE_TOKEN: Record<PlanningArtifactId, string> = {
  proposal: "PROPOSAL",
  specs: "SPECS",
  design: "DESIGN",
  testPlan: "TEST_PLAN",
  tasks: "TASKS",
};

/** Planning artifacts whose incompleteness blocks the initial plan-review gate. */
const INITIAL_PLANNING_ARTIFACTS: readonly PlanningArtifactId[] = [
  "proposal",
  "specs",
  "design",
];

/** Planning artifacts evaluated after the plan-review gate permits progression. */
const POST_GATE_PLANNING_ARTIFACTS: readonly PlanningArtifactId[] = [
  "testPlan",
  "tasks",
];

function unresolvedGate(
  id: string,
  message: string,
  evidencePath?: string,
): UnresolvedGate {
  return evidencePath === undefined
    ? { id, message }
    : { id, message, evidencePath };
}

/** True when the recorded task checkbox counts are structurally valid. */
function isTaskStateValid(state: TaskCheckboxState): boolean {
  return (
    Number.isInteger(state.total) &&
    Number.isInteger(state.checked) &&
    state.total >= 0 &&
    state.checked >= 0 &&
    state.checked <= state.total
  );
}

/**
 * The plan-review gate permits progression only on an unambiguous recorded
 * combination: a recognized verdict with a human disposition that consumes
 * it, no unapplied required changes (never waivable, override or not), and
 * either a fresh review accepted by the human or complete override evidence
 * waiving the recorded blocking condition. Missing, contradictory, or
 * incomplete evidence never permits progression.
 */
export function planReviewGatePermits(
  evidence: PlanReviewEvidence | null,
): boolean {
  if (evidence === null) {
    return false;
  }
  if (evidence.verdict === null || evidence.humanStatus === null) {
    return false;
  }
  if (evidence.unappliedRequiredChanges > 0) {
    return false;
  }
  if (evidence.humanStatus === "REVISE") {
    return false;
  }
  if (evidence.humanStatus === "OVERRIDDEN") {
    // Complete override evidence waives the recorded blocking conditions
    // (stale re-review, REVISE, material APPROVE_WITH_CHANGES corrections).
    return evidence.overrideEvidenceComplete;
  }
  // ACCEPTED
  return (
    evidence.fresh &&
    (evidence.verdict === "APPROVE" || evidence.verdict === "APPROVE_WITH_CHANGES")
  );
}

/** Deterministic reason summary for a non-permissive plan-review gate. */
function planReviewGateReason(evidence: PlanReviewEvidence | null): string {
  if (evidence === null) {
    return "Plan-review evidence is missing; the planning gate does not permit progression.";
  }
  const reasons: string[] = [];
  if (evidence.verdict === null) {
    reasons.push("verdict missing or malformed");
  }
  if (evidence.humanStatus === null) {
    reasons.push("human disposition missing or pending");
  }
  if (evidence.unappliedRequiredChanges > 0) {
    reasons.push(
      `${String(evidence.unappliedRequiredChanges)} unapplied required changes remain`,
    );
  }
  if (evidence.humanStatus === "REVISE") {
    reasons.push("human disposition requires revision");
  }
  if (evidence.humanStatus === "OVERRIDDEN" && !evidence.overrideEvidenceComplete) {
    reasons.push("override evidence is incomplete");
  }
  if (evidence.humanStatus === "ACCEPTED" && !evidence.fresh) {
    reasons.push("review is stale");
  }
  if (evidence.humanStatus === "ACCEPTED" && evidence.verdict === "REVISE") {
    reasons.push("verdict requires revision");
  }
  return `Plan-review gate does not permit progression (${reasons.join("; ")}).`;
}

/**
 * Code review permits verification only on a recognized non-REVISE verdict
 * with every required change applied and no unresolved blocking conditions.
 * Missing or contradictory evidence never permits verification.
 */
export function codeReviewGatePermits(
  evidence: CodeReviewEvidence | null,
): boolean {
  if (evidence === null) {
    return false;
  }
  if (evidence.verdict === null || evidence.verdict === "REVISE") {
    return false;
  }
  if (evidence.unappliedRequiredChanges > 0) {
    return false;
  }
  if (evidence.pendingTriageCount > 0) {
    return false;
  }
  return evidence.unresolvedBlockingConditions === 0;
}

/** Deterministic reason summary for a non-permissive code-review gate. */
function codeReviewGateReason(evidence: CodeReviewEvidence | null): string {
  if (evidence === null) {
    return "Code-review evidence is missing; verification is not permitted.";
  }
  const reasons: string[] = [];
  if (evidence.verdict === null) {
    reasons.push("verdict missing or malformed");
  } else if (evidence.verdict === "REVISE") {
    reasons.push("verdict requires revision");
  }
  if (evidence.unappliedRequiredChanges > 0) {
    reasons.push(
      `${String(evidence.unappliedRequiredChanges)} unapplied required changes remain`,
    );
  }
  if (evidence.pendingTriageCount > 0) {
    reasons.push(
      `${String(evidence.pendingTriageCount)} findings remain without human triage`,
    );
  }
  if (evidence.unresolvedBlockingConditions > 0) {
    reasons.push(
      `${String(evidence.unresolvedBlockingConditions)} unresolved blocking conditions remain`,
    );
  }
  return `Code review does not permit verification (${reasons.join("; ")}).`;
}

/**
 * Archive is permitted only by a consistent fresh PASS: a recognized PASS
 * decision with no blocking findings and no recorded warnings. PASS_WITH_WARNINGS
 * does not silently mean PASS and FAIL never permits archive.
 */
export function verifyEvidencePermitsArchive(
  evidence: VerifyEvidence | null,
): boolean {
  if (evidence === null || evidence.decision !== "PASS") {
    return false;
  }
  if (evidence.blockingFindingCount > 0 || evidence.warningCount > 0) {
    return false;
  }
  return evidence.fresh;
}

/** Deterministic reason summary for a non-permissive verify gate. */
function verifyGateReason(evidence: VerifyEvidence | null): string {
  if (evidence === null) {
    return "Verify evidence is missing; archive is not permitted.";
  }
  const reasons: string[] = [];
  if (evidence.decision === null) {
    reasons.push("decision missing or malformed");
  } else if (evidence.decision === "FAIL") {
    reasons.push("decision FAIL blocks archive");
  } else if (evidence.decision === "PASS_WITH_WARNINGS") {
    reasons.push("decision PASS_WITH_WARNINGS does not yet permit archive");
  }
  if (evidence.decision === "PASS") {
    if (evidence.blockingFindingCount > 0) {
      reasons.push(
        `decision PASS is inconsistent with ${String(evidence.blockingFindingCount)} blocking findings`,
      );
    }
    if (evidence.warningCount > 0) {
      reasons.push(
        `decision PASS is inconsistent with ${String(evidence.warningCount)} recorded warnings`,
      );
    }
    if (!evidence.fresh) {
      reasons.push("verify result is not fresh");
    }
  }
  return `Verify does not permit archive (${reasons.join("; ")}).`;
}

/** Gates for every incomplete required planning artifact, in canonical order. */
function planningArtifactGates(evidence: LifecycleEvidence): UnresolvedGate[] {
  const gates: UnresolvedGate[] = [];
  for (const artifactId of PLANNING_ARTIFACT_ORDER) {
    if (evidence.planningArtifacts[artifactId] === "incomplete") {
      gates.push(
        unresolvedGate(
          `${ARTIFACT_GATE_TOKEN[artifactId]}_INCOMPLETE`,
          `Required planning artifact "${artifactId}" is incomplete.`,
          evidence.evidencePaths?.[artifactId],
        ),
      );
    }
  }
  return gates;
}

function anyArtifactIncomplete(
  evidence: LifecycleEvidence,
  artifactIds: readonly PlanningArtifactId[],
): boolean {
  return artifactIds.some(
    (artifactId) => evidence.planningArtifacts[artifactId] === "incomplete",
  );
}

/**
 * One ordered entry of the lifecycle transition precedence contract.
 *
 * `gatesWhen` returns the unresolved gates when the entry evidence holds, or
 * null when the transition does not apply. Array order is the deterministic
 * precedence: the first transition with non-null gates determines the stage.
 */
export interface LifecycleTransition {
  readonly stage: LifecycleStage;
  gatesWhen(evidence: LifecycleEvidence): UnresolvedGate[] | null;
}

/**
 * The deterministic lifecycle precedence over structural evidence, ordered
 * exactly as the design stage table requires:
 *
 * 1. no change exists;
 * 2. the engine returned a successful archive result (terminal);
 * 3. initial planning artifacts (proposal/specs/design) incomplete;
 * 4. the plan-review gate does not permit progression;
 * 5. post-gate planning artifacts (test-plan/tasks) incomplete;
 * 6. recorded task state invalid or empty (defensive, never inferred);
 * 7. no task checked; 8. some tasks checked and some pending;
 * 9. code review does not permit verification;
 * 10. verify has not produced a consistent fresh PASS;
 * 11. otherwise archive-ready (unconditional catch-all).
 */
export const LIFECYCLE_TRANSITIONS: readonly LifecycleTransition[] = [
  {
    stage: "planning",
    gatesWhen: (evidence) =>
      evidence.changeExists
        ? null
        : [
            unresolvedGate(
              LIFECYCLE_GATE_IDS.NO_CHANGE,
              "No change exists in the resolved scope.",
            ),
          ],
  },
  {
    stage: "archived",
    gatesWhen: (evidence) =>
      evidence.archive !== null && evidence.archive.completed ? [] : null,
  },
  {
    stage: "planning",
    gatesWhen: (evidence) =>
      anyArtifactIncomplete(evidence, INITIAL_PLANNING_ARTIFACTS)
        ? planningArtifactGates(evidence)
        : null,
  },
  {
    stage: "plan-review",
    gatesWhen: (evidence) =>
      planReviewGatePermits(evidence.planReview)
        ? null
        : [
            unresolvedGate(
              LIFECYCLE_GATE_IDS.PLAN_REVIEW_NOT_PERMISSIVE,
              planReviewGateReason(evidence.planReview),
              evidence.evidencePaths?.planReview,
            ),
          ],
  },
  {
    stage: "planning",
    gatesWhen: (evidence) =>
      anyArtifactIncomplete(evidence, POST_GATE_PLANNING_ARTIFACTS)
        ? planningArtifactGates(evidence)
        : null,
  },
  {
    // Defensive: a change whose tasks artifact defines no tasks, or whose
    // recorded checkbox counts are structurally invalid, never advances.
    stage: "planning",
    gatesWhen: (evidence) => {
      const { total, checked } = evidence.taskState;
      if (total > 0 && isTaskStateValid(evidence.taskState)) {
        return null;
      }
      const gate =
        total === 0
          ? unresolvedGate(
              LIFECYCLE_GATE_IDS.TASKS_MISSING,
              "The tasks artifact defines no implementation tasks.",
              evidence.evidencePaths?.tasks,
            )
          : unresolvedGate(
              LIFECYCLE_GATE_IDS.TASKS_STATE_INVALID,
              `Task checkbox state is invalid: ${String(checked)} checked of ${String(total)} total.`,
              evidence.evidencePaths?.tasks,
            );
      return [gate];
    },
  },
  {
    stage: "planning-complete",
    gatesWhen: (evidence) =>
      evidence.taskState.checked === 0 ? [] : null,
  },
  {
    stage: "implementation",
    gatesWhen: (evidence) => {
      const { total, checked } = evidence.taskState;
      if (checked >= total) {
        return null;
      }
      const pending = total - checked;
      const message =
        pending === 1
          ? "1 implementation task remains pending."
          : `${String(pending)} implementation tasks remain pending.`;
      return [
        unresolvedGate(
          LIFECYCLE_GATE_IDS.TASKS_PENDING,
          message,
          evidence.evidencePaths?.tasks,
        ),
      ];
    },
  },
  {
    stage: "code-review",
    gatesWhen: (evidence) =>
      codeReviewGatePermits(evidence.codeReview)
        ? null
        : [
            unresolvedGate(
              LIFECYCLE_GATE_IDS.CODE_REVIEW_NOT_PERMISSIVE,
              codeReviewGateReason(evidence.codeReview),
              evidence.evidencePaths?.codeReview,
            ),
          ],
  },
  {
    stage: "verification",
    gatesWhen: (evidence) =>
      verifyEvidencePermitsArchive(evidence.verify)
        ? null
        : [
            unresolvedGate(
              LIFECYCLE_GATE_IDS.VERIFY_NOT_PERMISSIVE,
              verifyGateReason(evidence.verify),
              evidence.evidencePaths?.verify,
            ),
          ],
  },
  {
    // Unconditional catch-all: fresh consistent PASS with archive incomplete.
    stage: "archive-ready",
    gatesWhen: () => [],
  },
];
