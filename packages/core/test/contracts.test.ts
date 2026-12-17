import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  errorEnvelope,
  successEnvelope,
  type ArchiveResult,
  type ArtifactInstructions,
  type BackendPreparation,
  type ChangeHandle,
  type ChangeStatus,
  type ChangeSummary,
  type LifecycleDecision,
  type StoreSummary,
  type ValidationResult,
  type WorkflowContext,
} from "@goulart-sdd/core";

// Contract version 1 golden fixtures live on disk as real JSON so they are
// independently inspectable and evaluatable, not inlined placeholders.
const fixturesRoot = resolve(
  process.cwd(),
  "packages/core/test/fixtures/contracts",
);

function loadGoldenFixture(relativePath: string): unknown {
  const absolutePath = resolve(fixturesRoot, relativePath);
  return JSON.parse(readFileSync(absolutePath, "utf8")) as unknown;
}

function loadGoldenFixtureAs<T>(relativePath: string): T {
  return loadGoldenFixture(relativePath) as T;
}

function runtimeTypeOf(value: unknown): string {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return "array";
  }
  return typeof value;
}

/**
 * Runtime shape freeze: a golden fixture must carry exactly the frozen
 * contract-version-1 key set with the expected top-level field types. Any
 * added, removed, or retyped field fails this check and forces an explicit
 * contract review.
 */
function expectFrozenObject(
  fixture: unknown,
  frozenTypes: Record<string, string>,
  label: string,
): void {
  expect(runtimeTypeOf(fixture), `${label}: fixture must be an object`).toBe(
    "object",
  );
  const record = fixture as Record<string, unknown>;
  expect(
    Object.keys(record).sort(),
    `${label}: frozen key set must match contract version 1`,
  ).toEqual(Object.keys(frozenTypes).sort());
  for (const [key, expectedType] of Object.entries(frozenTypes)) {
    expect(runtimeTypeOf(record[key]), `${label}: type of "${key}"`).toBe(
      expectedType,
    );
  }
}

describe("contract version 1 operation payloads", () => {
  it("goldenFixturesFreezeOperationPayloads", () => {
    const backendPreparation = loadGoldenFixtureAs<BackendPreparation>(
      "payloads/backend-preparation.json",
    );
    expectFrozenObject(
      backendPreparation,
      {
        rootPath: "string",
        schemaName: "string",
        managedFiles: "array",
        contextPreserved: "boolean",
      },
      "backend-preparation",
    );

    const workflowContext = loadGoldenFixtureAs<WorkflowContext>(
      "payloads/workflow-context.json",
    );
    expectFrozenObject(
      workflowContext,
      {
        rootPath: "string",
        storeId: "string",
        planningHome: "object",
        projectContext: "string",
        rules: "object",
        backend: "object",
      },
      "workflow-context",
    );

    const storeSummary = loadGoldenFixtureAs<StoreSummary>(
      "payloads/store-summary.json",
    );
    expectFrozenObject(
      storeSummary,
      { id: "string", root: "string", metadataPath: "string" },
      "store-summary",
    );

    const changeHandle = loadGoldenFixtureAs<ChangeHandle>(
      "payloads/change-handle.json",
    );
    expectFrozenObject(
      changeHandle,
      { name: "string", changeRoot: "string", schemaName: "string" },
      "change-handle",
    );

    const changeSummary = loadGoldenFixtureAs<ChangeSummary>(
      "payloads/change-summary.json",
    );
    expectFrozenObject(
      changeSummary,
      {
        name: "string",
        status: "string",
        completedTasks: "number",
        totalTasks: "number",
        lastModified: "string",
      },
      "change-summary",
    );

    const changeStatus = loadGoldenFixtureAs<ChangeStatus>(
      "payloads/change-status.json",
    );
    expectFrozenObject(
      changeStatus,
      {
        name: "string",
        schemaName: "string",
        planningHome: "object",
        changeRoot: "string",
        artifactPaths: "object",
        artifactStatuses: "object",
        actionContext: "object",
        isPlanningComplete: "boolean",
      },
      "change-status",
    );

    const artifactInstructions = loadGoldenFixtureAs<ArtifactInstructions>(
      "payloads/artifact-instructions.json",
    );
    expectFrozenObject(
      artifactInstructions,
      {
        artifactId: "string",
        instruction: "string",
        template: "string",
        context: "string",
        rules: "object",
        dependencies: "object",
        skipped: "boolean",
        warnings: "array",
      },
      "artifact-instructions",
    );

    const validationResult = loadGoldenFixtureAs<ValidationResult>(
      "payloads/validation-result.json",
    );
    expectFrozenObject(
      validationResult,
      {
        changeName: "string",
        artifactId: "string",
        artifactReady: "boolean",
        deltaSpecsValid: "boolean",
        issues: "array",
      },
      "validation-result",
    );

    const archiveResult = loadGoldenFixtureAs<ArchiveResult>(
      "payloads/archive-result.json",
    );
    expectFrozenObject(
      archiveResult,
      {
        changeName: "string",
        archivedPath: "string",
        specSync: "object",
        completed: "boolean",
        warnings: "array",
      },
      "archive-result",
    );

    const lifecycleDecision = loadGoldenFixtureAs<LifecycleDecision>(
      "payloads/lifecycle-decision.json",
    );
    expectFrozenObject(
      lifecycleDecision,
      {
        changeName: "string",
        stage: "string",
        allowedActions: "array",
        unresolvedGates: "array",
        evidence: "object",
      },
      "lifecycle-decision",
    );
  });
});

describe("contract version 1 envelopes", () => {
  it("successUsesVersionedEnvelope", () => {
    const context = loadGoldenFixtureAs<WorkflowContext>(
      "payloads/workflow-context.json",
    );
    const envelope = successEnvelope("context", context);

    expect(envelope.contractVersion).toBe(1);
    expect(envelope.operation).toBe("context");
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toEqual(context);
    expect(envelope.error).toBeUndefined();
    expect(envelope).toEqual(loadGoldenFixture("envelopes/success.json"));
  });

  it("errorUsesVersionedEnvelope", () => {
    const envelope = errorEnvelope("context", {
      code: "NO_SCOPE",
      message: "No authoritative planning root was found for the requested scope.",
      details: { requestedRoot: "/workspaces/does-not-exist" },
    });

    expect(envelope.contractVersion).toBe(1);
    expect(envelope.operation).toBe("context");
    expect(envelope.ok).toBe(false);
    expect(envelope.error?.code).toBe("NO_SCOPE");
    expect(typeof envelope.error?.message).toBe("string");
    expect(envelope.data).toBeUndefined();
    expect(envelope).toEqual(loadGoldenFixture("envelopes/error.json"));
  });
});

describe("contract version 1 data contracts", () => {
  it("contextUsesStableDataContract", () => {
    const context = loadGoldenFixtureAs<WorkflowContext>(
      "payloads/workflow-context.json",
    );

    expect(context.rootPath).toBe("/workspaces/goulart-sdd");
    expect(context.storeId).toBe("repo");
    expect(context.planningHome.kind).toBe("repo");
    expect(context.planningHome.root).toBe("/workspaces/goulart-sdd");
    expect(
      context.planningHome.changesDir,
    ).toBe("/workspaces/goulart-sdd/openspec/changes");
    expect(typeof context.projectContext).toBe("string");
    expect(runtimeTypeOf(context.rules)).toBe("object");
    expect(context.backend.name).toBe("openspec");
    expect(context.backend.version).toBe("1.13.0");
  });

  it("archiveUsesStableDataContract", () => {
    const result = loadGoldenFixtureAs<ArchiveResult>(
      "payloads/archive-result.json",
    );

    expect(result.changeName).toBe("v0-2-cli-installer");
    expect(typeof result.archivedPath).toBe("string");
    expect(result.specSync.updated).toBe(true);
    expect(result.specSync.totals?.added).toBe(2);
    expect(result.specSync.totals?.modified).toBe(1);
    expect(result.specSync.totals?.removed).toBe(0);
    expect(result.specSync.totals?.renamed).toBe(0);
    expect(result.completed).toBe(true);
    expect(Array.isArray(result.warnings)).toBe(true);
  });

  it("lifecycleUsesStableDataContract", () => {
    const decision = loadGoldenFixtureAs<LifecycleDecision>(
      "payloads/lifecycle-decision.json",
    );

    expect(decision.changeName).toBe("v0-2-cli-installer");
    expect(decision.stage).toBe("implementation");
    expect(Array.isArray(decision.allowedActions)).toBe(true);
    const gate = decision.unresolvedGates[0];
    expect(gate?.id).toBe("TASKS_PENDING");
    expect(typeof gate?.message).toBe("string");
    expect(gate?.evidencePath).toContain("tasks.md");
    expect(runtimeTypeOf(decision.evidence)).toBe("object");
  });
});