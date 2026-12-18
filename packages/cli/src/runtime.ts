import { Command, CommanderError } from "commander";
import { formatCliError } from "./errors.js";
import {
  CLI_COMMANDS,
  CLI_DESCRIPTION,
  CLI_NAME,
  MINIMUM_NODE_VERSION,
  SUPPORTED_NODE_RANGE,
  readPackageVersion,
} from "./metadata.js";

/**
 * Public CLI runtime for the published `goulart` binary.
 *
 * The runner is dependency-injected (Node.js runtime version, stdout, and
 * stderr) and returns an exit code instead of calling process.exit, so the
 * command surface is testable in-process. The package entrypoint wires the
 * returned exit code to the real process. Command metadata lives in
 * `metadata.ts`; usage errors are centrally formatted in `errors.ts`; the
 * `init` and `workflow` command implementations are introduced by later
 * workflow/init tasks.
 */

export interface CliRunDeps {
  /** Node.js runtime version to guard against; defaults to process.versions.node. */
  readonly nodeVersion?: string;
  /** stdout writer; defaults to process.stdout.write. */
  readonly stdout?: (chunk: string) => void;
  /** stderr writer; defaults to process.stderr.write. */
  readonly stderr?: (chunk: string) => void;
}

export interface CliRunResult {
  readonly exitCode: number;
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
 * centralized command metadata.
 */
export function createCliProgram(deps: CliRunDeps): Command {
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
 * initialization or workflow operation is parsed or performed.
 */
export function runCli(
  argv: readonly string[],
  deps: CliRunDeps = {},
): CliRunResult {
  const stderr = deps.stderr ?? ((chunk: string) => process.stderr.write(chunk));
  const nodeVersion = deps.nodeVersion ?? process.versions.node;

  if (!isNodeVersionSupported(nodeVersion)) {
    stderr(
      `${CLI_NAME} requires Node.js ${SUPPORTED_NODE_RANGE}; the current runtime is Node.js ${nodeVersion}. Upgrade Node.js and try again.\n`,
    );
    return { exitCode: 1 };
  }

  const program = createCliProgram(deps);
  try {
    program.parse([...argv], { from: "user" });
    return { exitCode: 0 };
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
