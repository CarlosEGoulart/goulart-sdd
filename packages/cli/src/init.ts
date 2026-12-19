import { statSync, type Stats } from "node:fs";
import { resolve } from "node:path";
import { Command } from "commander";
import {
  resolveAgentFlag,
  selectCodingAgent,
  type AgentPrompter,
} from "./agent-selection.js";
import { formatPlainCliError } from "./errors.js";
import { isGitRepository } from "./git-repository.js";
import { INIT_COMMAND_DESCRIPTION } from "./metadata.js";

/**
 * The `goulart init` command surface.
 *
 * Task 7.5 implements target selection and git repository validation: the
 * initialization target is the explicit `--dir` directory or the process
 * current working directory, and both must resolve to an existing directory
 * inside a git repository. Task 7.6 adds the coding-agent selection step:
 * after the target is validated, the supported-agent catalog is presented,
 * OpenCode is auto-detected from a `.opencode/` directory when present, no
 * default is suggested when no agent is detected, and an agent without an
 * installed adapter is rejected with one actionable stderr error and a
 * non-zero exit code. Task 7.7 adds the `--agent <id>` no-prompt path: the
 * flag resolves the agent from the supported-agent catalog without any
 * presentation or prompt, enforcing the same functional-agent contract.
 * The selected agent is propagated to the configuration seam as the
 * `agent` value of the initialization target.
 *
 * The initialization steps live behind the injectable orchestration seam:
 * the command validates the target once and delegates the validated target
 * and selected agent to the orchestrator. The default orchestration
 * (`init-orchestration.ts`) composes the complete runtime: the authoritative
 * `.goulart/config.yaml` under the core safe re-init policy (Task 7.7), the
 * self-contained OpenCode runtime via the adapter installer, and the
 * engine-delegated backend preparation (Task 7.8). The CLI keeps no backend
 * or adapter policy: this module references no concrete workflow backend and
 * installs no adapter or backend files.
 */

/** The validated initialization target of one `goulart init` invocation. */
export interface InitTarget {
  /** Absolute path of the selected git repository directory. */
  readonly rootPath: string;
  /**
   * Identifier of the selected coding agent, propagated to the
   * configuration seam that writes the authoritative `.goulart/config.yaml`.
   */
  readonly agent: string;
}

/**
 * Injectable orchestration seam for the `goulart init` initialization
 * steps. The command hands the validated target to the orchestrator and the
 * steps run there. Tests substitute a recording orchestrator through this
 * seam to observe target propagation without running later steps.
 */
export interface InitOrchestrator {
  /** Runs the initialization steps against the validated target. */
  run(target: InitTarget): Promise<void>;
}

/** The output, target, and failure-reporting ports of one init invocation. */
export interface InitCommandDeps {
  /** stdout writer. */
  readonly stdout: (chunk: string) => void;
  /** stderr writer; actionable errors are printed here. */
  readonly stderr: (chunk: string) => void;
  /** Reports that the current invocation failed and must exit non-zero. */
  readonly markFailed: () => void;
  /** Current working directory used as the default initialization target. */
  readonly cwd: string;
  /** Orchestration seam for the initialization steps. */
  readonly orchestrator: InitOrchestrator;
  /** Injectable interactive coding-agent selection port. */
  readonly prompter: AgentPrompter;
}

/** Parsed option values of one `goulart init` invocation. */
interface InitCommandOptions {
  readonly dir?: string;
  readonly agent?: string;
}

/**
 * Builds the `init` command under `parent`: target selection between the
 * current directory and the explicit `--dir`, git repository validation for
 * both targets, coding-agent selection — interactive through the injectable
 * prompter, or the `--agent <id>` no-prompt path resolved from the
 * supported-agent catalog — and delegation of the initialization steps to
 * the orchestration seam with the selected agent. The command is created
 * through Commander's command factory so inherited program settings (output
 * configuration and the exit override) propagate to it.
 */
export function buildInitCommand(
  parent: Command,
  deps: InitCommandDeps,
): Command {
  const command = parent
    .command("init")
    .description(INIT_COMMAND_DESCRIPTION)
    .option(
      "--dir <path>",
      "initialize the git repository at this directory instead of the current directory",
    )
    .option(
      "--agent <id>",
      "initialize with this coding agent and skip the selection prompt",
    );

  command.action(async (...actionArgs: readonly unknown[]) => {
    const invokedCommand = actionArgs[actionArgs.length - 1] as Command;
    const options = invokedCommand.opts() as InitCommandOptions;

    // Target selection: the explicit --dir directory wins; otherwise the
    // current working directory is the target. Both resolve to absolute
    // paths before validation, and the current directory is never consulted
    // as a fallback once --dir is explicit.
    const target = resolve(options.dir ?? deps.cwd);

    const rejection = validateInitTarget(target);
    if (rejection !== null) {
      deps.stderr(formatPlainCliError(rejection));
      deps.markFailed();
      return;
    }

    // Coding-agent selection runs after target validation and before the
    // initialization steps. The `--agent <id>` flag resolves the selection
    // without any prompt (goulart-init "Agent specified via flag"); without
    // the flag the interactive flow presents the supported-agent catalog,
    // an existing `.opencode/` configuration suggests OpenCode as the
    // default, and an agent without an installed adapter is rejected with
    // one actionable error. No initialization step runs for a rejected or
    // cancelled selection on either path.
    const selection =
      options.agent === undefined
        ? await selectCodingAgent({
            rootPath: target,
            prompter: deps.prompter,
            stdout: deps.stdout,
          })
        : resolveAgentFlag(options.agent);
    if (selection.kind !== "selected") {
      deps.stderr(formatPlainCliError(selection.message));
      deps.markFailed();
      return;
    }

    try {
      // The validated target and the selected agent are handed to the
      // orchestration seam exactly once; the initialization steps run there.
      await deps.orchestrator.run({
        rootPath: target,
        agent: selection.agentId,
      });
    } catch (error) {
      // Initialization step failures are reported as one actionable error
      // without leaking stack frames; later tasks' steps report through
      // this same seam.
      deps.stderr(formatPlainCliError(describeInitFailure(error, target)));
      deps.markFailed();
    }
  });

  return command;
}

/**
 * Validates one initialization target: it must be an existing directory
 * inside a git repository. Returns the actionable rejection message, or
 * `null` when the target is valid.
 */
function validateInitTarget(target: string): string | null {
  let stats: Stats;
  try {
    stats = statSync(target);
  } catch {
    return `the initialization target "${target}" does not exist. Pass an existing directory with --dir <path> or run goulart init from the repository directory.`;
  }
  if (!stats.isDirectory()) {
    return `the initialization target "${target}" is not a directory. Pass a directory with --dir <path> or run goulart init from the repository directory.`;
  }
  if (!isGitRepository(target)) {
    return `"${target}" is not inside a git repository. goulart init requires a git repository: run "git init" in the target directory, or choose a directory inside an existing git repository.`;
  }
  return null;
}

/** Describes one failed initialization step as an actionable message. */
function describeInitFailure(error: unknown, target: string): string {
  if (error instanceof Error && error.message !== "") {
    return `initialization of "${target}" failed: ${error.message}`;
  }
  return `initialization of "${target}" failed unexpectedly.`;
}