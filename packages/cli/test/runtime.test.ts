import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/index.js";

/**
 * Runtime-surface contract for the published `goulart` binary.
 *
 * These tests exercise the CLI runner in-process through injected output
 * capture and an injected Node.js runtime version, so they assert observable
 * behavior (help output, version output, and the Node compatibility guard)
 * without spawning a process or calling process.exit.
 */

interface CapturedRun {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

function runCaptured(argv: readonly string[], nodeVersion: string): CapturedRun {
  let stdout = "";
  let stderr = "";
  const exitCode = runCli(argv, {
    nodeVersion,
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    },
  }).exitCode;
  return { exitCode, stdout, stderr };
}

const CURRENT_NODE = process.versions.node;

function readCliManifestVersion(): string {
  const manifestPath = fileURLToPath(
    new URL("../package.json", import.meta.url),
  );
  const manifest = JSON.parse(
    readFileSync(manifestPath, "utf8"),
  ) as { version?: unknown };
  if (typeof manifest.version !== "string") {
    throw new Error("packages/cli/package.json must declare a version");
  }
  return manifest.version;
}

describe("goulart CLI runtime", () => {
  it("supportsSupportedNodeRuntime", () => {
    // The minimum supported runtime boundary is accepted and command
    // execution proceeds.
    const boundary = runCaptured(["--help"], "20.19.0");
    expect(boundary.exitCode).toBe(0);
    expect(boundary.stderr).toBe("");
    expect(boundary.stdout).toContain("init");

    // Newer runtimes are accepted as well.
    const newer = runCaptured(["--help"], "24.22.2");
    expect(newer.exitCode).toBe(0);
    expect(newer.stderr).toBe("");
  });

  it("rejectsUnsupportedNodeRuntime", () => {
    // A runtime just below the minimum is rejected before any command
    // surface runs: actionable error on stderr, exit code 1, no stdout.
    const justBelow = runCaptured(["--help"], "20.18.2");
    expect(justBelow.exitCode).toBe(1);
    expect(justBelow.stderr).toContain(">=20.19.0");
    expect(justBelow.stdout).toBe("");

    // The guard also rejects workflow/init operations on old runtimes.
    const older = runCaptured(["init"], "18.20.4");
    expect(older.exitCode).toBe(1);
    expect(older.stderr).toContain(">=20.19.0");
    expect(older.stdout).toBe("");
  });

  it("helpShowsInitAndWorkflow", () => {
    const help = runCaptured(["--help"], CURRENT_NODE);
    expect(help.exitCode).toBe(0);

    for (const command of ["init", "workflow"]) {
      const commandLines = help.stdout
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.startsWith(`${command} `));
      expect(commandLines.length).toBeGreaterThan(0);
      // Every advertised command carries a brief description.
      for (const line of commandLines) {
        const description = line.slice(command.length).trim();
        expect(description.length).toBeGreaterThan(0);
      }
    }
  });

  it("versionPrintsPackageVersion", () => {
    const version = runCaptured(["--version"], CURRENT_NODE);
    expect(version.exitCode).toBe(0);
    expect(version.stdout.trim()).toBe(readCliManifestVersion());
  });
});
