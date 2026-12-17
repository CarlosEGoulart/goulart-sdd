import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  scanArchitectureBoundary,
  scanProductionSources,
} from "@goulart-sdd/core";

const repositoryRoot = process.cwd();
const violationFixturePath =
  "packages/core/test/fixtures/architecture/direct-backend-invocation.ts";

/**
 * Source architecture boundary (TP-154, workflow-engine spec "Core does not
 * call a backend directly"): core, CLI, and adapter production sources must
 * not invoke the workflow backend executable or import the backend package or
 * its internals. Only `packages/openspec-engine` is sanctioned to contain
 * backend references and process execution.
 *
 * The test first proves the scanner detects the violating fixture with its
 * exact file and line, then proves the current production sources pass the
 * boundary. The fixture stays in the repository as permanent detection
 * evidence; it is never imported by production code.
 */
describe("source architecture boundary", () => {
  it("productionSourcesPassArchitectureBoundary", async () => {
    const fixtureText = await readFile(
      resolve(repositoryRoot, violationFixturePath),
      "utf8",
    );
    const fixtureLines = fixtureText.split("\n");
    const fixtureScan = scanArchitectureBoundary([
      { path: violationFixturePath, text: fixtureText },
    ]);

    const importViolationLine =
      fixtureLines.findIndex((line) =>
        line.includes('from "@fission-ai/openspec"'),
      ) + 1;
    const executionViolationLine =
      fixtureLines.findIndex((line) => line.includes('spawn("openspec"')) + 1;
    expect(importViolationLine).toBeGreaterThan(0);
    expect(executionViolationLine).toBeGreaterThan(0);

    expect(fixtureScan.violations).toContainEqual(
      expect.objectContaining({
        file: violationFixturePath,
        rule: "backend-import",
        line: importViolationLine,
      }),
    );
    expect(fixtureScan.violations).toContainEqual(
      expect.objectContaining({
        file: violationFixturePath,
        rule: "backend-execution",
        line: executionViolationLine,
      }),
    );

    const productionScan = scanProductionSources(repositoryRoot);
    expect(productionScan.violations).toEqual([]);
    expect(productionScan.scannedFiles).toContain("packages/cli/src/index.ts");
    expect(productionScan.scannedFiles).toContain("packages/core/src/index.ts");
    expect(productionScan.scannedFiles).toContain(
      "packages/opencode-adapter/src/index.ts",
    );
    expect(productionScan.scannedFiles.length).toBeGreaterThan(0);
  });
});
