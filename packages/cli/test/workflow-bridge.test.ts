import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  WorkflowScopeError,
  WorkflowService,
  successEnvelope,
  type ArchiveResult,
  type ArtifactInstructions,
  type ArtifactPathEntry,
  type ArtifactStatus,
  type BackendPreparation,
  type ChangeHandle,
  type ChangeStatus,
  type ChangeSummary,
  type LifecycleDecision,
  type StoreSummary,
  type ValidationResult,
  type WorkflowContext,
  type WorkflowEngine,
  type WorkflowScope,
  type WorkflowScopeInput,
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

/**
 * Operation contract for scope selection, lifecycle, archive, unsupported
 * operations, and core-service delegation (cli-contract "Workflow bridge
 * exposes stable engine operations" TP-012 through TP-015 and
 * workflow-engine "Adapter bridge is backend-neutral" TP-158).
 *
 * The tests exercise the real CLI runner in-process against a recording mock
 * engine backed by deterministic fixture artifacts, asserting the observable
 * bridge behavior: explicit `--dir`/`--store` scope resolution and
 * propagation, the versioned lifecycle/archive envelopes, the lifecycle
 * gate for mutating archive, actionable rejection outside the documented
 * operation set, and delegation of every executable operation through the
 * core workflow service.
 */

/** A permissive plan-review artifact satisfying the canonical marker contract. */
const PERMISSIVE_PLAN_REVIEW = `# Plan Review

## Verdict

**APPROVE**

## Required Changes

None.

## Human Decision

**STATUS:** ACCEPTED

**Review Freshness:** FRESH
`;

/** A permissive code-review artifact: APPROVE with no findings. */
const PERMISSIVE_CODE_REVIEW = `# Code Review

## Verdict

**APPROVE**

## Required Changes

None.
`;

/** A consistent fresh PASS verify result. */
const FRESH_PASSING_VERIFY = `# Verify

## Decision

**DECISION:** PASS

**Blocking Finding Count:** 0

**Warning Count:** 0

### Code Review Staleness

**Freshness Result:** FRESH
`;

/** One recorded engine primitive call with its inputs, scope, and result. */
interface RecordedCall {
  method: string;
  scope?: WorkflowScope;
  input?: WorkflowScopeInput;
  args?: readonly string[];
  result?: unknown;
}

/** Canonical review artifact fixture files exposed by the fixture engine. */
interface FixtureReviews {
  readonly planReviewPath?: string;
  readonly codeReviewPath?: string;
  readonly verifyPath?: string;
}

interface FixtureEngineOptions {
  readonly completedTasks: number;
  readonly totalTasks: number;
  readonly reviews: FixtureReviews;
}

/**
 * Mock engine variant that reports one configurable change with deterministic
 * structural evidence (task state and canonical review artifacts resolved from
 * fixture files) and records every primitive call with the scope it received.
 * It drives the bridge's lifecycle composition and archive gate through the
 * real WorkflowService without any backend process.
 */
class FixtureRecordingEngine extends MockWorkflowEngine {
  readonly calls: RecordedCall[] = [];
  private readonly options: FixtureEngineOptions;

  constructor(options: FixtureEngineOptions) {
    super();
    this.options = options;
  }

  override async resolveScope(input: WorkflowScopeInput): Promise<WorkflowScope> {
    const rootPath = input.root ?? MOCK_ROOT;
    const result: WorkflowScope =
      input.storeId === undefined
        ? { rootPath }
        : { rootPath, storeId: input.storeId };
    this.calls.push({ method: "resolveScope", input, result });
    return result;
  }

  override async prepareBackend(scope: WorkflowScope): Promise<BackendPreparation> {
    const result = await super.prepareBackend(scope);
    this.calls.push({ method: "prepareBackend", scope, result });
    return result;
  }

  override async getContext(scope: WorkflowScope): Promise<WorkflowContext> {
    const result = await super.getContext(scope);
    this.calls.push({ method: "getContext", scope, result });
    return result;
  }

  override async listStores(scope: WorkflowScope): Promise<StoreSummary[]> {
    const result = await super.listStores(scope);
    this.calls.push({ method: "listStores", scope, result });
    return result;
  }

  override async listChanges(scope: WorkflowScope): Promise<ChangeSummary[]> {
    const { completedTasks, totalTasks } = this.options;
    const status =
      totalTasks === 0
        ? "no-tasks"
        : completedTasks >= totalTasks
          ? "complete"
          : "in-progress";
    const result: ChangeSummary[] = [
      { name: MOCK_CHANGE, status, completedTasks, totalTasks },
    ];
    this.calls.push({ method: "listChanges", scope, result });
    return result;
  }

  override async getStatus(scope: WorkflowScope, name: string): Promise<ChangeStatus> {
    const { reviews } = this.options;
    const artifactPaths: Record<string, ArtifactPathEntry> = {};
    const artifactStatuses: Record<string, ArtifactStatus> = {
      proposal: "done",
      specs: "done",
      design: "done",
      "test-plan": "done",
      tasks: "done",
    };
    const registerReview = (
      artifactId: string,
      fileName: string,
      path: string | undefined,
    ): void => {
      if (path === undefined) return;
      artifactPaths[artifactId] = {
        outputPath: `openspec/changes/${name}/${fileName}`,
        resolvedOutputPath: path,
        existingOutputPaths: [path],
      };
      artifactStatuses[artifactId] = "done";
    };
    registerReview("plan-review", "plan-review.md", reviews.planReviewPath);
    registerReview("code-review", "code-review.md", reviews.codeReviewPath);
    registerReview("verify", "verify.md", reviews.verifyPath);

    const result: ChangeStatus = {
      name,
      schemaName: "goulart-sdd",
      planningHome: {
        kind: "repo",
        root: scope.rootPath,
        changesDir: `${scope.rootPath}/openspec/changes`,
      },
      changeRoot: `${scope.rootPath}/openspec/changes/${name}`,
      artifactPaths,
      artifactStatuses,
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
    this.calls.push({ method: "getStatus", scope, args: [name], result });
    return result;
  }

  override async getInstructions(
    scope: WorkflowScope,
    name: string,
    artifactId: string,
  ): Promise<ArtifactInstructions> {
    const result = await super.getInstructions(scope, name, artifactId);
    this.calls.push({
      method: "getInstructions",
      scope,
      args: [name, artifactId],
      result,
    });
    return result;
  }

  override async validateArtifact(
    scope: WorkflowScope,
    name: string,
    artifactId: string,
  ): Promise<ValidationResult> {
    const result = await super.validateArtifact(scope, name, artifactId);
    this.calls.push({
      method: "validateArtifact",
      scope,
      args: [name, artifactId],
      result,
    });
    return result;
  }

  override async archiveChange(
    scope: WorkflowScope,
    name: string,
  ): Promise<ArchiveResult> {
    const result = await super.archiveChange(scope, name);
    this.calls.push({ method: "archiveChange", scope, args: [name], result });
    return result;
  }
}

describe("goulart workflow bridge operations", () => {
  const fixtureRoots: string[] = [];

  afterEach(async () => {
    const roots = fixtureRoots.splice(0, fixtureRoots.length);
    await Promise.all(
      roots.map((root) => rm(root, { recursive: true, force: true })),
    );
  });

  async function createFixtureRoot(): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "goulart-workflow-bridge-"));
    fixtureRoots.push(root);
    return root;
  }

  async function writeReviewFixtures(
    fixtureRoot: string,
  ): Promise<Required<FixtureReviews>> {
    const planReviewPath = join(fixtureRoot, "plan-review.md");
    const codeReviewPath = join(fixtureRoot, "code-review.md");
    const verifyPath = join(fixtureRoot, "verify.md");
    await writeFile(planReviewPath, PERMISSIVE_PLAN_REVIEW, "utf8");
    await writeFile(codeReviewPath, PERMISSIVE_CODE_REVIEW, "utf8");
    await writeFile(verifyPath, FRESH_PASSING_VERIFY, "utf8");
    return { planReviewPath, codeReviewPath, verifyPath };
  }

  function callsOf(engine: FixtureRecordingEngine, method: string): RecordedCall[] {
    return engine.calls.filter((call) => call.method === method);
  }

  it("resolvesAndPropagatesExplicitScope", async () => {
    // cli-contract "Workflow scope selection": an operation invoked with
    // --dir and/or --store resolves that root/store once and applies it to
    // the selected backend operation without falling back to the process
    // current directory or a default store.
    const engine = new FixtureRecordingEngine({
      completedTasks: 0,
      totalTasks: 0,
      reviews: {},
    });
    const run = await runBridge(
      [
        "workflow",
        "status",
        "--change",
        MOCK_CHANGE,
        "--dir",
        "/explicit/planning/root",
        "--store",
        "explicit-store",
        "--json",
      ],
      engine,
    );
    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe("");

    // The explicit scope is resolved exactly once from the explicit inputs.
    const resolveCalls = callsOf(engine, "resolveScope");
    expect(resolveCalls).toHaveLength(1);
    expect(resolveCalls[0]?.input).toEqual({
      root: "/explicit/planning/root",
      storeId: "explicit-store",
    });

    // The one resolved scope propagates to the backend operation.
    const statusCalls = callsOf(engine, "getStatus");
    expect(statusCalls).toHaveLength(1);
    expect(statusCalls[0]?.scope).toEqual({
      rootPath: "/explicit/planning/root",
      storeId: "explicit-store",
    });

    // The operation result reflects the explicit root: no cwd fallback.
    const envelope = JSON.parse(run.stdout) as {
      contractVersion: number;
      operation: string;
      ok: boolean;
      data?: ChangeStatus;
    };
    expect(envelope).toMatchObject({
      contractVersion: 1,
      operation: "status",
      ok: true,
    });
    expect(envelope.data?.changeRoot).toBe(
      "/explicit/planning/root/openspec/changes/mock-change",
    );

    // A second operation on the documented surface resolves the same
    // explicit scope once and propagates root and store to its operation.
    const storesRun = await runBridge(
      [
        "workflow",
        "stores",
        "--dir",
        "/explicit/planning/root",
        "--store",
        "explicit-store",
        "--json",
      ],
      engine,
    );
    expect(storesRun.exitCode).toBe(0);
    const storesEnvelope = JSON.parse(storesRun.stdout) as {
      ok: boolean;
      data?: StoreSummary[];
    };
    expect(storesEnvelope.data).toEqual([
      { id: "explicit-store", root: "/explicit/planning/root" },
    ]);
    expect(callsOf(engine, "resolveScope")).toHaveLength(2);
    expect(callsOf(engine, "listStores")[0]?.scope).toEqual({
      rootPath: "/explicit/planning/root",
      storeId: "explicit-store",
    });
  });

  it("returnsLifecycleDecisionJson", async () => {
    // cli-contract "Workflow lifecycle decision": `goulart workflow
    // lifecycle --change <name> --json` returns the current lifecycle
    // stage, unresolved gates, and allowed next Goulart actions in the
    // versioned envelope.
    const fixtureRoot = await createFixtureRoot();
    const reviews = await writeReviewFixtures(fixtureRoot);
    const engine = new FixtureRecordingEngine({
      completedTasks: 3,
      totalTasks: 5,
      reviews: { planReviewPath: reviews.planReviewPath },
    });
    const run = await runBridge(
      ["workflow", "lifecycle", "--change", MOCK_CHANGE, "--json"],
      engine,
    );
    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe("");

    const envelope = JSON.parse(run.stdout) as {
      contractVersion: number;
      operation: string;
      ok: boolean;
      data?: LifecycleDecision;
      error?: unknown;
    };
    expect(envelope).toMatchObject({
      contractVersion: 1,
      operation: "lifecycle",
      ok: true,
    });
    expect(envelope.error).toBeUndefined();
    expect(envelope.data).toMatchObject({
      changeName: MOCK_CHANGE,
      stage: "implementation",
      allowedActions: ["apply"],
    });
    // The decision is derived from the recorded structural evidence: two
    // pending tasks are reported as the unresolved gate.
    expect(envelope.data?.unresolvedGates.map((gate) => gate.id)).toEqual([
      "TASKS_PENDING",
    ]);
    expect(envelope.data?.evidence).toMatchObject({
      changeExists: true,
      completedTasks: 3,
      totalTasks: 5,
      planReviewVerdict: "APPROVE",
    });
  });

  it("returnsArchiveResultJson", async () => {
    // cli-contract "Workflow archive": the CLI delegates archive through
    // the configured engine and prints a structured result — only after the
    // lifecycle gate permits it. workflow-engine "Premature archive is
    // rejected": a blocked archive returns GATE_BLOCKED and mutates nothing.

    // Permitted path: a fully progressed change reaches archive-ready and
    // the engine's structured archive result is returned.
    const permittedRoot = await createFixtureRoot();
    const permittedReviews = await writeReviewFixtures(permittedRoot);
    const permittedEngine = new FixtureRecordingEngine({
      completedTasks: 5,
      totalTasks: 5,
      reviews: permittedReviews,
    });
    const run = await runBridge(
      ["workflow", "archive", "--change", MOCK_CHANGE, "--json"],
      permittedEngine,
    );
    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe("");
    const envelope = JSON.parse(run.stdout) as {
      contractVersion: number;
      operation: string;
      ok: boolean;
      data?: ArchiveResult;
      error?: unknown;
    };
    expect(envelope).toMatchObject({
      contractVersion: 1,
      operation: "archive",
      ok: true,
    });
    expect(envelope.error).toBeUndefined();
    expect(envelope.data).toMatchObject({
      changeName: MOCK_CHANGE,
      completed: true,
      specSync: {
        updated: true,
        totals: { added: 1, modified: 0, removed: 0, renamed: 0 },
      },
    });
    expect(callsOf(permittedEngine, "archiveChange")).toHaveLength(1);

    // Blocked path: an implementation-stage change is rejected by the
    // lifecycle gate with the stable GATE_BLOCKED code, and the backend
    // archive operation never runs (no mutation).
    const blockedEngine = new FixtureRecordingEngine({
      completedTasks: 3,
      totalTasks: 5,
      reviews: permittedReviews,
    });
    const blocked = await runBridge(
      ["workflow", "archive", "--change", MOCK_CHANGE, "--json"],
      blockedEngine,
    );
    expect(blocked.exitCode).toBe(1);
    expect(blocked.stdout).toBe("");
    const errorEnvelope = JSON.parse(blocked.stderr) as {
      contractVersion: number;
      operation: string;
      ok: boolean;
      data?: unknown;
      error?: {
        code: string;
        message: string;
        details?: {
          action: string;
          stage: string;
          unresolvedGateIds: string[];
        };
      };
    };
    expect(errorEnvelope).toMatchObject({
      contractVersion: 1,
      operation: "archive",
      ok: false,
    });
    expect(errorEnvelope.data).toBeUndefined();
    expect(errorEnvelope.error?.code).toBe("GATE_BLOCKED");
    expect(errorEnvelope.error?.details).toMatchObject({
      action: "archive",
      stage: "implementation",
      unresolvedGateIds: ["TASKS_PENDING"],
    });
    expect(callsOf(blockedEngine, "archiveChange")).toHaveLength(0);
  });

  it("rejectsUnsupportedWorkflowOperation", async () => {
    // cli-contract "Unsupported workflow operation": an operation outside
    // the documented set is rejected with an error listing the supported
    // operations and exit code 1.
    const run = await runBridge(
      ["workflow", "bogus-operation"],
      new MockWorkflowEngine(),
    );
    expect(run.exitCode).toBe(1);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("bogus-operation");
    for (const operation of WORKFLOW_OPERATION_NAMES) {
      expect(run.stderr, `error lists supported operation ${operation}`).toContain(
        operation,
      );
    }
  });

  it("delegatesThroughCoreService", async () => {
    // workflow-engine "Bridge delegates through core": every executable
    // workflow operation reaches the engine through the core workflow
    // service, and the envelope returns the engine result.
    const fixtureRoot = await createFixtureRoot();
    const reviews = await writeReviewFixtures(fixtureRoot);
    // No --dir/--store flags: the resolved scope carries the engine's
    // default root and never a default store.
    const resolvedScope: WorkflowScope = { rootPath: MOCK_ROOT };

    const directCases: ReadonlyArray<{
      readonly operation: string;
      readonly argv: readonly string[];
      readonly primitive: string;
    }> = [
      { operation: "prepare", argv: ["workflow", "prepare"], primitive: "prepareBackend" },
      { operation: "context", argv: ["workflow", "context"], primitive: "getContext" },
      { operation: "stores", argv: ["workflow", "stores"], primitive: "listStores" },
      { operation: "list", argv: ["workflow", "list"], primitive: "listChanges" },
      {
        operation: "status",
        argv: ["workflow", "status", "--change", MOCK_CHANGE],
        primitive: "getStatus",
      },
      {
        operation: "instructions",
        argv: ["workflow", "instructions", "tasks", "--change", MOCK_CHANGE],
        primitive: "getInstructions",
      },
      {
        operation: "validate",
        argv: ["workflow", "validate", "tasks", "--change", MOCK_CHANGE],
        primitive: "validateArtifact",
      },
    ];

    for (const testCase of directCases) {
      const engine = new FixtureRecordingEngine({
        completedTasks: 0,
        totalTasks: 0,
        reviews: {},
      });
      const run = await runBridge([...testCase.argv, "--json"], engine);
      expect(run.exitCode, `${testCase.operation} exits 0`).toBe(0);
      const envelope = JSON.parse(run.stdout) as {
        contractVersion: number;
        operation: string;
        ok: boolean;
        data?: unknown;
      };
      expect(envelope).toMatchObject({
        contractVersion: 1,
        operation: testCase.operation,
        ok: true,
      });

      // The operation delegated to exactly one engine primitive with the
      // one resolved scope, and the envelope returns that engine result.
      const calls = callsOf(engine, testCase.primitive);
      expect(calls, `${testCase.operation} delegates to ${testCase.primitive}`).toHaveLength(1);
      expect(calls[0]?.scope).toEqual(resolvedScope);
      expect(envelope.data).toEqual(calls[0]?.result);
    }

    // lifecycle composes the decision through the service from the engine's
    // structural evidence (task state and canonical review artifacts).
    const lifecycleEngine = new FixtureRecordingEngine({
      completedTasks: 0,
      totalTasks: 5,
      reviews,
    });
    const lifecycleRun = await runBridge(
      ["workflow", "lifecycle", "--change", MOCK_CHANGE, "--json"],
      lifecycleEngine,
    );
    expect(lifecycleRun.exitCode).toBe(0);
    const lifecycleEnvelope = JSON.parse(lifecycleRun.stdout) as {
      contractVersion: number;
      operation: string;
      ok: boolean;
      data?: LifecycleDecision;
    };
    expect(lifecycleEnvelope).toMatchObject({
      contractVersion: 1,
      operation: "lifecycle",
      ok: true,
    });
    expect(lifecycleEnvelope.data).toMatchObject({
      changeName: MOCK_CHANGE,
      stage: "planning-complete",
      evidence: { completedTasks: 0, totalTasks: 5 },
    });
    expect(lifecycleEngine.calls.map((call) => call.method)).toEqual([
      "resolveScope",
      "listChanges",
      "getStatus",
    ]);

    // archive enforces the lifecycle gate through the service before the
    // single engine archive operation, which runs only when permitted.
    const archiveEngine = new FixtureRecordingEngine({
      completedTasks: 5,
      totalTasks: 5,
      reviews,
    });
    const archiveRun = await runBridge(
      ["workflow", "archive", "--change", MOCK_CHANGE, "--json"],
      archiveEngine,
    );
    expect(archiveRun.exitCode).toBe(0);
    const archiveEnvelope = JSON.parse(archiveRun.stdout) as {
      contractVersion: number;
      operation: string;
      ok: boolean;
      data?: unknown;
    };
    expect(archiveEnvelope).toMatchObject({
      contractVersion: 1,
      operation: "archive",
      ok: true,
    });
    expect(archiveEngine.calls.map((call) => call.method)).toEqual([
      "resolveScope",
      "listChanges",
      "getStatus",
      "archiveChange",
    ]);
    const archiveCall = callsOf(archiveEngine, "archiveChange")[0];
    expect(archiveCall?.scope).toEqual(resolvedScope);
    expect(archiveEnvelope.data).toEqual(archiveCall?.result);
  });
});
