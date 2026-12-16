import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repositoryRoot = process.cwd();

const packageManifestPaths = {
  root: resolve(repositoryRoot, "package.json"),
  cli: resolve(repositoryRoot, "packages/cli/package.json"),
  core: resolve(repositoryRoot, "packages/core/package.json"),
  opencodeAdapter: resolve(
    repositoryRoot,
    "packages/opencode-adapter/package.json",
  ),
  openspecEngine: resolve(
    repositoryRoot,
    "packages/openspec-engine/package.json",
  ),
} as const;

async function readJson(path: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
}

describe("CLI package metadata", () => {
  it("packageMetadataIsDeterministic", async () => {
    const [root, cli, core, opencodeAdapter, openspecEngine] = await Promise.all([
      readJson(packageManifestPaths.root),
      readJson(packageManifestPaths.cli),
      readJson(packageManifestPaths.core),
      readJson(packageManifestPaths.opencodeAdapter),
      readJson(packageManifestPaths.openspecEngine),
    ]);

    expect(root).toMatchObject({
      version: "0.2.0",
      private: true,
      workspaces: ["packages/*"],
      engines: { node: ">=20.19.0" },
    });

    const workspaceVersion = root.version;
    const workspaceNodeEngine = (root.engines as { node: string }).node;

    expect(cli).toMatchObject({
      name: "goulart-sdd",
      version: workspaceVersion,
      private: false,
      bin: { goulart: "dist/cli.js" },
      engines: { node: workspaceNodeEngine },
      dependencies: {
        "@fission-ai/openspec": "1.13.0",
        commander: "14.0.3",
      },
      files: [
        "dist/",
        "assets/methodology/commands/",
        "assets/methodology/skills/",
        "assets/opencode/",
        "assets/openspec/schemas/goulart-sdd/",
      ],
    });

    const internalPackages = [
      [core, "@goulart-sdd/core"],
      [opencodeAdapter, "@goulart-sdd/opencode-adapter"],
      [openspecEngine, "@goulart-sdd/openspec-engine"],
    ] as const;

    for (const [internalPackage, expectedName] of internalPackages) {
      expect(internalPackage).toMatchObject({
        name: expectedName,
        version: workspaceVersion,
        private: true,
        engines: { node: workspaceNodeEngine },
      });
    }
  });
});
