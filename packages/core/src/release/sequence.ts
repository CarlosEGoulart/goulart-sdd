/**
 * The declarative canonical release sequence (design.md "Package and release
 * contract"; specs/runtime-packaging/spec.md "Release order is canonical",
 * TP-120/TP-121).
 *
 * `CANONICAL_RELEASE_SEQUENCE` is the single definition of the release
 * procedure order: code review → complete local release-smoke validation →
 * public publication → public-registry verification → final Goulart
 * verification → archive. Public publication and public-registry validation
 * are release operations after code review, not pre-review implementation
 * task checkboxes; their evidence is produced before final verification.
 *
 * The sequence is declarative: command steps reference the existing
 * commands/harnesses executed by the post-code-review release procedure (the
 * pre-publication release-smoke command, the public-registry validation
 * harness, and the engine-backed archive operation) without re-implementing
 * their logic. The executor in `./orchestrate.js` runs the sequence with
 * injected step handlers and enforces the ordering, prerequisite, and
 * failure-routing contract.
 */

/** The canonical release step identifiers, in canonical order. */
export const RELEASE_STEP_IDS = Object.freeze([
  "code-review",
  "local-smoke",
  "public-publish",
  "public-verification",
  "final-verify",
  "archive",
] as const);

/** One canonical release step identifier. */
export type ReleaseStepId = (typeof RELEASE_STEP_IDS)[number];

/**
 * One declarative prerequisite: `stepId` must complete before this step may
 * execute; `requiresFreshPass` additionally requires that completed step to
 * report a fresh `PASS` decision (the archive gate: "Archive proceeds only
 * from a fresh `PASS` verification result").
 */
export interface ReleaseStepRequirement {
  readonly stepId: ReleaseStepId;
  readonly requiresFreshPass: boolean;
}

/** One declarative step of the canonical release sequence. */
export interface ReleaseStepDefinition {
  readonly id: ReleaseStepId;
  readonly label: string;
  /**
   * The existing command/harness executed for this step by the
   * post-code-review release procedure. Evidence-gate and procedure-driven
   * steps omit it; the contract references these commands, it never
   * re-implements them.
   */
  readonly command?: string;
  readonly description: string;
  /** Declarative prerequisites evaluated before the step may execute. */
  readonly requires?: readonly ReleaseStepRequirement[];
}

/**
 * The single canonical release sequence definition (frozen). Step order and
 * prerequisites are the frozen contract; the executor consumes this
 * definition so release policy exists in exactly one place.
 */
export const CANONICAL_RELEASE_SEQUENCE: readonly ReleaseStepDefinition[] =
  Object.freeze([
    Object.freeze({
      id: "code-review",
      label: "Independent code review",
      description:
        "Every implementation task is complete and the independent code review permits progression (code-review.md verdict, triage, and blocking-condition evidence).",
    }),
    Object.freeze({
      id: "local-smoke",
      label: "Complete local release smoke",
      command: "npm run test:pack",
      description:
        "The full local automated suite, architecture checks, OpenSpec validation, pack/install smoke, and deterministic local-registry pinned-bridge E2E pass through the existing pre-publication release-smoke command (scripts/release-smoke.mjs); no public publication.",
    }),
    Object.freeze({
      id: "public-publish",
      label: "Public publication",
      command: "npm publish --access public",
      description:
        "Publish the release package to the public npm registry. A post-code-review release operation, not a pre-review implementation-task checkbox.",
    }),
    Object.freeze({
      id: "public-verification",
      label: "Public-registry verification",
      command:
        "node scripts/verify-registry-release.mjs --require-published",
      description:
        "Verify the public registry metadata (version, binary, engine range) and the isolated public-registry installation, including the cross-process pinned bridge.",
    }),
    Object.freeze({
      id: "final-verify",
      label: "Final Goulart verification",
      description:
        "Final Goulart verification audits the published artifact and all test-plan evidence and records the verify.md decision.",
    }),
    Object.freeze({
      id: "archive",
      label: "Archive",
      command: 'goulart workflow archive --change "<name>"',
      description:
        "Archive proceeds only from a fresh PASS verification result through the engine-backed archive route.",
      requires: Object.freeze([
        Object.freeze({ stepId: "final-verify", requiresFreshPass: true }),
      ]),
    }),
  ]);

/** Returns the frozen canonical release sequence plan. */
export function planCanonicalReleaseSequence(): readonly ReleaseStepDefinition[] {
  return CANONICAL_RELEASE_SEQUENCE;
}
