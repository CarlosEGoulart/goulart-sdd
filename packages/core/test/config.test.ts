import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_WORKFLOW_ENGINE,
  GoulartConfigError,
  loadGoulartConfig,
  parseGoulartConfig,
} from "@goulart-sdd/core";

/**
 * Authoritative `.goulart/config.yaml` loading (task 2.2).
 *
 * Primary coverage: TP-156 (workflow-engine "Engine field present") and
 * TP-157 (workflow-engine "Default engine"). Parsing and validation are
 * exercised through the pure `parseGoulartConfig` surface without filesystem
 * access; `loadGoulartConfig` is exercised against real temporary project
 * roots to prove the `.goulart/config.yaml` location, the authoritative
 * read, and the missing-file error (project-state "Configuration file
 * format" / "Goulart configuration is authoritative").
 */

const VALID_CONFIG_FIELDS = [
  "schema: goulart-sdd",
  "agent: opencode",
  "adapterVersion: 0.2.0",
];

function configSource(fields: readonly string[]): string {
  return [...fields].join("\n");
}

function captureConfigError(run: () => unknown): GoulartConfigError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(GoulartConfigError);
    return error as GoulartConfigError;
  }
  throw new Error("expected a GoulartConfigError to be thrown");
}

async function withTempRoot(
  run: (rootPath: string) => Promise<void>,
): Promise<void> {
  const rootPath = await mkdtemp(join(tmpdir(), "goulart-config-"));
  try {
    await run(rootPath);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
}

async function writeConfig(rootPath: string, source: string): Promise<void> {
  const configDir = join(rootPath, ".goulart");
  await mkdir(configDir, { recursive: true });
  await writeFile(join(configDir, "config.yaml"), source, "utf8");
}

describe("authoritative .goulart/config.yaml loading", () => {
  it("readsEngineFieldFromConfig", async () => {
    // The sentinel identifier proves the engine value is read from the config
    // file itself instead of being defaulted. Engine availability is decided
    // by the workflow engine layer, not by config loading.
    const source = configSource([
      ...VALID_CONFIG_FIELDS,
      "workflowEngine: sentinel-engine",
    ]);

    const parsed = parseGoulartConfig(source);
    expect(parsed.schema).toBe("goulart-sdd");
    expect(parsed.agent).toBe("opencode");
    expect(parsed.adapterVersion).toBe("0.2.0");
    expect(parsed.workflowEngine).toBe("sentinel-engine");

    await withTempRoot(async (rootPath) => {
      await writeConfig(rootPath, source);
      expect(loadGoulartConfig(rootPath)).toEqual(parsed);
    });
  });

  it("defaultsMissingEngineToOpenspec", async () => {
    const source = configSource(VALID_CONFIG_FIELDS);

    const parsed = parseGoulartConfig(source);
    expect(DEFAULT_WORKFLOW_ENGINE).toBe("openspec");
    expect(parsed.workflowEngine).toBe(DEFAULT_WORKFLOW_ENGINE);

    await withTempRoot(async (rootPath) => {
      await writeConfig(rootPath, source);
      expect(loadGoulartConfig(rootPath).workflowEngine).toBe("openspec");
    });
  });

  it("rejectsMissingOrInvalidRequiredFields", () => {
    const cases: ReadonlyArray<readonly [string, string, string]> = [
      [
        "missing schema",
        configSource([
          "agent: opencode",
          "adapterVersion: 0.2.0",
          "workflowEngine: openspec",
        ]),
        "schema",
      ],
      [
        "missing agent",
        configSource(["schema: goulart-sdd", "adapterVersion: 0.2.0"]),
        "agent",
      ],
      [
        "missing adapterVersion",
        configSource(["schema: goulart-sdd", "agent: opencode"]),
        "adapterVersion",
      ],
      [
        "empty schema value",
        configSource([
          'schema: ""',
          "agent: opencode",
          "adapterVersion: 0.2.0",
        ]),
        "schema",
      ],
      [
        "whitespace-only agent value",
        configSource([
          "schema: goulart-sdd",
          'agent: "   "',
          "adapterVersion: 0.2.0",
        ]),
        "agent",
      ],
      [
        "non-string schema value",
        configSource(["schema: 42", "agent: opencode", "adapterVersion: 0.2.0"]),
        "schema",
      ],
      [
        "empty workflowEngine value",
        configSource([
          "schema: goulart-sdd",
          "agent: opencode",
          "adapterVersion: 0.2.0",
          'workflowEngine: ""',
        ]),
        "workflowEngine",
      ],
    ];

    for (const [label, source, field] of cases) {
      const error = captureConfigError(() => parseGoulartConfig(source));
      expect(error.code, label).toBe("INVALID_CONFIG");
      expect(error.details.join(" "), `${label}: details name the field`).toContain(
        field,
      );
    }
  });

  it("rejectsInvalidYaml", () => {
    const error = captureConfigError(() =>
      parseGoulartConfig("schema: [unclosed"),
    );
    expect(error.code).toBe("INVALID_YAML");
  });

  it("rejectsNonMappingConfig", () => {
    const error = captureConfigError(() =>
      parseGoulartConfig("- just\n- a list\n"),
    );
    expect(error.code).toBe("INVALID_CONFIG");
  });

  it("reportsMissingConfigFile", async () => {
    await withTempRoot(async (rootPath) => {
      const error = captureConfigError(() => loadGoulartConfig(rootPath));
      expect(error.code).toBe("CONFIG_NOT_FOUND");
      expect(error.configPath).toContain(join(".goulart", "config.yaml"));
    });
  });
});
