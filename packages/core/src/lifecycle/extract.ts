import type {
  CodeReviewEvidence,
  PlanReviewEvidence,
  VerifyEvidence,
} from "./evidence.js";
import type { PlanReviewHumanStatus, ReviewVerdict, VerifyDecision } from "./evidence.js";

/**
 * Deterministic extractors for canonical Goulart lifecycle evidence.
 *
 * These functions parse the marker contract recorded in `plan-review.md`,
 * `code-review.md`, and `verify.md`. They are pure and read-only: they never
 * infer acceptance from missing, blank, conflicting, or template-placeholder
 * evidence. Filesystem revision freshness is evaluated separately in Task 3.4;
 * a recorded freshness marker is only a structural input, not proof by itself.
 */

const REVIEW_VERDICTS: readonly ReviewVerdict[] = [
  "APPROVE_WITH_CHANGES",
  "APPROVE",
  "REVISE",
] as const;

const HUMAN_STATUSES: readonly PlanReviewHumanStatus[] = [
  "ACCEPTED",
  "REVISE",
  "OVERRIDDEN",
] as const;

const VERIFY_DECISIONS: readonly VerifyDecision[] = [
  "PASS_WITH_WARNINGS",
  "PASS",
  "FAIL",
] as const;

function normalize(source: string): string {
  return source.replace(/\r\n?/g, "\n");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function section(source: string, heading: string): string | null {
  const text = normalize(source);
  const escaped = escapeRegExp(heading);
  const start = new RegExp("^##\\s+" + escaped + "\\s*$", "m").exec(text);
  if (!start || start.index === undefined) {
    return null;
  }

  const remainder = text.slice(start.index + start[0].length);
  const end = remainder.search(/^##\s+/m);
  return end === -1 ? remainder : remainder.slice(0, end);
}

function subsection(source: string, heading: string): string | null {
  const text = normalize(source);
  const escaped = escapeRegExp(heading);
  const start = new RegExp("^###\\s+" + escaped + "\\s*$", "m").exec(text);
  if (!start || start.index === undefined) {
    return null;
  }

  const remainder = text.slice(start.index + start[0].length);
  const end = remainder.search(/^#{2,3}\s+/m);
  return end === -1 ? remainder : remainder.slice(0, end);
}

function markerValues(source: string, name: string): string[] {
  const pattern = new RegExp(
    "^\\*\\*" + escapeRegExp(name) + ":\\*\\*[ \\t]*(.*)$",
    "gm",
  );
  return [...normalize(source).matchAll(pattern)].map((match) =>
    (match[1] ?? "").trim(),
  );
}

function uniqueMarkerValue(source: string, name: string): string | null {
  const values = markerValues(source, name);
  const unique = [...new Set(values)];
  return unique.length === 1 ? (unique[0] ?? null) : null;
}

function markerParagraph(source: string, name: string): string | null {
  const text = normalize(source);
  const pattern = new RegExp(
    "^\\*\\*" + escapeRegExp(name) + ":\\*\\*[ \\t]*$",
    "m",
  );
  const match = pattern.exec(text);
  if (!match || match.index === undefined) {
    return null;
  }

  const lines = text.slice(match.index + match[0].length).split("\n");
  const paragraph: string[] = [];
  for (const line of lines) {
    if (/^(#{1,6}\s|---+\s*$|\*\*)/.test(line)) {
      break;
    }
    paragraph.push(line);
  }
  const value = paragraph.join("\n").trim();
  return value === "" ? null : value;
}

function markerValueOrParagraph(source: string, name: string): string | null {
  const value = uniqueMarkerValue(source, name);
  return value !== null && value.trim() !== ""
    ? value
    : markerParagraph(source, name);
}

function extractVerdict(source: string): ReviewVerdict | null {
  const verdictSection = section(source, "Verdict");
  if (verdictSection === null) {
    return null;
  }

  const found = new Set<ReviewVerdict>();
  for (const verdict of REVIEW_VERDICTS) {
    const pattern = new RegExp(
      "^\\*\\*" + escapeRegExp(verdict) + "\\*\\*[ \\t]*$",
      "gm",
    );
    if (pattern.test(verdictSection)) {
      found.add(verdict);
    }
  }

  return found.size === 1 ? [...found][0] ?? null : null;
}

function extractUnappliedRequiredChanges(source: string): number {
  const requiredChanges = section(source, "Required Changes");
  if (requiredChanges === null) {
    return 0;
  }

  const changeBlocks = [...requiredChanges.matchAll(
    /^### Change:[ \t]*(RC-\d+)[ \t]*$/gm,
  )];
  if (changeBlocks.length === 0) {
    return /^\s*None\.?[ \t]*$/im.test(requiredChanges) ? 0 : 0;
  }

  let unapplied = 0;
  for (const match of changeBlocks) {
    const blockStart = match.index;
    const next = changeBlocks[changeBlocks.indexOf(match) + 1];
    const block = requiredChanges.slice(
      blockStart,
      next?.index ?? requiredChanges.length,
    );
    const applied = uniqueMarkerValue(block, "Applied");
    if (applied !== "Yes") {
      unapplied += 1;
    }
  }
  return unapplied;
}

function extractOverrideEvidenceComplete(source: string): boolean {
  const waived = uniqueMarkerValue(source, "Re-review Waived");
  if (waived !== "Yes") {
    return false;
  }

  const reason = markerValueOrParagraph(source, "Waiver Reason");
  if (reason === null || reason.trim() === "") {
    return false;
  }

  const affectedInputs = section(source, "Re-review / Override Evidence")
    ?? section(source, "Human Decision");
  if (affectedInputs === null) {
    return false;
  }

  const header = /\|\s*Input Path\s*\|\s*Change Description\s*\|/.test(
    affectedInputs,
  );
  const rows = [...affectedInputs.matchAll(/^\|\s*\x60?[^|\x60]+\x60?\s*\|\s*[^|]+\|$/gm)]
    .filter((match) => {
      const value = match[0] ?? "";
      return !/^[\s|:-]+$/.test(value) && !/\|\s*Input Path\s*\|\s*Change Description\s*\|/.test(value);
    });
  return header && rows.length > 0;
}

/**
 * Extract plan-review evidence from the canonical artifact marker contract.
 */
export function extractPlanReviewEvidence(
  source: string,
): PlanReviewEvidence {
  const humanDecision = section(source, "Human Decision");
  const humanStatusValue = humanDecision === null
    ? null
    : uniqueMarkerValue(humanDecision, "STATUS");
  const humanStatus = HUMAN_STATUSES.includes(humanStatusValue as PlanReviewHumanStatus)
    ? (humanStatusValue as PlanReviewHumanStatus)
    : null;

  const freshnessValue = uniqueMarkerValue(source, "Review Freshness");

  return {
    verdict: extractVerdict(source),
    humanStatus,
    unappliedRequiredChanges: extractUnappliedRequiredChanges(source),
    overrideEvidenceComplete:
      humanStatus === "OVERRIDDEN" && extractOverrideEvidenceComplete(source),
    fresh: freshnessValue === "FRESH",
  };
}

interface FindingRecord {
  readonly id: string;
  readonly blocking: boolean | null;
  readonly triage: "ACCEPT" | "REJECT" | "DEFER" | null;
}

function extractFindingRecords(source: string): FindingRecord[] {
  const text = normalize(source);
  const findingMatches = [...text.matchAll(
    /^### Finding:[ \t]*(F-\d+)[ \t]*$/gm,
  )];
  const triageMatches = [...text.matchAll(
    /^### Triage:[ \t]*(F-\d+)[ \t]*$/gm,
  )];

  return findingMatches.map((findingMatch, index) => {
    const start = findingMatch.index ?? 0;
    const end = findingMatches[index + 1]?.index ?? text.length;
    const block = text.slice(start, end);
    const blockingValues = markerValues(block, "Blocking Condition");
    const blocking = blockingValues.length === 1
      ? blockingValues[0] === "Yes"
        ? true
        : blockingValues[0] === "No"
          ? false
          : null
      : null;

    const triageMatch = triageMatches.find(
      (match) => match[1] === findingMatch[1],
    );
    let triage: FindingRecord["triage"] = null;
    if (triageMatch !== undefined) {
      const triageStart = triageMatch.index ?? 0;
      const nextTriage = triageMatches[triageMatches.indexOf(triageMatch) + 1];
      const triageBlock = text.slice(
        triageStart,
        nextTriage?.index ?? text.length,
      );
      const disposition = uniqueMarkerValue(triageBlock, "Disposition");
      if (
        disposition === "ACCEPT" ||
        disposition === "REJECT" ||
        disposition === "DEFER"
      ) {
        triage = disposition;
      }
    }

    return {
      id: findingMatch[1] ?? "",
      blocking,
      triage,
    };
  });
}

function extractCodeReviewOverrideComplete(source: string): boolean {
  const invoked = uniqueMarkerValue(source, "Override Invoked");
  if (invoked !== "Yes") {
    return false;
  }

  return (
    markerValueOrParagraph(source, "Waived Condition") !== null &&
    markerValueOrParagraph(source, "Override Reason") !== null &&
    markerValueOrParagraph(source, "Affected Review State / Inputs") !== null
  );
}

/**
 * Extract code-review evidence from the canonical artifact marker contract.
 */
export function extractCodeReviewEvidence(
  source: string,
): CodeReviewEvidence {
  const findings = extractFindingRecords(source);
  const pendingTriageCount = findings.filter((finding) => finding.triage === null)
    .length;

  return {
    verdict: extractVerdict(source),
    unappliedRequiredChanges: extractUnappliedRequiredChanges(source),
    findingCount: findings.length,
    pendingTriageCount,
    // A blocking condition remains unresolved until an explicitly complete
    // human override records the waived condition; triage alone does not waive
    // it under the Goulart code-review contract.
    unresolvedBlockingConditions: extractCodeReviewOverrideComplete(source)
      ? 0
      : findings.filter((finding) => finding.blocking !== false).length,
    overrideEvidenceComplete: extractCodeReviewOverrideComplete(source),
  };
}

/**
 * Extract verify evidence from the canonical artifact marker contract.
 */
export function extractVerifyEvidence(source: string): VerifyEvidence {
  const decisionSection = section(source, "Decision");
  if (decisionSection === null) {
    return {
      decision: null,
      blockingFindingCount: 0,
      warningCount: 0,
      fresh: false,
    };
  }

  const decisionValue = uniqueMarkerValue(decisionSection, "DECISION");
  const decision = VERIFY_DECISIONS.includes(decisionValue as VerifyDecision)
    ? (decisionValue as VerifyDecision)
    : null;

  const blockingValue = uniqueMarkerValue(decisionSection, "Blocking Finding Count");
  const warningValue = uniqueMarkerValue(decisionSection, "Warning Count");
  const blockingFindingCount = Number(blockingValue);
  const warningCount = Number(warningValue);

  const codeReviewStaleness = subsection(source, "Code Review Staleness");
  const freshnessValue = codeReviewStaleness === null
    ? null
    : uniqueMarkerValue(codeReviewStaleness, "Freshness Result");

  return {
    decision,
    blockingFindingCount: Number.isInteger(blockingFindingCount) && blockingFindingCount >= 0
      ? blockingFindingCount
      : 0,
    warningCount: Number.isInteger(warningCount) && warningCount >= 0
      ? warningCount
      : 0,
    fresh: freshnessValue === "FRESH",
  };
}
