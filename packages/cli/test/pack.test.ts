import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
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

describe("CLI package isolation", () => {
  it("isolatedInstallResolvesNoWorkspacePackages", async () => {
    const cliManifest = await readJson(packageManifestPaths.cli);
    const dependencies = (cliManifest.dependencies ?? {}) as Record<string, string>;
    const devDependencies = (cliManifest.devDependencies ?? {}) as Record<string, string>;
    const allDependencyNames = [
      ...Object.keys(dependencies),
      ...Object.keys(devDependencies),
    ];

    expect(
      allDependencyNames.filter((name) => name.startsWith("@goulart-sdd/")),
    ).toEqual([]);
    expect(dependencies["@fission-ai/openspec"]).toBe("1.13.0");
    expect(dependencies.commander).toBe("14.0.3");

    const cliSource = await readFile(
      resolve(repositoryRoot, "packages/cli/src/index.ts"),
      "utf8",
    );
    const internalImports = [...cliSource.matchAll(
      /from\s+["'](@goulart-sdd\/[^"']+)["']/g,
    )].map((match) => match[1]);

    expect(new Set(internalImports)).toEqual(
      new Set([
        "@goulart-sdd/core",
        "@goulart-sdd/opencode-adapter",
        "@goulart-sdd/openspec-engine",
      ]),
    );

    const workRoot = await mkdtemp(join(tmpdir(), "goulart-pack-"));
    try {
      const packOutput = execFileSync(
        "npm",
        [
          "pack",
          "--workspace",
          "goulart-sdd",
          "--pack-destination",
          workRoot,
          "--json",
        ],
        {
          cwd: repositoryRoot,
          encoding: "utf8",
          stdio: "pipe",
        },
      );
      const packReports = JSON.parse(
        packOutput,
      ) as Array<{ filename: string }>;
      expect(packReports).toHaveLength(1);

      const prefix = resolve(workRoot, "prefix");
      execFileSync(
        "npm",
        [
          "install",
          "--prefix",
          prefix,
          join(workRoot, packReports[0]?.filename ?? ""),
          "--omit=dev",
          "--no-audit",
          "--no-fund",
          "--ignore-scripts",
        ],
        {
          cwd: repositoryRoot,
          encoding: "utf8",
          stdio: "pipe",
        },
      );

      const installedPackageRoot = resolve(
        prefix,
        "node_modules/goulart-sdd",
      );
      const installedManifest = await readJson(
        resolve(installedPackageRoot, "package.json"),
      );
      expect(installedManifest.dependencies).toMatchObject({
        "@fission-ai/openspec": "1.13.0",
        commander: "14.0.3",
      });
      expect(
        [
          ...Object.keys((installedManifest.dependencies ?? {}) as object),
          ...Object.keys((installedManifest.devDependencies ?? {}) as object),
        ].filter((name) => name.startsWith("@goulart-sdd/")),
      ).toEqual([]);

      const bundle = await readFile(
        resolve(installedPackageRoot, "dist/cli.js"),
        "utf8",
      );
      expect(bundle).not.toMatch(/from\s+["']@goulart-sdd\//);
      expect(bundle).not.toMatch(/require\(["']@goulart-sdd\//);

      const installedEntry = resolve(installedPackageRoot, "dist/cli.js");
      const resolution = execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import(${JSON.stringify(
            pathToFileURL(installedEntry).href,
          )}).then(() => process.stdout.write("resolved"))`,
        ],
        {
          cwd: prefix,
          encoding: "utf8",
          stdio: "pipe",
        },
      );
      expect(resolution).toBe("resolved");
    } finally {
      await rm(workRoot, { recursive: true, force: true });
    }
  // Packing and installing the published tarball resolves runtime dependencies
  // from npm; keep this integration boundary above the default unit-test
  // timeout without changing its assertions.
  }, 60_000);
});
