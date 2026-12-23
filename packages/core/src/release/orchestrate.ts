import type { VerifyDecision } from "../lifecycle/evidence.js";
import {
  CANONICAL_RELEASE_SEQUENCE,
  type ReleaseStepDefinition,
  type ReleaseStepId,
} from "./sequence.js";

/**
 * The deterministic release-sequence executor (design.md "Package and
 * release contract"; specs/runtime-packaging/spec.md "Release order is
 * canonical", TP-120/TP-121).
 *
 * The executor is pure orchestration: it runs the declarative steps from
 * `./sequence.js` strictly in order through injected step handlers and
 * enforces the ordering, prerequisite, and failure-routing contract:
 *
 * - the first failed or blocked step halts the sequence — no later step
 *   runs, so a publication or registry-verification failure blocks final
 *   verification and archive;
 * - the failure is reported as structured, deterministic evidence;
 * - no success is claimed on any halted run;
 * - the archive step never executes unless its fresh-PASS gate holds.
 *
 * The executor never publishes, installs, spawns processes, or reads the
 * filesystem: executing the public release operations is the
 * post-code-review release procedure's job, through the existing commands
 * the declarative steps reference.
 */

/** The outcome reported by one executed release step. */
export interface ReleaseStepOutcome {
  readonly ok: boolean;
  /** The decision reported by a decision-producing step (e.g., final verify). */
  readonly decision?: VerifyDecision;
  /** Whether the step's evidence is fresh against the current state. */
  readonly fresh?: boolean;
  /** The deterministic failure reason reported when `ok` is false. */
  readonly reason?: string;
}

/** The read-only context handed to every step executor. */
export interface ReleaseExecutionContext {
  readonly changeName: string;
  /** The outcomes of the steps that already completed, keyed by step id. */
  readonly completed: Readonly<
    Partial<Record<ReleaseStepId, ReleaseStepOutcome>>
  >;
}

/** One step handler: resolves or returns the step outcome. */
export type ReleaseStepExecutor = (
  step: ReleaseStepDefinition,
  context: ReleaseExecutionContext,
) => Promise<ReleaseStepOutcome> | ReleaseStepOutcome;

/** How the sequence halted at a step. */
export interface ReleaseSequenceHalt {
  readonly stepId: ReleaseStepId;
  /**
   * `"step-failed"` when the step itself failed; `"gate-blocked"` when a
   * declarative prerequisite blocked the step.
   */
  readonly kind: "step-failed" | "gate-blocked";
  readonly reason: string;
}

/** The deterministic result of one release-sequence run. */
export interface ReleaseSequenceResult {
  readonly ok: boolean;
  readonly changeName: string;
  /** The step ids that completed successfully, in execution order. */
  readonly completedSteps: readonly ReleaseStepId[];
  /** The step where the sequence halted, or null on full completion. */
  readonly haltedAt: ReleaseSequenceHalt | null;
  /** True only when the archive step actually completed. */
  readonly archived: boolean;
  /** The deterministic one-line summary; a halted run never claims success. */
  readonly summary: string;
}

/** Deterministic textual description of a completed step outcome. */
function describeOutcome(outcome: ReleaseStepOutcome | undefined): string {
  if (outcome === undefined) {
    return "step did not complete";
  }
  return (
    `ok=${String(outcome.ok)}, ` +
    `decision=${outcome.decision ?? "none"}, ` +
    `fresh=${String(outcome.fresh ?? false)}`
  );
}

/**
 * Evaluates the declarative prerequisites of one step against the completed
 * outcomes. Returns the blocking halt when a prerequisite does not hold;
 * permission is never inferred from missing evidence.
 */
function evaluateRequirements(
  step: ReleaseStepDefinition,
  completed: Readonly<Partial<Record<ReleaseStepId, ReleaseStepOutcome>>>,
): ReleaseSequenceHalt | null {
  for (const requirement of step.requires ?? []) {
    const outcome = completed[requirement.stepId];
    if (!requirement.requiresFreshPass) {
      if (outcome === undefined || !outcome.ok) {
        return {
          stepId: step.id,
          kind: "gate-blocked",
          reason:
            `step "${step.id}" requires step "${requirement.stepId}" to complete successfully ` +
            `(observed: ${describeOutcome(outcome)})`,
        };
      }
      continue;
    }
    if (
      outcome === undefined ||
      !outcome.ok ||
      outcome.decision !== "PASS" ||
      outcome.fresh !== true
    ) {
      return {
        stepId: step.id,
        kind: "gate-blocked",
        reason:
          `step "${step.id}" requires step "${requirement.stepId}" to complete with a fresh PASS verification result ` +
          `(observed: ${describeOutcome(outcome)})`,
      };
    }
  }
  return null;
}

/** Builds the deterministic halted-run result: reported failure, no success claim. */
function haltResult(
  changeName: string,
  completedSteps: readonly ReleaseStepId[],
  halt: ReleaseSequenceHalt,
): ReleaseSequenceResult {
  return {
    ok: false,
    changeName,
    completedSteps,
    haltedAt: halt,
    archived: false,
    summary: `release-sequence: FAIL: step "${halt.stepId}" ${halt.kind}: ${halt.reason}`,
  };
}

/**
 * Runs the canonical release sequence.
 *
 * @param executeStep the step handler executing each step (the
 *   post-code-review release procedure injects the real command/harness
 *   executions; tests inject deterministic responders).
 * @param changeName the change the release procedure operates on.
 * @param steps the declarative step plan; defaults to the frozen canonical
 *   sequence, so the canonical order is the one executed unless an explicit
 *   plan is provided.
 */
export async function runCanonicalReleaseSequence(
  executeStep: ReleaseStepExecutor,
  changeName: string,
  steps: readonly ReleaseStepDefinition[] = CANONICAL_RELEASE_SEQUENCE,
): Promise<ReleaseSequenceResult> {
  const completed: Partial<Record<ReleaseStepId, ReleaseStepOutcome>> = {};
  const completedSteps: ReleaseStepId[] = [];

  for (const step of steps) {
    const gate = evaluateRequirements(step, completed);
    if (gate !== null) {
      return haltResult(changeName, completedSteps, gate);
    }

    let outcome: ReleaseStepOutcome;
    try {
      outcome = await executeStep(step, { changeName, completed });
    } catch (error) {
      outcome = {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }

    if (!outcome.ok) {
      return haltResult(changeName, completedSteps, {
        stepId: step.id,
        kind: "step-failed",
        reason:
          outcome.reason ??
          `step "${step.id}" reported failure without a reason`,
      });
    }

    completed[step.id] = outcome;
    completedSteps.push(step.id);
  }

  return {
    ok: true,
    changeName,
    completedSteps,
    haltedAt: null,
    archived: completedSteps.includes("archive"),
    summary: `release-sequence: PASS: canonical release sequence completed for "${changeName}"`,
  };
}
