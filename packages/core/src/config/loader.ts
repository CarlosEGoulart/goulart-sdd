import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import {
  DEFAULT_WORKFLOW_ENGINE,
  GOULART_CONFIG_DIRECTORY,
  GOULART_CONFIG_ENGINE_FIELD,
  GOULART_CONFIG_FILENAME,
  GoulartConfigError,
  type GoulartConfig,
} from "./types.js";

/**
 * Authoritative `.goulart/config.yaml` loading.
 *
 * Filesystem access is isolated in {@link loadGoulartConfig}; parsing and
 * validation live in the pure {@link parseGoulartConfig} surface so tests
 * and callers can exercise the full config contract without touching disk.
 */

/** Default path used in messages when parsing a source string directly. */
const DEFAULT_CONFIG_PATH = join(
  GOULART_CONFIG_DIRECTORY,
  GOULART_CONFIG_FILENAME,
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}

function resolveRequiredField(
  document: Record<string, unknown>,
  field: string,
  issues: string[],
): string | undefined {
  const value = document[field];
  if (value === undefined) {
    issues.push(`required field "${field}" is missing`);
    return undefined;
  }
  if (typeof value !== "string") {
    issues.push(`required field "${field}" must be a string`);
    return undefined;
  }
  if (value.trim() === "") {
    issues.push(`required field "${field}" must be a non-empty string`);
    return undefined;
  }
  return value.trim();
}

function resolveEngineField(
  document: Record<string, unknown>,
  issues: string[],
): string | undefined {
  if (!Object.hasOwn(document, GOULART_CONFIG_ENGINE_FIELD)) {
    return DEFAULT_WORKFLOW_ENGINE;
  }
  const value = document[GOULART_CONFIG_ENGINE_FIELD];
  if (typeof value !== "string" || value.trim() === "") {
    issues.push(
      `field "${GOULART_CONFIG_ENGINE_FIELD}" must be a non-empty string when present ` +
        `(omit it to use the "${DEFAULT_WORKFLOW_ENGINE}" default)`,
    );
    return undefined;
  }
  return value.trim();
}

/**
 * Parses and validates authoritative Goulart configuration from a YAML
 * source string.
 *
 * `schema`, `agent`, and `adapterVersion` must be present and non-empty.
 * `workflowEngine` resolves to `openspec` when the field is absent
 * (workflow-engine spec "Engine is configurable" / "Default engine") and
 * must be a non-empty string when present. Unknown extra fields are ignored
 * so hand-edited configs stay forward compatible (project-state spec
 * "Configuration is human-readable").
 *
 * @throws {GoulartConfigError} `INVALID_YAML` when the source does not
 *   parse, `INVALID_CONFIG` when the parsed document violates the required
 *   field contract.
 */
export function parseGoulartConfig(
  source: string,
  configPath: string = DEFAULT_CONFIG_PATH,
): GoulartConfig {
  let document: unknown;
  try {
    document = parse(source);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new GoulartConfigError(
      "INVALID_YAML",
      configPath,
      `Goulart config at ${configPath} is not valid YAML: ${reason}`,
    );
  }

  if (!isRecord(document)) {
    throw new GoulartConfigError(
      "INVALID_CONFIG",
      configPath,
      `Goulart config at ${configPath} must be a YAML mapping with ` +
        `"schema", "agent", and "adapterVersion" fields`,
      ["config document is not a mapping"],
    );
  }

  const issues: string[] = [];
  const schema = resolveRequiredField(document, "schema", issues);
  const agent = resolveRequiredField(document, "agent", issues);
  const adapterVersion = resolveRequiredField(
    document,
    "adapterVersion",
    issues,
  );
  const workflowEngine = resolveEngineField(document, issues);

  if (
    issues.length > 0 ||
    schema === undefined ||
    agent === undefined ||
    adapterVersion === undefined ||
    workflowEngine === undefined
  ) {
    throw new GoulartConfigError(
      "INVALID_CONFIG",
      configPath,
      `Invalid Goulart config at ${configPath}: ${issues.join("; ")}`,
      issues,
    );
  }

  return { schema, agent, adapterVersion, workflowEngine };
}

/**
 * Loads the authoritative Goulart configuration from
 * `<rootPath>/.goulart/config.yaml`.
 *
 * The Goulart config is the source of truth for agent and engine selection;
 * backend-owned configuration SHALL NOT override those values (project-state
 * spec "Goulart configuration is authoritative").
 *
 * @throws {GoulartConfigError} `CONFIG_NOT_FOUND` when the file does not
 *   exist, otherwise the same structured errors as
 *   {@link parseGoulartConfig}.
 */
export function loadGoulartConfig(rootPath: string): GoulartConfig {
  const configPath = join(
    rootPath,
    GOULART_CONFIG_DIRECTORY,
    GOULART_CONFIG_FILENAME,
  );

  let source: string;
  try {
    source = readFileSync(configPath, "utf8");
  } catch (error) {
    if (isNotFoundError(error)) {
      throw new GoulartConfigError(
        "CONFIG_NOT_FOUND",
        configPath,
        `Goulart config not found at ${configPath}. ` +
          "Run `goulart init` to create it.",
      );
    }
    throw error;
  }

  return parseGoulartConfig(source, configPath);
}
