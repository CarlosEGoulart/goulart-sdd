import { describe, expect, it } from "vitest";
import {
  evaluateLifecycle,
  type CodeReviewEvidence,
  type LifecycleEvidence,
  type PlanningArtifactCompleteness,
  type PlanningArtifactId,
  type PlanReviewEvidence,
  type VerifyEvidence,
} from "@goulart-sdd/core";

/**
 * Lifecycle stage-table coverage for Task 3.1 (primary TP-137, related
 * TP-138 through TP-144) over `specs/workflow-engine/spec.md` requirement
 * "Lifecycle stages and transitions are explicit".
 *
 * The resolver consumes structural evidence already represented by core
 * types; concrete Markdown extraction arrives with Task 3.3 and revision
 * freshness with Task 3.4. Evaluation is read-only and returns a
 * contract-version-1 `LifecycleDecision` with coherent allowed actions and
 * unresolved gates.
 */

const CHANGE_NAME = "v0-2-cli-installer";

function allPlanningArtifactsComplete(): Record<
  PlanningArtifactId,
  PlanningArtifactCompleteness
> {
  return {
    proposal: "complete",
    specs: "complete",
    design: "complete",
    testPlan: "complete",
    tasks: "complete",
  };
}

/** A plan-review gate that permits progression: fresh APPROVE accepted by the human. */
function permissivePlanReview(): PlanReviewEvidence {
  return {
    verdict: "APPROVE",
    humanStatus: "ACCEPTED",
    unappliedRequiredChanges: 0,
    overrideEvidenceComplete: false,
    fresh: true,
  };
}

/** A code review that permits verification: no blockers, nothing unapplied. */
function permissiveCodeReview(): CodeReviewEvidence {
  return {
    verdict: "APPROVE",
    unappliedRequiredChanges: 0,
    unresolvedBlockingConditions: 0,
  };
}

/** A consistent fresh PASS verify result. */
function freshPassingVerify(): VerifyEvidence {
  return {
    decision: "PASS",
    blockingFindingCount: 0,
    warningCount: 0,
    fresh: true,
  };
}

/**
 * A fully progressed baseline whose overrides move one structural fact at a
 * time, keeping each stage assertion focused on the tested transition.
 */
function lifecycleEvidence(overrides: Partial<LifecycleEvidence> = {}): LifecycleEvidence {
  return {
    changeName: CHANGE_NAME,
    changeExists: true,
    planningArtifacts: allPlanningArtifactsComplete(),
    planReview: permissivePlanReview(),
    taskState: { total: 52, checked: 0 },
    codeReview: permissiveCodeReview(),
    verify: freshPassingVerify(),
    archive: null,
    ...overrides,
  };
}

describe("lifecycle stage table", () => {
  it("reportsPlanningStage", () => {
    // No change exists in the resolved scope.
    const noChange = evaluateLifecycle(lifecycleEvidence({ changeExists: false }));
    expect(noChange.stage).toBe("planning");
    expect(noChange.allowedActions).toEqual(["plan"]);
    expect(noChange.changeName).toBe(CHANGE_NAME);
    expect(noChange.unresolvedGates.map((gate) => gate.id)).toContain("NO_CHANGE");

    // Required initial planning artifacts are incomplete.
    const initialIncomplete = evaluateLifecycle(
      lifecycleEvidence({
        planningArtifacts: {
          ...allPlanningArtifactsComplete(),
          design: "incomplete",
        },
      }),
    );
    expect(initialIncomplete.stage).toBe("planning");
    expect(initialIncomplete.allowedActions).toEqual(["plan"]);
    expect(initialIncomplete.unresolvedGates.map((gate) => gate.id)).toContain(
      "DESIGN_INCOMPLETE",
    );

    // The plan-review gate permits progression, but test-plan is incomplete.
    const testPlanIncomplete = evaluateLifecycle(
      lifecycleEvidence({
        planningArtifacts: {
          ...allPlanningArtifactsComplete(),
          testPlan: "incomplete",
        },
      }),
    );
    expect(testPlanIncomplete.stage).toBe("planning");
    expect(testPlanIncomplete.unresolvedGates.map((gate) => gate.id)).toContain(
      "TEST_PLAN_INCOMPLETE",
    );
  });

  it("reportsPlanReviewStage", () => {
    // Initial planning artifacts are complete, but the plan-review gate does
    // not permit progression: a REVISE verdict with no human disposition.
    const decision = evaluateLifecycle(
      lifecycleEvidence({
        planReview: {
          verdict: "REVISE",
          humanStatus: null,
          unappliedRequiredChanges: 0,
          overrideEvidenceComplete: false,
          fresh: false,
        },
      }),
    );
    expect(decision.stage).toBe("plan-review");
    // The plan-review action is the only allowed next Goulart action.
    expect(decision.allowedActions).toEqual(["review"]);
    expect(decision.unresolvedGates).toHaveLength(1);
    expect(decision.unresolvedGates[0]?.id).toBe("PLAN_REVIEW_NOT_PERMISSIVE");

    // Missing plan-review evidence is never inferred as acceptance.
    const missing = evaluateLifecycle(lifecycleEvidence({ planReview: null }));
    expect(missing.stage).toBe("plan-review");
    expect(missing.allowedActions).toEqual(["review"]);
    expect(missing.unresolvedGates.map((gate) => gate.id)).toContain(
      "PLAN_REVIEW_NOT_PERMISSIVE",
    );
  });

  it("reportsPlanningCompleteStage", () => {
    // The review and human gate permit progression, test-plan and tasks are
    // complete, and no task is checked.
    const decision = evaluateLifecycle(
      lifecycleEvidence({ taskState: { total: 52, checked: 0 } }),
    );
    expect(decision.stage).toBe("planning-complete");
    expect(decision.allowedActions).toEqual(["apply"]);
    expect(decision.unresolvedGates).toEqual([]);
  });

  it("reportsImplementationStage", () => {
    // At least one task is checked and at least one remains pending.
    const decision = evaluateLifecycle(
      lifecycleEvidence({
        taskState: { total: 52, checked: 3 },
        evidencePaths: {
          tasks: "openspec/changes/v0-2-cli-installer/tasks.md",
        },
      }),
    );
    expect(decision.stage).toBe("implementation");
    expect(decision.allowedActions).toEqual(["apply"]);
    expect(decision.unresolvedGates).toHaveLength(1);
    const [gate] = decision.unresolvedGates;
    expect(gate?.id).toBe("TASKS_PENDING");
    expect(gate?.message).toBe("49 implementation tasks remain pending.");
    expect(gate?.evidencePath).toBe(
      "openspec/changes/v0-2-cli-installer/tasks.md",
    );
    expect(decision.evidence).toMatchObject({ completedTasks: 3, totalTasks: 52 });
  });

  it("reportsCodeReviewStage", () => {
    // Every task is checked, but code review does not permit verification.
    const decision = evaluateLifecycle(
      lifecycleEvidence({
        taskState: { total: 52, checked: 52 },
        codeReview: {
          verdict: "REVISE",
          unappliedRequiredChanges: 0,
          unresolvedBlockingConditions: 1,
        },
      }),
    );
    expect(decision.stage).toBe("code-review");
    expect(decision.allowedActions).toEqual(["review"]);
    // The code-review stage does not permit verify.
    expect(decision.allowedActions).not.toContain("verify");
    expect(decision.unresolvedGates.map((gate) => gate.id)).toContain(
      "CODE_REVIEW_NOT_PERMISSIVE",
    );
  });

  it("reportsVerificationStage", () => {
    const allTasksChecked = { total: 52, checked: 52 };

    // Code review permits verification, but no verify evidence exists.
    const missing = evaluateLifecycle(
      lifecycleEvidence({ taskState: allTasksChecked, verify: null }),
    );
    expect(missing.stage).toBe("verification");
    expect(missing.allowedActions).toEqual(["verify"]);
    expect(missing.unresolvedGates.map((gate) => gate.id)).toContain(
      "VERIFY_NOT_PERMISSIVE",
    );

    // A stale PASS does not permit archive.
    const stale = evaluateLifecycle(
      lifecycleEvidence({
        taskState: allTasksChecked,
        verify: {
          decision: "PASS",
          blockingFindingCount: 0,
          warningCount: 0,
          fresh: false,
        },
      }),
    );
    expect(stale.stage).toBe("verification");
    expect(stale.allowedActions).toEqual(["verify"]);

    // A non-PASS decision does not permit archive.
    const failed = evaluateLifecycle(
      lifecycleEvidence({
        taskState: allTasksChecked,
        verify: {
          decision: "FAIL",
          blockingFindingCount: 2,
          warningCount: 0,
          fresh: true,
        },
      }),
    );
    expect(failed.stage).toBe("verification");
    expect(failed.allowedActions).toEqual(["verify"]);
  });

  it("reportsArchiveReadyStage", () => {
    const allTasksChecked = { total: 52, checked: 52 };

    // Verify records a consistent fresh PASS and archive has not completed.
    const decision = evaluateLifecycle(
      lifecycleEvidence({ taskState: allTasksChecked }),
    );
    expect(decision.stage).toBe("archive-ready");
    expect(decision.allowedActions).toEqual(["archive"]);
    expect(decision.unresolvedGates).toEqual([]);
    expect(decision.evidence).toMatchObject({
      verifyDecision: "PASS",
      verifyFresh: true,
    });

    // An executed but incomplete archive result does not advance the stage.
    const attempted = evaluateLifecycle(
      lifecycleEvidence({
        taskState: allTasksChecked,
        archive: {
          changeName: CHANGE_NAME,
          specSync: { updated: true },
          completed: false,
          warnings: [],
        },
      }),
    );
    expect(attempted.stage).toBe("archive-ready");
    expect(attempted.allowedActions).toEqual(["archive"]);
  });

  it("reportsArchivedStage", () => {
    // The engine returned a successful archive result.
    const decision = evaluateLifecycle(
      lifecycleEvidence({
        taskState: { total: 52, checked: 52 },
        archive: {
          changeName: CHANGE_NAME,
          archivedPath: "openspec/changes/archive/2026-12-17-v0-2-cli-installer",
          specSync: {
            updated: true,
            totals: { added: 11, modified: 0, removed: 0, renamed: 0 },
          },
          completed: true,
          warnings: [],
        },
      }),
    );
    expect(decision.stage).toBe("archived");
    expect(decision.allowedActions).toEqual([]);
    expect(decision.unresolvedGates).toEqual([]);
    expect(decision.evidence).toMatchObject({ archived: true });
  });
});
