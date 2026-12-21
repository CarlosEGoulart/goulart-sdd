import { execFileSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CANONICAL_ASSET_VERSION_TOKEN,
  getCanonicalMethodologyAssets,
  substituteCanonicalAssetVersion,
} from "@goulart-sdd/core";
import {
  CANONICAL_ASSET_VERSION_TOKEN as BUILD_TIME_VERSION_TOKEN,
  renderCanonicalAssetBytes,
  substituteCanonicalAssetVersion as buildTimeSubstituteCanonicalAssetVersion,
} from "../../../scripts/canonical-asset-rendering.mjs";
import {
  PACK_PACKAGE_NAME as PACK_TOOLING_PACKAGE_NAME,
  PACK_PACKAGE_VERSION as PACK_TOOLING_PACKAGE_VERSION,
} from "../../../scripts/pack-asset-manifest.mjs";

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

    // Task 6.2: the canonical skill payloads embed the version token exactly
    // in the pinned bridge locator. Rendering through the single centralized
    // rule resolves the token to the installed adapter version, removes every
    // token occurrence, and is deterministic; token-free payloads render
    // byte-identically, keeping the canonical bytes stable.
    const manifest = getCanonicalMethodologyAssets();
    const decoder = new TextDecoder();
    const skillPaths = canonicalStages.map(
      (stage) => `methodology/skills/goulart-${stage}/SKILL.md`,
    );
    for (const [logicalPath, payload] of Object.entries(manifest)) {
      const content = decoder.decode(payload);
      const first = substituteCanonicalAssetVersion(content, "0.2.0");
      const second = substituteCanonicalAssetVersion(first, "0.2.0");
      expect(
        second,
        `version rendering is not deterministic for ${logicalPath}`,
      ).toBe(first);
      if (content.includes(CANONICAL_ASSET_VERSION_TOKEN)) {
        // The version placeholder lives only in the skill payloads' pinned
        // bridge locator; rendering pins it to the adapter version.
        expect(
          skillPaths.includes(logicalPath),
          `version token outside skill payloads: ${logicalPath}`,
        ).toBe(true);
        expect(first).not.toContain(CANONICAL_ASSET_VERSION_TOKEN);
        expect(first).toContain("goulart-sdd@0.2.0");
      } else {
        expect(
          Buffer.from(first, "utf8").equals(Buffer.from(payload)),
          `version rendering changed token-free payload ${logicalPath}`,
        ).toBe(true);
      }
    }

    // Every canonical skill embeds the pinned, non-interactive bridge
    // locator with the centralized version token.
    for (const skillPath of skillPaths) {
      const payload = manifest[skillPath];
      if (!payload) {
        throw new Error(`missing canonical skill payload ${skillPath}`);
      }
      expect(
        decoder.decode(payload),
        `canonical skill ${skillPath} lacks the pinned bridge locator`,
      ).toContain(
        `npx --yes goulart-sdd@${CANONICAL_ASSET_VERSION_TOKEN} workflow`,
      );
    }
  });

  it("buildTimeRenderingHelperStaysInSyncWithCoreSubstitution", async () => {
    // Synchronization evidence for the pack tooling mirror: the build-time
    // rendering helper (`scripts/canonical-asset-rendering.mjs`, used by
    // `scripts/prepare-pack-assets.mjs` and `scripts/verify-pack.mjs`) must
    // stay byte-equivalent to the single centralized core substitution rule.
    // The mirror exists because the pack scripts run outside the TypeScript
    // package graph; this test fails whenever the two rules diverge, so the
    // packaged payload can never carry a different rendering than the
    // installed payload (task 8.5 pinning correction; design.md "Package and
    // release contract" build-time embedding).
    expect(
      BUILD_TIME_VERSION_TOKEN,
      "build-time token mirror diverged from the core version token",
    ).toBe(CANONICAL_ASSET_VERSION_TOKEN);

    // The substitution rule agrees on synthetic content, including the
    // empty-version rejection.
    const synthetic = `invoke goulart-sdd@${CANONICAL_ASSET_VERSION_TOKEN} for backend operations`;
    expect(
      buildTimeSubstituteCanonicalAssetVersion(synthetic, "0.2.0"),
      "build-time substitution diverged from the core rule",
    ).toBe(substituteCanonicalAssetVersion(synthetic, "0.2.0"));
    expect(() =>
      buildTimeSubstituteCanonicalAssetVersion(synthetic, ""),
    ).toThrow();

    // The byte-level rendering agrees with the core rule on every canonical
    // payload: UTF-8 decode → core substitution → UTF-8 encode.
    const manifest = getCanonicalMethodologyAssets();
    const decoder = new TextDecoder();
    for (const [logicalPath, payload] of Object.entries(manifest)) {
      const expected = new TextEncoder().encode(
        substituteCanonicalAssetVersion(
          decoder.decode(payload),
          "0.2.0",
        ),
      );
      expect(
        Buffer.from(renderCanonicalAssetBytes(payload, "0.2.0")).equals(
          expected,
        ),
        `build-time rendering diverged from the core rule for ${logicalPath}`,
      ).toBe(true);
    }

    // The pack tooling version source stays the published package manifest:
    // the version the build-time rendering uses is read from
    // `packages/cli/package.json` (task 8.5: the single version source), so
    // the packaged payload is always pinned to the exact published version.
    const publishedPackage = JSON.parse(
      await readFile(
        resolve(repositoryRoot, "packages/cli/package.json"),
        "utf8",
      ),
    ) as { name: string; version: string };
    expect(PACK_TOOLING_PACKAGE_NAME).toBe(publishedPackage.name);
    expect(PACK_TOOLING_PACKAGE_NAME).toBe("goulart-sdd");
    expect(PACK_TOOLING_PACKAGE_VERSION).toBe(publishedPackage.version);
    expect(publishedPackage.version.length).toBeGreaterThan(0);
  });
});