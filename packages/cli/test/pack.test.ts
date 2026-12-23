import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { delimiter, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createIsolatedWorkRoot,
  ensureCliBuildOutput,
  globalPrefixBinDir,
  globalPrefixPackageDir,
  installTarballIntoIsolatedPrefix,
  installTarballIntoLocalPrefix,
  localPrefixPackageDir,
  packCliTarball,
  packedTarballPath,
  packageManifestPaths,
  readJson,
  removeIsolatedWorkRoot,
  repositoryFreePath,
  repositoryRoot,
  simulateFreshPackageState,
  type PackReport,
} from "./helpers/pack-harness.js";

// TP-111/TP-112 (specs/runtime-packaging/spec.md, "Published tarball contains
// the executable runtime"): the published tarball is the explicit allow-list
// of design.md "Package and release contract" — the bundled CLI, the
// core-owned methodology payloads, the OpenCode adapter asset manifest, and
// the backend schema/templates. The tests assert this frozen contract
// directly instead of deriving it from the packaging implementation.

/** The five canonical Goulart lifecycle stages the tarball assets cover. */
const PACK_ASSET_STAGES = [
  "plan",
  "review",
  "apply",
  "verify",
  "archive",
] as const;

/** The eight canonical Goulart schema templates. */
const SCHEMA_TEMPLATE_NAMES = [
  "code-review.md",
  "design.md",
  "plan-review.md",
  "proposal.md",
  "spec.md",
  "tasks.md",
  "test-plan.md",
  "verify.md",
] as const;

/**
 * Every runtime asset file the packed tarball must contain, package-root
 * relative and sorted: 5 commands + 5 skills + schema + 8 templates
 * (core-owned canonical payloads packaged verbatim) plus the adapter-owned
 * OpenCode asset manifest.
 */
const EXPECTED_PACK_ASSET_FILES = [
  ...PACK_ASSET_STAGES.map((stage) => `assets/methodology/commands/goulart-${stage}.md`),
  ...PACK_ASSET_STAGES.map((stage) => `assets/methodology/skills/goulart-${stage}/SKILL.md`),
  "assets/openspec/schemas/goulart-sdd/schema.yaml",
  ...SCHEMA_TEMPLATE_NAMES.map(
    (template) => `assets/openspec/schemas/goulart-sdd/templates/${template}`,
  ),
  "assets/opencode/adapter-asset-manifest.json",
].sort();

/** The explicit `files` allow-list of the published package manifest. */
const PACK_FILES_ALLOW_LIST = [
  "dist/",
  "assets/methodology/commands/",
  "assets/methodology/skills/",
  "assets/opencode/",
  "assets/openspec/schemas/goulart-sdd/",
] as const;

/**
 * Asserts the `npm pack --json` report is exactly the explicit allow-list:
 * only allow-listed entries (plus the always-included `package.json`), every
 * expected runtime asset present, and no workspace source/test content or
 * unpublished workspace package reference leaked into the tarball
 * (runtime-packaging spec "Internal workspaces are not separate release
 * prerequisites"; design.md "Package and release contract").
 */
function assertTarballRuntimePackaging(report: PackReport): void {
  const paths = report.files.map((file) => file.path);

  const outsideAllowList = paths.filter(
    (path) =>
      path !== "package.json" &&
      !PACK_FILES_ALLOW_LIST.some((entry) => path.startsWith(entry)),
  );
  expect(
    outsideAllowList,
    "tarball must contain only the explicit allow-list entries",
  ).toEqual([]);

  const missingAssets = EXPECTED_PACK_ASSET_FILES.filter(
    (asset) => !paths.includes(asset),
  );
  expect(
    missingAssets,
    "tarball must contain every canonical runtime asset",
  ).toEqual([]);

  const workspaceLeaks = paths.filter(
    (path) =>
      path.includes("node_modules") ||
      path.includes("@goulart-sdd/") ||
      /(^|\/)(src|test)(\/|$)/.test(path),
  );
  expect(
    workspaceLeaks,
    "tarball must not carry workspace source, tests, or unpublished workspace packages",
  ).toEqual([]);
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
  // TP-122 (specs/runtime-packaging/spec.md, "Internal workspaces are not
  // separate release prerequisites"): the packed tarball resolves every
  // internal module from the bundled CLI and declares the backend as a
  // regular npm dependency — no separately published workspace package is
  // required. The tarball itself is inspected through the `npm pack --json`
  // report against the explicit allow-list (task 8.2).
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

    const workRoot = await createIsolatedWorkRoot();
    try {
      const report = packCliTarball(workRoot);

      // The tarball is the explicit allow-list: allow-listed entries only,
      // every canonical runtime asset present, no workspace leakage.
      assertTarballRuntimePackaging(report);

      const tarballPath = packedTarballPath(workRoot, report);
      const prefix = installTarballIntoLocalPrefix(workRoot, tarballPath);

      const installedPackageRoot = localPrefixPackageDir(prefix);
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
      await removeIsolatedWorkRoot(workRoot);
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

  // TP-111 (MECHANICAL, scripts/verify-pack.mjs) and TP-112
  // (specs/runtime-packaging/spec.md, "Published tarball contains the
  // executable runtime" / "Packed binary executes"): the packed CLI runs
  // from an isolated prefix carrying the complete runtime asset allow-list,
  // and the deterministic pack inspection accepts exactly that tarball.
  it("isolatedPackedCliExecutes", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      simulateFreshPackageState();
      const report = packCliTarball(workRoot);

      // TP-111 content contract at the `npm pack --json` boundary: the
      // tarball is the explicit allow-list and carries every canonical
      // runtime asset plus the package metadata.
      assertTarballRuntimePackaging(report);

      const tarballPath = packedTarballPath(workRoot, report);

      // TP-112: the tarball installs into an isolated prefix and its
      // `goulart` binary executes without workspace source files.
      const prefix = installTarballIntoIsolatedPrefix(
        workRoot,
        tarballPath,
      );

      const isolatedEnv = {
        ...process.env,
        PATH: `${globalPrefixBinDir(prefix)}${delimiter}${repositoryFreePath()}`,
      };

      const version = execFileSync("goulart", ["--version"], {
        cwd: workRoot,
        encoding: "utf8",
        stdio: "pipe",
        env: isolatedEnv,
      });
      expect(version.trim()).toBe(report.version);

      const initHelp = execFileSync("goulart", ["init", "--help"], {
        cwd: workRoot,
        encoding: "utf8",
        stdio: "pipe",
        env: isolatedEnv,
      });
      expect(initHelp).toContain("Usage: goulart init");
      expect(initHelp).toContain("--agent <id>");

      // Execution comes from packaged files only: the installed package
      // carries the bundled entry point and the complete runtime asset
      // allow-list, and no workspace source or test files.
      const installedPackageDir = globalPrefixPackageDir(prefix);
      expect(existsSync(join(installedPackageDir, "dist", "cli.js"))).toBe(
        true,
      );
      expect(existsSync(join(installedPackageDir, "src"))).toBe(false);
      expect(existsSync(join(installedPackageDir, "test"))).toBe(false);
      for (const asset of EXPECTED_PACK_ASSET_FILES) {
        expect(
          existsSync(join(installedPackageDir, asset)),
          `installed package must contain runtime asset ${asset}`,
        ).toBe(true);
      }

      // Integrate the deterministic pack inspection (TP-111) into the
      // automated suite: it must accept exactly this tarball.
      const verifyOutput = execFileSync(
        process.execPath,
        [
          resolve(repositoryRoot, "scripts", "verify-pack.mjs"),
          "--tarball",
          tarballPath,
        ],
        {
          cwd: workRoot,
          encoding: "utf8",
          stdio: "pipe",
        },
      );
      expect(verifyOutput).toContain("tarball verified");
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Fresh-state pack, global install of the tarball (runtime dependency
    // tree), binary execution, and pack verification form one integration
    // boundary.
  }, 180_000);

  // TP-053/TP-054 (specs/installation-tests/spec.md, "Packed CLI resolves the
  // backend dependency"; specs/openspec-engine/spec.md, "OpenSpec dependency is
  // pinned and installed by npm"): an isolated packed installation without a
  // global OpenSpec executable resolves the declared
  // `@fission-ai/openspec@1.13.0` dependency from the runtime module graph and
  // executes it. The backend is installed by npm as a regular dependency —
  // never vendored into the tarball — and the engine reports the resolved
  // backend identity (design.md "OpenSpec backend dependency and version").
  it("packedCliResolvesInstalledBackendDependency", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      simulateFreshPackageState();
      const report = packCliTarball(workRoot);

      // The backend is a declared npm dependency, not tarball content.
      expect(
        report.files.filter((file) => file.path.includes("@fission-ai")),
        "the tarball must not vendor the backend dependency",
      ).toEqual([]);

      const prefix = installTarballIntoIsolatedPrefix(
        workRoot,
        packedTarballPath(workRoot, report),
      );

      // Isolated execution: the prefix bin dir (goulart only) plus a
      // repository-free PATH. No global OpenSpec executable is reachable, so
      // any successful backend execution must come from the module-graph
      // resolution of the declared dependency.
      const isolatedPath = `${globalPrefixBinDir(prefix)}${delimiter}${repositoryFreePath()}`;
      const isolatedEnv = { ...process.env, PATH: isolatedPath };
      expect(
        existsSync(join(globalPrefixBinDir(prefix), "openspec")),
        "the isolated prefix must not expose an openspec executable",
      ).toBe(false);
      expect(
        isolatedPath
          .split(delimiter)
          .some((dir) => existsSync(join(dir, "openspec"))),
        "no global openspec executable may be reachable on the isolated PATH",
      ).toBe(false);

      // The installed tree carries the pinned backend as a regular npm
      // dependency of the installed package (runtime module graph).
      const installedPackageDir = globalPrefixPackageDir(prefix);
      const backendManifestPath = [
        join(
          installedPackageDir,
          "node_modules",
          "@fission-ai",
          "openspec",
          "package.json",
        ),
        join(
          prefix,
          "lib",
          "node_modules",
          "@fission-ai",
          "openspec",
          "package.json",
        ),
      ].find((candidate) => existsSync(candidate));
      expect(
        backendManifestPath,
        "the isolated install must carry the backend dependency tree",
      ).toBeDefined();
      const backendManifest =
        backendManifestPath === undefined
          ? undefined
          : await readJson(backendManifestPath);
      expect(backendManifest).toMatchObject({
        name: "@fission-ai/openspec",
        version: "1.13.0",
      });

      // Backend-dependent operation: initialize a fresh git repository — the
      // backend preparation executes the resolved dependency's schema
      // validation — then the workflow context envelope reports the resolved
      // backend identity from the installed dependency.
      const repo = join(workRoot, "repo");
      mkdirSync(repo, { recursive: true });
      execFileSync("git", ["init", "-q", "."], {
        cwd: repo,
        encoding: "utf8",
        stdio: "pipe",
        env: isolatedEnv,
      });

      const initOutput = execFileSync(
        "goulart",
        ["init", "--agent", "opencode", "--dir", repo],
        {
          cwd: workRoot,
          encoding: "utf8",
          stdio: "pipe",
          env: isolatedEnv,
        },
      );
      expect(initOutput).toContain("Initialized Goulart SDD");

      const contextOutput = execFileSync(
        "goulart",
        ["workflow", "context", "--dir", repo],
        {
          cwd: workRoot,
          encoding: "utf8",
          stdio: "pipe",
          env: isolatedEnv,
        },
      );
      const context = JSON.parse(contextOutput) as {
        contractVersion: number;
        operation: string;
        ok: boolean;
        data: {
          rootPath: string;
          backend: { name: string; version: string };
        };
      };
      expect(context.ok).toBe(true);
      expect(context.operation).toBe("context");
      // The engine reports the resolved, version-verified backend identity:
      // proof the declared dependency was resolved and executed without any
      // global executable.
      expect(context.data.backend).toEqual({
        name: "openspec",
        version: "1.13.0",
      });
      expect(resolve(context.data.rootPath)).toBe(resolve(repo));
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Fresh-state pack, isolated global install of the tarball (runtime
    // dependency tree), and backend-dependent execution form one integration
    // boundary.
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
