// Type declarations for `check-readme-headings.mjs` — the deterministic
// README product-landing-page contract checker (task 9.3; TP-092, TP-097,
// TP-098, TP-099, TP-100, TP-101, TP-020). The rules are owned by that
// script and are not reimplemented elsewhere:
// `packages/cli/test/docs.test.ts` (task 9.7; TP-096) reuses
// `runReadmeChecks` in-process so the documentation tests and the
// mechanical check share one deterministic rule source.

/** One parsed Markdown heading outside fenced code blocks. */
export interface ReadmeHeading {
  /** Heading level (number of `#` characters). */
  readonly level: number;
  /** Raw heading text as written. */
  readonly text: string;
  /** Lowercased, whitespace-collapsed, trailing-punctuation-free text. */
  readonly normalized: string;
  /** 0-based source line index of the heading. */
  readonly line: number;
}

/** Outcome of one README contract check. */
export interface ReadmeCheckResult {
  /** Test-plan entry the check covers (for example `TP-020`). */
  readonly tp: string;
  /** Stable check name (for example `workflowDoesNotRequireRawOpsxCommands`). */
  readonly name: string;
  /** True when the check is satisfied. */
  readonly ok: boolean;
  /** Failure reason, or null when the check passed. */
  readonly reason: string | null;
}

/** Deterministic result of one README contract run. */
export interface ReadmeCheckRun {
  /** Every check outcome, in checker order. */
  readonly results: readonly ReadmeCheckResult[];
  /** The subset of `results` where `ok` is false. */
  readonly failed: readonly ReadmeCheckResult[];
}

/**
 * Parses Markdown headings outside fenced code blocks. Fence state is
 * tracked so `#`-prefixed lines inside code samples are never headings.
 */
export declare function parseReadmeHeadings(text: string): ReadmeHeading[];

/**
 * Runs every README contract check against the given README text.
 * Deterministic and side-effect free.
 */
export declare function runReadmeChecks(text: string): ReadmeCheckRun;