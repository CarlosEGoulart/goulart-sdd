import type { ArchiveResult } from "../contracts/payloads.js";

/**
 * Structural lifecycle evidence consumed by the deterministic stage resolver.
 *
 * The resolver is read-only: it never mutates artifacts, never reads the
 * filesystem, and never infers acceptance from missing or malformed evidence.
 * Concrete Markdown extraction of the canonical artifact markers arrives with
 * Task 3.3, and revision-based freshness evaluation arrives with Task 3.4;
 * the types here are the stable structural contract both feed into.
 */

/** Review verdict vocabulary recorded by plan-review and code-review artifacts. */
export type ReviewVerdict = "APPROVE" | "APPROVE_WITH_CHANGES" | "REVISE";

/** Human STATUS dispositions recorded in a plan-review artifact. */
export type PlanReviewHumanStatus = "ACCEPTED" | "REVISE" | "OVERRIDDEN";

/** Decision vocabulary recorded by the verify artifact. */
export type VerifyDecision = "PASS" | "PASS_WITH_WARNINGS" | "FAIL";

/** Identifiers of the required planning artifacts evaluated by the resolver. */
export type PlanningArtifactId =
  | "proposal"
  | "specs"
  | "design"
  | "testPlan"
  | "tasks";

/** Canonical deterministic order for planning artifact gates. */
export const PLANNING_ARTIFACT_ORDER: readonly PlanningArtifactId[] = [
  "proposal",
  "specs",
  "design",
  "testPlan",
  "tasks",
];

/** Structural completeness of one required planning artifact. */
export type PlanningArtifactCompleteness = "complete" | "incomplete";

/** Task checkbox state counted from the canonical tasks artifact. */
export interface TaskCheckboxState {
  readonly total: number;
  readonly checked: number;
}

/**
 * Recorded plan-review evidence consumed by the lifecycle gate policy.
 *
 * A null field represents missing, ambiguous, or malformed marker evidence;
 * the gate policy never infers acceptance from it.
 */
export interface PlanReviewEvidence {
  /** Recorded review verdict; null when missing or malformed. */
  readonly verdict: ReviewVerdict | null;
  /** Recorded human STATUS; null when missing or pending. */
  readonly humanStatus: PlanReviewHumanStatus | null;
  /** Number of required changes not yet applied; never waivable by override. */
  readonly unappliedRequiredChanges: number;
  /** Whether complete override evidence (affected inputs, reason, waiver) is recorded. */
  readonly overrideEvidenceComplete: boolean;
  /** Whether the review is fresh against the current planning inputs. */
  readonly fresh: boolean;
}

/**
 * Recorded code-review evidence consumed by the lifecycle gate policy.
 *
 * A null verdict represents missing, ambiguous, or malformed marker evidence.
 */
export interface CodeReviewEvidence {
  /** Recorded verdict; null when missing or malformed. */
  readonly verdict: ReviewVerdict | null;
  /** Number of required implementation changes not yet applied. */
  readonly unappliedRequiredChanges: number;
  /** Total number of explicitly recorded findings. */
  readonly findingCount: number;
  /** Findings whose human triage is missing or still pending. */
  readonly pendingTriageCount: number;
  /** Number of findings whose blocking condition remains unresolved. */
  readonly unresolvedBlockingConditions: number;
  /** Whether complete explicit human override evidence is recorded. */
  readonly overrideEvidenceComplete: boolean;
}

/**
 * Recorded verify evidence consumed by the lifecycle gate policy.
 *
 * A null decision represents missing, ambiguous, or malformed marker evidence.
 */
export interface VerifyEvidence {
  /** Recorded decision; null when missing or malformed. */
  readonly decision: VerifyDecision | null;
  /** Recorded blocking finding count. */
  readonly blockingFindingCount: number;
  /** Recorded warning count. */
  readonly warningCount: number;
  /** Whether the verify result is fresh against the current implementation state. */
  readonly fresh: boolean;
}

/** Evidence source keys surfaced through unresolved gates when known. */
export type LifecycleEvidencePath =
  | PlanningArtifactId
  | "planReview"
  | "codeReview"
  | "verify";

/**
 * Full structural evidence for one change, evaluated by `evaluateLifecycle`.
 *
 * All fields are required and absence is explicit (`null`), so the resolver
 * never has to distinguish a missing key from "no evidence recorded".
 */
export interface LifecycleEvidence {
  readonly changeName: string;
  readonly changeExists: boolean;
  readonly planningArtifacts: Record<
    PlanningArtifactId,
    PlanningArtifactCompleteness
  >;
  readonly planReview: PlanReviewEvidence | null;
  readonly taskState: TaskCheckboxState;
  readonly codeReview: CodeReviewEvidence | null;
  readonly verify: VerifyEvidence | null;
  /** The engine's archive result for this change, when an archive was executed. */
  readonly archive: ArchiveResult | null;
  /** Optional canonical artifact paths reported through unresolved gates. */
  readonly evidencePaths?: Partial<Record<LifecycleEvidencePath, string>>;
}
