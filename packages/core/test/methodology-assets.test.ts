import { execFileSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CANONICAL_ASSET_VERSION_TOKEN,
  getCanonicalMethodologyAssets,
  substituteCanonicalAssetVersion,
} from "@goulart-sdd/core";

const repositoryRoot = process.cwd();
const assetsRoot = resolve(repositoryRoot, "packages/core/assets");
const generatorScript = resolve(
  repositoryRoot,
  "packages/core/scripts/generate-methodology-assets.mjs",
);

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

// The deterministic copy rule: the canonical asset tree contains exactly the
// whitelisted payloads plus its ownership README, and the exported API bytes
// are verbatim copies of those files.
function canonicalLogicalPaths(): string[] {
  const paths: string[] = [];
  for (const stage of canonicalStages) {
    paths.push(`methodology/commands/goulart-${stage}.md`);
  }
  for (const stage of canonicalStages) {
    paths.push(`methodology/skills/goulart-${stage}/SKILL.md`);
  }
  paths.push("openspec/schemas/goulart-sdd/schema.yaml");
  for (const templateName of schemaTemplateNames) {
    paths.push(`openspec/schemas/goulart-sdd/templates/${templateName}`);
  }
  return paths.sort();
}

async function walkRelativeFiles(root: string): Promise<string[]> {
  const files: string[] = [];

  async function walk(directory: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const entryPath = join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(entryPath);
      } else if (entry.isFile()) {
        files.push(entryPath.slice(root.length + 1).split("\\").join("/"));
      }
    }
  }

  await walk(root);
  return files.sort();
}

describe("canonical methodology assets", () => {
  it("canonicalAssetTreeMatchesExportedPayloads", async () => {
    const manifest = getCanonicalMethodologyAssets();
    const expected = canonicalLogicalPaths();

    expect(Object.keys(manifest).sort()).toEqual(expected);

    const treeFiles = await walkRelativeFiles(assetsRoot);
    expect(treeFiles).toEqual(["README.md", ...expected]);

    for (const logicalPath of expected) {
      const payload = manifest[logicalPath];
      if (!payload) {
        throw new Error(`missing exported payload ${logicalPath}`);
      }
      const treeBytes = await readFile(join(assetsRoot, logicalPath));
      expect(
        Buffer.from(payload).equals(treeBytes),
        `exported payload ${logicalPath} differs from the canonical asset tree`,
      ).toBe(true);
    }
  });

  it("generatedAssetModuleIsInSyncWithCanonicalTree", () => {
    // Deterministic regeneration drift gate: the committed generated module
    // must equal the module produced from the canonical asset tree.
    const output = execFileSync(
      process.execPath,
      [generatorScript, "--check"],
      { cwd: repositoryRoot, encoding: "utf8" },
    );
    expect(output).toContain("in sync");
  });

  it("centralizesAdapterVersionSubstitutionAndKeepsPayloadsByteStable", () => {
    // The single centralized substitution rule injects the adapter version.
    const synthetic = `invoke goulart-sdd@${CANONICAL_ASSET_VERSION_TOKEN} for backend operations`;
    expect(substituteCanonicalAssetVersion(synthetic, "0.2.0")).toBe(
      "invoke goulart-sdd@0.2.0 for backend operations",
    );
    expect(() => substituteCanonicalAssetVersion(synthetic, "")).toThrow();

    // Canonical payloads currently embed no version token, so version
    // rendering is byte-stable identity over the canonical payloads.
    const manifest = getCanonicalMethodologyAssets();
    const decoder = new TextDecoder();
    for (const [logicalPath, payload] of Object.entries(manifest)) {
      const rendered = substituteCanonicalAssetVersion(
        decoder.decode(payload),
        "0.2.0",
      );
      expect(
        Buffer.from(rendered, "utf8").equals(Buffer.from(payload)),
        `version rendering changed canonical payload ${logicalPath}`,
      ).toBe(true);
    }
  });
});