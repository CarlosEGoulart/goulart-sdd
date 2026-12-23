import { readFile } from "node:fs/promises";
import type {
  ChangeStatus,
  ChangeSummary,
  LifecycleDecision,
} from "../contracts/payloads.js";
import type { WorkflowScope } from "../workflow/engine.js";
import type {
  LifecycleEvidence,
  LifecycleEvidencePath,
  PlanningArtifactCompleteness,
  PlanningArtifactId,
} from "./evidence.js";
import {
  extractCodeReviewEvidence,
  extractPlanReviewEvidence,
  extractVerifyEvidence,
} from "./extract.js";
import { evaluateLifecycle } from "./resolve.js";

/**
 * Core-owned lifecycle evidence collection (design.md "Core ownership and
 * lifecycle state model").
 *
 * The deterministic stage resolver (`evaluateLifecycle`) and the marker
 * extractors are pure; this module assembles their structural input from the
 * engine primitives exposed through the workflow service: the change summary
 * supplies existence and the canonical task checkbox counts, and the change
 * status graph supplies planning-artifact completeness and the resolved
 * canonical review artifact paths whose recorded markers are extracted.
 *
 * Collection is read-only and conservative: a change that is not reported by
 * the engine, an artifact that is not `done`, or an artifact file that cannot
 * be read produces missing/incomplete evidence — never inferred acceptance.
 */

/**
 * The workflow-service ports the lifecycle decision needs. `WorkflowService`
 * satisfies this structurally (`list` and `status` delegate to the configured
 * engine), so evidence collection never bypasses the core service seam.
 */
export interface LifecycleEvidenceSource {
  /** Return the changes with structural task status in the resolved scope. */
  list(scope: WorkflowScope): Promise<ChangeSummary[]>;
  /** Return the artifact status graph of a change in the resolved scope. */
  status(scope: WorkflowScope, changeName: string): Promise<ChangeStatus>;
}

/** Reads one canonical artifact file; resolves `null` when unavailable. */
export type LifecycleArtifactReader = (path: string) => Promise<string | null>;

/**
 * The default reader: a UTF-8 file read that resolves `null` for any path
 * that cannot be read, so missing evidence stays a structural absence.
 */
export const defaultLifecycleArtifactReader: LifecycleArtifactReader = async (
  path,
) => {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
};

/**
 * The Goulart schema artifact id for each planning evidence artifact. The
 * schema is a core-owned asset, so these ids are core knowledge, not backend
 * knowledge.
 */
const PLANNING_ARTIFACT_SCHEMA_IDS: Readonly<Record<PlanningArtifactId, string>> =
  {
    proposal: "proposal",
    specs: "specs",
    design: "design",
    testPlan: "test-plan",
    tasks: "tasks",
  };

/** The Goulart schema artifact ids of the three canonical review artifacts. */
const REVIEW_ARTIFACT_SCHEMA_IDS: Readonly<
  Record<"planReview" | "codeReview" | "verify", string>
> = {
  planReview: "plan-review",
  codeReview: "code-review",
  verify: "verify",
};

/** Completeness of one planning artifact from the status graph, conservatively. */
function planningArtifactCompleteness(
  status: ChangeStatus,
  artifactId: PlanningArtifactId,
): PlanningArtifactCompleteness {
  const schemaId = PLANNING_ARTIFACT_SCHEMA_IDS[artifactId];
  return status.artifactStatuses[schemaId] === "done"
    ? "complete"
    : "incomplete";
}

function incompletePlanningArtifacts(): Record<
  PlanningArtifactId,
  PlanningArtifactCompleteness
> {
  return {
    proposal: "incomplete",
    specs: "incomplete",
    design: "incomplete",
    testPlan: "incomplete",
    tasks: "incomplete",
  };
}

/**
 * Reads one canonical review artifact through the status graph's resolved
 * paths and extracts its recorded evidence. Returns `null` when the artifact
 * has no resolved path or the file cannot be read: missing evidence is never
 * inferred.
 */
async function extractReviewArtifact<T>(
  status: ChangeStatus,
  schemaId: string,
  extractor: (source: string) => T,
  reader: LifecycleArtifactReader,
): Promise<T | null> {
  const path = status.artifactPaths[schemaId]?.existingOutputPaths[0];
  if (path === undefined) {
    return null;
  }
  const source = await reader(path);
  return source === null ? null : extractor(source);
}

/** Resolved canonical artifact paths reported through unresolved gates. */
function evidencePathsFor(
  status: ChangeStatus,
): Partial<Record<LifecycleEvidencePath, string>> {
  const paths: Partial<Record<LifecycleEvidencePath, string>> = {};
  const setPath = (key: LifecycleEvidencePath, schemaId: string): void => {
    const path = status.artifactPaths[schemaId]?.resolvedOutputPath;
    if (path !== undefined) {
      paths[key] = path;
    }
  };
  for (const artifactId of Object.keys(
    PLANNING_ARTIFACT_SCHEMA_IDS,
  ) as PlanningArtifactId[]) {
    setPath(artifactId, PLANNING_ARTIFACT_SCHEMA_IDS[artifactId]);
  }
  for (const key of Object.keys(
    REVIEW_ARTIFACT_SCHEMA_IDS,
  ) as Array<"planReview" | "codeReview" | "verify">) {
    setPath(key, REVIEW_ARTIFACT_SCHEMA_IDS[key]);
  }
  return paths;
}

/**
 * Assemble the structural `LifecycleEvidence` for one change from the engine
 * primitives exposed through the source ports. Never mutates artifacts and
 * never reads anything but the canonical artifact files the status graph
 * resolves.
 */
export async function collectLifecycleEvidence(
  source: LifecycleEvidenceSource,
  scope: WorkflowScope,
  changeName: string,
  reader: LifecycleArtifactReader = defaultLifecycleArtifactReader,
): Promise<LifecycleEvidence> {
  const summaries = await source.list(scope);
  const summary = summaries.find((entry) => entry.name === changeName);
  if (summary === undefined) {
    // No change exists in the resolved scope: the resolver reports the
    // NO_CHANGE gate; no further evidence is collected.
    return {
      changeName,
      changeExists: false,
      planningArtifacts: incompletePlanningArtifacts(),
      planReview: null,
      taskState: { total: 0, checked: 0 },
      codeReview: null,
      verify: null,
      archive: null,
    };
  }

  const status = await source.status(scope, changeName);
  const [planReview, codeReview, verify] = await Promise.all([
    extractReviewArtifact(
      status,
      REVIEW_ARTIFACT_SCHEMA_IDS.planReview,
      extractPlanReviewEvidence,
      reader,
    ),
    extractReviewArtifact(
      status,
      REVIEW_ARTIFACT_SCHEMA_IDS.codeReview,
      extractCodeReviewEvidence,
      reader,
    ),
    extractReviewArtifact(
      status,
      REVIEW_ARTIFACT_SCHEMA_IDS.verify,
      extractVerifyEvidence,
      reader,
    ),
  ]);

  return {
    changeName,
    changeExists: true,
    planningArtifacts: {
      proposal: planningArtifactCompleteness(status, "proposal"),
      specs: planningArtifactCompleteness(status, "specs"),
      design: planningArtifactCompleteness(status, "design"),
      testPlan: planningArtifactCompleteness(status, "testPlan"),
      tasks: planningArtifactCompleteness(status, "tasks"),
    },
    planReview,
    taskState: {
      total: summary.totalTasks,
      checked: summary.completedTasks,
    },
    codeReview,
    verify,
    archive: null,
    evidencePaths: evidencePathsFor(status),
  };
}

/**
 * Produce the contract-version-1 `LifecycleDecision` for one change by
 * collecting its structural evidence and evaluating the deterministic
 * transition contract. The decision is read-only: it never mutates artifacts
 * or backend state.
 */
export async function decideLifecycle(
  source: LifecycleEvidenceSource,
  scope: WorkflowScope,
  changeName: string,
  reader: LifecycleArtifactReader = defaultLifecycleArtifactReader,
): Promise<LifecycleDecision> {
  const evidence = await collectLifecycleEvidence(
    source,
    scope,
    changeName,
    reader,
  );
  return evaluateLifecycle(evidence);
}
