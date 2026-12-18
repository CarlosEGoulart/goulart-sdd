import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createIsolatedWorkRoot,
  ensureCliBuildOutput,
  globalPrefixBinDir,
  globalPrefixPackageDir,
  installTarballIntoIsolatedPrefix,
  packCliTarball,
  packedTarballPath,
  packageManifestPaths,
  readJson,
  removeIsolatedWorkRoot,
  repositoryFreePath,
  repositoryRoot,
  simulateFreshPackageState,
} from "./helpers/pack-harness.js";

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

describe("CLI packed tarball execution", () => {
  // TP-003/TP-004 (specs/cli-contract/spec.md, "CLI package is installable
  // via npm"): the packed `goulart-sdd` tarball must install and execute as a
  // self-contained package. Each test starts from a simulated fresh package
  // state (no pre-existing build output, as in a fresh clone or CI) so the
  // package's own pack path must produce the executable runtime, and runs
  // every execution outside the workspace with a repository-free PATH.

  it("packedGlobalInstallExposesCommand", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      simulateFreshPackageState();
      const report = packCliTarball(workRoot);
      const prefix = installTarballIntoIsolatedPrefix(
        workRoot,
        packedTarballPath(workRoot, report),
      );

      // The global installation exposes the `goulart` command on PATH.
      expect(
        existsSync(join(globalPrefixBinDir(prefix), "goulart")),
        "global install must expose the goulart command",
      ).toBe(true);

      const version = execFileSync("goulart", ["--version"], {
        cwd: workRoot,
        encoding: "utf8",
        stdio: "pipe",
        env: {
          ...process.env,
          PATH: `${globalPrefixBinDir(prefix)}${delimiter}${repositoryFreePath()}`,
        },
      });
      expect(version.trim()).toBe(report.version);

      // Execution comes from packaged files only: the installed package
      // carries the bundled entry point and no workspace source files.
      const installedPackageDir = globalPrefixPackageDir(prefix);
      expect(existsSync(join(installedPackageDir, "dist", "cli.js"))).toBe(
        true,
      );
      expect(existsSync(join(installedPackageDir, "src"))).toBe(false);
      expect(existsSync(join(installedPackageDir, "test"))).toBe(false);
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Fresh-state pack, global install of the tarball (runtime dependency
    // tree), and binary execution form one integration boundary.
  }, 180_000);

  it("packedNpxExecutesInit", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      simulateFreshPackageState();
      const report = packCliTarball(workRoot);

      // npx-style execution: the tarball alone provides the command, with no
      // global Goulart installation and no workspace binaries on PATH. The
      // `./`-prefixed relative spec is how npm parses local tarball files;
      // absolute paths are treated as shell commands instead.
      const output = execFileSync(
        "npx",
        ["--yes", `./${report.filename}`, "init", "--help"],
        {
          cwd: workRoot,
          encoding: "utf8",
          stdio: "pipe",
          env: { ...process.env, PATH: repositoryFreePath() },
        },
      );
      expect(output).toContain("Usage: goulart init");
      expect(output).toContain("--agent <id>");
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // npx resolution of the tarball downloads the runtime dependency tree on
    // a cold cache; keep the boundary above the default unit-test timeout.
  }, 180_000);
});
