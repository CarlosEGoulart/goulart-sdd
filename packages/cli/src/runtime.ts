import { Command, CommanderError } from "commander";
import type { WorkflowEngine } from "@goulart-sdd/core";
import {
  promptsAgentPrompter,
  type AgentPrompter,
} from "./agent-selection.js";
import { createWorkflowEngineResolver } from "./engine-resolution.js";
import { formatCliError } from "./errors.js";
import {
  buildInitCommand,
  type InitOrchestrator,
} from "./init.js";
import {
  createInitOrchestrator,
  promptsInitConfirmationPrompter,
  type InitConfirmationPrompter,
} from "./init-orchestration.js";
import {
  CLI_COMMANDS,
  CLI_DESCRIPTION,
  CLI_NAME,
  MINIMUM_NODE_VERSION,
  SUPPORTED_NODE_RANGE,
  readPackageVersion,
} from "./metadata.js";
import { buildWorkflowCommand } from "./workflow-bridge.js";

/**
 * Public CLI runtime for the published `goulart` binary.
 *
 * The runner is dependency-injected (Node.js runtime version, stdout,
 * stderr, and the workflow engine) and returns an exit code instead of
 * calling process.exit, so the command surface is testable in-process. The
 * package entrypoint wires the returned exit code to the real process.
 * Command metadata lives in `metadata.ts`; usage errors are centrally
 * formatted in `errors.ts`; the `workflow` command group is composed in
 * `workflow-bridge.ts` with its configuration-driven engine resolution in
 * `engine-resolution.ts`; the `init` command is composed in `init.ts` and its
 * initialization steps run through the orchestration seam (the default
 * orchestration is `init-orchestration.ts`: authoritative configuration,
 * adapter installation, and engine-delegated backend preparation).
 */

export interface CliRunDeps {
  /** Node.js runtime version to guard against; defaults to process.versions.node. */
  readonly nodeVersion?: string;
  /** stdout writer; defaults to process.stdout.write. */
  readonly stdout?: (chunk: string) => void;
  /** stderr writer; defaults to process.stderr.write. */
  readonly stderr?: (chunk: string) => void;
  /**
   * Workflow engine used by `goulart workflow` operations. An injected
   * engine takes precedence over the configuration-driven selection and
   * is the test substitution seam (tests substitute a backend-neutral
   * mock through it); when absent, every operation resolves the engine
   * from the authoritative `.goulart/config.yaml` discovered from the
   * invocation's `--dir`/cwd, falling back to the default engine when no
   * configuration exists.
   */
  readonly workflowEngine?: WorkflowEngine;
  /**
   * Current working directory used as the default `init` target when no
   * `--dir` is given; defaults to process.cwd().
   */
  readonly cwd?: string;
  /**
   * Orchestration seam for the `goulart init` initialization steps.
   * Unspecified orchestrators fall back to the default orchestration
   * (authoritative configuration, adapter installation, and
   * engine-delegated backend preparation); tests substitute a recording
   * orchestrator through this seam.
   */
  readonly initOrchestrator?: InitOrchestrator;
  /**
   * Injectable interactive coding-agent selection port used by `goulart
   * init`. Unspecified prompters fall back to the default `prompts`-backed
   * selection; tests substitute a scripted prompter through this seam.
   */
  readonly initPrompter?: AgentPrompter;
  /**
   * Injectable re-init confirmation port used by the `goulart init`
   * orchestration when an existing installation requires confirmation
   * before overwriting. Unspecified prompters fall back to the default
   * `prompts`-backed confirmation; tests substitute a scripted prompter
   * through this seam.
   */
  readonly initConfirmationPrompter?: InitConfirmationPrompter;
}

export interface CliRunResult {
  readonly exitCode: number;
}

/**
 * Mutable exit-state carrier shared by the program and its command actions.
 * Commander actions cannot return process exit codes, so failing actions
 * report through this carrier and the runner reads it after parsing.
 */
export interface CliExitOutcome {
  exitCode: number;
}

function parseVersionComponents(
  version: string,
): readonly number[] | null {
  const stable = version.trim().split(/[-+]/, 1)[0] ?? "";
  const components = stable.split(".").slice(0, 3);
  if (components.length === 0) {
    return null;
  }
  const numbers = components.map((component) =>
    Number.parseInt(component, 10),
  );
  if (numbers.some((value) => !Number.isInteger(value) || value < 0)) {
    return null;
  }
  return numbers;
}

function compareVersionComponents(
  left: readonly number[],
  right: readonly number[],
): number {
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) {
      return difference < 0 ? -1 : 1;
    }
  }
  return 0;
}

function isNodeVersionSupported(version: string): boolean {
  const actual = parseVersionComponents(version);
  if (actual === null) {
    return false;
  }
  return compareVersionComponents(actual, MINIMUM_NODE_VERSION) >= 0;
}

/**
 * Builds the Commander program for the public command surface from the
 * centralized command metadata. The `workflow` group is composed from the
 * single bridge operation table and `init` from the init command surface;
 * every other advertised command remains a registered surface entry until
 * its implementation task lands.
 */
export function createCliProgram(
  deps: CliRunDeps,
  outcome: CliExitOutcome,
): Command {
  const stdout = deps.stdout ?? ((chunk: string) => process.stdout.write(chunk));
  const stderr = deps.stderr ?? ((chunk: string) => process.stderr.write(chunk));

  const program = new Command(CLI_NAME);
  program
    .description(CLI_DESCRIPTION)
    .version(readPackageVersion())
    .configureOutput({
      writeOut: (text) => stdout(text),
      writeErr: (text) => stderr(text),
      // Raw Commander error text is suppressed; the runner reports one
      // centrally formatted, actionable error on stderr instead. Help output
      // (including help displayed for an error) still flows through the
      // writers above.
      outputError: () => {},
    })
    .exitOverride();

  for (const command of CLI_COMMANDS) {
    if (command.name === "workflow") {
      buildWorkflowCommand(program, {
        // The engine is resolved per invocation: the injected engine when
        // present, otherwise the engine selected by the authoritative
        // configuration discovered from the invocation's --dir/cwd.
        resolveEngine: createWorkflowEngineResolver(deps.workflowEngine),
        stdout,
        stderr,
        markFailed: () => {
          outcome.exitCode = 1;
        },
      });
      continue;
    }
    if (command.name === "init") {
      buildInitCommand(program, {
        stdout,
        stderr,
        markFailed: () => {
          outcome.exitCode = 1;
        },
        cwd: deps.cwd ?? process.cwd(),
        orchestrator:
          deps.initOrchestrator ??
          createInitOrchestrator({
            stdout,
            confirmationPrompter:
              deps.initConfirmationPrompter ?? promptsInitConfirmationPrompter,
          }),
        prompter: deps.initPrompter ?? promptsAgentPrompter,
      });
      continue;
    }
    program.command(command.name).description(command.description);
  }

  return program;
}

/** Command names the program exposes, including the built-in help command. */
function availableCommandNames(program: Command): readonly string[] {
  return program
    .createHelp()
    .visibleCommands(program)
    .map((command) => command.name());
}

/**
 * Runs the CLI against user-supplied arguments and returns the exit code.
 * The Node.js compatibility guard rejects unsupported runtimes before any
 * initialization or workflow operation is parsed or performed. The runner
 * awaits asynchronous command actions (workflow operations delegate to the
 * core service through promises) and reports the outcome of the invocation.
 */
export async function runCli(
  argv: readonly string[],
  deps: CliRunDeps = {},
): Promise<CliRunResult> {
  const stderr = deps.stderr ?? ((chunk: string) => process.stderr.write(chunk));
  const nodeVersion = deps.nodeVersion ?? process.versions.node;

  if (!isNodeVersionSupported(nodeVersion)) {
    stderr(
      `${CLI_NAME} requires Node.js ${SUPPORTED_NODE_RANGE}; the current runtime is Node.js ${nodeVersion}. Upgrade Node.js and try again.\n`,
    );
    return { exitCode: 1 };
  }

  const outcome: CliExitOutcome = { exitCode: 0 };
  const program = createCliProgram(deps, outcome);
  try {
    await program.parseAsync([...argv], { from: "user" });
    return { exitCode: outcome.exitCode };
  } catch (error) {
    if (error instanceof CommanderError) {
      const report = formatCliError(error, availableCommandNames(program));
      if (report === null) {
        // Informational exit (help/version): output was already written.
        return { exitCode: error.exitCode };
      }
      stderr(report.message);
      return { exitCode: report.exitCode };
    }
    throw error;
  }
}
