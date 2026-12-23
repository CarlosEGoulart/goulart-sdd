import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Command, CommanderError } from "commander";
import { describe, expect, it } from "vitest";
import { formatCliError } from "../src/errors.js";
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

async function runCaptured(
  argv: readonly string[],
  nodeVersion: string,
): Promise<CapturedRun> {
  let stdout = "";
  let stderr = "";
  // Awaited so the helper stays valid whether the runner resolves
  // synchronously or asynchronously.
  const { exitCode } = await runCli(argv, {
    nodeVersion,
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    },
  });
  return { exitCode, stdout, stderr };
}

const CURRENT_NODE = process.versions.node;

/**
 * Triggers a real Commander missing-input error the same way any command
 * declaring a required flag or argument would — including the required
 * inputs that later tasks add to the init/workflow commands. The runtime's
 * centralized error handling is keyed on these Commander error codes, so the
 * handling is proven here against the real library behavior and extends
 * automatically to every future required input.
 */
function triggerMissingInputError(
  build: (program: Command) => void,
  argv: readonly string[],
): CommanderError {
  const program = new Command("goulart");
  program
    .configureOutput({
      writeOut: () => {},
      writeErr: () => {},
      outputError: () => {},
    })
    .exitOverride();
  build(program);
  try {
    program.parse([...argv], { from: "user" });
  } catch (error) {
    if (error instanceof CommanderError) {
      return error;
    }
    throw error;
  }
  throw new Error(
    `expected a Commander missing-input error for ${JSON.stringify(argv)}`,
  );
}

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
  it("supportsSupportedNodeRuntime", async () => {
    // The minimum supported runtime boundary is accepted and command
    // execution proceeds.
    const boundary = await runCaptured(["--help"], "20.19.0");
    expect(boundary.exitCode).toBe(0);
    expect(boundary.stderr).toBe("");
    expect(boundary.stdout).toContain("init");

    // Newer runtimes are accepted as well.
    const newer = await runCaptured(["--help"], "24.22.2");
    expect(newer.exitCode).toBe(0);
    expect(newer.stderr).toBe("");
  });

  it("rejectsUnsupportedNodeRuntime", async () => {
    // A runtime just below the minimum is rejected before any command
    // surface runs: actionable error on stderr, exit code 1, no stdout.
    const justBelow = await runCaptured(["--help"], "20.18.2");
    expect(justBelow.exitCode).toBe(1);
    expect(justBelow.stderr).toContain(">=20.19.0");
    expect(justBelow.stdout).toBe("");

    // The guard also rejects workflow/init operations on old runtimes.
    const older = await runCaptured(["init"], "18.20.4");
    expect(older.exitCode).toBe(1);
    expect(older.stderr).toContain(">=20.19.0");
    expect(older.stdout).toBe("");
  });

  it("helpShowsInitAndWorkflow", async () => {
    const help = await runCaptured(["--help"], CURRENT_NODE);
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

  it("versionPrintsPackageVersion", async () => {
    const version = await runCaptured(["--version"], CURRENT_NODE);
    expect(version.exitCode).toBe(0);
    expect(version.stdout.trim()).toBe(readCliManifestVersion());
  });

  it("unknownCommandExitsWithActionableError", async () => {
    // cli-contract "Unknown subcommand": an unknown subcommand prints an
    // error listing the available commands to stderr and exits with code 1.
    // The error stays actionable and never leaks internal stack frames.
    const run = await runCaptured(["unknown-cmd"], CURRENT_NODE);
    expect(run.exitCode).toBe(1);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("unknown command");
    expect(run.stderr).toContain("unknown-cmd");

    // The error lists the available commands.
    const availableLine = run.stderr
      .split("\n")
      .find((line) => line.startsWith("Available commands:"));
    expect(availableLine).toBeDefined();
    for (const command of ["init", "workflow", "help"]) {
      expect(availableLine).toContain(command);
    }

    // The error points the user at the usage surface.
    expect(run.stderr).toContain("goulart --help");

    // No stack trace leaks to the user.
    expect(run.stderr).not.toMatch(/\n\s+at\s+/);
    expect(run.stderr).not.toContain("CommanderError");
  });

  it("missingInputExitsWithActionableError", () => {
    // cli-contract "Missing required input": when a required flag or
    // argument is missing, the CLI prints a message explaining the missing
    // input and exits with code 1. The runtime's centralized error handler
    // produces these reports for the Commander error codes raised by every
    // required flag/argument declaration; the end-to-end wiring (injected
    // stderr and the returned exit code) is exercised by the unknown-command
    // test above through the same handler.
    const scenarios: readonly {
      readonly code: string;
      readonly build: (program: Command) => void;
      readonly argv: readonly string[];
      readonly expectedFragment: string;
    }[] = [
      {
        code: "commander.missingArgument",
        build: (program) => {
          program.command("probe").description("probe").argument("<target>");
        },
        argv: ["probe"],
        expectedFragment: "target",
      },
      {
        code: "commander.optionMissingArgument",
        build: (program) => {
          program
            .command("probe")
            .description("probe")
            .option("--dir <path>", "root");
        },
        argv: ["probe", "--dir"],
        expectedFragment: "--dir",
      },
      {
        code: "commander.missingMandatoryOptionValue",
        build: (program) => {
          program
            .command("probe")
            .description("probe")
            .requiredOption("--change <name>", "change");
        },
        argv: ["probe"],
        expectedFragment: "--change",
      },
    ];

    for (const scenario of scenarios) {
      const error = triggerMissingInputError(scenario.build, scenario.argv);
      expect(error.code, scenario.code).toBe(scenario.code);

      const report = formatCliError(error, ["help", "init", "workflow"]);
      expect(report, scenario.code).not.toBeNull();
      // Missing required input exits with code 1.
      expect(report?.exitCode).toBe(1);
      // The message explains the missing input and how to recover.
      expect(report?.message).toMatch(/^error:/);
      expect(report?.message).toContain(scenario.expectedFragment);
      expect(report?.message).toContain("goulart --help");
      // No stack trace leaks to the user.
      expect(report?.message).not.toMatch(/\n\s+at\s+/);
      expect(report?.message).not.toContain("CommanderError");
    }
  });
});
