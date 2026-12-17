import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_WORKFLOW_ENGINE, type GoulartConfig } from "@goulart-sdd/core";
import {
  BACKEND_PACKAGE_NAME,
  BACKEND_REQUIRED_VERSION,
  BackendDependencyError,
  OpenSpecEngine,
  resolveBackendDependency,
  resolveWorkflowEngine,
  runBackend,
  type BackendSpawnOptions,
  type ResolvedBackendDependency,
} from "@goulart-sdd/openspec-engine";

/**
 * Engine package tests for resolving the pinned backend dependency (Task 5.1;
 * TP-067 through TP-070) and for deterministic backend process execution
 * (Task 5.2; TP-081 and TP-082).
 *
 * Backend command operations are deliberately out of scope here; they belong
 * to the later engine tasks. The resolver is exercised both against the real
 * installed workspace dependency and against injected resolution mocks so
 * missing/mismatched installs stay hermetic. The execution tests run the real
 * installed binary without any global executable on PATH and exercise the
 * spawn boundary through an injected port so argument/cwd/shell handling stays
 * hermetic.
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