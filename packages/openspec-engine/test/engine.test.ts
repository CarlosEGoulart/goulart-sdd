import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_WORKFLOW_ENGINE,
  WORKFLOW_NO_SCOPE_ERROR_CODE,
  getCanonicalMethodologyAssets,
  type GoulartConfig,
} from "@goulart-sdd/core";
import {
  BACKEND_OPERATION_ERROR_CODE,
  BACKEND_PACKAGE_NAME,
  BACKEND_REQUIRED_VERSION,
  BACKEND_TRANSPORT_ERROR_CODE,
  BackendDependencyError,
  BackendOperationError,
  BackendTransportError,
  OpenSpecEngine,
  resolveBackendDependency,
  resolveWorkflowEngine,
  runBackend,
  type BackendRunPorts,
  type BackendSpawnOptions,
  type ResolvedBackendDependency,
} from "@goulart-sdd/openspec-engine";

/**
 * Engine package tests for resolving the pinned backend dependency (Task 5.1;
 * TP-067 through TP-070), deterministic backend process execution (Task 5.2;
 * TP-081 and TP-082), scope/context/store delegation (Task 5.3; TP-076 and
 * TP-077), change creation/list/status/instructions delegation (Task 5.4;
 * TP-078 and TP-079), the artifact validation composition (Task 5.5; TP-083
 * through TP-086), the direct non-destructive backend preparation (Task 5.6;
 * TP-071 through TP-075), and the archive delegation with preflight and the
 * single archive operation (Task 5.7; TP-080 primary, TP-089/TP-090/TP-091
 * related).
 *
 * The resolver is exercised both against
 * the real installed workspace dependency and against injected resolution
 * mocks so missing/mismatched installs stay hermetic. The execution tests run
 * the real installed binary without any global executable on PATH and
 * exercise the spawn boundary through an injected port so argument/cwd/shell
 * handling stays hermetic. The delegation tests do the same for the real
 * `context --json` / `store list --json` / `new change` / `list` / `status` /
 * `instructions` commands, plus real-binary integration sections against this
 * workspace (an OpenSpec root with the pinned backend installed) and against
 * temporary OpenSpec roots for the mutating change operations.
 */

/** Resolution anchor for real module-graph resolution: this test file's path. */
const resolveFrom = fileURLToPath(import.meta.url);

function captureError(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

async function captureAsyncError(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (error) {
    return error;
  }
  return undefined;
}

function moduleNotFound(specifier: string): Error {
  return Object.assign(new Error(`Cannot find module '${specifier}'`), {
    code: "MODULE_NOT_FOUND",
  });
}

describe("OpenSpecEngine instantiation from config", () => {
  it("instantiatesFromConfig", () => {
    const config: GoulartConfig = {
      schema: "goulart-sdd",
      agent: "opencode",
      adapterVersion: "0.2.0",
      workflowEngine: DEFAULT_WORKFLOW_ENGINE,
    };

    const engine = resolveWorkflowEngine(config);

    expect(engine).toBeInstanceOf(OpenSpecEngine);
  });

  it("rejectsUnsupportedWorkflowEngine", () => {
    const error = captureError(() =>
      resolveWorkflowEngine({ workflowEngine: "some-other-backend" }),
    );

    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({
      name: "UnsupportedWorkflowEngineError",
      code: "UNSUPPORTED_WORKFLOW_ENGINE",
      engine: "some-other-backend",
    });
  });
});

describe("backend dependency resolution", () => {
  it("resolvesPinnedBackendDependency", () => {
    const resolved = resolveBackendDependency({ resolveFrom });

    expect(resolved.packageName).toBe(BACKEND_PACKAGE_NAME);
    expect(resolved.requiredVersion).toBe(BACKEND_REQUIRED_VERSION);
    expect(resolved.version).toBe("1.13.0");
    expect(resolved.entrypoint).toContain(BACKEND_PACKAGE_NAME);
    expect(resolved.binaryPath).toBe(
      join(resolved.packageRoot, "bin", "openspec.js"),
    );
    expect(existsSync(resolved.binaryPath)).toBe(true);
    expect(existsSync(resolved.manifestPath)).toBe(true);
  });

  it("reportsMissingBackendDependency", () => {
    // Branch 1: the package cannot be resolved from the module graph at all.
    const unresolvable = captureError(() =>
      resolveBackendDependency({
        resolveFrom,
        ports: {
          resolveModule: () => {
            throw moduleNotFound(BACKEND_PACKAGE_NAME);
          },
        },
      }),
    );

    expect(unresolvable).toBeInstanceOf(BackendDependencyError);
    expect(unresolvable).toMatchObject({
      code: "BACKEND_DEPENDENCY_NOT_FOUND",
    });
    const unresolvableDetails = (unresolvable as BackendDependencyError).details;
    expect(unresolvableDetails).toMatchObject({
      packageName: BACKEND_PACKAGE_NAME,
      requiredVersion: "1.13.0",
      reason: "module-not-resolvable",
    });
    expect((unresolvable as Error).message).toContain(BACKEND_PACKAGE_NAME);
    expect((unresolvable as Error).message).toContain("1.13.0");

    // Branch 2: resolution succeeds but the package root cannot be identified.
    const noRoot = captureError(() =>
      resolveBackendDependency({
        resolveFrom,
        ports: {
          resolveModule: () =>
            "/virtual/node_modules/@fission-ai/openspec/dist/index.js",
          readJsonFile: () => {
            throw new Error("manifest read must not be reached");
          },
          pathExists: () => false,
        },
      }),
    );

    expect(noRoot).toBeInstanceOf(BackendDependencyError);
    expect(noRoot).toMatchObject({
      code: "BACKEND_DEPENDENCY_NOT_FOUND",
    });
    expect((noRoot as BackendDependencyError).details).toMatchObject({
      packageName: BACKEND_PACKAGE_NAME,
      requiredVersion: "1.13.0",
      reason: "package-root-not-identified",
    });
  });

  it("reportsBackendVersionMismatch", () => {
    const packageRoot = "/virtual/node_modules/@fission-ai/openspec";
    const manifestPath = join(packageRoot, "package.json");
    const entrypoint = join(packageRoot, "dist", "index.js");
    const binaryPath = join(packageRoot, "bin", "openspec.js");

    const error = captureError(() =>
      resolveBackendDependency({
        resolveFrom,
        ports: {
          resolveModule: () => entrypoint,
          readJsonFile: (path) => {
            if (path !== manifestPath) {
              throw Object.assign(
                new Error(`ENOENT: no such file, ${path}`),
                { code: "ENOENT" },
              );
            }
            return {
              name: BACKEND_PACKAGE_NAME,
              version: "1.12.0",
              bin: { openspec: "./bin/openspec.js" },
            };
          },
          pathExists: (path) => path === manifestPath || path === binaryPath,
        },
      }),
    );

    expect(error).toBeInstanceOf(BackendDependencyError);
    expect(error).toMatchObject({ code: "BACKEND_VERSION_MISMATCH" });
    const details = (error as BackendDependencyError).details;
    expect(details).toMatchObject({
      packageName: BACKEND_PACKAGE_NAME,
      requiredVersion: "1.13.0",
      actualVersion: "1.12.0",
    });
    expect((error as Error).message).toContain("1.13.0");
    expect((error as Error).message).toContain("1.12.0");
  });
});

/**
 * Hermetic stand-in for the real child process: the runner registers its
 * output/error/close listeners through the injectable spawn port, and the test
 * emits the process outcome deterministically.
 */
class FakeBackendChildProcess extends EventEmitter {
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
}

describe("backend process execution", () => {
  it("runsWithoutGlobalOpenSpecExecutable", async () => {
    // TP-081: with no global `openspec` executable reachable on PATH, the
    // engine still resolves and executes the installed package dependency by
    // launching the current Node executable with the resolved binary path.
    const tempRoot = mkdtempSync(join(tmpdir(), "goulart-engine-exec-"));
    const emptyBinDir = join(tempRoot, "bin");
    mkdirSync(emptyBinDir);
    try {
      const resolved = resolveBackendDependency({ resolveFrom });
      const result = await runBackend({
        args: ["--version"],
        cwd: tempRoot,
        env: { ...process.env, PATH: emptyBinDir },
      });

      expect(result.command).toBe(process.execPath);
      expect(result.args[0]).toBe(resolved.binaryPath);
      expect(result.cwd).toBe(tempRoot);
      expect(result.exitCode).toBe(0);
      expect(result.stdout.trim()).toBe(BACKEND_REQUIRED_VERSION);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("executesBackendWithoutShell", async () => {
    // TP-082: arguments are passed as an array without shell interpolation
    // and the resolved scope root is the child process working directory.
    const scopeRoot = "/resolved/scope/root";
    const backend: ResolvedBackendDependency = {
      packageName: BACKEND_PACKAGE_NAME,
      requiredVersion: BACKEND_REQUIRED_VERSION,
      version: BACKEND_REQUIRED_VERSION,
      packageRoot: "/virtual/node_modules/@fission-ai/openspec",
      manifestPath: "/virtual/node_modules/@fission-ai/openspec/package.json",
      entrypoint: "/virtual/node_modules/@fission-ai/openspec/dist/index.js",
      binaryPath: "/virtual/node_modules/@fission-ai/openspec/bin/openspec.js",
    };
    const spawnedCalls: Array<{
      command: string;
      args: readonly string[];
      options: BackendSpawnOptions;
    }> = [];
    const child = new FakeBackendChildProcess();
    const runPromise = runBackend({
      backend,
      args: ["list", "--json; rm -rf /tmp/should-not-run"],
      cwd: scopeRoot,
      ports: {
        spawn: (command, args, options) => {
          spawnedCalls.push({ command, args, options });
          return child;
        },
      },
    });

    child.stdout.emit("data", '{"changes":[]}');
    child.stderr.emit("data", "warning: nothing here\n");
    child.emit("close", 0, null);

    const result = await runPromise;

    expect(spawnedCalls).toHaveLength(1);
    const [call] = spawnedCalls;
    expect(call).toBeDefined();
    // Deterministic launch: the current Node executable with an argument
    // array, never a shell string, and never a bare `openspec` lookup.
    expect(call?.command).toBe(process.execPath);
    expect(call?.args).toEqual([
      backend.binaryPath,
      "list",
      "--json; rm -rf /tmp/should-not-run",
    ]);
    expect(call?.options.shell).toBe(false);
    expect(call?.options.cwd).toBe(scopeRoot);
    // stdout/stderr are captured and the exit code is propagated as a result.
    expect(result.stdout).toBe('{"changes":[]}');
    expect(result.stderr).toBe("warning: nothing here\n");
    expect(result.exitCode).toBe(0);
    expect(result.signal).toBeNull();
  });
});

/**
 * One canned backend execution outcome replayed through the injected spawn
 * port. Sequential calls consume the canned runs in order.
 */
interface ScriptedBackendRun {
  readonly stdout: string;
  readonly stderr?: string;
  readonly exitCode?: number;
}

interface ScriptedSpawnCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: BackendSpawnOptions;
}

/**
 * Builds an injected spawn port replaying canned JSON outcomes so delegation
 * assertions stay hermetic while still exercising the real Task 5.2 runner
 * (argument arrays, cwd, shell:false, stdout capture, JSON parsing).
 */
function createScriptedBackendRunner(
  canned: ScriptedBackendRun | readonly ScriptedBackendRun[],
): {
  readonly ports: BackendRunPorts;
  readonly calls: ScriptedSpawnCall[];
} {
  const runs: readonly ScriptedBackendRun[] = Array.isArray(canned)
    ? canned
    : [canned];
  const calls: ScriptedSpawnCall[] = [];
  let index = 0;
  const ports: BackendRunPorts = {
    spawn: (command, args, options) => {
      calls.push({ command, args, options });
      const run = runs[Math.min(index, runs.length - 1)] as ScriptedBackendRun;
      index += 1;
      const child = new FakeBackendChildProcess();
      // Emit after the runner has attached its listeners (spawn returns
      // before the runner subscribes to stdout/stderr/close).
      queueMicrotask(() => {
        child.stdout?.emit("data", run.stdout);
        if (run.stderr !== undefined) {
          child.stderr?.emit("data", run.stderr);
        }
        child.emit("close", run.exitCode ?? 0, null);
      });
      return child;
    },
  };
  return { ports, calls };
}

/** The repository root: this workspace is an OpenSpec root for real runs. */
const repoRoot = resolvePath(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);

describe("backend operation delegation (Task 5.3)", () => {
  it(
    "delegatesScopeResolution",
    async () => {
      // TP-076: scope resolution delegates to the real OpenSpec context
      // discovery command and returns the authoritative root/store id.
      const requestedRoot = mkdtempSync(join(tmpdir(), "goulart-engine-scope-"));
      try {
        // 1. Explicit root without store: `context --json` runs through the
        //    deterministic runner with the requested directory as cwd.
        const nearest = createScriptedBackendRunner({
          stdout: JSON.stringify({
            root: {
              path: "/resolved/authoritative/root",
              source: "nearest",
              role: "openspec_root",
            },
            members: [],
            status: [],
          }),
        });
        const scope = await new OpenSpecEngine({ ports: nearest.ports }).resolveScope(
          { root: requestedRoot },
        );

        expect(nearest.calls).toHaveLength(1);
        const [nearestCall] = nearest.calls;
        expect(nearestCall?.command).toBe(process.execPath);
        expect(nearestCall?.options.shell).toBe(false);
        expect(nearestCall?.options.cwd).toBe(requestedRoot);
        expect(nearestCall?.args.slice(1)).toEqual(["context", "--json"]);
        expect(scope.rootPath).toBe("/resolved/authoritative/root");
        expect(scope.storeId).toBeUndefined();

        // 2. Explicit store: the resolved --store id is forwarded and the
        //    backend-echoed store_id becomes the authoritative scope store.
        const withStore = createScriptedBackendRunner({
          stdout: JSON.stringify({
            root: {
              path: "/stores/st-1",
              source: "store",
              store_id: "st-1",
              role: "openspec_root",
            },
            members: [],
            status: [],
          }),
        });
        const storeScope = await new OpenSpecEngine({ ports: withStore.ports }).resolveScope(
          { root: requestedRoot, storeId: "st-1" },
        );

        expect(withStore.calls).toHaveLength(1);
        expect(withStore.calls[0]?.args.slice(1)).toEqual([
          "context",
          "--json",
          "--store",
          "st-1",
        ]);
        expect(storeScope).toEqual({ rootPath: "/stores/st-1", storeId: "st-1" });

        // 3. `no_openspec_root`: the structured backend failure is preserved
        //    as the stable NO_SCOPE error with its diagnostics.
        const noRoot = createScriptedBackendRunner({
          stdout: JSON.stringify({
            root: null,
            members: [],
            status: [
              {
                severity: "error",
                code: "no_openspec_root",
                message: "No OpenSpec root found from the current directory.",
                target: "openspec.root",
                fix: "Run openspec init to create a root here.",
              },
            ],
          }),
          exitCode: 1,
        });
        const noRootError = await captureAsyncError(
          new OpenSpecEngine({ ports: noRoot.ports }).resolveScope({
            root: requestedRoot,
          }),
        );

        expect(noRootError).toBeInstanceOf(Error);
        expect(noRootError).toMatchObject({
          name: "WorkflowScopeError",
          code: WORKFLOW_NO_SCOPE_ERROR_CODE,
        });
        expect((noRootError as Error).message).toContain(
          "No OpenSpec root found from the current directory.",
        );
        const noRootDetails = (
          noRootError as { details?: { diagnostics?: Array<{ code?: string }> } }
        ).details;
        expect(
          noRootDetails?.diagnostics?.some(
            (diagnostic) => diagnostic.code === "no_openspec_root",
          ),
        ).toBe(true);

        // 4. Invalid store: `unknown_store` also preserves NO_SCOPE.
        const unknownStore = createScriptedBackendRunner({
          stdout: JSON.stringify({
            root: null,
            members: [],
            status: [
              {
                severity: "error",
                code: "unknown_store",
                message: "Unknown store 'ghost'. Registered stores: alpha.",
                target: "store.id",
                fix: "Pass a registered store id, or run openspec store list.",
              },
            ],
          }),
          exitCode: 1,
        });
        const unknownStoreError = await captureAsyncError(
          new OpenSpecEngine({ ports: unknownStore.ports }).resolveScope({
            root: requestedRoot,
            storeId: "ghost",
          }),
        );

        expect(unknownStoreError).toMatchObject({
          name: "WorkflowScopeError",
          code: WORKFLOW_NO_SCOPE_ERROR_CODE,
        });

        // 5. Missing requested root: NO_SCOPE without consulting the backend
        //    (no backend mutation for an unusable scope request).
        const missingRoot = createScriptedBackendRunner({ stdout: "{}" });
        const missingRootError = await captureAsyncError(
          new OpenSpecEngine({ ports: missingRoot.ports }).resolveScope({
            root: join(requestedRoot, "does-not-exist"),
          }),
        );

        expect(missingRootError).toMatchObject({
          name: "WorkflowScopeError",
          code: WORKFLOW_NO_SCOPE_ERROR_CODE,
        });
        expect(missingRoot.calls).toHaveLength(0);

        // 6. Real integration with the installed backend binary: this
        //    workspace is an OpenSpec root and @fission-ai/openspec 1.13.0 is
        //    installed, so the real command resolves the authoritative root.
        expect(
          existsSync(join(repoRoot, "openspec")),
          "this workspace must be an OpenSpec root for the real-backend integration",
        ).toBe(true);
        const realScope = await new OpenSpecEngine().resolveScope({
          root: repoRoot,
        });
        expect(realScope.rootPath).toBe(realpathSync(repoRoot));
      } finally {
        rmSync(requestedRoot, { recursive: true, force: true });
      }
    },
    30_000,
  );

  it(
    "delegatesContextAndStoreOperations",
    async () => {
      // TP-077: context and store discovery delegate to the real OpenSpec
      // commands and normalize into the core contracts without inventing
      // unavailable fields.
      const scopeRoot = mkdtempSync(join(tmpdir(), "goulart-engine-ctx-"));
      try {
        // Backend-owned project config with user-authored context and rules
        // (the real OpenSpec layout the engine normalizes from).
        mkdirSync(join(scopeRoot, "openspec"));
        writeFileSync(
          join(scopeRoot, "openspec", "config.yaml"),
          [
            "schema: goulart-sdd",
            'context: "Goulart SDD project context for normalization tests."',
            "rules:",
            "  specs:",
            "    - Use SHALL or MUST for normative requirements.",
            "  tasks:",
            "    - Keep tasks small.",
            "",
          ].join("\n"),
        );

        // 1. getContext delegates `context --json` in the resolved scope root
        //    and normalizes to the contract-version-1 WorkflowContext shape.
        const contextRun = createScriptedBackendRunner({
          stdout: JSON.stringify({
            root: {
              path: scopeRoot,
              source: "nearest",
              store_id: "st-9",
              role: "openspec_root",
            },
            members: [],
            status: [],
          }),
        });
        const context = await new OpenSpecEngine({ ports: contextRun.ports }).getContext(
          { rootPath: scopeRoot, storeId: "st-9" },
        );

        expect(contextRun.calls).toHaveLength(1);
        expect(contextRun.calls[0]?.command).toBe(process.execPath);
        expect(contextRun.calls[0]?.options.shell).toBe(false);
        expect(contextRun.calls[0]?.options.cwd).toBe(scopeRoot);
        expect(contextRun.calls[0]?.args.slice(1)).toEqual([
          "context",
          "--json",
          "--store",
          "st-9",
        ]);
        expect(context).toEqual({
          rootPath: scopeRoot,
          storeId: "st-9",
          planningHome: {
            kind: "repo",
            root: scopeRoot,
            changesDir: join(scopeRoot, "openspec", "changes"),
          },
          projectContext: "Goulart SDD project context for normalization tests.",
          rules: {
            specs: ["Use SHALL or MUST for normative requirements."],
            tasks: ["Keep tasks small."],
          },
          backend: { name: "openspec", version: "1.13.0" },
        });

        // 2. listStores delegates `store list --json` (no --store selector
        //    exists for it in OpenSpec 1.13.0) in the resolved scope root and
        //    mirrors the real store fields without inventing any.
        const storesRun = createScriptedBackendRunner({
          stdout: JSON.stringify({
            stores: [
              {
                id: "alpha",
                root: "/stores/alpha",
                metadata_path: "/stores/alpha/.openspec",
              },
              { id: "beta", root: "/stores/beta" },
            ],
            status: [],
          }),
        });
        const stores = await new OpenSpecEngine({ ports: storesRun.ports }).listStores({
          rootPath: scopeRoot,
        });

        expect(storesRun.calls).toHaveLength(1);
        expect(storesRun.calls[0]?.options.cwd).toBe(scopeRoot);
        expect(storesRun.calls[0]?.args.slice(1)).toEqual([
          "store",
          "list",
          "--json",
        ]);
        expect(stores).toEqual([
          { id: "alpha", root: "/stores/alpha", metadataPath: "/stores/alpha/.openspec" },
          { id: "beta", root: "/stores/beta" },
        ]);
        expect(
          Object.prototype.hasOwnProperty.call(stores[1], "metadataPath"),
        ).toBe(false);

        // 3. Invalid scope: NO_SCOPE is reported before any backend execution.
        const invalidScope = createScriptedBackendRunner({ stdout: "{}" });
        const invalidContextError = await captureAsyncError(
          new OpenSpecEngine({ ports: invalidScope.ports }).getContext({
            rootPath: "   ",
          }),
        );
        expect(invalidContextError).toMatchObject({
          name: "WorkflowScopeError",
          code: WORKFLOW_NO_SCOPE_ERROR_CODE,
        });
        const invalidStoresError = await captureAsyncError(
          new OpenSpecEngine({ ports: invalidScope.ports }).listStores({
            rootPath: "",
          }),
        );
        expect(invalidStoresError).toMatchObject({
          name: "WorkflowScopeError",
          code: WORKFLOW_NO_SCOPE_ERROR_CODE,
        });
        expect(invalidScope.calls).toHaveLength(0);

        // 4. Structured backend failure in getContext (the scope root is no
        //    longer a valid OpenSpec root) preserves NO_SCOPE diagnostics.
        const vanishedRoot = createScriptedBackendRunner({
          stdout: JSON.stringify({
            root: null,
            members: [],
            status: [
              {
                severity: "error",
                code: "no_openspec_root",
                message: "No OpenSpec root found from the current directory.",
                target: "openspec.root",
                fix: "Run openspec init to create a root here.",
              },
            ],
          }),
          exitCode: 1,
        });
        const vanishedRootError = await captureAsyncError(
          new OpenSpecEngine({ ports: vanishedRoot.ports }).getContext({
            rootPath: scopeRoot,
          }),
        );
        expect(vanishedRootError).toMatchObject({
          name: "WorkflowScopeError",
          code: WORKFLOW_NO_SCOPE_ERROR_CODE,
        });

        // 5. Real integration with the installed backend binary.
        expect(
          existsSync(join(repoRoot, "openspec")),
          "this workspace must be an OpenSpec root for the real-backend integration",
        ).toBe(true);
        const realEngine = new OpenSpecEngine();
        const realContext = await realEngine.getContext({ rootPath: repoRoot });
        expect(realContext.rootPath).toBe(realpathSync(repoRoot));
        expect(realContext.planningHome).toEqual({
          kind: "repo",
          root: realpathSync(repoRoot),
          changesDir: join(realpathSync(repoRoot), "openspec", "changes"),
        });
        expect(typeof realContext.projectContext).toBe("string");
        expect(realContext.rules).toBeTypeOf("object");
        expect(realContext.backend).toEqual({
          name: "openspec",
          version: "1.13.0",
        });
        const realStores = await realEngine.listStores({ rootPath: repoRoot });
        expect(Array.isArray(realStores)).toBe(true);
        for (const store of realStores) {
          expect(typeof store.id).toBe("string");
          expect(typeof store.root).toBe("string");
        }
      } finally {
        rmSync(scopeRoot, { recursive: true, force: true });
      }
    },
    30_000,
  );
});

/**
 * One temporary OpenSpec root for the real-backend integration sections:
 * `<parent>/root` with a minimal backend-owned config. `new change` creates
 * `openspec/changes/` itself, so only the config is pre-created.
 */
function createTempOpenSpecRoot(parent: string, prefix: string): string {
  const root = mkdtempSync(join(parent, prefix));
  mkdirSync(join(root, "openspec"), { recursive: true });
  return root;
}

describe("backend change operation delegation (Task 5.4)", () => {
  it(
    "delegatesChangeCreation",
    async () => {
      // TP-078: change creation, list, and status delegate to the real
      // OpenSpec commands in the resolved scope and normalize into the core
      // contract-version-1 payloads without inventing unavailable fields.
      const workRoot = mkdtempSync(join(tmpdir(), "goulart-engine-changes-"));
      try {
        // 1. createChange delegates `new change <name> --schema <schema> --json`
        //    through the deterministic runner with the resolved scope root as
        //    cwd, and normalizes the real payload to the ChangeHandle shape.
        const createRun = createScriptedBackendRunner({
          stdout: JSON.stringify({
            change: {
              id: "demo-change",
              path: "/resolved/scope/root/openspec/changes/demo-change",
              metadataPath:
                "/resolved/scope/root/openspec/changes/demo-change/.openspec.yaml",
              schema: "goulart-sdd",
            },
            root: { path: "/resolved/scope/root", source: "nearest" },
          }),
        });
        const handle = await new OpenSpecEngine({ ports: createRun.ports }).createChange(
          { rootPath: "/resolved/scope/root" },
          "demo-change",
          "goulart-sdd",
        );

        expect(createRun.calls).toHaveLength(1);
        const [createCall] = createRun.calls;
        expect(createCall?.command).toBe(process.execPath);
        expect(createCall?.options.shell).toBe(false);
        expect(createCall?.options.cwd).toBe("/resolved/scope/root");
        expect(createCall?.args.slice(1)).toEqual([
          "new",
          "change",
          "demo-change",
          "--schema",
          "goulart-sdd",
          "--json",
        ]);
        expect(handle).toEqual({
          name: "demo-change",
          changeRoot: "/resolved/scope/root/openspec/changes/demo-change",
          schemaName: "goulart-sdd",
        });

        // 2. Store scope: the resolved --store id is forwarded (all four
        //    change-operation commands accept it in OpenSpec 1.13.0).
        const storeRun = createScriptedBackendRunner({
          stdout: JSON.stringify({
            change: {
              id: "demo-change",
              path: "/stores/st-9/openspec/changes/demo-change",
              metadataPath: "/stores/st-9/openspec/changes/demo-change/.openspec.yaml",
              schema: "goulart-sdd",
            },
            root: { path: "/stores/st-9", source: "store", store_id: "st-9" },
          }),
        });
        await new OpenSpecEngine({ ports: storeRun.ports }).createChange(
          { rootPath: "/stores/st-9", storeId: "st-9" },
          "demo-change",
          "goulart-sdd",
        );

        expect(storeRun.calls).toHaveLength(1);
        expect(storeRun.calls[0]?.args.slice(1)).toEqual([
          "new",
          "change",
          "demo-change",
          "--schema",
          "goulart-sdd",
          "--json",
          "--store",
          "st-9",
        ]);

        // 3. listChanges delegates `list --changes --json` in the resolved
        //    scope and mirrors the real per-change fields, including the
        //    backend's structural status vocabulary.
        const listRun = createScriptedBackendRunner({
          stdout: JSON.stringify({
            changes: [
              {
                name: "demo-change",
                completedTasks: 3,
                totalTasks: 10,
                lastModified: "2026-12-17T14:00:00.000Z",
                status: "in-progress",
              },
              {
                name: "fresh-change",
                completedTasks: 0,
                totalTasks: 0,
                lastModified: "2026-12-16T09:30:00.000Z",
                status: "no-tasks",
              },
              {
                name: "done-change",
                completedTasks: 4,
                totalTasks: 4,
                lastModified: "2026-12-15T08:00:00.000Z",
                status: "complete",
              },
            ],
            root: { path: "/resolved/scope/root", source: "nearest" },
          }),
        });
        const summaries = await new OpenSpecEngine({ ports: listRun.ports }).listChanges({
          rootPath: "/resolved/scope/root",
        });

        expect(listRun.calls).toHaveLength(1);
        expect(listRun.calls[0]?.options.cwd).toBe("/resolved/scope/root");
        expect(listRun.calls[0]?.args.slice(1)).toEqual([
          "list",
          "--changes",
          "--json",
        ]);
        expect(summaries).toEqual([
          {
            name: "demo-change",
            status: "in-progress",
            completedTasks: 3,
            totalTasks: 10,
            lastModified: "2026-12-17T14:00:00.000Z",
          },
          {
            name: "fresh-change",
            status: "no-tasks",
            completedTasks: 0,
            totalTasks: 0,
            lastModified: "2026-12-16T09:30:00.000Z",
          },
          {
            name: "done-change",
            status: "complete",
            completedTasks: 4,
            totalTasks: 4,
            lastModified: "2026-12-15T08:00:00.000Z",
          },
        ]);

        // 4. getStatus delegates `status --change <name> --json` in the
        //    resolved scope and normalizes the real artifact graph payload.
        //    The planning home keeps only the frozen three-field shape (the
        //    backend's `defaultSchema` is not part of the core contract).
        //    A `skipped` artifact normalizes to `done`: the backend itself
        //    counts skip_specs artifacts in its completed set (fact:
        //    OpenSpec 1.13.0 `loadChangeContext`), and the do-not-create
        //    signal is preserved separately by the instructions contract.
        const statusRun = createScriptedBackendRunner({
          stdout: JSON.stringify({
            changeName: "demo-change",
            schemaName: "goulart-sdd",
            planningHome: {
              kind: "repo",
              root: "/resolved/scope/root",
              changesDir: "/resolved/scope/root/openspec/changes",
              defaultSchema: "goulart-sdd",
            },
            changeRoot: "/resolved/scope/root/openspec/changes/demo-change",
            artifactPaths: {
              proposal: {
                outputPath: "proposal.md",
                resolvedOutputPath:
                  "/resolved/scope/root/openspec/changes/demo-change/proposal.md",
                existingOutputPaths: [
                  "/resolved/scope/root/openspec/changes/demo-change/proposal.md",
                ],
              },
              specs: {
                outputPath: "specs/**/*.md",
                resolvedOutputPath:
                  "/resolved/scope/root/openspec/changes/demo-change/specs/**/*.md",
                existingOutputPaths: [],
              },
              tasks: {
                outputPath: "tasks.md",
                resolvedOutputPath:
                  "/resolved/scope/root/openspec/changes/demo-change/tasks.md",
                existingOutputPaths: [],
              },
            },
            isPlanningComplete: false,
            isComplete: false,
            applyRequires: ["tasks"],
            nextSteps: [],
            actionContext: {
              mode: "repo-local",
              sourceOfTruth: "repo",
              planningArtifacts: ["proposal", "specs", "tasks"],
              linkedContext: [],
              allowedEditRoots: ["/resolved/scope/root"],
              requiresAffectedAreaSelection: false,
              constraints: [
                "Repo-local change artifacts and implementation edits are scoped to this project.",
              ],
            },
            artifacts: [
              {
                id: "proposal",
                outputPath: "proposal.md",
                status: "done",
                requires: [],
              },
              {
                id: "specs",
                outputPath: "specs/**/*.md",
                status: "skipped",
                requires: ["proposal"],
              },
              {
                id: "tasks",
                outputPath: "tasks.md",
                status: "blocked",
                requires: ["proposal"],
                missingDeps: ["proposal"],
              },
            ],
            root: { path: "/resolved/scope/root", source: "nearest" },
          }),
        });
        const status = await new OpenSpecEngine({ ports: statusRun.ports }).getStatus(
          { rootPath: "/resolved/scope/root" },
          "demo-change",
        );

        expect(statusRun.calls).toHaveLength(1);
        expect(statusRun.calls[0]?.options.cwd).toBe("/resolved/scope/root");
        expect(statusRun.calls[0]?.args.slice(1)).toEqual([
          "status",
          "--change",
          "demo-change",
          "--json",
        ]);
        expect(status).toEqual({
          name: "demo-change",
          schemaName: "goulart-sdd",
          planningHome: {
            kind: "repo",
            root: "/resolved/scope/root",
            changesDir: "/resolved/scope/root/openspec/changes",
          },
          changeRoot: "/resolved/scope/root/openspec/changes/demo-change",
          artifactPaths: {
            proposal: {
              outputPath: "proposal.md",
              resolvedOutputPath:
                "/resolved/scope/root/openspec/changes/demo-change/proposal.md",
              existingOutputPaths: [
                "/resolved/scope/root/openspec/changes/demo-change/proposal.md",
              ],
            },
            specs: {
              outputPath: "specs/**/*.md",
              resolvedOutputPath:
                "/resolved/scope/root/openspec/changes/demo-change/specs/**/*.md",
              existingOutputPaths: [],
            },
            tasks: {
              outputPath: "tasks.md",
              resolvedOutputPath:
                "/resolved/scope/root/openspec/changes/demo-change/tasks.md",
              existingOutputPaths: [],
            },
          },
          artifactStatuses: {
            proposal: "done",
            specs: "done",
            tasks: "blocked",
          },
          actionContext: {
            mode: "repo-local",
            sourceOfTruth: "repo",
            planningArtifacts: ["proposal", "specs", "tasks"],
            linkedContext: [],
            allowedEditRoots: ["/resolved/scope/root"],
            requiresAffectedAreaSelection: false,
            constraints: [
              "Repo-local change artifacts and implementation edits are scoped to this project.",
            ],
          },
          isPlanningComplete: false,
        });

        // 5. Invalid scope: NO_SCOPE is reported before any backend execution
        //    for all three change operations (no backend mutation for an
        //    unusable scope request).
        const invalidScope = createScriptedBackendRunner({ stdout: "{}" });
        const invalidEngine = new OpenSpecEngine({ ports: invalidScope.ports });
        const invalidCreate = await captureAsyncError(
          invalidEngine.createChange({ rootPath: "" }, "demo-change", "goulart-sdd"),
        );
        expect(invalidCreate).toMatchObject({
          name: "WorkflowScopeError",
          code: WORKFLOW_NO_SCOPE_ERROR_CODE,
        });
        const invalidList = await captureAsyncError(invalidEngine.listChanges({ rootPath: "   " }));
        expect(invalidList).toMatchObject({
          name: "WorkflowScopeError",
          code: WORKFLOW_NO_SCOPE_ERROR_CODE,
        });
        const invalidStatus = await captureAsyncError(
          invalidEngine.getStatus({ rootPath: "" }, "demo-change"),
        );
        expect(invalidStatus).toMatchObject({
          name: "WorkflowScopeError",
          code: WORKFLOW_NO_SCOPE_ERROR_CODE,
        });
        expect(invalidScope.calls).toHaveLength(0);

        // 6. Structured backend failure (duplicate change): the real
        //    `{ change: null, status: [...] }` null-shape with exit code 1 is
        //    preserved as a structured operation error with its diagnostics.
        const duplicateRun = createScriptedBackendRunner({
          stdout: JSON.stringify({
            change: null,
            status: [
              {
                severity: "error",
                code: "change_error",
                message:
                  "Change 'demo-change' already exists at /resolved/scope/root/openspec/changes/demo-change",
              },
            ],
          }),
          exitCode: 1,
        });
        const duplicateError = await captureAsyncError(
          new OpenSpecEngine({ ports: duplicateRun.ports }).createChange(
            { rootPath: "/resolved/scope/root" },
            "demo-change",
            "goulart-sdd",
          ),
        );

        expect(duplicateError).toBeInstanceOf(BackendOperationError);
        expect(duplicateError).toMatchObject({
          name: "BackendOperationError",
          code: BACKEND_OPERATION_ERROR_CODE,
        });
        expect((duplicateError as BackendOperationError).details).toMatchObject({
          operation: "createChange",
          reason: "backend-failure",
          exitCode: 1,
        });
        expect(
          (duplicateError as BackendOperationError).details.diagnostics,
        ).toEqual([
          {
            severity: "error",
            code: "change_error",
            message:
              "Change 'demo-change' already exists at /resolved/scope/root/openspec/changes/demo-change",
          },
        ]);

        // 7. Real integration with the installed backend binary: a temporary
        //    OpenSpec root proves create/list/status delegate to the real
        //    commands, normalize real output, and never mutate beyond the
        //    requested backend operation on failure.
        const realRoot = createTempOpenSpecRoot(workRoot, "root-");
        writeFileSync(
          join(realRoot, "openspec", "config.yaml"),
          "schema: spec-driven\n",
        );
        const realEngine = new OpenSpecEngine();
        const realScope = { rootPath: realRoot };

        const realHandle = await realEngine.createChange(
          realScope,
          "demo-change",
          "spec-driven",
        );
        expect(realHandle.name).toBe("demo-change");
        expect(realHandle.schemaName).toBe("spec-driven");
        expect(realHandle.changeRoot).toBe(
          join(realpathSync(realRoot), "openspec", "changes", "demo-change"),
        );
        expect(existsSync(join(realHandle.changeRoot, ".openspec.yaml"))).toBe(true);

        const realSummaries = await realEngine.listChanges(realScope);
        expect(realSummaries).toHaveLength(1);
        expect(realSummaries[0]).toMatchObject({
          name: "demo-change",
          status: "no-tasks",
          completedTasks: 0,
          totalTasks: 0,
        });
        expect(typeof realSummaries[0]?.lastModified).toBe("string");

        const realStatus = await realEngine.getStatus(realScope, "demo-change");
        expect(realStatus.name).toBe("demo-change");
        expect(realStatus.schemaName).toBe("spec-driven");
        expect(realStatus.changeRoot).toBe(realHandle.changeRoot);
        expect(realStatus.planningHome).toEqual({
          kind: "repo",
          root: realpathSync(realRoot),
          changesDir: join(realpathSync(realRoot), "openspec", "changes"),
        });
        expect(realStatus.artifactPaths["proposal"]).toMatchObject({
          outputPath: "proposal.md",
          existingOutputPaths: [],
        });
        expect(realStatus.artifactStatuses["proposal"]).toBe("ready");
        expect(realStatus.actionContext.mode).toBe("repo-local");
        expect(realStatus.isPlanningComplete).toBe(false);

        // A duplicate create fails with structured diagnostics and leaves the
        // scope untouched (no mutation beyond the failed operation).
        const realDuplicate = await captureAsyncError(
          realEngine.createChange(realScope, "demo-change", "spec-driven"),
        );
        expect(realDuplicate).toBeInstanceOf(BackendOperationError);
        expect(
          (realDuplicate as BackendOperationError).details.diagnostics?.some(
            (diagnostic) => diagnostic.code === "change_error",
          ),
        ).toBe(true);
        const afterDuplicate = await realEngine.listChanges(realScope);
        expect(afterDuplicate).toHaveLength(1);
      } finally {
        rmSync(workRoot, { recursive: true, force: true });
      }
    },
    30_000,
  );

  it(
    "delegatesInstructions",
    async () => {
      // TP-079: instructions delegate to the real OpenSpec command in the
      // resolved scope and return the enriched instruction, template,
      // context, rules, and dependency information in the core-defined
      // normalized shape.
      const workRoot = mkdtempSync(join(tmpdir(), "goulart-engine-instr-"));
      try {
        // Backend-owned project config with user-authored context and rules
        // (the real OpenSpec layout the engine normalizes from; the project
        // rules map is engine-readable backend state, as in getContext).
        const scopeRoot = createTempOpenSpecRoot(workRoot, "ctx-");
        writeFileSync(
          join(scopeRoot, "openspec", "config.yaml"),
          [
            "schema: goulart-sdd",
            'context: "Goulart SDD project context for instruction tests."',
            "rules:",
            "  specs:",
            "    - Use SHALL or MUST for normative requirements.",
            "  tasks:",
            "    - Keep tasks small.",
            "",
          ].join("\n"),
        );

        // 1. getInstructions delegates `instructions <artifact> --change
        //    <name> --json` (with the resolved --store id) through the
        //    deterministic runner and normalizes the real payload to the
        //    contract-version-1 ArtifactInstructions shape: dependencies
        //    become a keyed record, the optional skip signal and warning are
        //    preserved, and rules carry both the project map and the
        //    artifact-specific rules.
        const instrRun = createScriptedBackendRunner({
          stdout: JSON.stringify({
            changeName: "demo-change",
            artifactId: "proposal",
            schemaName: "goulart-sdd",
            changeDir: join(scopeRoot, "openspec", "changes", "demo-change"),
            planningHome: {
              kind: "repo",
              root: scopeRoot,
              changesDir: join(scopeRoot, "openspec", "changes"),
              defaultSchema: "goulart-sdd",
            },
            outputPath: "proposal.md",
            resolvedOutputPath: join(
              scopeRoot,
              "openspec",
              "changes",
              "demo-change",
              "proposal.md",
            ),
            existingOutputPaths: [],
            description: "Initial proposal document outlining the change",
            instruction:
              "Create the proposal document that establishes WHY this change is needed.",
            context: "Goulart SDD project context for instruction tests.",
            rules: ["Keep the proposal concise."],
            template: "## Why\n\n<!-- Explain the motivation for this change. -->\n",
            dependencies: [
              {
                id: "test-plan",
                done: true,
                path: "test-plan.md",
                description: "Test plan defining validation approach",
              },
              {
                id: "design",
                done: false,
                path: "design.md",
                description: "Technical design document",
              },
            ],
            unlocks: ["specs", "design"],
            root: { path: scopeRoot, source: "nearest" },
          }),
        });
        const instructions = await new OpenSpecEngine({ ports: instrRun.ports }).getInstructions(
          { rootPath: scopeRoot, storeId: "st-9" },
          "demo-change",
          "proposal",
        );

        expect(instrRun.calls).toHaveLength(1);
        const [instrCall] = instrRun.calls;
        expect(instrCall?.command).toBe(process.execPath);
        expect(instrCall?.options.shell).toBe(false);
        expect(instrCall?.options.cwd).toBe(scopeRoot);
        expect(instrCall?.args.slice(1)).toEqual([
          "instructions",
          "proposal",
          "--change",
          "demo-change",
          "--json",
          "--store",
          "st-9",
        ]);
        expect(instructions).toEqual({
          artifactId: "proposal",
          instruction:
            "Create the proposal document that establishes WHY this change is needed.",
          template: "## Why\n\n<!-- Explain the motivation for this change. -->\n",
          context: "Goulart SDD project context for instruction tests.",
          rules: {
            project: {
              specs: ["Use SHALL or MUST for normative requirements."],
              tasks: ["Keep tasks small."],
            },
            artifact: ["Keep the proposal concise."],
          },
          dependencies: {
            "test-plan": {
              done: true,
              path: "test-plan.md",
              description: "Test plan defining validation approach",
            },
            design: {
              done: false,
              path: "design.md",
              description: "Technical design document",
            },
          },
          warnings: [],
        });
        // The optional skip signal is absent when the backend did not report it.
        expect(
          Object.prototype.hasOwnProperty.call(instructions, "skipped"),
        ).toBe(false);

        // 2. A skip_specs artifact: the backend's `skipped: true` and `warning`
        //    are preserved; an absent `context`/`rules` normalize to the
        //    contract's empty shapes without inventing content.
        const skipWarning =
          "This change declares skip_specs: true in .openspec.yaml (no spec-level behavior changes), so this artifact is skipped.";
        const skippedRun = createScriptedBackendRunner({
          stdout: JSON.stringify({
            changeName: "demo-change",
            artifactId: "specs",
            schemaName: "goulart-sdd",
            changeDir: join(scopeRoot, "openspec", "changes", "demo-change"),
            planningHome: {
              kind: "repo",
              root: scopeRoot,
              changesDir: join(scopeRoot, "openspec", "changes"),
              defaultSchema: "goulart-sdd",
            },
            outputPath: "specs/**/*.md",
            resolvedOutputPath: join(
              scopeRoot,
              "openspec",
              "changes",
              "demo-change",
              "specs",
              "**",
              "*.md",
            ),
            existingOutputPaths: [],
            description: "Delta specs for the change",
            instruction: "Create the delta spec files.",
            template: "## ADDED Requirements\n",
            dependencies: [],
            unlocks: [],
            skipped: true,
            warning: skipWarning,
            root: { path: scopeRoot, source: "nearest" },
          }),
        });
        const skipped = await new OpenSpecEngine({ ports: skippedRun.ports }).getInstructions(
          { rootPath: scopeRoot },
          "demo-change",
          "specs",
        );

        expect(skippedRun.calls[0]?.args.slice(1)).toEqual([
          "instructions",
          "specs",
          "--change",
          "demo-change",
          "--json",
        ]);
        expect(skipped.skipped).toBe(true);
        expect(skipped.warnings).toEqual([skipWarning]);
        expect(skipped.context).toBe("");
        expect(skipped.rules.artifact).toEqual([]);
        expect(skipped.dependencies).toEqual({});

        // 3. Invalid scope: NO_SCOPE is reported before any backend execution.
        const invalidScope = createScriptedBackendRunner({ stdout: "{}" });
        const invalidError = await captureAsyncError(
          new OpenSpecEngine({ ports: invalidScope.ports }).getInstructions(
            { rootPath: "" },
            "demo-change",
            "proposal",
          ),
        );
        expect(invalidError).toMatchObject({
          name: "WorkflowScopeError",
          code: WORKFLOW_NO_SCOPE_ERROR_CODE,
        });
        expect(invalidScope.calls).toHaveLength(0);

        // 4. Structured backend failure (unknown artifact): the real
        //    `{ status: [...] }` failure shape with exit code 1 is preserved
        //    as a structured operation error with its diagnostics.
        const unknownArtifact = createScriptedBackendRunner({
          stdout: JSON.stringify({
            status: [
              {
                severity: "error",
                code: "change_error",
                message:
                  "Artifact 'ghost-artifact' not found in schema 'goulart-sdd'. Valid artifacts:\n  proposal\n  tasks",
              },
            ],
          }),
          exitCode: 1,
        });
        const artifactError = await captureAsyncError(
          new OpenSpecEngine({ ports: unknownArtifact.ports }).getInstructions(
            { rootPath: scopeRoot },
            "demo-change",
            "ghost-artifact",
          ),
        );

        expect(artifactError).toBeInstanceOf(BackendOperationError);
        expect((artifactError as BackendOperationError).details).toMatchObject({
          operation: "getInstructions",
          reason: "backend-failure",
          exitCode: 1,
        });
        expect((artifactError as Error).message).toContain("ghost-artifact");

        // 5. Real integration with the installed backend binary: a temporary
        //    OpenSpec root with real project context and rules proves the
        //    enriched instruction, template, context, rules, and dependency
        //    information come from the real backend command.
        const realRoot = createTempOpenSpecRoot(workRoot, "instr-");
        writeFileSync(
          join(realRoot, "openspec", "config.yaml"),
          [
            "schema: spec-driven",
            'context: "Real backend context for instruction integration."',
            "rules:",
            "  tasks:",
            "    - Keep tasks small.",
            "",
          ].join("\n"),
        );
        const realEngine = new OpenSpecEngine();
        const realScope = { rootPath: realRoot };
        await realEngine.createChange(realScope, "instr-change", "spec-driven");

        const realInstructions = await realEngine.getInstructions(
          realScope,
          "instr-change",
          "proposal",
        );
        expect(realInstructions.artifactId).toBe("proposal");
        expect(realInstructions.instruction).toContain(
          "Create the proposal document",
        );
        expect(realInstructions.template.length).toBeGreaterThan(0);
        expect(realInstructions.context).toBe(
          "Real backend context for instruction integration.",
        );
        expect(realInstructions.rules.project).toEqual({
          tasks: ["Keep tasks small."],
        });
        // The spec-driven schema declares no rules for the proposal artifact.
        expect(realInstructions.rules.artifact).toEqual([]);
        // A fresh proposal has no dependencies in the spec-driven graph.
        expect(realInstructions.dependencies).toEqual({});
        expect(realInstructions.warnings).toEqual([]);
        expect(
          Object.prototype.hasOwnProperty.call(realInstructions, "skipped"),
        ).toBe(false);
      } finally {
        rmSync(workRoot, { recursive: true, force: true });
      }
    },
    30_000,
  );
});

/**
 * A minimal real-shaped `status --change <name> --json` payload carrying the
 * artifacts graph the Task 5.5 validation composition reads. The full status
 * projection is covered by the Task 5.4 tests; here only the graph nodes
 * (id, status, requires, missingDeps) matter.
 */
function validationStatusPayload(
  artifacts: readonly Record<string, unknown>[],
): string {
  return JSON.stringify({
    changeName: "demo-change",
    schemaName: "spec-driven",
    artifacts,
    root: { path: "/resolved/scope/root", source: "nearest" },
  });
}

/**
 * A real-shaped `validate <change> --strict --json` validation report for
 * `demo-change`, mirroring the backend's `printReport` JSON output (OpenSpec
 * 1.13.0): one item, summary totals/byType, version, and root.
 */
function validationReportPayload(
  valid: boolean,
  issues: readonly Record<string, unknown>[],
): string {
  return JSON.stringify({
    items: [
      { id: "demo-change", type: "change", valid, issues, durationMs: 4 },
    ],
    summary: {
      totals: { items: 1, passed: valid ? 1 : 0, failed: valid ? 0 : 1 },
      byType: {
        change: { items: 1, passed: valid ? 1 : 0, failed: valid ? 0 : 1 },
      },
    },
    version: "1.0",
    root: { path: "/resolved/scope/root", source: "nearest" },
  });
}

/**
 * A delta spec that passes OpenSpec 1.13.0 strict change validation: one
 * ADDED requirement with SHALL text and one WHEN/THEN scenario, so the real
 * backend reports valid: true (strict mode fails on any ERROR or WARNING).
 */
const STRICTLY_VALID_DELTA_SPEC = [
  "## Purpose",
  "",
  "Lets users export their data from the product in a portable format so they are never locked in.",
  "",
  "## ADDED Requirements",
  "",
  "### Requirement: User can export data",
  "The system SHALL allow users to export their data in CSV format.",
  "",
  "#### Scenario: Successful export",
  "- **WHEN** the user requests a data export",
  "- **THEN** the system produces a CSV file containing their data",
  "",
].join("\n");

describe("backend validation delegation (Task 5.5)", () => {
  it(
    "reportsReadyArtifactAndValidDeltaSpecs",
    async () => {
      // TP-083: validateArtifact composes artifact readiness from the backend
      // status graph with strict change/delta-spec validation, exposing
      // artifactReady and deltaSpecsValid separately.
      const workRoot = mkdtempSync(join(tmpdir(), "goulart-engine-validate-"));
      try {
        // 1. Scripted: the requested artifact is done with satisfied
        //    dependencies and the strict validation report is valid; both
        //    commands run through the deterministic runner in the resolved
        //    scope with the resolved --store id.
        const readyRun = createScriptedBackendRunner([
          {
            stdout: validationStatusPayload([
              {
                id: "proposal",
                outputPath: "proposal.md",
                status: "done",
                requires: [],
              },
              {
                id: "specs",
                outputPath: "specs/**/*.md",
                status: "ready",
                requires: ["proposal"],
              },
              {
                id: "tasks",
                outputPath: "tasks.md",
                status: "blocked",
                requires: ["specs", "design"],
                missingDeps: ["specs", "design"],
              },
            ]),
          },
          { stdout: validationReportPayload(true, []) },
        ]);
        const result = await new OpenSpecEngine({
          ports: readyRun.ports,
        }).validateArtifact(
          { rootPath: "/resolved/scope/root", storeId: "st-9" },
          "demo-change",
          "proposal",
        );

        expect(readyRun.calls).toHaveLength(2);
        const [statusCall, validateCall] = readyRun.calls;
        expect(statusCall?.command).toBe(process.execPath);
        expect(statusCall?.options.shell).toBe(false);
        expect(statusCall?.options.cwd).toBe("/resolved/scope/root");
        expect(statusCall?.args.slice(1)).toEqual([
          "status",
          "--change",
          "demo-change",
          "--json",
          "--store",
          "st-9",
        ]);
        expect(validateCall?.options.cwd).toBe("/resolved/scope/root");
        expect(validateCall?.args.slice(1)).toEqual([
          "validate",
          "demo-change",
          "--strict",
          "--json",
          "--store",
          "st-9",
        ]);
        expect(result).toEqual({
          changeName: "demo-change",
          artifactId: "proposal",
          artifactReady: true,
          deltaSpecsValid: true,
          issues: [],
        });

        // 2. Invalid scope: NO_SCOPE is reported before any backend
        //    execution (no backend mutation for an unusable scope request).
        const invalidScope = createScriptedBackendRunner({ stdout: "{}" });
        const invalidError = await captureAsyncError(
          new OpenSpecEngine({ ports: invalidScope.ports }).validateArtifact(
            { rootPath: "   " },
            "demo-change",
            "proposal",
          ),
        );
        expect(invalidError).toMatchObject({
          name: "WorkflowScopeError",
          code: WORKFLOW_NO_SCOPE_ERROR_CODE,
        });
        expect(invalidScope.calls).toHaveLength(0);

        // 3. Real integration with the installed backend binary: a change
        //    with an existing proposal and a strictly valid delta spec
        //    reports artifactReady and deltaSpecsValid true from the real
        //    status graph and the real strict validation report.
        const realRoot = createTempOpenSpecRoot(workRoot, "validate-ready-");
        writeFileSync(
          join(realRoot, "openspec", "config.yaml"),
          "schema: spec-driven\n",
        );
        const realEngine = new OpenSpecEngine();
        const realScope = { rootPath: realRoot };
        await realEngine.createChange(realScope, "demo-change", "spec-driven");

        const changeDir = join(
          realpathSync(realRoot),
          "openspec",
          "changes",
          "demo-change",
        );
        writeFileSync(
          join(changeDir, "proposal.md"),
          "# Proposal\n\nWhy: dogfood the validation composition end to end.\n",
        );
        mkdirSync(join(changeDir, "specs", "demo-capability"), {
          recursive: true,
        });
        writeFileSync(
          join(changeDir, "specs", "demo-capability", "spec.md"),
          STRICTLY_VALID_DELTA_SPEC,
        );

        const realResult = await realEngine.validateArtifact(
          realScope,
          "demo-change",
          "proposal",
        );
        expect(realResult).toEqual({
          changeName: "demo-change",
          artifactId: "proposal",
          artifactReady: true,
          deltaSpecsValid: true,
          issues: [],
        });
      } finally {
        rmSync(workRoot, { recursive: true, force: true });
      }
    },
    30_000,
  );

  it(
    "reportsArtifactNotReady",
    async () => {
      // TP-084: a missing artifact or an unsatisfied dependency reports
      // artifactReady: false with the readiness issue identified, without
      // conflating readiness with delta-spec validity.
      const workRoot = mkdtempSync(join(tmpdir(), "goulart-engine-notready-"));
      try {
        // 1. Scripted: the backend status graph reports the artifact blocked
        //    by unsatisfied dependencies (missingDeps preserved verbatim).
        const blockedStatus = validationStatusPayload([
          {
            id: "proposal",
            outputPath: "proposal.md",
            status: "done",
            requires: [],
          },
          {
            id: "specs",
            outputPath: "specs/**/*.md",
            status: "ready",
            requires: ["proposal"],
          },
          {
            id: "design",
            outputPath: "design.md",
            status: "ready",
            requires: ["proposal"],
          },
          {
            id: "tasks",
            outputPath: "tasks.md",
            status: "blocked",
            requires: ["specs", "design"],
            missingDeps: ["specs", "design"],
          },
        ]);
        const blockedRun = createScriptedBackendRunner([
          { stdout: blockedStatus },
          { stdout: validationReportPayload(true, []) },
        ]);
        const blocked = await new OpenSpecEngine({
          ports: blockedRun.ports,
        }).validateArtifact(
          { rootPath: "/resolved/scope/root" },
          "demo-change",
          "tasks",
        );

        expect(blocked).toEqual({
          changeName: "demo-change",
          artifactId: "tasks",
          artifactReady: false,
          deltaSpecsValid: true,
          issues: [
            {
              code: "artifact-dependencies-unsatisfied",
              message:
                'The backend status graph reports artifact "tasks" of change "demo-change" blocked by unsatisfied dependencies: specs, design.',
            },
          ],
        });

        // 2. Scripted: an artifact absent from the status graph is reported
        //    as missing, not as an operation failure.
        const absentRun = createScriptedBackendRunner([
          { stdout: blockedStatus },
          { stdout: validationReportPayload(true, []) },
        ]);
        const absent = await new OpenSpecEngine({
          ports: absentRun.ports,
        }).validateArtifact(
          { rootPath: "/resolved/scope/root" },
          "demo-change",
          "ghost-artifact",
        );

        expect(absent.artifactReady).toBe(false);
        expect(absent.deltaSpecsValid).toBe(true);
        expect(absent.issues).toEqual([
          {
            code: "artifact-missing",
            message:
              'The backend status graph for change "demo-change" does not report artifact "ghost-artifact".',
          },
        ]);

        // 3. Scripted: a ready-but-not-created artifact (dependencies
        //    satisfied, no output yet) is not ready.
        const notCreatedRun = createScriptedBackendRunner([
          { stdout: blockedStatus },
          { stdout: validationReportPayload(true, []) },
        ]);
        const notCreated = await new OpenSpecEngine({
          ports: notCreatedRun.ports,
        }).validateArtifact(
          { rootPath: "/resolved/scope/root" },
          "demo-change",
          "specs",
        );

        expect(notCreated.artifactReady).toBe(false);
        expect(notCreated.issues).toEqual([
          {
            code: "artifact-not-created",
            message:
              'The backend status graph reports artifact "specs" of change "demo-change" ready to author (all dependencies done) but with no output yet.',
          },
        ]);

        // 4. Scripted: an artifact whose output exists but whose required
        //    dependency is not done is not "exists with satisfied
        //    dependencies"; the composition reports the unsatisfied
        //    dependency from the graph's own requires facts.
        const incompleteRun = createScriptedBackendRunner([
          {
            stdout: validationStatusPayload([
              {
                id: "proposal",
                outputPath: "proposal.md",
                status: "done",
                requires: [],
              },
              {
                id: "specs",
                outputPath: "specs/**/*.md",
                status: "ready",
                requires: ["proposal"],
              },
              {
                id: "design",
                outputPath: "design.md",
                status: "ready",
                requires: ["proposal"],
              },
              {
                id: "tasks",
                outputPath: "tasks.md",
                status: "done",
                requires: ["specs", "design"],
              },
            ]),
          },
          { stdout: validationReportPayload(true, []) },
        ]);
        const incomplete = await new OpenSpecEngine({
          ports: incompleteRun.ports,
        }).validateArtifact(
          { rootPath: "/resolved/scope/root" },
          "demo-change",
          "tasks",
        );

        expect(incomplete.artifactReady).toBe(false);
        expect(incomplete.issues).toEqual([
          {
            code: "artifact-dependency-incomplete",
            message:
              'Artifact "tasks" of change "demo-change" exists, but its required dependencies are not done in the status graph: specs, design.',
          },
        ]);

        // 5. Real integration with the installed backend binary: a fresh
        //    change has tasks blocked by the real graph and proposal ready
        //    but not created; both report artifactReady: false with the real
        //    readiness issues.
        const realRoot = createTempOpenSpecRoot(workRoot, "validate-notready-");
        writeFileSync(
          join(realRoot, "openspec", "config.yaml"),
          "schema: spec-driven\n",
        );
        const realEngine = new OpenSpecEngine();
        const realScope = { rootPath: realRoot };
        await realEngine.createChange(realScope, "demo-change", "spec-driven");

        const realTasks = await realEngine.validateArtifact(
          realScope,
          "demo-change",
          "tasks",
        );
        expect(realTasks.artifactReady).toBe(false);
        // The composed issues carry the readiness issue identified by code
        // (the fresh change also contributes its delta-spec validation
        // issues; their coverage is TP-085/TP-086).
        const tasksReadiness = realTasks.issues.find(
          (issue) => issue.code === "artifact-dependencies-unsatisfied",
        );
        expect(tasksReadiness).toBeDefined();
        expect(tasksReadiness?.message).toContain("specs");
        expect(tasksReadiness?.message).toContain("design");

        const realProposal = await realEngine.validateArtifact(
          realScope,
          "demo-change",
          "proposal",
        );
        expect(realProposal.artifactReady).toBe(false);
        expect(
          realProposal.issues.some(
            (issue) => issue.code === "artifact-not-created",
          ),
        ).toBe(true);
      } finally {
        rmSync(workRoot, { recursive: true, force: true });
      }
    },
    30_000,
  );

  it("reportsInvalidDeltaSpecs", async () => {
    // TP-085: strict change validation reporting invalid delta specs yields
    // deltaSpecsValid: false with the validation issues preserved.
    // 1. Scripted: the strict report is invalid (exit code 1 with a valid
    //    JSON report) and its issues normalize to structured issues; the
    //    validate command runs without a --store selector when the scope
    //    selects none.
    const invalidRun = createScriptedBackendRunner([
      {
        stdout: validationStatusPayload([
          {
            id: "proposal",
            outputPath: "proposal.md",
            status: "done",
            requires: [],
          },
        ]),
      },
      {
        stdout: validationReportPayload(false, [
          {
            level: "ERROR",
            path: "file",
            message:
              "Change must have at least one delta. No deltas found. Ensure your change has a specs/ directory with capability folders.",
          },
        ]),
        exitCode: 1,
      },
    ]);
    const invalid = await new OpenSpecEngine({
      ports: invalidRun.ports,
    }).validateArtifact(
      { rootPath: "/resolved/scope/root" },
      "demo-change",
      "proposal",
    );

    expect(invalidRun.calls).toHaveLength(2);
    expect(invalidRun.calls[1]?.args.slice(1)).toEqual([
      "validate",
      "demo-change",
      "--strict",
      "--json",
    ]);
    expect(invalid).toEqual({
      changeName: "demo-change",
      artifactId: "proposal",
      artifactReady: true,
      deltaSpecsValid: false,
      issues: [
        {
          code: "ERROR",
          message:
            "Change must have at least one delta. No deltas found. Ensure your change has a specs/ directory with capability folders.",
          path: "file",
        },
      ],
    });

    // 2. A valid strict report can still carry non-ERROR issues (INFO): they
    //    are preserved and deltaSpecsValid stays true from the report's own
    //    valid flag, not from the absence of issues.
    const infoRun = createScriptedBackendRunner([
      {
        stdout: validationStatusPayload([
          {
            id: "proposal",
            outputPath: "proposal.md",
            status: "done",
            requires: [],
          },
        ]),
      },
      {
        stdout: validationReportPayload(true, [
          {
            level: "INFO",
            path: "demo-capability/spec.md",
            message:
              'Header "### Notes" in ## ADDED Requirements is not a "### Requirement:" header and is ignored by validation.',
          },
        ]),
      },
    ]);
    const withInfo = await new OpenSpecEngine({
      ports: infoRun.ports,
    }).validateArtifact(
      { rootPath: "/resolved/scope/root" },
      "demo-change",
      "proposal",
    );

    expect(withInfo.deltaSpecsValid).toBe(true);
    expect(withInfo.issues).toEqual([
      {
        code: "INFO",
        message:
          'Header "### Notes" in ## ADDED Requirements is not a "### Requirement:" header and is ignored by validation.',
        path: "demo-capability/spec.md",
      },
    ]);
  });

  it(
    "parsesNonZeroValidationReport",
    async () => {
      // TP-086: a validation command that exits non-zero while returning a
      // valid JSON validation report is a validation result, not a transport
      // failure; real transport/output failures stay structured errors.
      const workRoot = mkdtempSync(join(tmpdir(), "goulart-engine-nonzero-"));
      try {
        // 1. Scripted: exit code 1 with a valid JSON validation report
        //    parses as a ValidationResult.
        const nonZeroRun = createScriptedBackendRunner([
          {
            stdout: validationStatusPayload([
              {
                id: "proposal",
                outputPath: "proposal.md",
                status: "done",
                requires: [],
              },
            ]),
          },
          {
            stdout: validationReportPayload(false, [
              {
                level: "ERROR",
                path: "file",
                message: "Change must have at least one delta.",
              },
            ]),
            exitCode: 1,
          },
        ]);
        const parsed = await new OpenSpecEngine({
          ports: nonZeroRun.ports,
        }).validateArtifact(
          { rootPath: "/resolved/scope/root" },
          "demo-change",
          "proposal",
        );

        expect(parsed).toEqual({
          changeName: "demo-change",
          artifactId: "proposal",
          artifactReady: true,
          deltaSpecsValid: false,
          issues: [
            {
              code: "ERROR",
              message: "Change must have at least one delta.",
              path: "file",
            },
          ],
        });

        // 2. Scripted: non-zero exit with unparseable stdout is an operation
        //    failure preserving the JSON parse error.
        const garbageRun = createScriptedBackendRunner([
          {
            stdout: validationStatusPayload([
              {
                id: "proposal",
                outputPath: "proposal.md",
                status: "done",
                requires: [],
              },
            ]),
          },
          { stdout: "not json at all", exitCode: 1 },
        ]);
        const garbageError = await captureAsyncError(
          new OpenSpecEngine({ ports: garbageRun.ports }).validateArtifact(
            { rootPath: "/resolved/scope/root" },
            "demo-change",
            "proposal",
          ),
        );

        expect(garbageError).toBeInstanceOf(BackendOperationError);
        expect((garbageError as BackendOperationError).details).toMatchObject({
          operation: "validateArtifact",
          reason: "invalid-json",
          exitCode: 1,
        });

        // 3. Scripted: non-zero exit with the backend's structured failure
        //    shape (unknown item) preserves its diagnostics as an operation
        //    failure instead of a validation result.
        const unknownRun = createScriptedBackendRunner([
          {
            stdout: validationStatusPayload([
              {
                id: "proposal",
                outputPath: "proposal.md",
                status: "done",
                requires: [],
              },
            ]),
          },
          {
            stdout: JSON.stringify({
              status: [
                {
                  severity: "error",
                  code: "unknown_item",
                  message: "Unknown item 'demo-change'.",
                },
              ],
            }),
            exitCode: 1,
          },
        ]);
        const unknownError = await captureAsyncError(
          new OpenSpecEngine({ ports: unknownRun.ports }).validateArtifact(
            { rootPath: "/resolved/scope/root" },
            "demo-change",
            "proposal",
          ),
        );

        expect(unknownError).toBeInstanceOf(BackendOperationError);
        expect((unknownError as BackendOperationError).details).toMatchObject({
          operation: "validateArtifact",
          reason: "backend-failure",
          exitCode: 1,
        });
        expect((unknownError as BackendOperationError).details.diagnostics).toEqual(
          [
            {
              severity: "error",
              code: "unknown_item",
              message: "Unknown item 'demo-change'.",
            },
          ],
        );

        // 4. A real transport failure (the process cannot start) stays a
        //    transport error, never a validation result.
        const throwingPorts: BackendRunPorts = {
          spawn: () => {
            throw new Error("spawn boom");
          },
        };
        const transportError = await captureAsyncError(
          new OpenSpecEngine({ ports: throwingPorts }).validateArtifact(
            { rootPath: "/resolved/scope/root" },
            "demo-change",
            "proposal",
          ),
        );

        expect(transportError).toBeInstanceOf(BackendTransportError);
        expect((transportError as BackendTransportError).code).toBe(
          BACKEND_TRANSPORT_ERROR_CODE,
        );

        // 5. Real integration with the installed backend binary: a fresh
        //    change makes the real validate exit 1 (zero deltas) while
        //    returning a valid JSON report; the engine parses it as a
        //    validation result, not a transport failure.
        const realRoot = createTempOpenSpecRoot(workRoot, "validate-nonzero-");
        writeFileSync(
          join(realRoot, "openspec", "config.yaml"),
          "schema: spec-driven\n",
        );
        const realEngine = new OpenSpecEngine();
        const realScope = { rootPath: realRoot };
        await realEngine.createChange(realScope, "demo-change", "spec-driven");

        const realResult = await realEngine.validateArtifact(
          realScope,
          "demo-change",
          "proposal",
        );
        expect(realResult.deltaSpecsValid).toBe(false);
        // The real strict report's ERROR issue is preserved among the
        // composed issues (the fresh change also carries its readiness
        // issue).
        expect(
          realResult.issues.some((issue) => issue.code === "ERROR"),
        ).toBe(true);
      } finally {
        rmSync(workRoot, { recursive: true, force: true });
      }
    },
    30_000,
  );
});

/**
 * Canonical Goulart schema assets owned by core: `schema.yaml` and its
 * templates under `openspec/schemas/goulart-sdd/`. Backend preparation must
 * install these bytes as managed backend assets (design.md "Runtime
 * manifest").
 */
const canonicalMethodologyAssets = getCanonicalMethodologyAssets();
const goulartSchemaAssetPaths = Object.keys(canonicalMethodologyAssets)
  .filter((assetPath) => assetPath.startsWith("openspec/schemas/goulart-sdd/"))
  .sort();

/**
 * The expected `managedFiles` list of the contract-version-1
 * `BackendPreparation`: the backend-owned config plus every canonical Goulart
 * schema asset, sorted by normalized path.
 */
const expectedBackendManagedFiles = [
  "openspec/config.yaml",
  ...goulartSchemaAssetPaths,
].sort();

/**
 * The real `schema validate <name> --json` success report shape (OpenSpec
 * 1.13.0): `{ name, path, valid, issues }` on stdout (the experimental note
 * goes to stderr), exit code 0.
 */
function schemaValidationReportPayload(
  schemaName: string,
  rootPath: string,
): string {
  return JSON.stringify({
    name: schemaName,
    path: join(rootPath, "openspec", "schemas", schemaName),
    valid: true,
    issues: [],
  });
}

/**
 * Deterministic snapshot of every file under `<rootPath>/openspec` as a
 * root-relative POSIX path -> UTF-8 content map. Used to prove byte-identical
 * idempotency (TP-072) and that preparation never removes existing content
 * (TP-075).
 */
function snapshotBackendFiles(rootPath: string): Record<string, string> {
  const files: Record<string, string> = {};
  const openspecDir = join(rootPath, "openspec");
  if (!existsSync(openspecDir)) {
    return files;
  }
  const walk = (directory: string, prefix: string): void => {
    const entries = readdirSync(directory, { withFileTypes: true }).sort(
      (left, right) =>
        left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
    );
    for (const entry of entries) {
      const relativePath = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(join(directory, entry.name), relativePath);
      } else if (entry.isFile()) {
        files[relativePath] = readFileSync(join(directory, entry.name), "utf8");
      }
    }
  };
  walk(openspecDir, "openspec");
  return files;
}

describe("backend preparation (Task 5.6)", () => {
  it(
    "preparesBackendAssets",
    async () => {
      // TP-071: prepareBackend creates/reconciles the backend configuration
      // and installs the Goulart schema/templates by direct reconciliation
      // (never `openspec init`), then verifies the schema with the real
      // `schema validate goulart-sdd --json` command.
      const workRoot = mkdtempSync(join(tmpdir(), "goulart-engine-prepare-"));
      try {
        // 1. Scripted runner: assert the exact launch contract and the
        //    contract-version-1 BackendPreparation payload.
        const root = join(workRoot, "fresh-root");
        mkdirSync(root);
        const preparedRun = createScriptedBackendRunner({
          stdout: schemaValidationReportPayload("goulart-sdd", root),
        });
        const preparation = await new OpenSpecEngine({
          ports: preparedRun.ports,
        }).prepareBackend({ rootPath: root });

        expect(preparedRun.calls).toHaveLength(1);
        const [validateCall] = preparedRun.calls;
        expect(validateCall?.command).toBe(process.execPath);
        expect(validateCall?.options.shell).toBe(false);
        expect(validateCall?.options.cwd).toBe(root);
        expect(validateCall?.args.slice(1)).toEqual([
          "schema",
          "validate",
          "goulart-sdd",
          "--json",
        ]);
        // Direct reconciliation only: backend preparation never executes
        // backend initialization against the root.
        expect(
          preparedRun.calls.every((call) => !call.args.includes("init")),
        ).toBe(true);

        expect(preparation).toEqual({
          rootPath: root,
          schemaName: "goulart-sdd",
          managedFiles: expectedBackendManagedFiles,
          contextPreserved: true,
        });

        // The backend configuration exists with the managed schema selection.
        const configPath = join(root, "openspec", "config.yaml");
        expect(existsSync(configPath)).toBe(true);
        expect(parseYaml(readFileSync(configPath, "utf8"))).toEqual({
          schema: "goulart-sdd",
        });

        // The Goulart schema and its templates are installed byte-identically
        // from the canonical core assets.
        for (const assetPath of goulartSchemaAssetPaths) {
          expect(existsSync(join(root, assetPath))).toBe(true);
          expect(readFileSync(join(root, assetPath), "utf8")).toBe(
            new TextDecoder().decode(canonicalMethodologyAssets[assetPath]),
          );
        }

        // The required backend directories exist.
        expect(
          statSync(join(root, "openspec", "specs")).isDirectory(),
        ).toBe(true);
        expect(
          statSync(join(root, "openspec", "changes", "archive")).isDirectory(),
        ).toBe(true);

        // 2. Invalid scope: NO_SCOPE is reported before any mutation or
        //    backend execution.
        const invalidScope = createScriptedBackendRunner({ stdout: "{}" });
        const invalidError = await captureAsyncError(
          new OpenSpecEngine({ ports: invalidScope.ports }).prepareBackend({
            rootPath: "   ",
          }),
        );
        expect(invalidError).toMatchObject({
          name: "WorkflowScopeError",
          code: WORKFLOW_NO_SCOPE_ERROR_CODE,
        });
        expect(invalidScope.calls).toHaveLength(0);

        // 3. Real integration with the installed backend binary: the real
        //    `schema validate goulart-sdd --json` succeeds against the
        //    freshly installed schema.
        const realRoot = join(workRoot, "real-root");
        mkdirSync(realRoot);
        const realPreparation = await new OpenSpecEngine().prepareBackend({
          rootPath: realRoot,
        });
        expect(realPreparation.schemaName).toBe("goulart-sdd");
        expect(realPreparation.contextPreserved).toBe(true);
        expect(
          existsSync(
            join(
              realRoot,
              "openspec",
              "schemas",
              "goulart-sdd",
              "schema.yaml",
            ),
          ),
        ).toBe(true);
        expect(
          existsSync(
            join(
              realRoot,
              "openspec",
              "schemas",
              "goulart-sdd",
              "templates",
              "proposal.md",
            ),
          ),
        ).toBe(true);
      } finally {
        rmSync(workRoot, { recursive: true, force: true });
      }
    },
    30_000,
  );

  it(
    "backendPreparationIsIdempotent",
    async () => {
      // TP-072: preparing twice without user changes produces byte-identical
      // backend-owned files and an identical preparation result.
      const workRoot = mkdtempSync(join(tmpdir(), "goulart-engine-idem-"));
      try {
        const root = join(workRoot, "idem-root");
        mkdirSync(root);
        const engine = new OpenSpecEngine();

        const first = await engine.prepareBackend({ rootPath: root });
        const afterFirst = snapshotBackendFiles(root);
        const second = await engine.prepareBackend({ rootPath: root });
        const afterSecond = snapshotBackendFiles(root);

        expect(second).toEqual(first);
        expect(afterSecond).toEqual(afterFirst);
        // The snapshot really captured the managed files.
        expect(Object.keys(afterFirst).sort()).toEqual(
          expectedBackendManagedFiles,
        );
      } finally {
        rmSync(workRoot, { recursive: true, force: true });
      }
    },
    30_000,
  );

  it("preservesUserBackendContext", async () => {
    // TP-073: user-authored context and rules survive preparation while the
    // schema selection is reconciled and the required assets are installed.
    const workRoot = mkdtempSync(join(tmpdir(), "goulart-engine-pre-ctx-"));
    try {
      // 1. Existing backend-owned config with user-authored context and
      //    rules and the canonical schema selection.
      const root = join(workRoot, "ctx-root");
      mkdirSync(join(root, "openspec"), { recursive: true });
      writeFileSync(
        join(root, "openspec", "config.yaml"),
        [
          "schema: goulart-sdd",
          'context: "User-authored project context for preparation tests."',
          "rules:",
          "  specs:",
          "    - Use SHALL or MUST for normative requirements.",
          "  tasks:",
          "    - Keep tasks small.",
          "",
        ].join("\n"),
      );

      const preparedRun = createScriptedBackendRunner({
        stdout: schemaValidationReportPayload("goulart-sdd", root),
      });
      const preparation = await new OpenSpecEngine({
        ports: preparedRun.ports,
      }).prepareBackend({ rootPath: root });

      expect(preparation.contextPreserved).toBe(true);
      const reconciledContent = readFileSync(
        join(root, "openspec", "config.yaml"),
        "utf8",
      );
      const reconciled = parseYaml(reconciledContent) as Record<
        string,
        unknown
      >;
      // The managed schema selection is reconciled.
      expect(reconciled["schema"]).toBe("goulart-sdd");
      // User-authored context and rules are preserved semantically and in
      // the serialized output; nothing is silently discarded.
      expect(reconciled["context"]).toBe(
        "User-authored project context for preparation tests.",
      );
      expect(reconciled["rules"]).toEqual({
        specs: ["Use SHALL or MUST for normative requirements."],
        tasks: ["Keep tasks small."],
      });
      expect(reconciledContent).toContain(
        "User-authored project context for preparation tests.",
      );
      // The required assets are still installed alongside.
      expect(
        existsSync(
          join(root, "openspec", "schemas", "goulart-sdd", "schema.yaml"),
        ),
      ).toBe(true);

      // 2. Related (TP-073): a user-modified managed schema selection is a
      //    managed-content conflict: preparation preserves the file and
      //    reports the conflict instead of silently overwriting it
      //    (safe-initialization "Modified backend assets preserved"; core
      //    managed-file conflict policy).
      const modifiedRoot = join(workRoot, "modified-schema-root");
      mkdirSync(join(modifiedRoot, "openspec"), { recursive: true });
      writeFileSync(
        join(modifiedRoot, "openspec", "config.yaml"),
        "schema: spec-driven\n",
      );
      const conflictError = await captureAsyncError(
        new OpenSpecEngine({
          ports: createScriptedBackendRunner({ stdout: "{}" }).ports,
        }).prepareBackend({ rootPath: modifiedRoot }),
      );

      expect(conflictError).toMatchObject({
        name: "BackendPreparationConflictError",
        code: "BACKEND_PREPARATION_CONFLICT",
      });
      const conflictDetails = (
        conflictError as {
          details?: { conflicts?: Array<{ relativePath: string }> };
        }
      ).details;
      expect(
        conflictDetails?.conflicts?.map((conflict) => conflict.relativePath),
      ).toEqual(["openspec/config.yaml"]);
      // The user-modified config is preserved byte-identically.
      expect(
        readFileSync(join(modifiedRoot, "openspec", "config.yaml"), "utf8"),
      ).toBe("schema: spec-driven\n");
      // No preparation writes happened for the conflicting root.
      expect(existsSync(join(modifiedRoot, "openspec", "schemas"))).toBe(false);
    } finally {
      rmSync(workRoot, { recursive: true, force: true });
    }
  });

  it("preservesUserBackendOperations", async () => {
    // TP-074: user-authored operations and other unmanaged backend config
    // keys survive preparation.
    const workRoot = mkdtempSync(join(tmpdir(), "goulart-engine-pre-ops-"));
    try {
      const root = join(workRoot, "ops-root");
      mkdirSync(join(root, "openspec"), { recursive: true });
      writeFileSync(
        join(root, "openspec", "config.yaml"),
        [
          "schema: goulart-sdd",
          "operations:",
          "  apply:",
          "    guidance:",
          "      - Follow the task checklist in order.",
          "  archive:",
          "    guidance:",
          "      - Run the archive preflight first.",
          "store: docs-store",
          "",
        ].join("\n"),
      );

      const preparedRun = createScriptedBackendRunner({
        stdout: schemaValidationReportPayload("goulart-sdd", root),
      });
      const preparation = await new OpenSpecEngine({
        ports: preparedRun.ports,
      }).prepareBackend({ rootPath: root });

      expect(preparation.contextPreserved).toBe(true);
      const reconciled = parseYaml(
        readFileSync(join(root, "openspec", "config.yaml"), "utf8"),
      ) as Record<string, unknown>;
      expect(reconciled["schema"]).toBe("goulart-sdd");
      // The user-authored operations block is preserved verbatim.
      expect(reconciled["operations"]).toEqual({
        apply: { guidance: ["Follow the task checklist in order."] },
        archive: { guidance: ["Run the archive preflight first."] },
      });
      // Other unmanaged keys are preserved too.
      expect(reconciled["store"]).toBe("docs-store");
    } finally {
      rmSync(workRoot, { recursive: true, force: true });
    }
  });

  it(
    "doesNotRemoveExistingBackendContent",
    async () => {
      // TP-075: preparation in a root that already contains OpenSpec content
      // never executes backend initialization cleanup/migration and never
      // removes existing content; modified managed assets are preserved
      // under the content-hash conflict policy.
      const workRoot = mkdtempSync(
        join(tmpdir(), "goulart-engine-pre-legacy-"),
      );
      try {
        // 1. Existing backend content: unmanaged config keys, an existing
        //    change, an existing main spec, and a legacy config.yml.
        const root = join(workRoot, "legacy-root");
        mkdirSync(join(root, "openspec", "changes", "legacy-change"), {
          recursive: true,
        });
        mkdirSync(join(root, "openspec", "specs", "legacy-capability"), {
          recursive: true,
        });
        writeFileSync(
          join(root, "openspec", "config.yaml"),
          [
            "schema: goulart-sdd",
            'context: "Existing user context."',
            "operations:",
            "  archive:",
            "    guidance:",
            "      - Run the archive preflight first.",
            "analytics: false",
            "",
          ].join("\n"),
        );
        writeFileSync(
          join(root, "openspec", "changes", "legacy-change", "proposal.md"),
          "# Legacy proposal\n",
        );
        writeFileSync(
          join(root, "openspec", "specs", "legacy-capability", "spec.md"),
          "## Purpose\n\nLegacy capability.\n",
        );
        writeFileSync(
          join(root, "openspec", "config.yml"),
          "schema: legacy\n",
        );

        const before = snapshotBackendFiles(root);
        const preparedRun = createScriptedBackendRunner({
          stdout: schemaValidationReportPayload("goulart-sdd", root),
        });
        const preparation = await new OpenSpecEngine({
          ports: preparedRun.ports,
        }).prepareBackend({ rootPath: root });

        // The only backend command executed is the schema validation: no
        // backend initialization/cleanup/migration ran against the root.
        expect(preparedRun.calls).toHaveLength(1);
        expect(preparedRun.calls[0]?.args.slice(1)).toEqual([
          "schema",
          "validate",
          "goulart-sdd",
          "--json",
        ]);
        expect(
          preparedRun.calls.every((call) => !call.args.includes("init")),
        ).toBe(true);

        // Every pre-existing file survives byte-identically.
        const after = snapshotBackendFiles(root);
        for (const [path, content] of Object.entries(before)) {
          expect(after[path]).toBe(content);
        }
        // The legacy config.yml (unmanaged) is untouched, the managed
        // config.yaml keeps its unmanaged keys, and the new managed content
        // was added alongside.
        expect(after["openspec/config.yml"]).toBe("schema: legacy\n");
        const reconciled = parseYaml(
          after["openspec/config.yaml"] ?? "",
        ) as Record<string, unknown>;
        expect(reconciled["schema"]).toBe("goulart-sdd");
        expect(reconciled["context"]).toBe("Existing user context.");
        expect(reconciled["operations"]).toEqual({
          archive: { guidance: ["Run the archive preflight first."] },
        });
        expect(reconciled["analytics"]).toBe(false);
        expect(preparation.contextPreserved).toBe(true);
        expect(
          existsSync(
            join(root, "openspec", "schemas", "goulart-sdd", "schema.yaml"),
          ),
        ).toBe(true);

        // 2. A user-modified managed schema asset is preserved: the
        //    content-hash conflict policy reports the conflict instead of
        //    overwriting or removing it, and no other file is written.
        const modifiedRoot = join(workRoot, "modified-asset-root");
        mkdirSync(join(modifiedRoot, "openspec", "schemas", "goulart-sdd"), {
          recursive: true,
        });
        writeFileSync(
          join(modifiedRoot, "openspec", "config.yaml"),
          "schema: goulart-sdd\n",
        );
        writeFileSync(
          join(
            modifiedRoot,
            "openspec",
            "schemas",
            "goulart-sdd",
            "schema.yaml",
          ),
          "# user-modified schema\n",
        );
        const modifiedBefore = snapshotBackendFiles(modifiedRoot);
        const conflictError = await captureAsyncError(
          new OpenSpecEngine({
            ports: createScriptedBackendRunner({ stdout: "{}" }).ports,
          }).prepareBackend({ rootPath: modifiedRoot }),
        );

        expect(conflictError).toMatchObject({
          name: "BackendPreparationConflictError",
          code: "BACKEND_PREPARATION_CONFLICT",
        });
        const conflictDetails = (
          conflictError as {
            details?: { conflicts?: Array<{ relativePath: string }> };
          }
        ).details;
        expect(
          conflictDetails?.conflicts?.map((conflict) => conflict.relativePath),
        ).toContain("openspec/schemas/goulart-sdd/schema.yaml");
        // Nothing was written: the whole root is byte-identically untouched.
        expect(snapshotBackendFiles(modifiedRoot)).toEqual(modifiedBefore);
      } finally {
        rmSync(workRoot, { recursive: true, force: true });
      }
    },
    30_000,
  );
});

/**
 * One real-shaped `list --changes --json` change entry; the status mirrors
 * the backend's own derivation (`list.js`: `no-tasks` at zero tasks,
 * `complete` when every task is done, `in-progress` otherwise).
 */
function changeListEntry(
  name: string,
  completedTasks: number,
  totalTasks: number,
): Record<string, unknown> {
  return {
    name,
    completedTasks,
    totalTasks,
    lastModified: "2026-12-18T09:00:00.000Z",
    status:
      totalTasks === 0
        ? "no-tasks"
        : completedTasks === totalTasks
          ? "complete"
          : "in-progress",
  };
}

/** A real-shaped `list --changes --json` payload for the archive preflight. */
function changeListPayload(changes: readonly Record<string, unknown>[]): string {
  return JSON.stringify({
    changes,
    root: { path: "/resolved/scope/root", source: "nearest" },
  });
}

/**
 * The two read-only preflight runs that pass: the change's tasks are
 * complete and its strict change/delta-spec validation report is valid.
 */
function passingArchivePreflightRuns(): ScriptedBackendRun[] {
  return [
    { stdout: changeListPayload([changeListEntry("demo-change", 4, 4)]) },
    { stdout: validationReportPayload(true, []) },
  ];
}

/**
 * The real `archive <change> --yes --json` success payload shape (OpenSpec
 * 1.13.0 `ArchiveCommand.run`): `{ archive: { change, archivedAs, path,
 * specsUpdated, totals?, warnings? }, root }`. The backend exposes only the
 * available spec-sync counts (`totals`) — never an authoritative
 * synchronized-file list — and omits `totals` outside the spec-sync path.
 */
function archiveSuccessPayload(options: {
  readonly specsUpdated?: boolean;
  readonly totals?: {
    added: number;
    modified: number;
    removed: number;
    renamed: number;
  };
  readonly warnings?: readonly string[];
} = {}): string {
  const archive: Record<string, unknown> = {
    change: "demo-change",
    archivedAs: "2026-12-18-demo-change",
    path: "/resolved/scope/root/openspec/changes/archive/2026-12-18-demo-change",
    specsUpdated: options.specsUpdated ?? true,
  };
  if (options.totals !== undefined) {
    archive["totals"] = options.totals;
  }
  if (options.warnings !== undefined) {
    archive["warnings"] = [...options.warnings];
  }
  return JSON.stringify({
    archive,
    root: { path: "/resolved/scope/root", source: "nearest" },
  });
}

/**
 * The real `archive <change> --yes --json` failure payload shape (OpenSpec
 * 1.13.0 `ArchiveCommand.printJsonFailure`): `{ archive: null, root?,
 * status: [diagnostics] }` with a non-zero exit code.
 */
function archiveFailurePayload(
  diagnostics: readonly Record<string, unknown>[],
): string {
  return JSON.stringify({
    archive: null,
    root: { path: "/resolved/scope/root", source: "nearest" },
    status: diagnostics,
  });
}

/** A tasks.md whose every checkbox is complete (the backend counts `- [x]` lines). */
const COMPLETED_TASKS_FIXTURE = [
  "# Implementation Tasks",
  "",
  "- [x] 1.1 Write the failing test first",
  "- [x] 1.2 Implement the minimal behavior",
  "",
].join("\n");

/**
 * Scaffolds a real archivable change through the engine under test: a
 * proposal, a tasks.md with every task complete, and a strictly valid delta
 * spec for the `demo-capability` capability.
 */
async function seedArchivableChange(
  engine: OpenSpecEngine,
  rootPath: string,
  changeName = "demo-change",
): Promise<void> {
  const handle = await engine.createChange(
    { rootPath },
    changeName,
    "spec-driven",
  );
  writeFileSync(
    join(handle.changeRoot, "proposal.md"),
    "# Proposal\n\nWhy: dogfood the archive route end to end.\n",
  );
  writeFileSync(join(handle.changeRoot, "tasks.md"), COMPLETED_TASKS_FIXTURE);
  mkdirSync(join(handle.changeRoot, "specs", "demo-capability"), {
    recursive: true,
  });
  writeFileSync(
    join(handle.changeRoot, "specs", "demo-capability", "spec.md"),
    STRICTLY_VALID_DELTA_SPEC,
  );
}

describe("backend archive delegation (Task 5.7)", () => {
  it(
    "delegatesArchiveAndReturnsResult",
    async () => {
      // TP-080: after the preflight succeeds, the engine executes the
      // single OpenSpec archive operation in the resolved scope and returns
      // the core archive result shape including the available spec-sync
      // totals — without fabricating a synchronized-file list the backend
      // does not expose.
      const workRoot = mkdtempSync(join(tmpdir(), "goulart-engine-archive-"));
      try {
        // 1. Scripted: tasks complete and strict validation valid, then the
        //    single archive operation. The real success payload normalizes
        //    to the contract-version-1 ArchiveResult; the resolved store id
        //    is forwarded to every delegated command, including archive.
        const archiveRun = createScriptedBackendRunner([
          ...passingArchivePreflightRuns(),
          {
            stdout: archiveSuccessPayload({
              totals: { added: 2, modified: 1, removed: 0, renamed: 0 },
              warnings: ["demo-capability - example backend warning"],
            }),
          },
        ]);
        const result = await new OpenSpecEngine({
          ports: archiveRun.ports,
        }).archiveChange(
          { rootPath: "/resolved/scope/root", storeId: "st-9" },
          "demo-change",
        );

        expect(archiveRun.calls).toHaveLength(3);
        const [listCall, validateCall, archiveCall] = archiveRun.calls;
        expect(listCall?.command).toBe(process.execPath);
        expect(listCall?.options.shell).toBe(false);
        expect(listCall?.options.cwd).toBe("/resolved/scope/root");
        expect(listCall?.args.slice(1)).toEqual([
          "list",
          "--changes",
          "--json",
          "--store",
          "st-9",
        ]);
        expect(validateCall?.args.slice(1)).toEqual([
          "validate",
          "demo-change",
          "--strict",
          "--json",
          "--store",
          "st-9",
        ]);
        expect(archiveCall?.args.slice(1)).toEqual([
          "archive",
          "demo-change",
          "--yes",
          "--json",
          "--store",
          "st-9",
        ]);
        expect(result).toEqual({
          changeName: "demo-change",
          archivedPath:
            "/resolved/scope/root/openspec/changes/archive/2026-12-18-demo-change",
          specSync: {
            updated: true,
            totals: { added: 2, modified: 1, removed: 0, renamed: 0 },
          },
          completed: true,
          warnings: ["demo-capability - example backend warning"],
        });
        // Only the frozen contract-version-1 keys: no fabricated
        // synchronized-file list or other invented fields.
        expect(Object.keys(result).sort()).toEqual([
          "archivedPath",
          "changeName",
          "completed",
          "specSync",
          "warnings",
        ]);

        // 2. Scripted: specs already in sync — `specsUpdated: false` with
        //    zero totals is a real backend outcome preserved as is; absent
        //    warnings normalize to the contract's empty list.
        const inSyncRun = createScriptedBackendRunner([
          ...passingArchivePreflightRuns(),
          {
            stdout: archiveSuccessPayload({
              specsUpdated: false,
              totals: { added: 0, modified: 0, removed: 0, renamed: 0 },
            }),
          },
        ]);
        const inSync = await new OpenSpecEngine({
          ports: inSyncRun.ports,
        }).archiveChange({ rootPath: "/resolved/scope/root" }, "demo-change");

        expect(inSync.specSync).toEqual({
          updated: false,
          totals: { added: 0, modified: 0, removed: 0, renamed: 0 },
        });
        expect(inSync.warnings).toEqual([]);

        // 3. Scripted: a payload without `totals` (the backend omits it
        //    outside the spec-sync path) keeps the optional contract field
        //    absent instead of inventing zeroes.
        const noTotalsRun = createScriptedBackendRunner([
          ...passingArchivePreflightRuns(),
          { stdout: archiveSuccessPayload({ specsUpdated: false }) },
        ]);
        const noTotals = await new OpenSpecEngine({
          ports: noTotalsRun.ports,
        }).archiveChange({ rootPath: "/resolved/scope/root" }, "demo-change");

        expect(noTotals.specSync).toEqual({ updated: false });
        expect(
          Object.prototype.hasOwnProperty.call(noTotals.specSync, "totals"),
        ).toBe(false);

        // 4. Invalid scope: NO_SCOPE is reported before any backend
        //    execution (no backend mutation for an unusable scope request).
        const invalidScope = createScriptedBackendRunner({ stdout: "{}" });
        const invalidError = await captureAsyncError(
          new OpenSpecEngine({ ports: invalidScope.ports }).archiveChange(
            { rootPath: "   " },
            "demo-change",
          ),
        );
        expect(invalidError).toMatchObject({
          name: "WorkflowScopeError",
          code: WORKFLOW_NO_SCOPE_ERROR_CODE,
        });
        expect(invalidScope.calls).toHaveLength(0);

        // 5. Archive operation failure: the backend's structured failure
        //    shape preserves its diagnostics as an operation error.
        const failureMessage =
          "Destination already exists: /resolved/scope/root/openspec/changes/archive/2026-12-18-demo-change";
        const failedRun = createScriptedBackendRunner([
          ...passingArchivePreflightRuns(),
          {
            stdout: archiveFailurePayload([
              { severity: "error", code: "archive_error", message: failureMessage },
            ]),
            exitCode: 1,
          },
        ]);
        const failure = await captureAsyncError(
          new OpenSpecEngine({ ports: failedRun.ports }).archiveChange(
            { rootPath: "/resolved/scope/root" },
            "demo-change",
          ),
        );

        expect(failure).toBeInstanceOf(BackendOperationError);
        expect((failure as BackendOperationError).details).toMatchObject({
          operation: "archiveChange",
          reason: "backend-failure",
          exitCode: 1,
        });
        expect((failure as BackendOperationError).details.diagnostics).toEqual([
          { severity: "error", code: "archive_error", message: failureMessage },
        ]);

        // 6. Real integration with the installed backend binary: a
        //    completed change archives end to end through the engine alone;
        //    the real archive operation syncs the main specs internally and
        //    the result carries the real available totals.
        const realRoot = createTempOpenSpecRoot(workRoot, "archive-real-");
        writeFileSync(
          join(realRoot, "openspec", "config.yaml"),
          "schema: spec-driven\n",
        );
        mkdirSync(join(realRoot, "openspec", "specs"), { recursive: true });
        const realEngine = new OpenSpecEngine();
        const realScope = { rootPath: realRoot };
        await seedArchivableChange(realEngine, realRoot);

        const realResult = await realEngine.archiveChange(
          realScope,
          "demo-change",
        );
        expect(realResult.changeName).toBe("demo-change");
        expect(realResult.completed).toBe(true);
        expect(realResult.archivedPath).toBeDefined();
        expect(realResult.archivedPath).toContain(
          join("openspec", "changes", "archive"),
        );
        expect(realResult.archivedPath?.endsWith("-demo-change")).toBe(true);
        expect(existsSync(realResult.archivedPath as string)).toBe(true);
        // The change moved out of the active changes set.
        expect(
          existsSync(join(realRoot, "openspec", "changes", "demo-change")),
        ).toBe(false);
        const remaining = await realEngine.listChanges(realScope);
        expect(remaining.map((entry) => entry.name)).not.toContain(
          "demo-change",
        );
        // The spec sync really happened inside the archive operation.
        expect(realResult.specSync.updated).toBe(true);
        expect(realResult.specSync.totals?.added).toBeGreaterThanOrEqual(1);
        expect(
          existsSync(
            join(realRoot, "openspec", "specs", "demo-capability", "spec.md"),
          ),
        ).toBe(true);
      } finally {
        rmSync(workRoot, { recursive: true, force: true });
      }
    },
    30_000,
  );

  it(
    "blocksArchivePreflight",
    async () => {
      // Related coverage for TP-090 at the engine level (the pack-level
      // mechanical evidence is the release-smoke harness built by Task 8.6):
      // when tasks are incomplete or strict validation fails, the engine
      // does not execute the archive operation and reports the blocking
      // preflight condition before any mutation.
      const workRoot = mkdtempSync(
        join(tmpdir(), "goulart-engine-archive-block-"),
      );
      try {
        // 1. Scripted: incomplete tasks block before any mutation. Only the
        //    read-only task-progress command runs; the archive operation is
        //    never executed.
        const incompleteRun = createScriptedBackendRunner([
          { stdout: changeListPayload([changeListEntry("demo-change", 2, 5)]) },
          { stdout: validationReportPayload(true, []) },
          { stdout: archiveSuccessPayload() },
        ]);
        const blocked = await captureAsyncError(
          new OpenSpecEngine({ ports: incompleteRun.ports }).archiveChange(
            { rootPath: "/resolved/scope/root" },
            "demo-change",
          ),
        );

        expect(blocked).toBeInstanceOf(Error);
        expect(blocked).toMatchObject({
          name: "ArchivePreflightBlockedError",
          code: "ARCHIVE_PREFLIGHT_BLOCKED",
        });
        const blockedDetails = (
          blocked as { details?: Record<string, unknown> }
        ).details;
        expect(blockedDetails).toMatchObject({
          reason: "tasks-incomplete",
          changeName: "demo-change",
          completedTasks: 2,
          totalTasks: 5,
          incompleteTasks: 3,
        });
        expect((blocked as Error).message).toContain("demo-change");
        expect(incompleteRun.calls).toHaveLength(1);
        expect(incompleteRun.calls[0]?.args.slice(1)).toEqual([
          "list",
          "--changes",
          "--json",
        ]);
        // The blocking preflight never reaches the archive operation.
        expect(
          incompleteRun.calls.some((call) => call.args.includes("archive")),
        ).toBe(false);

        // 2. Scripted: invalid strict validation blocks before any mutation
        //    and preserves the report's issues (a non-zero exit with a
        //    valid JSON report is a validation result, not a transport
        //    failure).
        const invalidRun = createScriptedBackendRunner([
          { stdout: changeListPayload([changeListEntry("demo-change", 4, 4)]) },
          {
            stdout: validationReportPayload(false, [
              {
                level: "ERROR",
                path: "file",
                message:
                  "Change must have at least one delta. No deltas found. Ensure your change has a specs/ directory with capability folders.",
              },
            ]),
            exitCode: 1,
          },
          { stdout: archiveSuccessPayload() },
        ]);
        const validationBlocked = await captureAsyncError(
          new OpenSpecEngine({ ports: invalidRun.ports }).archiveChange(
            { rootPath: "/resolved/scope/root" },
            "demo-change",
          ),
        );

        expect(validationBlocked).toMatchObject({
          name: "ArchivePreflightBlockedError",
          code: "ARCHIVE_PREFLIGHT_BLOCKED",
        });
        const validationDetails = (
          validationBlocked as { details?: Record<string, unknown> }
        ).details;
        expect(validationDetails).toMatchObject({
          reason: "strict-validation-failed",
          changeName: "demo-change",
        });
        expect(validationDetails?.issues).toEqual([
          {
            code: "ERROR",
            message:
              "Change must have at least one delta. No deltas found. Ensure your change has a specs/ directory with capability folders.",
            path: "file",
          },
        ]);
        expect(invalidRun.calls).toHaveLength(2);
        expect(
          invalidRun.calls.some((call) => call.args.includes("archive")),
        ).toBe(false);

        // 3. Scripted: a change not among the backend's active changes
        //    cannot have its task completion confirmed; the engine blocks
        //    instead of attempting the archive operation.
        const notActiveRun = createScriptedBackendRunner([
          { stdout: changeListPayload([]) },
          { stdout: validationReportPayload(true, []) },
          { stdout: archiveSuccessPayload() },
        ]);
        const notActiveBlocked = await captureAsyncError(
          new OpenSpecEngine({ ports: notActiveRun.ports }).archiveChange(
            { rootPath: "/resolved/scope/root" },
            "ghost-change",
          ),
        );

        expect(notActiveBlocked).toMatchObject({
          name: "ArchivePreflightBlockedError",
          code: "ARCHIVE_PREFLIGHT_BLOCKED",
        });
        expect(
          (notActiveBlocked as { details?: Record<string, unknown> }).details,
        ).toMatchObject({ reason: "change-not-active", changeName: "ghost-change" });
        expect(notActiveRun.calls).toHaveLength(1);
        expect(
          notActiveRun.calls.some((call) => call.args.includes("archive")),
        ).toBe(false);

        // 4. Invalid scope: NO_SCOPE is reported before any backend
        //    execution.
        const invalidScope = createScriptedBackendRunner({ stdout: "{}" });
        const invalidError = await captureAsyncError(
          new OpenSpecEngine({ ports: invalidScope.ports }).archiveChange(
            { rootPath: "" },
            "demo-change",
          ),
        );
        expect(invalidError).toMatchObject({
          name: "WorkflowScopeError",
          code: WORKFLOW_NO_SCOPE_ERROR_CODE,
        });
        expect(invalidScope.calls).toHaveLength(0);

        // 5. Preflight command failure: a structured failure of the
        //    read-only task command preserves the backend diagnostics as an
        //    operation failure (not a block) and still never reaches the
        //    archive operation.
        const listFailureRun = createScriptedBackendRunner({
          stdout: JSON.stringify({
            status: [
              {
                severity: "error",
                code: "change_error",
                message: "Could not read the changes directory.",
              },
            ],
          }),
          exitCode: 1,
        });
        const listFailure = await captureAsyncError(
          new OpenSpecEngine({ ports: listFailureRun.ports }).archiveChange(
            { rootPath: "/resolved/scope/root" },
            "demo-change",
          ),
        );

        expect(listFailure).toBeInstanceOf(BackendOperationError);
        expect((listFailure as BackendOperationError).details).toMatchObject({
          operation: "archiveChange",
          reason: "backend-failure",
          exitCode: 1,
        });
        expect(listFailureRun.calls).toHaveLength(1);
        expect(
          listFailureRun.calls.some((call) => call.args.includes("archive")),
        ).toBe(false);

        // 6. Real integration: a change with an unchecked task blocks with
        //    the real task counters, and the scope is left untouched (the
        //    change is still active; no archive directory was created).
        const blockedRoot = createTempOpenSpecRoot(
          workRoot,
          "archive-blocked-",
        );
        writeFileSync(
          join(blockedRoot, "openspec", "config.yaml"),
          "schema: spec-driven\n",
        );
        const blockedEngine = new OpenSpecEngine();
        const blockedScope = { rootPath: blockedRoot };
        const blockedHandle = await blockedEngine.createChange(
          blockedScope,
          "demo-change",
          "spec-driven",
        );
        writeFileSync(
          join(blockedHandle.changeRoot, "tasks.md"),
          [
            "# Implementation Tasks",
            "",
            "- [x] 1.1 Done task",
            "- [ ] 1.2 Pending task",
            "",
          ].join("\n"),
        );
        const realBlocked = await captureAsyncError(
          blockedEngine.archiveChange(blockedScope, "demo-change"),
        );

        expect(realBlocked).toMatchObject({
          name: "ArchivePreflightBlockedError",
          code: "ARCHIVE_PREFLIGHT_BLOCKED",
        });
        expect(
          (realBlocked as { details?: Record<string, unknown> }).details,
        ).toMatchObject({
          reason: "tasks-incomplete",
          completedTasks: 1,
          totalTasks: 2,
          incompleteTasks: 1,
        });
        expect(
          existsSync(join(blockedRoot, "openspec", "changes", "demo-change")),
        ).toBe(true);
        // The blocked preflight archived nothing: `new change` creates the
        // (empty) archive directory itself, and it is still empty.
        expect(
          readdirSync(join(blockedRoot, "openspec", "changes", "archive")),
        ).toEqual([]);

        // 7. Real integration: a change without valid delta specs passes
        //    the 0/0 task check and blocks on strict validation; the scope
        //    is left untouched.
        const invalidRoot = createTempOpenSpecRoot(
          workRoot,
          "archive-invalid-",
        );
        writeFileSync(
          join(invalidRoot, "openspec", "config.yaml"),
          "schema: spec-driven\n",
        );
        const invalidEngine = new OpenSpecEngine();
        const invalidScopeRoot = { rootPath: invalidRoot };
        await invalidEngine.createChange(
          invalidScopeRoot,
          "demo-change",
          "spec-driven",
        );
        const realValidationBlocked = await captureAsyncError(
          invalidEngine.archiveChange(invalidScopeRoot, "demo-change"),
        );

        expect(realValidationBlocked).toMatchObject({
          name: "ArchivePreflightBlockedError",
          code: "ARCHIVE_PREFLIGHT_BLOCKED",
        });
        const realValidationDetails = (
          realValidationBlocked as { details?: Record<string, unknown> }
        ).details;
        expect(realValidationDetails?.reason).toBe("strict-validation-failed");
        expect(Array.isArray(realValidationDetails?.issues)).toBe(true);
        expect(
          (realValidationDetails?.issues as Array<Record<string, unknown>>).some(
            (issue) => issue.code === "ERROR",
          ),
        ).toBe(true);
        expect(
          existsSync(join(invalidRoot, "openspec", "changes", "demo-change")),
        ).toBe(true);
      } finally {
        rmSync(workRoot, { recursive: true, force: true });
      }
    },
    30_000,
  );

  it(
    "usesSingleArchiveOperation",
    async () => {
      // TP-091: when archive completes, the engine reports the archive
      // output and the available sync totals without invoking a separate
      // sync command that does not exist: OpenSpec 1.13.0 archive performs
      // the main-spec synchronization internally.
      const workRoot = mkdtempSync(
        join(tmpdir(), "goulart-engine-archive-single-"),
      );
      try {
        // 1. Scripted: the complete command sequence for a successful
        //    archive is exactly the two read-only preflight commands and
        //    the single archive operation. No other backend command runs,
        //    and no command mentions a separate sync operation.
        const run = createScriptedBackendRunner([
          ...passingArchivePreflightRuns(),
          {
            stdout: archiveSuccessPayload({
              totals: { added: 2, modified: 1, removed: 0, renamed: 0 },
            }),
          },
        ]);
        const result = await new OpenSpecEngine({
          ports: run.ports,
        }).archiveChange({ rootPath: "/resolved/scope/root" }, "demo-change");

        expect(run.calls).toHaveLength(3);
        expect(run.calls.map((call) => call.args.slice(1))).toEqual([
          ["list", "--changes", "--json"],
          ["validate", "demo-change", "--strict", "--json"],
          ["archive", "demo-change", "--yes", "--json"],
        ]);
        // There is no separate sync operation to invoke: the engine never
        // invents one.
        expect(
          run.calls.some((call) => call.args.some((arg) => arg === "sync")),
        ).toBe(false);
        // The sync facts come from the archive operation's own output.
        expect(result.specSync).toEqual({
          updated: true,
          totals: { added: 2, modified: 1, removed: 0, renamed: 0 },
        });
        expect(result.completed).toBe(true);

        // 2. Real integration: the real archive operation synchronizes the
        //    main specs inside the single operation — afterwards the
        //    synced main spec exists and the result reports the real
        //    available totals.
        const realRoot = createTempOpenSpecRoot(workRoot, "archive-single-");
        writeFileSync(
          join(realRoot, "openspec", "config.yaml"),
          "schema: spec-driven\n",
        );
        mkdirSync(join(realRoot, "openspec", "specs"), { recursive: true });
        const realEngine = new OpenSpecEngine();
        const realScope = { rootPath: realRoot };
        await seedArchivableChange(realEngine, realRoot);

        const realResult = await realEngine.archiveChange(
          realScope,
          "demo-change",
        );
        expect(realResult.completed).toBe(true);
        expect(realResult.specSync.updated).toBe(true);
        expect(realResult.specSync.totals).toBeDefined();
        expect(realResult.specSync.totals?.added).toBeGreaterThanOrEqual(1);
        expect(
          existsSync(
            join(realRoot, "openspec", "specs", "demo-capability", "spec.md"),
          ),
        ).toBe(true);
      } finally {
        rmSync(workRoot, { recursive: true, force: true });
      }
    },
    30_000,
  );

  it(
    "bridgeArchivesWithoutUpstreamSkill",
    async () => {
      // Related coverage for TP-089 at the engine level (the complete
      // installed-runtime E2E evidence is Task 8.9): the archive stage
      // remains available through the engine-backed bridge alone. The route
      // depends only on the pinned backend dependency and the scope's own
      // files — no upstream `openspec-archive-change` skill and no global
      // openspec executable are involved.
      const workRoot = mkdtempSync(
        join(tmpdir(), "goulart-engine-archive-noskill-"),
      );
      const emptyBinDir = join(workRoot, "empty-bin");
      mkdirSync(emptyBinDir);
      try {
        // 1. Hermetic: the engine-backed archive route is exactly the
        //    backend CLI command surface — the task preflight, the
        //    strict-validation preflight, and the single archive operation.
        //    Every executed command is an openspec backend command launched
        //    deterministically; the route resolves no skill and invokes
        //    nothing else.
        const run = createScriptedBackendRunner([
          ...passingArchivePreflightRuns(),
          {
            stdout: archiveSuccessPayload({
              totals: { added: 1, modified: 0, removed: 0, renamed: 0 },
            }),
          },
        ]);
        const result = await new OpenSpecEngine({
          ports: run.ports,
        }).archiveChange({ rootPath: "/resolved/scope/root" }, "demo-change");

        expect(result.completed).toBe(true);
        expect(run.calls).toHaveLength(3);
        for (const call of run.calls) {
          expect(call.command).toBe(process.execPath);
          expect(call.options.shell).toBe(false);
          expect(["list", "validate", "archive"]).toContain(call.args[1]);
        }

        // 2. Real: a temporary OpenSpec root containing only the backend
        //    files — the engine-backed route's entire dependency — archives
        //    a completed change with no global openspec executable on PATH
        //    and no upstream archive skill anywhere in the target.
        const realRoot = createTempOpenSpecRoot(workRoot, "archive-no-skill-");
        writeFileSync(
          join(realRoot, "openspec", "config.yaml"),
          "schema: spec-driven\n",
        );
        mkdirSync(join(realRoot, "openspec", "specs"), { recursive: true });
        const noGlobalEngine = new OpenSpecEngine({
          ports: {
            spawn: (command, args, options) =>
              spawn(command, args, {
                ...options,
                env: { ...options.env, PATH: emptyBinDir },
              }),
          },
        });
        await seedArchivableChange(noGlobalEngine, realRoot);

        // The target contains only the Goulart runtime's backend files: no
        // .opencode runtime and no upstream archive skill.
        expect(existsSync(join(realRoot, ".opencode"))).toBe(false);
        expect(
          existsSync(
            join(realRoot, ".opencode", "skills", "openspec-archive-change"),
          ),
        ).toBe(false);

        const realResult = await noGlobalEngine.archiveChange(
          { rootPath: realRoot },
          "demo-change",
        );
        expect(realResult).toMatchObject({
          changeName: "demo-change",
          completed: true,
        });
        expect(realResult.archivedPath).toBeDefined();
        expect(realResult.specSync.updated).toBe(true);
        expect(
          existsSync(join(realRoot, "openspec", "changes", "demo-change")),
        ).toBe(false);
        expect(
          existsSync(
            join(realRoot, "openspec", "specs", "demo-capability", "spec.md"),
          ),
        ).toBe(true);
      } finally {
        rmSync(workRoot, { recursive: true, force: true });
      }
    },
    30_000,
  );
});