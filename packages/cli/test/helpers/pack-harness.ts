import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const helperDirectory = dirname(fileURLToPath(import.meta.url));

/**
 * Repository root derived from this harness's own location
 * (packages/cli/test/helpers), so pack tests never depend on the process
 * working directory.
 */
export const repositoryRoot = resolve(helperDirectory, "..", "..", "..", "..");

/** Root of the published CLI package (`packages/cli`). */
export const cliPackageRoot = resolve(repositoryRoot, "packages", "cli");

/** tsup output directory of the CLI package (gitignored build artifact). */
export const cliBuildOutputDir = resolve(cliPackageRoot, "dist");

/** Absolute paths of the workspace package manifests. */
export const packageManifestPaths = {
  root: resolve(repositoryRoot, "package.json"),
  cli: resolve(cliPackageRoot, "package.json"),
  core: resolve(repositoryRoot, "packages", "core", "package.json"),
  opencodeAdapter: resolve(
    repositoryRoot,
    "packages",
    "opencode-adapter",
    "package.json",
  ),
  openspecEngine: resolve(
    repositoryRoot,
    "packages",
    "openspec-engine",
    "package.json",
  ),
} as const;

export async function readJson(path: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
}

/** A file entry of the `npm pack --json` report. */
export interface PackFileReport {
  path: string;
  size: number;
}

/** The package report produced by `npm pack --json`. */
export interface PackReport {
  name: string;
  version: string;
  filename: string;
  files: PackFileReport[];
}

/** Creates a fresh isolated working directory outside the workspace. */
export function createIsolatedWorkRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), "goulart-pack-"));
}

/** Removes an isolated working directory. */
export async function removeIsolatedWorkRoot(workRoot: string): Promise<void> {
  await rm(workRoot, { recursive: true, force: true });
}

/**
 * Simulates a fresh package state (fresh clone or CI): removes the CLI
 * package's gitignored build output, so the package's own pack path must
 * produce the executable runtime instead of a stale previous local build.
 */
export function simulateFreshPackageState(): void {
  rmSync(cliBuildOutputDir, { recursive: true, force: true });
}

/**
 * Restores the CLI package build output when a test run failed after
 * removing it, so the workspace is never left without a usable bundle.
 */
export function ensureCliBuildOutput(): void {
  if (!existsSync(join(cliBuildOutputDir, "cli.js"))) {
    execFileSync("npm", ["run", "build"], {
      cwd: repositoryRoot,
      stdio: "pipe",
    });
  }
}

/**
 * Packs the published CLI workspace into `workRoot` through the canonical
 * `npm pack --workspace` path and parses its JSON report.
 */
export function packCliTarball(workRoot: string): PackReport {
  const output = execFileSync(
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
  const reports = JSON.parse(output) as PackReport[];
  const report = reports[0];
  if (report === undefined) {
    throw new Error("npm pack --workspace goulart-sdd produced no report");
  }
  return report;
}

/** Path of the tarball produced by `packCliTarball`. */
export function packedTarballPath(
  workRoot: string,
  report: PackReport,
): string {
  return join(workRoot, report.filename);
}

/**
 * Installs the packed tarball as a global package into an isolated npm
 * prefix and returns the prefix path.
 */
export function installTarballIntoIsolatedPrefix(
  workRoot: string,
  tarballPath: string,
): string {
  const prefix = join(workRoot, "prefix");
  execFileSync(
    "npm",
    [
      "install",
      "-g",
      "--prefix",
      prefix,
      tarballPath,
      "--no-audit",
      "--no-fund",
      "--ignore-scripts",
    ],
    {
      cwd: workRoot,
      encoding: "utf8",
      stdio: "pipe",
    },
  );
  return prefix;
}

/**
 * Installs the packed tarball as a local (non-global) package into an
 * isolated npm prefix and returns the prefix path. The installed package
 * lands at `<prefix>/node_modules/goulart-sdd`.
 */
export function installTarballIntoLocalPrefix(
  workRoot: string,
  tarballPath: string,
): string {
  const prefix = join(workRoot, "prefix");
  execFileSync(
    "npm",
    [
      "install",
      "--prefix",
      prefix,
      tarballPath,
      "--omit=dev",
      "--no-audit",
      "--no-fund",
      "--ignore-scripts",
    ],
    {
      cwd: workRoot,
      encoding: "utf8",
      stdio: "pipe",
    },
  );
  return prefix;
}

/** Installed package directory inside a local prefix installation. */
export function localPrefixPackageDir(prefix: string): string {
  return join(prefix, "node_modules", "goulart-sdd");
}

/** Bin directory populated by a global prefix installation. */
export function globalPrefixBinDir(prefix: string): string {
  return join(prefix, "bin");
}

/** Installed package directory inside a global prefix installation. */
export function globalPrefixPackageDir(prefix: string): string {
  return join(prefix, "lib", "node_modules", "goulart-sdd");
}

/**
 * PATH without any entry inside the repository, so isolated executions can
 * never resolve workspace-built binaries (for example the linked
 * `node_modules/.bin/goulart`) instead of the package under test.
 *
 * Single source: `scripts/registry-helpers.mjs` — the shared registry/cache
 * helper module also used by the task 8.6 release-smoke command and the
 * public-registry validation harness (task 8.6 REFACTOR).
 */
export { repositoryFreePath } from "../../../../scripts/registry-helpers.mjs";
