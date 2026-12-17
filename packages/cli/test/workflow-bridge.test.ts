import { describe, expect, it } from "vitest";
import {
  WorkflowService,
  successEnvelope,
  type ArchiveResult,
  type ArtifactInstructions,
  type BackendPreparation,
  type ChangeHandle,
  type ChangeStatus,
  type ChangeSummary,
  type StoreSummary,
  type ValidationResult,
  type WorkflowContext,
  type WorkflowEngine,
  type WorkflowScope,
} from "@goulart-sdd/core";

/**
 * A backend-neutral mock used to prove that the CLI bridge contract does not
 * depend on OpenSpec-specific behavior. The real command wiring is introduced
 * by the later workflow-bridge tasks; this test freezes the service and
 * envelope contract available to that wiring.
 */
class MockWorkflowEngine implements WorkflowEngine {
  async resolveScope(input: {
    root?: string;
    storeId?: string;
  }): Promise<WorkflowScope> {
    if (input.root === undefined || input.root.trim() === "") {
      throw new Error("mock engine requires an explicit root");
    }
    return input.storeId === undefined
      ? { rootPath: input.root }
      : { rootPath: input.root, storeId: input.storeId };
  }

  async prepareBackend(scope: WorkflowScope): Promise<BackendPreparation> {
    return {
      rootPath: scope.rootPath,
      schemaName: "goulart-sdd",
      managedFiles: [],
      contextPreserved: true,
    };
  }

  async getContext(scope: WorkflowScope): Promise<WorkflowContext> {
    return {
      rootPath: scope.rootPath,
      ...(scope.storeId === undefined ? {} : { storeId: scope.storeId }),
      planningHome: {
        kind: "repo",
        root: scope.rootPath,
        changesDir: `${scope.rootPath}/openspec/changes`,
      },
      projectContext: "mock project context",
      rules: {},
      backend: { name: "mock", version: "1.0.0" },
    };
  }

  async listStores(scope: WorkflowScope): Promise<StoreSummary[]> {
    return scope.storeId === undefined
      ? []
      : [{ id: scope.storeId, root: scope.rootPath }];
  }

  async createChange(
    scope: WorkflowScope,
    name: string,
    schemaName: string,
  ): Promise<ChangeHandle> {
    return {
      name,
      changeRoot: `${scope.rootPath}/openspec/changes/${name}`,
      schemaName,
    };
  }

  async listChanges(scope: WorkflowScope): Promise<ChangeSummary[]> {
    return [
      {
        name: "mock-change",
        status: "no-tasks",
        completedTasks: 0,
        totalTasks: 0,
      },
    ];
  }

  async getStatus(scope: WorkflowScope, name: string): Promise<ChangeStatus> {
    return {
      name,
      schemaName: "goulart-sdd",
      planningHome: {
        kind: "repo",
        root: scope.rootPath,
        changesDir: `${scope.rootPath}/openspec/changes`,
      },
      changeRoot: `${scope.rootPath}/openspec/changes/${name}`,
      artifactPaths: {},
      artifactStatuses: {},
      actionContext: {
        mode: "repo-local",
        sourceOfTruth: "repo",
        planningArtifacts: [],
        linkedContext: [],
        allowedEditRoots: [scope.rootPath],
        requiresAffectedAreaSelection: false,
        constraints: [],
      },
      isPlanningComplete: false,
    };
  }

  async getInstructions(
    scope: WorkflowScope,
    name: string,
    artifactId: string,
  ): Promise<ArtifactInstructions> {
    return {
      artifactId,
      instruction: `mock instructions for ${name}`,
      template: "mock template",
      context: "mock context",
      rules: { project: {}, artifact: [] },
      dependencies: {},
      warnings: [],
    };
  }

  async validateArtifact(
    scope: WorkflowScope,
    name: string,
    artifactId: string,
  ): Promise<ValidationResult> {
    return {
      changeName: name,
      artifactId,
      artifactReady: true,
      deltaSpecsValid: true,
      issues: [],
    };
  }

  async archiveChange(
    scope: WorkflowScope,
    name: string,
  ): Promise<ArchiveResult> {
    return {
      changeName: name,
      archivedPath: `${scope.rootPath}/openspec/changes/archive/${name}`,
      specSync: {
        updated: true,
        totals: { added: 1, modified: 0, removed: 0, renamed: 0 },
      },
      completed: true,
      warnings: [],
    };
  }
}

describe("CLI workflow bridge contract", () => {
  it("mockEnginePreservesContract", async () => {
    const service = new WorkflowService(new MockWorkflowEngine());
    const scope = await service.resolveScope({
      root: "/mock/planning/home",
      storeId: "mock-store",
    });

    const operations = {
      prepare: await service.prepare(scope),
      context: await service.context(scope),
      stores: await service.stores(scope),
      create: await service.create(scope, "mock-change", "goulart-sdd"),
      list: await service.list(scope),
      status: await service.status(scope, "mock-change"),
      instructions: await service.instructions(
        scope,
        "mock-change",
        "tasks",
      ),
      validate: await service.validate(scope, "mock-change", "tasks"),
      archive: await service.archive(scope, "mock-change"),
    } as const;

    for (const [operation, data] of Object.entries(operations)) {
      const envelope = successEnvelope(operation, data);
      expect(envelope).toMatchObject({
        contractVersion: 1,
        operation,
        ok: true,
      });
      expect(envelope.data).toBe(data);
      expect(envelope.error).toBeUndefined();
    }

    expect(operations.prepare).toMatchObject({
      rootPath: scope.rootPath,
      schemaName: "goulart-sdd",
    });
    expect(operations.context).toMatchObject({
      rootPath: scope.rootPath,
      storeId: "mock-store",
      backend: { name: "mock", version: "1.0.0" },
    });
    expect(operations.stores).toEqual([
      { id: "mock-store", root: scope.rootPath },
    ]);
    expect(operations.create).toMatchObject({
      name: "mock-change",
      schemaName: "goulart-sdd",
    });
    expect(operations.list).toEqual([
      {
        name: "mock-change",
        status: "no-tasks",
        completedTasks: 0,
        totalTasks: 0,
      },
    ]);
    expect(operations.status).toMatchObject({ name: "mock-change" });
    expect(operations.instructions).toMatchObject({
      artifactId: "tasks",
      instruction: "mock instructions for mock-change",
    });
    expect(operations.validate).toMatchObject({
      changeName: "mock-change",
      artifactId: "tasks",
      artifactReady: true,
      deltaSpecsValid: true,
    });
    expect(operations.archive).toMatchObject({
      changeName: "mock-change",
      completed: true,
      specSync: {
        updated: true,
        totals: { added: 1, modified: 0, removed: 0, renamed: 0 },
      },
    });
  });
});
