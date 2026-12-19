import type { ChangeSummary, ValidationIssue } from "@goulart-sdd/core";

/**
 * Archive preflight contract and evaluations (Task 5.7).
 *
 * Fact (design.md "Archive delegation"): before the engine passes `--yes`
 * to the single `openspec archive <change> --yes --json` operation, the
 * Goulart archive path enforces complete tasks and a successful strict
 * change/delta-spec validation — the backend itself no longer blocks on
 * incomplete tasks once `--yes` is passed. This module isolates those
 * blocking decisions and their structured error contract from the engine's
 * execution path: the engine runs the read-only preflight commands and the
 * single archive operation, while the evaluations here decide whether the
 * archive operation may run at all. A block reports the blocking condition
 * and performs no mutation.
 */

/** Stable code for archive preflight blocks. */
export const ARCHIVE_PREFLIGHT_BLOCKED_ERROR_CODE =
  "ARCHIVE_PREFLIGHT_BLOCKED";

/**
 * Machine-readable blocking conditions of the archive preflight.
 * `change-not-active` covers a change the backend does not report among
 * its active changes, whose task completion therefore cannot be confirmed.
 */
export type ArchivePreflightBlockReason =
  /** The backend reports incomplete tasks for the change. */
  | "tasks-incomplete"
  /** Strict change/delta-spec validation reported the change invalid. */
  | "strict-validation-failed"
  /** The change is not among the backend's active changes. */
  | "change-not-active";

/** Actionable structured details for an archive preflight block. */
export interface ArchivePreflightBlockedErrorDetails {
  readonly reason: ArchivePreflightBlockReason;
  readonly changeName: string;
  /** Real task-progress facts for `tasks-incomplete`. */
  readonly completedTasks?: number;
  readonly totalTasks?: number;
  readonly incompleteTasks?: number;
  /** Strict-validation issues preserved for `strict-validation-failed`. */
  readonly issues?: readonly ValidationIssue[];
}

/**
 * Structured, actionable archive preflight block: the archive operation was
 * NOT executed and no backend mutation occurred.
 */
export class ArchivePreflightBlockedError extends Error {
  /** Stable machine-readable error code. */
  readonly code = ARCHIVE_PREFLIGHT_BLOCKED_ERROR_CODE;

  /** Actionable context identifying the blocking condition and its facts. */
  readonly details: ArchivePreflightBlockedErrorDetails;

  constructor(message: string, details: ArchivePreflightBlockedErrorDetails) {
    super(message);
    this.name = "ArchivePreflightBlockedError";
    this.code = ARCHIVE_PREFLIGHT_BLOCKED_ERROR_CODE;
    this.details = details;
  }
}

/**
 * The normalized strict-validation report facts the preflight evaluates:
 * the shape the engine's `normalizeValidationReportItem` produces for the
 * real `validate <change> --strict --json` report.
 */
export interface ArchiveStrictValidationReport {
  readonly valid: boolean;
  readonly issues: readonly ValidationIssue[];
}

/**
 * Evaluate the task-completion condition from the real change summaries
 * (`list --changes --json`, the same `getTaskProgressForChange` facts the
 * backend's own archive check uses). Returns the blocking error, or `null`
 * when an active change has every task complete (including the 0/0
 * no-tasks case, where nothing is incomplete).
 */
export function evaluateArchiveTaskPreflight(
  summaries: readonly ChangeSummary[],
  changeName: string,
): ArchivePreflightBlockedError | null {
  const summary = summaries.find((entry) => entry.name === changeName);
  if (summary === undefined) {
    return new ArchivePreflightBlockedError(
      `The archive preflight for change "${changeName}" is blocked: the backend does not report the change among its active changes, so its task completion cannot be confirmed. The archive operation was not executed.`,
      { reason: "change-not-active", changeName },
    );
  }
  const incompleteTasks = Math.max(
    summary.totalTasks - summary.completedTasks,
    0,
  );
  if (incompleteTasks > 0) {
    return new ArchivePreflightBlockedError(
      `The archive preflight for change "${changeName}" is blocked: the backend reports ${incompleteTasks} incomplete task(s) (${summary.completedTasks} completed of ${summary.totalTasks}). The archive operation was not executed. Complete every task before archiving.`,
      {
        reason: "tasks-incomplete",
        changeName,
        completedTasks: summary.completedTasks,
        totalTasks: summary.totalTasks,
        incompleteTasks,
      },
    );
  }
  return null;
}

/**
 * Evaluate the strict-validation condition from the normalized report.
 * Returns the blocking error with the report's issues preserved, or `null`
 * when the change validates.
 */
export function evaluateArchiveValidationPreflight(
  report: ArchiveStrictValidationReport,
  changeName: string,
): ArchivePreflightBlockedError | null {
  if (report.valid) {
    return null;
  }
  return new ArchivePreflightBlockedError(
    `The archive preflight for change "${changeName}" is blocked: strict change validation failed with ${report.issues.length} issue(s). The archive operation was not executed. Fix the validation issues before archiving.`,
    {
      reason: "strict-validation-failed",
      changeName,
      issues: report.issues,
    },
  );
}