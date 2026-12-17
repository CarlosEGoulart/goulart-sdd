import { describe, expect, it } from "vitest";
import {
  WORKFLOW_ENGINE_METHODS,
  WorkflowScopeError,
  assertWorkflowScope,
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
 * A contract probe that records every resolved scope it receives. It is
 * deliberately implementation-independent: the test exercises the public
 * WorkflowEngine/WorkflowScope contract, not an OpenSpec backend.
 */
class ContractProbeEngine implements WorkflowEngine {
  readonly receivedScopes: WorkflowScope[] = [];

  async resolveScope(input: {
    root?: string;
    storeId?: string;
  }): Promise<WorkflowScope> {
    if (input.root === undefined || input.root.trim() === "") {
      throw new WorkflowScopeError(
        "No authoritative planning root was supplied for the requested scope.",
        { requestedRoot: input.root ?? null },
      );
    }

    const scope: WorkflowScope = input.storeId === undefined
      ? { rootPath: input.root }
      : { rootPath: input.root, storeId: input.storeId };
    this.receivedScopes.push(scope);
    return scope;
  }

  async prepareBackend(scope: WorkflowScope): Promise<BackendPreparation> {
    this.receivedScopes.push(scope);
    return {
      rootPath: scope.rootPath,
      schemaName: "goulart-sdd",
      managedFiles: [],
      contextPreserved: true,
    };
  }

  async getContext(scope: WorkflowScope): Promise<WorkflowContext> {
    this.receivedScopes.push(scope);
    return {
      rootPath: scope.rootPath,
      ...(scope.storeId === undefined ? {} : { storeId: scope.storeId }),
      planningHome: {
        kind: "repo",
        root: scope.rootPath,
        changesDir: `${scope.rootPath}/openspec/changes`,
      },
      projectContext: "",
      rules: {},
      backend: { name: "openspec", version: "1.13.0" },
    };
  }

  async listStores(scope: WorkflowScope): Promise<StoreSummary[]> {
    this.receivedScopes.push(scope);
    return scope.storeId === undefined
      ? []
      : [{ id: scope.storeId, root: scope.rootPath }];
  }

  async createChange(
    scope: WorkflowScope,
    name: string,
    schemaName: string,
  ): Promise<ChangeHandle> {
    this.receivedScopes.push(scope);
    return {
      name,
      changeRoot: `${scope.rootPath}/openspec/changes/${name}`,
      schemaName,
    };
  }

  async listChanges(scope: WorkflowScope): Promise<ChangeSummary[]> {
    this.receivedScopes.push(scope);
    return [];
  }

  async getStatus(scope: WorkflowScope, name: string): Promise<ChangeStatus> {
    this.receivedScopes.push(scope);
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
    this.receivedScopes.push(scope);
    return {
      artifactId,
      instruction: `instructions for ${name}`,
      template: "",
      context: "",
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
    this.receivedScopes.push(scope);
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
    this.receivedScopes.push(scope);
    return {
      changeName: name,
      specSync: { updated: false },
      completed: true,
      warnings: [],
    };
  }
}

describe("WorkflowEngine contract", () => {
  it("interfaceExportsAllMethods", () => {
    expect(WORKFLOW_ENGINE_METHODS).toEqual([
      "resolveScope",
      "prepareBackend",
      "getContext",
      "listStores",
      "createChange",
      "listChanges",
      "getStatus",
      "getInstructions",
      "validateArtifact",
      "archiveChange",
    ]);
  });

  it("propagatesExplicitRoot", async () => {
    const engine = new ContractProbeEngine();
    const rootPath = "/explicit/planning/home";

    const scope = await engine.resolveScope({ root: rootPath });
    await engine.prepareBackend(scope);
    await engine.getContext(scope);
    await engine.listStores(scope);
    await engine.createChange(scope, "change", "goulart-sdd");
    await engine.listChanges(scope);
    await engine.getStatus(scope, "change");
    await engine.getInstructions(scope, "change", "tasks");
    await engine.validateArtifact(scope, "change", "tasks");
    await engine.archiveChange(scope, "change");

    expect(scope.rootPath).toBe(rootPath);
    expect(scope.storeId).toBeUndefined();
    expect(engine.receivedScopes).toHaveLength(10);
    expect(engine.receivedScopes.every((item) => item === scope)).toBe(true);
  });

  it("propagatesExplicitStore", async () => {
    const engine = new ContractProbeEngine();
    const rootPath = "/explicit/store/root";
    const storeId = "registered-store";

    const scope = await engine.resolveScope({ root: rootPath, storeId });
    await engine.prepareBackend(scope);
    await engine.getContext(scope);
    await engine.listStores(scope);
    await engine.createChange(scope, "change", "goulart-sdd");
    await engine.listChanges(scope);
    await engine.getStatus(scope, "change");
    await engine.getInstructions(scope, "change", "tasks");
    await engine.validateArtifact(scope, "change", "tasks");
    await engine.archiveChange(scope, "change");

    expect(scope).toEqual({ rootPath, storeId });
    expect(engine.receivedScopes).toHaveLength(10);
    expect(engine.receivedScopes.every((item) => item === scope)).toBe(true);
  });

  it("reportsMissingScope", async () => {
    const engine = new ContractProbeEngine();

    await expect(engine.resolveScope({})).rejects.toMatchObject({
      name: "WorkflowScopeError",
      code: "NO_SCOPE",
    });
    expect(() => assertWorkflowScope({ rootPath: "   " })).toThrow(
      WorkflowScopeError,
    );
    expect(engine.receivedScopes).toEqual([]);
  });
});
