/**
 * Revision/diff-based lifecycle freshness evaluation.
 *
 * Freshness is derived from repository revision evidence, never filesystem
 * timestamps. When revision evidence is missing or cannot be compared, the
 * evaluation conservatively falls back to a stale semantic result rather than
 * inferring that a review still covers the current state.
 */

/** Source of repository revision and diff evidence. */
export interface RevisionProvider {
  /** Return the current HEAD revision, or reject when unavailable. */
  getHeadRevision(): Promise<string>;

  /** Return repository-relative paths changed between two revisions. */
  diffPaths(fromRevision: string, toRevision: string): Promise<readonly string[]>;
}

/** Reviewed state against which current revision evidence is compared. */
export interface RevisionFreshnessInput {
  /** Revision recorded as reviewed by the lifecycle artifact. */
  readonly reviewedRevision?: string;
  /** Repository-relative paths owned by the reviewed lifecycle input. */
  readonly reviewedPaths: readonly string[];
}

/** Freshness assessment method required by the lifecycle contract. */
export type FreshnessAssessmentMethod = "REVISION_DIFF" | "SEMANTIC_FALLBACK";

/** Read-only freshness result with deterministic evidence. */
export interface RevisionFreshnessResult {
  /** True only when revision evidence positively establishes freshness. */
  readonly fresh: boolean;
  /** How the result was assessed. */
  readonly method: FreshnessAssessmentMethod;
  /** Human-readable deterministic evidence summary. */
  readonly evidence: string;
}

function normalizePath(value: string): string {
  return value
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/\/+/g, "/")
    .replace(/\/$/, "");
}

function isSameOrUnder(path: string, ancestor: string): boolean {
  return path === ancestor || path.startsWith(`${ancestor}/`);
}

function pathsAreRelated(changedPath: string, reviewedPath: string): boolean {
  const changed = normalizePath(changedPath);
  const reviewed = normalizePath(reviewedPath);
  return (
    isSameOrUnder(changed, reviewed) || isSameOrUnder(reviewed, changed)
  );
}

function semanticFallback(reason: string): RevisionFreshnessResult {
  return {
    fresh: false,
    method: "SEMANTIC_FALLBACK",
    evidence: `Conservative semantic fallback: ${reason}`,
  };
}

/**
 * Evaluate whether a reviewed lifecycle input is still current using revision
 * and diff evidence only.
 *
 * A missing recorded revision, an unavailable HEAD, or a failed diff produces
 * a conservative stale `SEMANTIC_FALLBACK` result. A diff limited to paths
 * outside the reviewed input preserves freshness; any related change makes the
 * review stale. This function never reads filesystem timestamps and never
 * mutates artifacts or repository state.
 */
export async function evaluateRevisionFreshness(
  input: RevisionFreshnessInput,
  provider: RevisionProvider,
): Promise<RevisionFreshnessResult> {
  const reviewedRevision = input.reviewedRevision?.trim();
  if (!reviewedRevision) {
    return semanticFallback("no reviewed revision was recorded");
  }

  let headRevision: string;
  try {
    headRevision = (await provider.getHeadRevision()).trim();
  } catch (error) {
    return semanticFallback(
      `HEAD revision is unavailable: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!headRevision) {
    return semanticFallback("HEAD revision is empty");
  }

  if (headRevision === reviewedRevision) {
    return {
      fresh: true,
      method: "REVISION_DIFF",
      evidence: `HEAD ${headRevision} equals the reviewed revision`,
    };
  }

  let changedPaths: readonly string[];
  try {
    changedPaths = await provider.diffPaths(reviewedRevision, headRevision);
  } catch (error) {
    return semanticFallback(
      `revision diff is unavailable: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const reviewedPaths = input.reviewedPaths
    .map(normalizePath)
    .filter((path) => path !== "");
  if (reviewedPaths.length === 0) {
    return semanticFallback("no reviewed paths were recorded");
  }

  const relatedChanges = changedPaths.filter((changedPath) =>
    reviewedPaths.some((reviewedPath) =>
      pathsAreRelated(changedPath, reviewedPath),
    ),
  );

  if (relatedChanges.length > 0) {
    return {
      fresh: false,
      method: "REVISION_DIFF",
      evidence:
        `Reviewed revision ${reviewedRevision} differs from HEAD ${headRevision}; ` +
        `changed reviewed inputs: ${relatedChanges.map(normalizePath).sort().join(", ")}`,
    };
  }

  return {
    fresh: true,
    method: "REVISION_DIFF",
    evidence:
      `Reviewed revision ${reviewedRevision} differs from HEAD ${headRevision}, ` +
      "but no changed path belongs to the reviewed inputs",
  };
}
