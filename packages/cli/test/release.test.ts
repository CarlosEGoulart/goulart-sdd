import { describe, expect, it } from "vitest";
import {
  RELEASE_STEP_IDS,
  planCanonicalReleaseSequence,
  runCanonicalReleaseSequence,
} from "@goulart-sdd/core";
import type {
  ReleaseExecutionContext,
  ReleaseStepExecutor,
  ReleaseStepId,
  ReleaseStepOutcome,
} from "@goulart-sdd/core";

// TP-120/TP-121 (specs/runtime-packaging/spec.md, "Release order is
// canonical"): the release process SHALL execute code review, complete local
// release-smoke validation, public publication, public-registry verification,
// final Goulart verification, and archive in that order. Public publication
// and public-registry validation are release operations after code review,
// not pre-review implementation-task checkboxes. A failed public publication
// or registry verification SHALL block final verification and archive
// (design.md "Package and release contract").
//
// These tests drive the declarative release contract with deterministic
// in-memory step responders: nothing here publishes, installs, or executes
// any public release operation. The public steps remain the existing
// commands/harnesses (the pre-publication release-smoke command, the
// public-registry validation harness, and the engine-backed archive
// operation) referenced by the declarative contract for the post-code-review
// release procedure.

/** A responder for one step: a fixed outcome or a context-dependent outcome. */
type StepResponder =
  | ReleaseStepOutcome
  | ((context: ReleaseExecutionContext) => ReleaseStepOutcome);

/**
 * Builds a deterministic recording executor: every invoked step is recorded
 * in call order and answered from `responders`; steps without a responder
 * succeed with a bare `ok: true` outcome. A responder function may throw to
 * prove exception routing.
 */
function createRecordingExecutor(
  responders: Readonly<Partial<Record<ReleaseStepId, StepResponder>>>,
): {
  readonly executor: ReleaseStepExecutor;
  readonly calls: ReleaseStepId[];
} {
  const calls: ReleaseStepId[] = [];
  const executor: ReleaseStepExecutor = (step, context) => {
    calls.push(step.id);
    const responder = responders[step.id];
    if (responder === undefined) {
      return { ok: true };
    }
    return typeof responder === "function" ? responder(context) : responder;
  };
  return { executor, calls };
}

describe("canonical release order (TP-120)", () => {
  it("enforcesCanonicalReleaseSequence", async () => {
    // The declarative contract is the single canonical order: code review →
    // local smoke → public publish → public verification → final verify →
    // archive.
    const planned = planCanonicalReleaseSequence();
    expect(planned.map((step) => step.id)).toEqual([...RELEASE_STEP_IDS]);
    expect(planned.map((step) => step.id)).toEqual([
      "code-review",
      "local-smoke",
      "public-publish",
      "public-verification",
      "final-verify",
      "archive",
    ]);

    const position = (id: ReleaseStepId): number =>
      planned.findIndex((step) => step.id === id);

    // Local release smoke runs before public publication; the public
    // artifact is verified before final verification; archive comes last.
    expect(position("local-smoke")).toBeLessThan(position("public-publish"));
    expect(position("public-publish")).toBeLessThan(
      position("public-verification"),
    );
    expect(position("public-verification")).toBeLessThan(
      position("final-verify"),
    );
    expect(position("final-verify")).toBeLessThan(position("archive"));

    // The public steps remain the existing commands/harnesses executed by
    // the post-code-review release procedure; the contract references them
    // without duplicating their logic.
    const stepById = new Map(planned.map((step) => [step.id, step]));
    expect(stepById.get("local-smoke")?.command ?? "").toContain("test:pack");
    expect(stepById.get("public-publish")?.command ?? "").toContain("publish");
    expect(stepById.get("public-verification")?.command ?? "").toContain(
      "verify-registry-release.mjs",
    );
    expect(stepById.get("public-verification")?.command ?? "").toContain(
      "--require-published",
    );
    expect(stepById.get("archive")?.command ?? "").toContain(
      "workflow archive",
    );

    // Archive declares the fresh-PASS verification requirement.
    expect(stepById.get("archive")?.requires).toEqual([
      { stepId: "final-verify", requiresFreshPass: true },
    ]);

    // Ready-after-code-review progression: with every step succeeding and a
    // fresh PASS final verification, the sequence completes in canonical
    // order and archive runs only after final verify.
    const happyPath = createRecordingExecutor({
      "final-verify": { ok: true, decision: "PASS", fresh: true },
    });
    const result = await runCanonicalReleaseSequence(
      happyPath.executor,
      "v0-2-cli-installer",
    );
    expect(result.ok).toBe(true);
    expect(result.completedSteps).toEqual([...RELEASE_STEP_IDS]);
    expect(happyPath.calls).toEqual([...RELEASE_STEP_IDS]);
    expect(result.archived).toBe(true);
    expect(result.haltedAt).toBe(null);
    expect(result.summary).toContain("PASS");
    expect(result.summary).not.toContain("FAIL");

    // Archive is gated on a FRESH PASS: a stale PASS result blocks it.
    const stale = createRecordingExecutor({
      "final-verify": { ok: true, decision: "PASS", fresh: false },
    });
    const staleResult = await runCanonicalReleaseSequence(
      stale.executor,
      "change-stale",
    );
    expect(staleResult.ok).toBe(false);
    expect(staleResult.haltedAt?.stepId).toBe("archive");
    expect(staleResult.haltedAt?.kind).toBe("gate-blocked");
    expect(stale.calls).not.toContain("archive");
    expect(staleResult.archived).toBe(false);
    expect(staleResult.completedSteps).not.toContain("archive");

    // A fresh non-PASS verdict also blocks archive.
    const warnings = createRecordingExecutor({
      "final-verify": {
        ok: true,
        decision: "PASS_WITH_WARNINGS",
        fresh: true,
      },
    });
    const warningsResult = await runCanonicalReleaseSequence(
      warnings.executor,
      "change-warnings",
    );
    expect(warningsResult.ok).toBe(false);
    expect(warningsResult.haltedAt?.stepId).toBe("archive");
    expect(warnings.calls).not.toContain("archive");
    expect(warningsResult.archived).toBe(false);
  });
});

describe("publication failure routing (TP-121)", () => {
  it("blocksProgressionWhenPublicationFails", async () => {
    // Public publication failure halts the sequence with a controlled
    // failure report: the failure is reported, no success is claimed, and
    // the change is not archived.
    const publication = createRecordingExecutor({
      "public-publish": {
        ok: false,
        reason: "npm publish failed: 403 Forbidden",
      },
    });
    const result = await runCanonicalReleaseSequence(
      publication.executor,
      "v0-2-cli-installer",
    );
    expect(result.ok).toBe(false);
    expect(result.haltedAt).toEqual({
      stepId: "public-publish",
      kind: "step-failed",
      reason: "npm publish failed: 403 Forbidden",
    });
    expect(result.completedSteps).toEqual(["code-review", "local-smoke"]);
    // Progression is blocked: neither public verification, final
    // verification, nor archive runs.
    expect(publication.calls).not.toContain("public-verification");
    expect(publication.calls).not.toContain("final-verify");
    expect(publication.calls).not.toContain("archive");
    // No success claim anywhere in the result.
    expect(result.archived).toBe(false);
    expect(result.summary).toContain("FAIL");
    expect(result.summary).toContain("npm publish failed: 403 Forbidden");
    expect(result.summary).not.toContain("PASS");

    // Public-registry verification failure blocks progression the same way.
    const verification = createRecordingExecutor({
      "public-verification": {
        ok: false,
        reason: "published artifact missing",
      },
    });
    const verificationResult = await runCanonicalReleaseSequence(
      verification.executor,
      "change-verification",
    );
    expect(verificationResult.ok).toBe(false);
    expect(verificationResult.haltedAt?.stepId).toBe("public-verification");
    expect(verification.calls).not.toContain("final-verify");
    expect(verification.calls).not.toContain("archive");
    expect(verificationResult.archived).toBe(false);
    expect(verificationResult.summary).not.toContain("PASS");

    // A publication step that throws is routed as a controlled step failure.
    const throwing = createRecordingExecutor({
      "public-publish": () => {
        throw new Error("registry transport failure");
      },
    });
    const throwingResult = await runCanonicalReleaseSequence(
      throwing.executor,
      "change-thrown",
    );
    expect(throwingResult.ok).toBe(false);
    expect(throwingResult.haltedAt?.stepId).toBe("public-publish");
    expect(throwingResult.haltedAt?.kind).toBe("step-failed");
    expect(throwingResult.haltedAt?.reason).toContain(
      "registry transport failure",
    );
    expect(throwing.calls).not.toContain("archive");
    expect(throwingResult.archived).toBe(false);

    // Without code-review progression, no release step runs at all.
    const blockedReview = createRecordingExecutor({
      "code-review": { ok: false, reason: "code review verdict REVISE" },
    });
    const blockedResult = await runCanonicalReleaseSequence(
      blockedReview.executor,
      "change-review",
    );
    expect(blockedResult.ok).toBe(false);
    expect(blockedResult.haltedAt?.stepId).toBe("code-review");
    expect(blockedResult.completedSteps).toEqual([]);
    expect(blockedResult.archived).toBe(false);
  });
});
