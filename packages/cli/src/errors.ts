import type { CommanderError } from "commander";
import { CLI_NAME } from "./metadata.js";

/**
 * Centralized formatting for user-facing CLI errors.
 *
 * Every Commander usage error detected by the runtime is converted here into
 * one actionable stderr message with a non-zero exit code. Raw Commander
 * error output is suppressed at program construction, so this module is the
 * single place that decides how parse/usage failures are presented. Stack
 * traces and internal frames never reach the user.
 */

/**
 * Commander codes that already emitted user-facing help or version text.
 * Those exits are informational, not failures, and receive no error report.
 */
const INFORMATIONAL_ERROR_CODES: readonly string[] = [
  "commander.help",
  "commander.helpDisplayed",
  "commander.version",
];

/** Actionable recovery hint appended to every formatted CLI error. */
export const USAGE_HINT = `Run '${CLI_NAME} --help' for usage.`;

/** One centrally formatted CLI error report. */
export interface CliErrorReport {
  /** Non-zero process exit code for the failed invocation. */
  readonly exitCode: number;
  /** Actionable stderr message, newline-terminated. */
  readonly message: string;
}

/**
 * Formats one plain (non-Commander) actionable CLI error message with the
 * same shape as a formatted Commander report: an `error:` line followed by
 * the usage hint. Used by command surfaces that report domain failures
 * outside Commander parsing.
 */
export function formatPlainCliError(message: string): string {
  return `error: ${message}\n${USAGE_HINT}\n`;
}

/**
 * Formats one Commander error as an actionable CLI error report.
 *
 * Returns `null` for informational codes (help/version output was already
 * written by Commander), so callers preserve their exit code without adding
 * an error message. Unknown subcommands additionally list the available
 * commands, and every missing required input keeps the message that explains
 * the missing flag/argument, per the cli-contract "CLI reports errors
 * clearly" requirement. The handling is keyed on Commander error codes, so
 * it applies to the current command surface and extends automatically to any
 * required flag/argument declared by later commands.
 *
 * @param error Commander error thrown while parsing the command surface.
 * @param availableCommands command names the CLI exposes, used to make
 *   unknown-command errors actionable.
 */
export function formatCliError(
  error: CommanderError,
  availableCommands: readonly string[],
): CliErrorReport | null {
  if (INFORMATIONAL_ERROR_CODES.includes(error.code)) {
    return null;
  }

  const lines: string[] = [error.message];
  if (
    error.code === "commander.unknownCommand" &&
    availableCommands.length > 0
  ) {
    lines.push(`Available commands: ${availableCommands.join(", ")}`);
  }
  lines.push(USAGE_HINT);

  return {
    // A formatted error is always a failure; never exit 0 with an error.
    exitCode: error.exitCode === 0 ? 1 : error.exitCode,
    message: `${lines.join("\n")}\n`,
  };
}
