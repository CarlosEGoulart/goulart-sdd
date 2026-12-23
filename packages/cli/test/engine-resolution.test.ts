import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  GOULART_CONFIG_DIRECTORY,
  GOULART_CONFIG_FILENAME,
  GoulartConfigError,
} from "@goulart-sdd/core";
import {
  OpenSpecEngine,
  UNSUPPORTED_WORKFLOW_ENGINE_ERROR_CODE,
  UnsupportedWorkflowEngineError,
} from "@goulart-sdd/openspec-engine";
import {
  createWorkflowEngineResolver,
  findGoulartConfigRoot,
  resolveConfiguredWorkflowEngine,
} from "../src/engine-resolution.js";

/**
 * Configuration-driven workflow engine selection for the CLI workflow
 * bridge (design.md "Configuration ownership"; project-state spec
 * "Goulart configuration is authoritative" and "Hand-editable";
 * workflow-engine spec "Engine is configurable" / "Default engine").
 *
 * These unit tests freeze the resolution contract hermetically (no backend
 * process runs): the authoritative config search starts at the invocation's
 * starting directory and walks ancestors; a discovered config selects the
 * engine and an unsupported engine fails with the structured stable error;
 * an ancestry without config leaves the default-engine fallback available
 * so uninitialized repositories keep the `NO_SCOPE` behavior; and an
 * injected engine always takes precedence. The end-to-end regression
 * evidence — a hand-edited config respected through the real CLI surface —
 * lives in `project-state.test.ts` (task 9.8 / TP-108 human semantic
 * evaluation correction).
 */

const fixtureRoots: string[] = [];

afterEach(async () => {
  const roots = fixtureRoots.splice(0, fixtureRoots.length);
  await Promise.all(
    roots.map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function createFixtureRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "goulart-engine-resolution-"));
  fixtureRoots.push(root);
  return root;
}

/** Writes one authoritative `.goulart/config.yaml` under `root`. */
async function writeConfig(
  root: string,
  workflowEngine: string,
): Promise<void> {
  const directory = join(root, GOULART_CONFIG_DIRECTORY);
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, GOULART_CONFIG_FILENAME),
    [
      "schema: goulart-sdd",
      "agent: opencode",
      "adapterVersion: 0.2.0",
      `workflowEngine: ${workflowEngine}`,
      "",
    ].join("\n"),
    "utf8",
  );
}

function captureUnsupportedEngineError(
  run: () => unknown,
): UnsupportedWorkflowEngineError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(UnsupportedWorkflowEngineError);
    return error as UnsupportedWorkflowEngineError;
  }
  throw new Error(
    "expected an UnsupportedWorkflowEngineError to be thrown",
  );
}

function captureConfigError(run: () => unknown): GoulartConfigError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(GoulartConfigError);
    return error as GoulartConfigError;
  }
  throw new Error("expected a GoulartConfigError to be thrown");
}

describe("authoritative Goulart config discovery", () => {
  it("findsConfigRootFromNestedAncestors", async () => {
    // The search starts at the requested directory and walks ancestors
    // until `.goulart/config.yaml` is found; the directory containing it
    // is the config root.
    const root = await createFixtureRoot();
    await writeConfig(root, "openspec");
    const nested = join(root, "planning", "area");
    await mkdir(nested, { recursive: true });

    expect(findGoulartConfigRoot(root)).toBe(resolve(root));
    expect(findGoulartConfigRoot(nested)).toBe(resolve(root));
    // A relative start directory resolves against the process cwd before
    // the walk begins.
    expect(findGoulartConfigRoot(join(root, "."))).toBe(resolve(root));
  });

  it("returnsUndefinedWithoutConfigInAncestry", async () => {
    // An ancestry without `.goulart/config.yaml` discovers no config root:
    // the caller keeps the default-engine fallback instead of reporting a
    // config error (uninitialized repositories stay NO_SCOPE).
    const root = await createFixtureRoot();
    const nested = join(root, "planning", "area");
    await mkdir(nested, { recursive: true });

    expect(findGoulartConfigRoot(nested)).toBeUndefined();
    expect(resolveConfiguredWorkflowEngine(nested)).toBeUndefined();
  });
});

describe("configuration-driven engine selection", () => {
  it("selectsTheConfiguredOpenSpecEngine", async () => {
    // A valid `openspec` config keeps selecting the configured engine.
    const root = await createFixtureRoot();
    await writeConfig(root, "openspec");

    expect(resolveConfiguredWorkflowEngine(root)).toBeInstanceOf(
      OpenSpecEngine,
    );
  });

  it("rejectsAnUnsupportedConfiguredEngineWithTheStableCode", async () => {
    // A hand-edited unsupported engine fails with the structured, stable
    // `UNSUPPORTED_WORKFLOW_ENGINE` error — never a silent fallback to the
    // default engine (task 9.8 / TP-108 human semantic evaluation).
    const root = await createFixtureRoot();
    await writeConfig(root, "unsupported-engine");

    const error = captureUnsupportedEngineError(() =>
      resolveConfiguredWorkflowEngine(root),
    );
    expect(error.code).toBe(UNSUPPORTED_WORKFLOW_ENGINE_ERROR_CODE);
    expect(error.engine).toBe("unsupported-engine");
    expect(error.supportedEngines).toContain("openspec");
    expect(error.message).toContain("unsupported-engine");
    expect(error.message).toContain("openspec");
  });

  it("propagatesStructuredConfigErrorsForInvalidEdits", async () => {
    // A hand-edited config that violates the required field contract fails
    // with the structured `INVALID_CONFIG` error instead of corrupting or
    // silently repairing the configuration.
    const root = await createFixtureRoot();
    const directory = join(root, GOULART_CONFIG_DIRECTORY);
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, GOULART_CONFIG_FILENAME),
      "schema: goulart-sdd\n",
      "utf8",
    );

    const error = captureConfigError(() =>
      resolveConfiguredWorkflowEngine(root),
    );
    expect(error.code).toBe("INVALID_CONFIG");
  });
});

describe("per-invocation engine resolver", () => {
  it("fallsBackToTheDefaultEngineWithoutConfig", async () => {
    // Without an injected engine and without a discovered config, the
    // resolver composes the default engine: uninitialized repositories
    // keep the backend's structured NO_SCOPE behavior.
    const root = await createFixtureRoot();
    const resolver = createWorkflowEngineResolver();

    expect(resolver(root)).toBeInstanceOf(OpenSpecEngine);
  });

  it("selectsTheConfiguredEngineFromDiscoveredConfig", async () => {
    // Without an injected engine, the resolver reads the authoritative
    // config discovered from the starting directory — including from a
    // nested directory below the config root.
    const root = await createFixtureRoot();
    await writeConfig(root, "openspec");
    const nested = join(root, "planning", "area");
    await mkdir(nested, { recursive: true });
    const resolver = createWorkflowEngineResolver();

    expect(resolver(nested)).toBeInstanceOf(OpenSpecEngine);
  });

  it("rejectsTheUnsupportedConfiguredEngine", async () => {
    // Without an injected engine, a hand-edited unsupported engine fails
    // the invocation with the structured stable error before any backend
    // operation runs.
    const root = await createFixtureRoot();
    await writeConfig(root, "unsupported-engine");
    const resolver = createWorkflowEngineResolver();

    captureUnsupportedEngineError(() => resolver(root));
  });

  it("givesTheInjectedEnginePrecedence", async () => {
    // An injected engine (the test substitution seam) takes precedence
    // over every configuration-driven path: even a config selecting an
    // unsupported engine never replaces the injected engine.
    const root = await createFixtureRoot();
    await writeConfig(root, "unsupported-engine");
    const injected = new OpenSpecEngine();
    const resolver = createWorkflowEngineResolver(injected);

    expect(resolver(root)).toBe(injected);
  });
});