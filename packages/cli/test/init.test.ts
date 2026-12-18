import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/index.js";
import type { InitOrchestrator, InitTarget } from "../src/init.js";

/**
 * `goulart init` target selection and validation contract
 * (goulart-init "init command scaffolds the complete Goulart runtime",
 * TP-026 through TP-028).
 *
 * Task 7.5 owns target selection (current directory vs explicit `--dir`)
 * and git repository validation; the initialization steps themselves run
 * behind the injectable orchestration seam that later init tasks complete.
 * The tests exercise the real CLI runner in-process with injected output
 * capture, an injected current directory, and a recording orchestrator, so
 * they assert observable behavior — target resolution, git-repository
 * validation, actionable rejection errors, and step delegation — without
 * spawning a process, installing runtime files, or calling process.exit.
 */

/**
 * Recording substitution for the init orchestration seam: it captures every
 * initialization target the command delegates, proving which directory the
 * command selected without running any later initialization step.
 */
class RecordingInitOrchestrator implements InitOrchestrator {
  readonly targets: InitTarget[] = [];

  async run(target: InitTarget): Promise<void> {
    this.targets.push(target);
  }
}

const CURRENT_NODE = process.versions.node;

interface CapturedInitRun {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

interface InitRunDeps {
  readonly cwd?: string;
  readonly orchestrator?: RecordingInitOrchestrator;
}

async function runInit(
  argv: readonly string[],
  deps: InitRunDeps = {},
): Promise<CapturedInitRun> {
  let stdout = "";
  let stderr = "";
  // Awaited so the helper stays valid whether the runner resolves
  // synchronously or asynchronously.
  const result = await runCli(argv, {
    nodeVersion: CURRENT_NODE,
    ...(deps.cwd === undefined ? {} : { cwd: deps.cwd }),
    ...(deps.orchestrator === undefined
      ? {}
      : { initOrchestrator: deps.orchestrator }),
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    },
  });
  return { exitCode: result.exitCode, stdout, stderr };
}

describe("goulart init target selection and validation", () => {
  const fixtureRoots: string[] = [];

  afterEach(async () => {
    const roots = fixtureRoots.splice(0, fixtureRoots.length);
    await Promise.all(
      roots.map((root) => rm(root, { recursive: true, force: true })),
    );
  });

  async function createFixtureDirectory(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "goulart-init-"));
    fixtureRoots.push(dir);
    return dir;
  }

  /**
   * A real `git init` fixture keeps the positive-target evidence honest:
   * repository detection runs against a genuine repository layout.
   */
  async function createGitRepository(): Promise<string> {
    const dir = await createFixtureDirectory();
    execFileSync("git", ["init", "--quiet", dir], { stdio: "pipe" });
    return dir;
  }

  it("initializesCurrentDirectory", async () => {
    // goulart-init "Initialize in current directory": running `goulart init`
    // inside a git repository selects the current directory as the
    // initialization target and proceeds with initialization.
    const repository = await createGitRepository();
    const orchestrator = new RecordingInitOrchestrator();

    const run = await runInit(["init"], {
      cwd: repository,
      orchestrator,
    });

    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe("");

    // The initialization orchestration ran exactly once against the current
    // directory target; later init steps complete through this seam.
    expect(orchestrator.targets).toHaveLength(1);
    expect(orchestrator.targets[0]?.rootPath).toBe(resolve(repository));
  });

  it("initializesSpecifiedDirectory", async () => {
    // goulart-init "Initialize in specified directory": `goulart init --dir
    // <path>` initializes the specified directory. The process current
    // directory is never consulted as a fallback when --dir is explicit.
    const repository = await createGitRepository();
    const orchestrator = new RecordingInitOrchestrator();

    const run = await runInit(["init", "--dir", repository], {
      // A non-existent current directory proves the explicit --dir target is
      // selected without any cwd fallback.
      cwd: join(tmpdir(), "goulart-init-absent-cwd"),
      orchestrator,
    });

    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe("");
    expect(orchestrator.targets).toHaveLength(1);
    expect(orchestrator.targets[0]?.rootPath).toBe(resolve(repository));
  });

  it("rejectsNonGitDirectory", async () => {
    // goulart-init "Not a git repository": outside a git repository the
    // command explains that a git repository is required and exits with
    // code 1, without running any initialization step.
    const plainDirectory = await createFixtureDirectory();
    const orchestrator = new RecordingInitOrchestrator();

    const run = await runInit(["init"], {
      cwd: plainDirectory,
      orchestrator,
    });

    expect(run.exitCode).toBe(1);
    expect(run.stdout).toBe("");
    // Actionable error in the centralized Task 7.2 CLI error format.
    expect(run.stderr).toMatch(/^error:/);
    expect(run.stderr).toContain("git repository");
    expect(run.stderr).toContain(plainDirectory);
    expect(run.stderr).toContain("goulart --help");
    // No stack trace leaks to the user.
    expect(run.stderr).not.toMatch(/\n\s+at\s+/);
    // A rejected target never reaches the initialization steps.
    expect(orchestrator.targets).toHaveLength(0);
  });

  it("rejectsInvalidSpecifiedDirectory", async () => {
    // Related to TP-027/TP-028: an explicit --dir that is not an existing
    // directory (missing path or a file) is rejected with one actionable
    // error and exit code 1 before any initialization step runs.
    const orchestrator = new RecordingInitOrchestrator();

    const missing = join(tmpdir(), `goulart-init-missing-${Date.now()}`);
    const missingRun = await runInit(["init", "--dir", missing], {
      orchestrator,
    });
    expect(missingRun.exitCode).toBe(1);
    expect(missingRun.stdout).toBe("");
    expect(missingRun.stderr).toMatch(/^error:/);
    expect(missingRun.stderr).toContain("directory");
    expect(missingRun.stderr).toContain(missing);
    expect(missingRun.stderr).toContain("goulart --help");
    expect(missingRun.stderr).not.toMatch(/\n\s+at\s+/);

    const filePath = join(await createFixtureDirectory(), "notes.txt");
    await writeFile(filePath, "not a directory\n", "utf8");
    const fileRun = await runInit(["init", "--dir", filePath], {
      orchestrator,
    });
    expect(fileRun.exitCode).toBe(1);
    expect(fileRun.stdout).toBe("");
    expect(fileRun.stderr).toMatch(/^error:/);
    expect(fileRun.stderr).toContain("directory");
    expect(fileRun.stderr).toContain(filePath);
    expect(fileRun.stderr).toContain("goulart --help");
    expect(fileRun.stderr).not.toMatch(/\n\s+at\s+/);

    // No initialization step ran for either rejected target.
    expect(orchestrator.targets).toHaveLength(0);
  });
});