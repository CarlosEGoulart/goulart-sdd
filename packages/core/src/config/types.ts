/**
 * Goulart project configuration contract.
 *
 * `.goulart/config.yaml` is the Goulart-owned authoritative source for the
 * schema reference, the selected coding agent, the adapter version, and the
 * workflow engine identifier (design.md "Configuration ownership";
 * project-state spec "Configuration file format" and "Goulart configuration
 * is authoritative"). Backend-owned configuration never overrides these
 * values.
 */

/** The Goulart-owned configuration directory at the repository root. */
export const GOULART_CONFIG_DIRECTORY = ".goulart";

/** The authoritative configuration file name inside the Goulart directory. */
export const GOULART_CONFIG_FILENAME = "config.yaml";

/** The workflow engine field of `.goulart/config.yaml`. */
export const GOULART_CONFIG_ENGINE_FIELD = "workflowEngine";

/**
 * The v0.2 default workflow engine, resolved when the config omits the
 * `workflowEngine` field (workflow-engine spec "Engine is configurable" /
 * "Default engine").
 */
export const DEFAULT_WORKFLOW_ENGINE = "openspec";

/** The resolved, validated Goulart project configuration. */
export interface GoulartConfig {
  /** The Goulart schema reference recorded for the project. */
  schema: string;
  /** The selected coding agent identifier (for example `opencode`). */
  agent: string;
  /** The installed Goulart adapter version. */
  adapterVersion: string;
  /** The active workflow engine identifier; defaults to `openspec`. */
  workflowEngine: string;
}

/**
 * Stable structured error codes for authoritative config loading:
 *
 * - `CONFIG_NOT_FOUND` — `.goulart/config.yaml` does not exist under the
 *   resolved root.
 * - `INVALID_YAML` — the config source is not parseable YAML.
 * - `INVALID_CONFIG` — the parsed config violates the required field
 *   contract.
 */
export type GoulartConfigErrorCode =
  | "CONFIG_NOT_FOUND"
  | "INVALID_YAML"
  | "INVALID_CONFIG";

/**
 * A structured config loading error carrying a stable code, the affected
 * config path, and actionable per-field issues.
 */
export class GoulartConfigError extends Error {
  /** The stable error code identifying the failure class. */
  readonly code: GoulartConfigErrorCode;

  /** The config path the failure refers to. */
  readonly configPath: string;

  /** Actionable per-field issues; empty for file-level failures. */
  readonly details: readonly string[];

  constructor(
    code: GoulartConfigErrorCode,
    configPath: string,
    message: string,
    details: readonly string[] = [],
  ) {
    super(message);
    this.name = "GoulartConfigError";
    this.code = code;
    this.configPath = configPath;
    this.details = details;
  }
}
