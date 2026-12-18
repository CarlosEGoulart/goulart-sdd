import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Centralized metadata for the public `goulart` command surface.
 *
 * The command names/descriptions, the supported Node.js range, and the
 * package-version source live here so the runtime and later command tasks
 * share one definition. The package version is read from the published
 * package manifest so `goulart --version` always reports the real package
 * version, both from source and from the bundled binary.
 */

export const CLI_NAME = "goulart";

export const CLI_DESCRIPTION = "Goulart SDD command-line interface";

/** Node.js runtime range declared by the package manifest (engines.node). */
export const SUPPORTED_NODE_RANGE = ">=20.19.0";

export interface CommandMetadata {
  readonly name: string;
  readonly description: string;
}

/** Description of the machine-oriented `workflow` command group. */
export const WORKFLOW_COMMAND_DESCRIPTION =
  "Execute machine-oriented Goulart workflow operations";

/** Description of the interactive `init` command. */
export const INIT_COMMAND_DESCRIPTION =
  "Initialize the Goulart SDD runtime in a project";

/** Public command surface advertised by `goulart --help`. */
export const CLI_COMMANDS: readonly CommandMetadata[] = [
  {
    name: "init",
    description: INIT_COMMAND_DESCRIPTION,
  },
  {
    name: "workflow",
    description: WORKFLOW_COMMAND_DESCRIPTION,
  },
];

function parseRangeMinimum(
  range: string,
): readonly [number, number, number] {
  const match = /^>=(\d+)\.(\d+)\.(\d+)$/.exec(range);
  if (match === null) {
    throw new Error(`Unsupported Node.js range metadata: ${range}`);
  }
  return [
    Number.parseInt(match[1] ?? "0", 10),
    Number.parseInt(match[2] ?? "0", 10),
    Number.parseInt(match[3] ?? "0", 10),
  ];
}

/** Minimum accepted Node.js version, derived from SUPPORTED_NODE_RANGE. */
export const MINIMUM_NODE_VERSION: readonly [number, number, number] =
  parseRangeMinimum(SUPPORTED_NODE_RANGE);

/** Reads the published package version from the package manifest. */
export function readPackageVersion(): string {
  const manifestPath = fileURLToPath(
    new URL("../package.json", import.meta.url),
  );
  const manifest = JSON.parse(
    readFileSync(manifestPath, "utf8"),
  ) as { version?: unknown };
  if (typeof manifest.version !== "string" || manifest.version === "") {
    throw new Error("CLI package manifest must declare a non-empty version");
  }
  return manifest.version;
}
