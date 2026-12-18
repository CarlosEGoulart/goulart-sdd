import { describe, expect, it } from "vitest";
import {
  WorkflowScopeError,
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
import { runCli } from "../src/index.js";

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

/**
 * Command-surface contract for the `goulart workflow` operation group
 * (cli-contract "Workflow bridge exposes stable engine operations", TP-009
 * through TP-011).
 *
 * The tests exercise the real CLI runner in-process with an injected
 * backend-neutral mock engine, so they assert observable behavior — the
 * advertised operation set, the versioned JSON envelopes for status,
 * context, and stores, and the structured failure envelope — without
 * spawning a process, touching a real backend, or calling process.exit.
 */

/** The ten operations the workflow command group SHALL expose. */
const WORKFLOW_OPERATION_NAMES = [
  "prepare",
  "context",
  "stores",
  "create",
  "list",
  "status",
  "instructions",
  "validate",
  "lifecycle",
  "archive",
] as const;

const MOCK_ROOT = "/mock/planning/home";
const MOCK_STORE = "mock-store";
const MOCK_CHANGE = "mock-change";
const CURRENT_NODE = process.versions.node;

/**
 * Mock engine variant whose scope resolution succeeds without an explicit
 * requested root, so the command surface can be exercised hermetically while
 * every delegated operation still flows through the real WorkflowService.
 */
class FixedScopeWorkflowEngine extends MockWorkflowEngine {
  override async resolveScope(): Promise<WorkflowScope> {
    return { rootPath: MOCK_ROOT, storeId: MOCK_STORE };
  }
}

/** Mock engine variant that rejects scope resolution with NO_SCOPE. */
class ScopeFailingWorkflowEngine extends MockWorkflowEngine {
  override async resolveScope(): Promise<WorkflowScope> {
    throw new WorkflowScopeError(
      "No authoritative planning root was found for the requested scope.",
      { requested: {} },
    );
  }
}

interface CapturedBridgeRun {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

async function runBridge(
  argv: readonly string[],
  engine: WorkflowEngine,
): Promise<CapturedBridgeRun> {
  let stdout = "";
  let stderr = "";
  // Awaited so the helper stays valid whether the runner resolves
  // synchronously or asynchronously.
  const result = await runCli(argv, {
    nodeVersion: CURRENT_NODE,
    workflowEngine: engine,
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    },
  });
  return { exitCode: result.exitCode, stdout, stderr };
}

describe("goulart workflow bridge command surface", () => {
  it("listsAllWorkflowOperations", async () => {
    // cli-contract "Complete operation set": `goulart workflow --help`
    // lists all ten supported operations, each with a brief description.
    const help = await runBridge(["workflow", "--help"], new MockWorkflowEngine());
    expect(help.exitCode).toBe(0);
    expect(help.stderr).toBe("");

    // Command entries are indented exactly two spaces; wrapped description
    // continuation lines align deeper, so raw indentation (not trimmed
    // text) identifies each advertised operation.
    const helpLines = help.stdout.split("\n");
    for (const operation of WORKFLOW_OPERATION_NAMES) {
      const matches = helpLines.filter(
        (line) =>
          line === `  ${operation}` || line.startsWith(`  ${operation} `),
      );
      expect(matches.length, `workflow --help lists ${operation}`).toBe(1);
      // Every advertised operation carries a brief description.
      const description = (matches[0] ?? "")
        .slice(`  ${operation}`.length)
        .trim();
      expect(description.length, `${operation} has a description`).toBeGreaterThan(0);
    }
  });

  it("returnsWorkflowStatusJson", async () => {
    // cli-contract "Workflow status in JSON": `goulart workflow status
    // --change <name> --json` prints the backend-neutral status document
    // in the versioned envelope and exits with code 0.
    const run = await runBridge(
      ["workflow", "status", "--change", MOCK_CHANGE, "--json"],
      new FixedScopeWorkflowEngine(),
    );
    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe("");

    const envelope = JSON.parse(run.stdout) as {
      contractVersion: number;
      operation: string;
      ok: boolean;
      data?: ChangeStatus;
      error?: unknown;
    };
    expect(envelope).toMatchObject({
      contractVersion: 1,
      operation: "status",
      ok: true,
    });
    expect(envelope.error).toBeUndefined();
    expect(envelope.data).toMatchObject({
      name: MOCK_CHANGE,
      schemaName: "goulart-sdd",
      planningHome: { kind: "repo", root: MOCK_ROOT },
      changeRoot: `${MOCK_ROOT}/openspec/changes/${MOCK_CHANGE}`,
      isPlanningComplete: false,
    });
  });

  it("returnsContextAndStoresJson", async () => {
    // cli-contract "Workflow context and stores": the bridge returns the
    // resolved planning context or registered stores in the versioned
    // envelope without exposing a backend-specific command. JSON output is
    // the default; `--json` is accepted for explicitness.
    const context = await runBridge(
      ["workflow", "context", "--json"],
      new FixedScopeWorkflowEngine(),
    );
    expect(context.exitCode).toBe(0);
    expect(context.stderr).toBe("");
    const contextEnvelope = JSON.parse(context.stdout) as {
      contractVersion: number;
      operation: string;
      ok: boolean;
      data?: WorkflowContext;
      error?: unknown;
    };
    expect(contextEnvelope).toMatchObject({
      contractVersion: 1,
      operation: "context",
      ok: true,
    });
    expect(contextEnvelope.error).toBeUndefined();
    expect(contextEnvelope.data).toMatchObject({
      rootPath: MOCK_ROOT,
      storeId: MOCK_STORE,
      planningHome: { kind: "repo", root: MOCK_ROOT },
      projectContext: "mock project context",
      backend: { name: "mock", version: "1.0.0" },
    });

    const stores = await runBridge(
      ["workflow", "stores", "--json"],
      new FixedScopeWorkflowEngine(),
    );
    expect(stores.exitCode).toBe(0);
    expect(stores.stderr).toBe("");
    const storesEnvelope = JSON.parse(stores.stdout) as {
      contractVersion: number;
      operation: string;
      ok: boolean;
      data?: StoreSummary[];
      error?: unknown;
    };
    expect(storesEnvelope).toMatchObject({
      contractVersion: 1,
      operation: "stores",
      ok: true,
    });
    expect(storesEnvelope.error).toBeUndefined();
    expect(storesEnvelope.data).toEqual([
      { id: MOCK_STORE, root: MOCK_ROOT },
    ]);

    // JSON is the default output: the same operation without `--json`
    // produces the identical envelope.
    const plain = await runBridge(
      ["workflow", "context"],
      new FixedScopeWorkflowEngine(),
    );
    expect(plain.exitCode).toBe(0);
    expect(JSON.parse(plain.stdout)).toEqual(contextEnvelope);
  });

  it("returnsErrorEnvelopeForOperationFailure", async () => {
    // Related to TP-010/TP-011 and the versioned data-contract requirement:
    // a failed workflow operation writes the same envelope with `ok: false`
    // and a stable structured error to stderr and exits non-zero.
    const run = await runBridge(
      ["workflow", "context", "--json"],
      new ScopeFailingWorkflowEngine(),
    );
    expect(run.exitCode).toBe(1);
    expect(run.stdout).toBe("");

    const envelope = JSON.parse(run.stderr) as {
      contractVersion: number;
      operation: string;
      ok: boolean;
      data?: unknown;
      error?: { code: string; message: string };
    };
    expect(envelope).toMatchObject({
      contractVersion: 1,
      operation: "context",
      ok: false,
    });
    expect(envelope.data).toBeUndefined();
    expect(envelope.error?.code).toBe("NO_SCOPE");
    expect(envelope.error?.message).toContain("planning root");
  });
});
