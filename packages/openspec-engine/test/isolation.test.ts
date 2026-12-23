import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  WORKFLOW_ENGINE_METHODS,
  scanArchitectureBoundary,
  scanProductionSources,
} from "@goulart-sdd/core";
import {
  BACKEND_CONFIG_MANAGED_PATH,
  BACKEND_TRANSPORT_ERROR_CODE,
  OpenSpecEngine,
  REQUIRED_BACKEND_DIRECTORIES,
  resolveWorkflowEngine,
  runBackend,
  runBackendJson,
} from "@goulart-sdd/openspec-engine";

const repositoryRoot = process.cwd();
const violationFixturePath =
  "packages/openspec-engine/test/fixtures/isolation/backend-isolation-violation.ts";
const canonicalPayloadModulePath =
  "packages/core/src/methodology/generated-canonical-methodology-assets.ts";

/**
 * OpenSpec-specific path and process isolation (Task 5.8; TP-087 primary,
 * TP-088 related; openspec-engine spec "OpenSpec-specific paths are
 * isolated"): OpenSpec workflow path tokens and backend process execution
 * live only inside `packages/openspec-engine`, behind the package's single
 * public composition surface, while core, CLI, and adapter production code
 * sees only the backend-neutral `WorkflowEngine` contract.
 *
 * The tests reuse the centralized Task 3.5 architecture scanner, extended
 * with the `backend-path` and `backend-process` rules on top of the existing
 * `backend-import`/`backend-execution` rules without weakening them. Each
 * test first proves the scanner detects the violating fixture with its exact
 * file and line, then proves the production sources pass, then proves the
 * engine package is the sanctioned holder of the backend path/process
 * knowledge reachable through its public entry point. The fixture stays in
 * the repository as permanent detection evidence; it is never imported by
 * production code.
 */
describe("OpenSpec path and process isolation", () => {
  it("keepsBackendPathsInsideEngine", async () => {
    const fixtureText = await readFile(
      resolve(repositoryRoot, violationFixturePath),
      "utf8",
    );
    const fixtureLines = fixtureText.split("\n");

    // 1. Detection: the fixture references a backend workflow path directly
    //    instead of going through the engine interface.
    const pathViolationLine =
      fixtureLines.findIndex((line) =>
        line.includes("openspec/config.yaml"),
      ) + 1;
    expect(pathViolationLine).toBeGreaterThan(0);

    const fixtureScan = scanArchitectureBoundary([
      { path: violationFixturePath, text: fixtureText },
    ]);
    expect(fixtureScan.violations).toContainEqual(
      expect.objectContaining({
        file: violationFixturePath,
        rule: "backend-path",
        line: pathViolationLine,
      }),
    );

    // 2. The frozen canonical payload module is exempt at its exact path
    //    (generated install-payload data, not executable path logic), and
    //    the exact-path exemption cannot hide violations at any other path.
    const payloadModuleText = await readFile(
      resolve(repositoryRoot, canonicalPayloadModulePath),
      "utf8",
    );
    const payloadModuleScan = scanArchitectureBoundary([
      { path: canonicalPayloadModulePath, text: payloadModuleText },
    ]);
    expect(
      payloadModuleScan.violations.filter((violation) => violation.rule === "backend-path"),
    ).toEqual([]);
    const relocatedPayloadScan = scanArchitectureBoundary([
      {
        path: "packages/core/src/methodology/relocated-payload-copy.ts",
        text: payloadModuleText,
      },
    ]);
    expect(
      relocatedPayloadScan.violations.some(
        (violation) => violation.rule === "backend-path",
      ),
    ).toBe(true);

    // 3. Production passes: no OpenSpec workflow path token leaks into core,
    //    CLI, or adapter code outside the engine package.
    const productionScan = scanProductionSources(repositoryRoot);
    expect(productionScan.violations).toEqual([]);
    for (const scannedFile of [
      "packages/core/src/index.ts",
      "packages/cli/src/index.ts",
      "packages/opencode-adapter/src/index.ts",
      "packages/openspec-engine/src/backend/preparation.ts",
    ]) {
      expect(productionScan.scannedFiles).toContain(scannedFile);
    }

    // 4. Sanctioned holder: the backend workflow path knowledge lives in the
    //    engine package and is reachable through its single public entry.
    expect(BACKEND_CONFIG_MANAGED_PATH).toBe("openspec/config.yaml");
    expect([...REQUIRED_BACKEND_DIRECTORIES]).toEqual([
      "openspec/specs",
      "openspec/changes/archive",
    ]);

    // 5. Consumers compose through the backend-neutral engine contract only.
    const engine = resolveWorkflowEngine({ workflowEngine: "openspec" });
    expect(engine).toBeInstanceOf(OpenSpecEngine);
    for (const method of WORKFLOW_ENGINE_METHODS) {
      const member = (engine as unknown as Record<string, unknown>)[method];
      expect(typeof member).toBe("function");
    }
  });

  it("keepsBackendProcessInsideEngine", async () => {
    const fixtureText = await readFile(
      resolve(repositoryRoot, violationFixturePath),
      "utf8",
    );
    const fixtureLines = fixtureText.split("\n");

    // 1. Detection: the fixture imports the child-process surface and
    //    executes the backend executable outside the engine package.
    const processViolationLine =
      fixtureLines.findIndex((line) =>
        line.includes('from "node:child_process"'),
      ) + 1;
    const executionViolationLine =
      fixtureLines.findIndex((line) => line.includes('spawn("openspec"')) + 1;
    expect(processViolationLine).toBeGreaterThan(0);
    expect(executionViolationLine).toBeGreaterThan(0);

    const fixtureScan = scanArchitectureBoundary([
      { path: violationFixturePath, text: fixtureText },
    ]);
    expect(fixtureScan.violations).toContainEqual(
      expect.objectContaining({
        file: violationFixturePath,
        rule: "backend-process",
        line: processViolationLine,
      }),
    );
    expect(fixtureScan.violations).toContainEqual(
      expect.objectContaining({
        file: violationFixturePath,
        rule: "backend-execution",
        line: executionViolationLine,
      }),
    );

    // 2. Production passes: no child-process execution surface exists in
    //    core, CLI, or adapter code; only the engine package executes the
    //    backend process.
    const productionScan = scanProductionSources(repositoryRoot);
    expect(productionScan.violations).toEqual([]);
    expect(productionScan.scannedFiles).toContain(
      "packages/openspec-engine/src/backend/runner.ts",
    );

    // 3. Sanctioned holder: the backend process execution surface lives in
    //    the engine package behind its single public entry point.
    expect(typeof runBackend).toBe("function");
    expect(typeof runBackendJson).toBe("function");
    expect(BACKEND_TRANSPORT_ERROR_CODE).toBe("BACKEND_TRANSPORT_ERROR");
  });
});
