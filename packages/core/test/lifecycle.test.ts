import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertAllowed,
  evaluateLifecycle,
  evaluateRevisionFreshness,
  extractCodeReviewEvidence,
  extractPlanReviewEvidence,
  extractVerifyEvidence,
  WorkflowGateError,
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
    findingCount: 0,
    pendingTriageCount: 0,
    unresolvedBlockingConditions: 0,
    overrideEvidenceComplete: false,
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
          findingCount: 1,
          pendingTriageCount: 0,
          unresolvedBlockingConditions: 1,
          overrideEvidenceComplete: false,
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

describe("mutating operation gate checks", () => {
  /**
   * Task 3.2 coverage (primary TP-145, related TP-146 and TP-147) over
   * `specs/workflow-engine/spec.md` requirement "Mutating operations enforce
   * lifecycle gates". The gate check is the single deterministic core
   * precondition used before a mutating operation: `create` only in
   * `planning`, `archive` only in `archive-ready`, and `prepare` as an
   * idempotent setup operation outside the stage change. Rejection returns a
   * stable GATE_BLOCKED error and performs no mutation.
   */

  /** Captures the GATE_BLOCKED error thrown by a rejected gate check. */
  function captureGateError(run: () => void): WorkflowGateError {
    try {
      run();
    } catch (error) {
      expect(error).toBeInstanceOf(WorkflowGateError);
      return error as WorkflowGateError;
    }
    throw new Error("Expected the lifecycle gate check to reject the operation.");
  }

  it("rejectsPrematureCreate", () => {
    // create is permitted only in the planning stage.
    const implementation = evaluateLifecycle(
      lifecycleEvidence({ taskState: { total: 52, checked: 3 } }),
    );
    expect(implementation.stage).toBe("implementation");

    const decisionSnapshot = JSON.stringify(implementation);
    const error = captureGateError(() => assertAllowed("create", implementation));
    expect(error.code).toBe("GATE_BLOCKED");
    expect(error.details).toMatchObject({
      action: "create",
      stage: "implementation",
      unresolvedGateIds: ["TASKS_PENDING"],
    });
    // Rejection mutates nothing: the decision stays byte-identical, and no
    // change is created because the gate rejects before any operation runs.
    expect(JSON.stringify(implementation)).toBe(decisionSnapshot);

    // create is permitted in planning, even while the change has no scope yet.
    const planning = evaluateLifecycle(
      lifecycleEvidence({ changeExists: false }),
    );
    expect(planning.stage).toBe("planning");
    expect(() => assertAllowed("create", planning)).not.toThrow();

    // prepare remains an idempotent setup operation permitted outside the
    // stage change, including stages where create is blocked.
    expect(() => assertAllowed("prepare", implementation)).not.toThrow();
  });

  it("rejectsPrematureArchive", () => {
    // archive is permitted only in archive-ready, which requires a consistent
    // fresh PASS verification result.
    const verification = evaluateLifecycle(
      lifecycleEvidence({ taskState: { total: 52, checked: 52 }, verify: null }),
    );
    expect(verification.stage).toBe("verification");

    const decisionSnapshot = JSON.stringify(verification);
    const error = captureGateError(() => assertAllowed("archive", verification));
    expect(error.code).toBe("GATE_BLOCKED");
    expect(error.details).toMatchObject({
      action: "archive",
      stage: "verification",
      unresolvedGateIds: ["VERIFY_NOT_PERMISSIVE"],
    });
    // The rejection performs no backend archive mutation: the decision and
    // its evidence stay byte-identical.
    expect(JSON.stringify(verification)).toBe(decisionSnapshot);

    // archive is permitted once verify records a consistent fresh PASS.
    const archiveReady = evaluateLifecycle(
      lifecycleEvidence({ taskState: { total: 52, checked: 52 } }),
    );
    expect(archiveReady.stage).toBe("archive-ready");
    expect(() => assertAllowed("archive", archiveReady)).not.toThrow();

    // A stale PASS does not reach archive-ready, so archive stays blocked.
    const stale = evaluateLifecycle(
      lifecycleEvidence({
        taskState: { total: 52, checked: 52 },
        verify: {
          decision: "PASS",
          blockingFindingCount: 0,
          warningCount: 0,
          fresh: false,
        },
      }),
    );
    expect(stale.stage).toBe("verification");
    expect(() => assertAllowed("archive", stale)).toThrow(WorkflowGateError);
  });

  it("reportsUnresolvedGates", () => {
    // The rejection data identifies the current stage and the unresolved gate
    // ids reported by the decision, in deterministic order.
    const planReviewStage = evaluateLifecycle(
      lifecycleEvidence({ planReview: null }),
    );
    expect(planReviewStage.stage).toBe("plan-review");

    const error = captureGateError(() => assertAllowed("create", planReviewStage));
    expect(error.code).toBe("GATE_BLOCKED");
    expect(error.details).toMatchObject({
      action: "create",
      stage: "plan-review",
      unresolvedGateIds: planReviewStage.unresolvedGates.map((gate) => gate.id),
    });
    expect(error.details).toMatchObject({
      unresolvedGateIds: ["PLAN_REVIEW_NOT_PERMISSIVE"],
    });

    // The verification stage reports its own unresolved gate for a blocked
    // archive request.
    const verification = evaluateLifecycle(
      lifecycleEvidence({ taskState: { total: 52, checked: 52 }, verify: null }),
    );
    const archiveError = captureGateError(() =>
      assertAllowed("archive", verification),
    );
    expect(archiveError.details).toMatchObject({
      stage: "verification",
      unresolvedGateIds: ["VERIFY_NOT_PERMISSIVE"],
    });
  });
});

describe("canonical lifecycle evidence extraction", () => {
  const validPlanReview = `# Plan Review

## Verdict

**APPROVE**

---

## Required Changes

None.

---

## Human Decision

**STATUS:** OVERRIDDEN

**Human Reason:** Explicit human waiver.

---

## Re-review / Override Evidence

**Affected Inputs (if applicable):**

| Input Path | Change Description |
|---|---|
| \`proposal.md\` | Material scope change. |

**Re-review Waived:** Yes

**Waiver Reason:** Waive the independent re-review condition for the corrected plan.

**Review Freshness:** STALE
`;

  const validCodeReview = `# Code Review

## Verdict

**APPROVE_WITH_CHANGES**

---

## Required Changes

### Change: RC-001

**Requested Implementation Change:** Improve the error message.

**Applied:** Yes

**Materiality:** NON_MATERIAL

---

### Finding: F-001

**Severity:** Suggestion
**Category:** quality

**Description:** Wording can be clearer.

**Requires Implementation Change:** No

**Blocking Condition:** No

---

### Triage: F-001

**Disposition:** ACCEPT

**Justification:** Non-blocking wording improvement accepted.
`;

  const validVerify = `# Verify

## Decision

**DECISION:** PASS

### Decision Metadata

**Reviewed Revision:** abc123
**Decision Summary:** All checks passed.
**Blocking Finding Count:** 0
**Warning Count:** 0

### Code Review Staleness

**Freshness Result:** FRESH
`;

  it("recognizesPlanReviewEvidence", () => {
    const evidence = extractPlanReviewEvidence(validPlanReview);

    expect(evidence.verdict).toBe("APPROVE");
    expect(evidence.humanStatus).toBe("OVERRIDDEN");
    expect(evidence.unappliedRequiredChanges).toBe(0);
    expect(evidence.overrideEvidenceComplete).toBe(true);
    expect(evidence.fresh).toBe(false);
  });

  it("recognizesCodeReviewEvidence", () => {
    const evidence = extractCodeReviewEvidence(validCodeReview);

    expect(evidence.verdict).toBe("APPROVE_WITH_CHANGES");
    expect(evidence.unappliedRequiredChanges).toBe(0);
    expect(evidence.findingCount).toBe(1);
    expect(evidence.pendingTriageCount).toBe(0);
    expect(evidence.unresolvedBlockingConditions).toBe(0);
  });

  it("recognizesVerifyEvidence", () => {
    const evidence = extractVerifyEvidence(validVerify);

    expect(evidence).toMatchObject({
      decision: "PASS",
      blockingFindingCount: 0,
      warningCount: 0,
      fresh: true,
    });
  });

  it("treatsMalformedEvidenceAsUnresolved", () => {
    const ambiguousPlanReview = extractPlanReviewEvidence(validPlanReview.replace(
      "**APPROVE**",
      "**APPROVE** | **APPROVE_WITH_CHANGES** | **REVISE**",
    ));
    expect(ambiguousPlanReview.verdict).toBeNull();

    const missingHumanStatus = extractPlanReviewEvidence(
      validPlanReview.replace("**STATUS:** OVERRIDDEN", "**STATUS:**"),
    );
    expect(missingHumanStatus.humanStatus).toBeNull();

    const blockingCodeReview = extractCodeReviewEvidence(
      validCodeReview.replace("**Blocking Condition:** No", "**Blocking Condition:** Yes"),
    );
    expect(blockingCodeReview.unresolvedBlockingConditions).toBe(1);
    expect(blockingCodeReview.pendingTriageCount).toBe(0);

    // A finding whose blocking-condition marker is missing entirely never
    // resolves by inference: the malformed evidence keeps the condition
    // unresolved instead of being read as an explicit "No".
    const missingBlockingMarker = extractCodeReviewEvidence(
      validCodeReview.replace("**Blocking Condition:** No\n", ""),
    );
    expect(missingBlockingMarker.findingCount).toBe(1);
    expect(missingBlockingMarker.unresolvedBlockingConditions).toBe(1);

    // Override evidence is incomplete when the affected-inputs table records
    // no actual entries, even with the waiver markers present.
    const emptyAffectedInputs = extractPlanReviewEvidence(
      validPlanReview.replace(
        "| Input Path | Change Description |\n|---|---|\n| `proposal.md` | Material scope change. |",
        "| Input Path | Change Description |\n|---|---|",
      ),
    );
    expect(emptyAffectedInputs.overrideEvidenceComplete).toBe(false);

    // A blank override reason never completes override evidence.
    const blankOverrideReason = extractCodeReviewEvidence(
      validCodeReview.replace(
        "**Justification:** Non-blocking wording improvement accepted.",
        [
          "**Justification:** Non-blocking wording improvement accepted.",
          "",
          "## Explicit Human Override",
          "",
          "**Override Invoked:** Yes",
          "",
          "**Waived Condition:** Wording finding condition.",
          "",
          "**Override Reason:**",
          "",
          "**Affected Review State / Inputs:** Wording finding state.",
        ].join("\n"),
      ),
    );
    expect(blankOverrideReason.overrideEvidenceComplete).toBe(false);

    const invalidVerify = extractVerifyEvidence(
      validVerify.replace("**DECISION:** PASS", "**DECISION:** _____"),
    );
    expect(invalidVerify.decision).toBeNull();
  });
});

describe("revision-based lifecycle freshness", () => {
  it("usesRevisionEvidenceForFreshness", async () => {
    const changedReviewedInput = await evaluateRevisionFreshness(
      {
        reviewedRevision: "1111111",
        reviewedPaths: ["openspec/changes/example/design.md"],
      },
      {
        async getHeadRevision() {
          return "2222222";
        },
        async diffPaths() {
          return ["openspec/changes/example/design.md"];
        },
      },
    );
    expect(changedReviewedInput).toMatchObject({
      fresh: false,
      method: "REVISION_DIFF",
    });
    expect(changedReviewedInput.evidence).toContain("design.md");

    const unrelatedChange = await evaluateRevisionFreshness(
      {
        reviewedRevision: "1111111",
        reviewedPaths: ["openspec/changes/example/design.md"],
      },
      {
        async getHeadRevision() {
          return "2222222";
        },
        async diffPaths() {
          return ["packages/core/src/config/loader.ts"];
        },
      },
    );
    expect(unrelatedChange).toMatchObject({
      fresh: true,
      method: "REVISION_DIFF",
    });

    const sameRevision = await evaluateRevisionFreshness(
      {
        reviewedRevision: "1111111",
        reviewedPaths: ["design.md"],
      },
      {
        async getHeadRevision() {
          return "1111111";
        },
        async diffPaths() {
          throw new Error("diff must not be required at the same revision");
        },
      },
    );
    expect(sameRevision).toMatchObject({
      fresh: true,
      method: "REVISION_DIFF",
    });

    const unavailableRevision = await evaluateRevisionFreshness(
      {
        reviewedRevision: "missing-revision",
        reviewedPaths: ["design.md"],
      },
      {
        async getHeadRevision() {
          throw new Error("revision evidence unavailable");
        },
        async diffPaths() {
          return [];
        },
      },
    );
    expect(unavailableRevision).toMatchObject({
      fresh: false,
      method: "SEMANTIC_FALLBACK",
    });
  });

  it("decisionDoesNotMutateArtifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "goulart-lifecycle-"));
    try {
      const paths = {
        tasks: join(root, "tasks.md"),
        planReview: join(root, "plan-review.md"),
        codeReview: join(root, "code-review.md"),
        verify: join(root, "verify.md"),
      };
      const contents = {
        tasks: "- [x] 1.1 Done\n- [ ] 1.2 Pending\n",
        planReview: "# Plan Review\n",
        codeReview: "# Code Review\n",
        verify: "# Verify\n",
      };
      await writeFile(paths.tasks, contents.tasks, "utf8");
      await writeFile(paths.planReview, contents.planReview, "utf8");
      await writeFile(paths.codeReview, contents.codeReview, "utf8");
      await writeFile(paths.verify, contents.verify, "utf8");

      const before = await Promise.all(
        Object.values(paths).map((path) => readFile(path, "utf8")),
      );
      const evidence = lifecycleEvidence({ taskState: { total: 2, checked: 1 } });
      const decision = evaluateLifecycle(evidence);
      await evaluateRevisionFreshness(
        {
          reviewedRevision: "1111111",
          reviewedPaths: ["tasks.md"],
        },
        {
          async getHeadRevision() {
            return "1111111";
          },
          async diffPaths() {
            return [];
          },
        },
      );
      const after = await Promise.all(
        Object.values(paths).map((path) => readFile(path, "utf8")),
      );

      expect(decision.stage).toBe("implementation");
      expect(after).toEqual(before);
      expect(contents.tasks).toContain("- [ ] 1.2 Pending");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
