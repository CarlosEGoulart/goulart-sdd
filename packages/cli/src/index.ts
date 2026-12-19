import { corePackageBoundary } from "@goulart-sdd/core";
import { opencodeAdapterPackageBoundary } from "@goulart-sdd/opencode-adapter";
import { openspecEnginePackageBoundary } from "@goulart-sdd/openspec-engine";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "./runtime.js";

export const compositionRoot = {
  adapter: opencodeAdapterPackageBoundary,
  core: corePackageBoundary,
  engine: openspecEnginePackageBoundary,
} as const;

export { runCli } from "./runtime.js";
export type { CliRunDeps, CliRunResult } from "./runtime.js";
export type { InitOrchestrator, InitTarget } from "./init.js";

/**
 * Detects direct execution of this module (the bundled `dist/cli.js`
 * binary, including invocation through a bin symlink) so importing the
 * package entrypoint — for example from tests — never runs the CLI.
 */
function isCliEntrypoint(): boolean {
  const scriptPath = process.argv[1];
  if (scriptPath === undefined || scriptPath === "") {
    return false;
  }
  try {
    return realpathSync(resolve(scriptPath)) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (isCliEntrypoint()) {
  const result = await runCli(process.argv.slice(2));
  if (result.exitCode !== 0) {
    process.exitCode = result.exitCode;
  }
}
