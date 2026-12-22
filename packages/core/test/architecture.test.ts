import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  scanArchitectureBoundary,
  scanInstructionPayloads,
  scanInstalledRuntimeInstructions,
  scanProductionSources,
} from "@goulart-sdd/core";

const repositoryRoot = process.cwd();
const violationFixturePath =
  "packages/core/test/fixtures/architecture/direct-backend-invocation.ts";
const violationInstructionFixturePath =
  "packages/core/test/fixtures/architecture/direct-backend-invocation-instruction.md";

const canonicalStages = ["plan", "review", "apply", "verify", "archive"] as const;
const schemaTemplateNames = [
  "code-review.md",
  "design.md",
  "plan-review.md",
  "proposal.md",
  "spec.md",
  "tasks.md",
  "test-plan.md",
  "verify.md",
] as const;

// The complete installed Goulart runtime instruction surface: five commands,
// five skills, the Goulart schema, and its eight templates (installation-tests
// spec "Architecture boundaries are tested"), as repository-relative paths
// under the canonical core asset tree.
function installedInstructionAssetPaths(): string[] {
  const paths: string[] = [];
  for (const stage of canonicalStages) {
    paths.push(`packages/core/assets/methodology/commands/goulart-${stage}.md`);
  }
  for (const stage of canonicalStages) {
    paths.push(
      `packages/core/assets/methodology/skills/goulart-${stage}/SKILL.md`,
    );
  }
  paths.push("packages/core/assets/openspec/schemas/goulart-sdd/schema.yaml");
  for (const templateName of schemaTemplateNames) {
    paths.push(
      `packages/core/assets/openspec/schemas/goulart-sdd/templates/${templateName}`,
    );
  }
  return paths.sort();
}

/**
 * Source and installed-instruction architecture boundary
 * (TP-042/TP-043, installation-tests spec "Architecture boundaries are
 * tested"; workflow-engine spec "Core does not call a backend directly";
 * opencode-adapter spec "Installed skills do not invoke the backend
 * directly"): core, CLI, and adapter production sources must not invoke the
 * workflow backend executable or import the backend package or its internals,
 * and installed Goulart runtime instructions (the five commands, five skills,
 * schema, and templates) must not contain a direct `openspec` CLI invocation.
 * Only `packages/openspec-engine` is sanctioned to contain backend references
 * and process execution.
 *
 * Each test first proves the centralized scanner detects the violating
 * fixtures with their exact file and line, then proves the production sources
 * and the installed runtime assets pass the boundary across every package.
 * The fixtures stay in the repository as permanent detection evidence; they
 * are never imported or executed by production code.
 */
describe("source architecture boundary", () => {
  it("detectsDirectBackendInvocation", async () => {
    // 1. Production-source fixture: the scanner reports the backend import
    //    and the backend process execution with exact file and line.
    const fixtureText = await readFile(
      resolve(repositoryRoot, violationFixturePath),
      "utf8",
    );
    const fixtureLines = fixtureText.split("\n");
    const importViolationLine =
      fixtureLines.findIndex((line) =>
        line.includes('from "@fission-ai/openspec"'),
      ) + 1;
    const executionViolationLine =
      fixtureLines.findIndex((line) => line.includes('spawn("openspec"')) + 1;
    expect(importViolationLine).toBeGreaterThan(0);
    expect(executionViolationLine).toBeGreaterThan(0);

    const fixtureScan = scanArchitectureBoundary([
      { path: violationFixturePath, text: fixtureText },
    ]);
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

    // 2. Installed-instruction fixture: a direct `openspec` CLI invocation
    //    inside an instruction payload is reported with exact file and line,
    //    and it is the only violation that payload carries.
    const instructionFixtureText = await readFile(
      resolve(repositoryRoot, violationInstructionFixturePath),
      "utf8",
    );
    const instructionFixtureLines = instructionFixtureText.split("\n");
    const instructionViolationLine =
      instructionFixtureLines.findIndex((line) =>
        line.includes("openspec validate"),
      ) + 1;
    expect(instructionViolationLine).toBeGreaterThan(0);

    const instructionFixtureScan = scanInstructionPayloads([
      { path: violationInstructionFixturePath, text: instructionFixtureText },
    ]);
    expect(instructionFixtureScan.violations).toHaveLength(1);
    expect(instructionFixtureScan.violations).toContainEqual(
      expect.objectContaining({
        file: violationInstructionFixturePath,
        rule: "backend-cli-invocation",
        line: instructionViolationLine,
      }),
    );
  });

  it("productionSourcesPassArchitectureBoundary", async () => {
    // 1. The violation fixtures stay detected in the boundary scan context:
    //    including a fixture in the scanned set reports its violations with
    //    exact file and line, while the production and installed surfaces
    //    below remain clean.
    const fixtureText = await readFile(
      resolve(repositoryRoot, violationFixturePath),
      "utf8",
    );
    const fixtureLines = fixtureText.split("\n");
    const importViolationLine =
      fixtureLines.findIndex((line) =>
        line.includes('from "@fission-ai/openspec"'),
      ) + 1;
    const executionViolationLine =
      fixtureLines.findIndex((line) => line.includes('spawn("openspec"')) + 1;
    expect(importViolationLine).toBeGreaterThan(0);
    expect(executionViolationLine).toBeGreaterThan(0);

    const fixtureScan = scanArchitectureBoundary([
      { path: violationFixturePath, text: fixtureText },
    ]);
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

    const instructionFixtureText = await readFile(
      resolve(repositoryRoot, violationInstructionFixturePath),
      "utf8",
    );
    const instructionFixtureLines = instructionFixtureText.split("\n");
    const instructionViolationLine =
      instructionFixtureLines.findIndex((line) =>
        line.includes("openspec validate"),
      ) + 1;
    expect(instructionViolationLine).toBeGreaterThan(0);

    const instructionFixtureScan = scanInstructionPayloads([
      { path: violationInstructionFixturePath, text: instructionFixtureText },
    ]);
    expect(instructionFixtureScan.violations).toContainEqual(
      expect.objectContaining({
        file: violationInstructionFixturePath,
        rule: "backend-cli-invocation",
        line: instructionViolationLine,
      }),
    );

    // 2. Production passes across every package boundary: all four package
    //    source trees are scanned, and no production file invokes or imports
    //    the backend; only the engine package holds backend references.
    const productionScan = scanProductionSources(repositoryRoot);
    expect(productionScan.violations).toEqual([]);
    for (const scannedFile of [
      "packages/core/src/index.ts",
      "packages/cli/src/index.ts",
      "packages/opencode-adapter/src/index.ts",
      "packages/openspec-engine/src/index.ts",
      "packages/openspec-engine/src/backend/runner.ts",
      "packages/core/src/methodology/generated-canonical-methodology-assets.ts",
    ]) {
      expect(productionScan.scannedFiles).toContain(scannedFile);
    }
    for (const sourceRoot of [
      "packages/core/src/",
      "packages/cli/src/",
      "packages/opencode-adapter/src/",
      "packages/openspec-engine/src/",
    ]) {
      expect(
        productionScan.scannedFiles.some((file) =>
          file.startsWith(sourceRoot),
        ),
        `production scan misses package source root ${sourceRoot}`,
      ).toBe(true);
    }

    // 3. Installed runtime instructions pass: the complete canonical surface
    //    — five commands, five skills, the Goulart schema, and its eight
    //    templates — is scanned and contains no direct backend invocation.
    const installedScan = scanInstalledRuntimeInstructions(repositoryRoot);
    expect(installedScan.violations).toEqual([]);
    for (const assetPath of installedInstructionAssetPaths()) {
      expect(
        installedScan.scannedFiles,
        `installed instruction surface misses ${assetPath}`,
      ).toContain(assetPath);
    }
  });
});