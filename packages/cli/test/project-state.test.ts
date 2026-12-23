import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_WORKFLOW_ENGINE,
  GOULART_CONFIG_DIRECTORY,
  GOULART_CONFIG_FILENAME,
  loadGoulartConfig,
} from "@goulart-sdd/core";
import {
  OPENCODE_ADAPTER_ASSET_MANIFEST,
  OPENCODE_ADAPTER_VERSION,
} from "@goulart-sdd/opencode-adapter";
import {
  BACKEND_CONFIG_MANAGED_PATH,
  REQUIRED_BACKEND_DIRECTORIES,
  OpenSpecEngine,
  canonicalGoulartSchemaAssets,
  resolveWorkflowEngine,
} from "@goulart-sdd/openspec-engine";
import { runCli } from "../src/index.js";
import type {
  AgentPrompter,
  AgentPromptOptions,
} from "../src/agent-selection.js";
import type {
  InitConfirmationPrompter,
  InitConfirmationRequest,
} from "../src/init-orchestration.js";

/**
 * Goulart project-state ownership boundaries of the composed init
 * (project-state spec; Task 7.8; TP-102 through TP-107).
 *
 * The tests assert the observable ownership layout a completed
 * `goulart init` produces:
 *
 * - `.goulart/` is the Goulart-owned configuration directory created by
 *   init and never by any other command (TP-102, TP-103);
 * - `.goulart/config.yaml` is the authoritative, human-readable
 *   configuration with the required non-empty fields, and it — not the
 *   backend-owned configuration — selects the agent and engine (TP-104,
 *   TP-105);
 * - the installed adapter resolves backend context through the workflow
 *   bridge rather than reading backend configuration directly (TP-106);
 * - backend files are created and reconciled exclusively by the workflow
 *   engine, byte-identical to the canonical core assets, with the three
 *   ownership trees (`.goulart/`, `.opencode/`, backend) kept separate
 *   (TP-107).
 *
 * The composition tests run the real default orchestration against
 * temporary git repositories with the real installed backend dependency,
 * mirroring the init composition tests; backend paths come from the
 * engine package's public contract, never from CLI-side literals.
 */

const fixtureRoots: string[] = [];

afterEach(async () => {
  const roots = fixtureRoots.splice(0, fixtureRoots.length);
  await Promise.all(
    roots.map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function createGitRepository(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "goulart-state-"));
  fixtureRoots.push(dir);
  execFileSync("git", ["init", "--quiet", dir], { stdio: "pipe" });
  return dir;
}

/**
 * Sorted POSIX-relative paths of every file under `root`, skipping the
 * `.git` directory.
 */
async function listTreeFiles(root: string): Promise<string[]> {
  const collected: string[] = [];
  async function walk(directory: string, prefix: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === ".git") {
        continue;
      }
      const relativePath =
        prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(join(directory, entry.name), relativePath);
      } else if (entry.isFile()) {
        collected.push(relativePath);
      }
    }
  }
  await walk(root, "");
  return collected.sort();
}

/**
 * Deterministic snapshot of every file under `root` (skipping `.git`) as a
 * path -> UTF-8 content map, used to prove byte-identical clean re-init.
 */
async function snapshotRepositoryTree(
  root: string,
): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const relativePath of await listTreeFiles(root)) {
    files[relativePath] = await readFile(join(root, relativePath), "utf8");
  }
  return files;
}

/**
 * Scripted substitution for the interactive agent-selection port: every
 * test in this file uses the `--agent opencode` no-prompt path, and the
 * scripted port keeps the real `prompts` interactive UI unreachable even
 * if a flow regresses.
 */
class ScriptedAgentPrompter implements AgentPrompter {
  readonly presented: AgentPromptOptions[] = [];

  async select(options: AgentPromptOptions): Promise<string | null> {
    this.presented.push(options);
    return "opencode";
  }
}

/**
 * Scripted substitution for the re-init confirmation port: the default
 * decision is decline, so a test that unexpectedly requires confirmation
 * can never silently authorize an overwrite or reach the interactive UI.
 */
class ScriptedInitConfirmationPrompter implements InitConfirmationPrompter {
  readonly requests: InitConfirmationRequest[] = [];

  private readonly confirmed: boolean;

  constructor(confirmed: boolean) {
    this.confirmed = confirmed;
  }

  async confirm(request: InitConfirmationRequest): Promise<boolean> {
    this.requests.push(request);
    return this.confirmed;
  }
}

interface CapturedRun {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

interface RunDeps {
  readonly cwd?: string;
  readonly confirmationPrompter?: ScriptedInitConfirmationPrompter;
}

async function runGoulart(
  argv: readonly string[],
  deps: RunDeps = {},
): Promise<CapturedRun> {
  let stdout = "";
  let stderr = "";
  const result = await runCli(argv, {
    nodeVersion: process.versions.node,
    ...(deps.cwd === undefined ? {} : { cwd: deps.cwd }),
    initPrompter: new ScriptedAgentPrompter(),
    initConfirmationPrompter:
      deps.confirmationPrompter ?? new ScriptedInitConfirmationPrompter(false),
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    },
  });
  return { exitCode: result.exitCode, stdout, stderr };
}

/** Initializes one temporary git repository and returns its root. */
async function initializeRepository(): Promise<string> {
  const repository = await createGitRepository();
  const run = await runGoulart(["init", "--agent", "opencode"], {
    cwd: repository,
  });
  expect(run.exitCode).toBe(0);
  expect(run.stderr).toBe("");
  return repository;
}

describe("Goulart project-state ownership boundaries (task 7.8)", () => {
  it(
    "initCreatesGoulartDirectory",
    async () => {
      // project-state "Directory created on init" (TP-102): a completed
      // `goulart init` creates `.goulart/` at the repository root and
      // places the authoritative configuration file inside it.
      const repository = await createGitRepository();

      const run = await runGoulart(["init", "--agent", "opencode"], {
        cwd: repository,
      });

      expect(run.exitCode).toBe(0);
      expect(run.stderr).toBe("");

      const goulartDirectory = join(repository, GOULART_CONFIG_DIRECTORY);
      expect((await stat(goulartDirectory)).isDirectory()).toBe(true);
      expect(
        (await stat(join(goulartDirectory, GOULART_CONFIG_FILENAME))).isFile(),
      ).toBe(true);
    },
    30_000,
  );

  it(
    "nonInitDoesNotCreateGoulartDirectory",
    async () => {
      // project-state "Directory not created outside init" (TP-103): no
      // Goulart command other than init creates `.goulart/` when it does
      // not already exist.
      const repository = await createGitRepository();

      // Informational command surfaces run without creating project state.
      expect(
        (await runGoulart(["--version"], { cwd: repository })).exitCode,
      ).toBe(0);
      expect((await runGoulart(["--help"], { cwd: repository })).exitCode).toBe(
        0,
      );

      // A real workflow command against the uninitialized repository
      // fails with the structured NO_SCOPE error envelope — and still
      // creates no `.goulart/` directory.
      const workflow = await runGoulart(
        ["workflow", "context", "--dir", repository],
        { cwd: repository },
      );
      expect(workflow.exitCode).not.toBe(0);
      expect(JSON.parse(workflow.stderr)).toMatchObject({
        contractVersion: 1,
        operation: "context",
        ok: false,
        error: { code: "NO_SCOPE" },
      });

      await expect(
        stat(join(repository, GOULART_CONFIG_DIRECTORY)),
      ).rejects.toThrow();
    },
    30_000,
  );

  it(
    "configContainsRequiredFields",
    async () => {
      // project-state "Valid config structure" (TP-104): the
      // authoritative `.goulart/config.yaml` is plain human-readable YAML
      // containing non-empty `schema`, `agent`, `adapterVersion`, and
      // `workflowEngine` fields.
      const repository = await initializeRepository();

      const raw = await readFile(
        join(repository, GOULART_CONFIG_DIRECTORY, GOULART_CONFIG_FILENAME),
        "utf8",
      );
      expect(raw).toContain("schema:");
      expect(raw).toContain("agent:");
      expect(raw).toContain("adapterVersion:");
      expect(raw).toContain("workflowEngine:");

      // The core authoritative loader validates the non-empty field
      // contract of the installed configuration.
      const config = loadGoulartConfig(repository);
      expect(config.schema).toBe("goulart-sdd");
      expect(config.agent).toBe("opencode");
      expect(config.adapterVersion).toBe(OPENCODE_ADAPTER_VERSION);
      expect(config.workflowEngine).toBe(DEFAULT_WORKFLOW_ENGINE);
    },
    30_000,
  );

  it(
    "goulartConfigOverridesBackendConfig",
    async () => {
      // project-state "Backend config does not select the engine" (TP-105):
      // the core reads agent and engine selection from
      // `.goulart/config.yaml`; backend-owned configuration does not
      // override those values even when it diverges.
      const repository = await initializeRepository();

      // A completed init prepared the backend-owned configuration.
      await expect(
        readFile(join(repository, BACKEND_CONFIG_MANAGED_PATH), "utf8"),
      ).resolves.toContain("schema:");

      // The backend-owned configuration diverges from the Goulart config.
      const divergentBackendConfig =
        "schema: legacy-schema\ncontext: user context\n";
      await writeFile(
        join(repository, BACKEND_CONFIG_MANAGED_PATH),
        divergentBackendConfig,
        "utf8",
      );

      // The Goulart config remains the authoritative engine selection.
      const config = loadGoulartConfig(repository);
      expect(config.agent).toBe("opencode");
      expect(config.workflowEngine).toBe(DEFAULT_WORKFLOW_ENGINE);

      // The engine composed from the Goulart config is the configured
      // engine, independent of the divergent backend-owned file.
      expect(resolveWorkflowEngine(config)).toBeInstanceOf(OpenSpecEngine);

      // The backend-owned file keeps its distinct content: the two
      // configuration surfaces stay separate (project-state "Backend-owned
      // state remains separate").
      expect(
        await readFile(join(repository, BACKEND_CONFIG_MANAGED_PATH), "utf8"),
      ).toBe(divergentBackendConfig);
    },
    30_000,
  );

  it(
    "adapterResolvesBackendThroughGoulart",
    async () => {
      // project-state "Installed adapter resolves through Goulart"
      // (TP-106): the installed skills request backend context through
      // the workflow bridge; the bridge resolves the initialized project
      // without the skills reading backend configuration directly.
      const repository = await initializeRepository();

      // A completed init installed the adapter runtime.
      await expect(
        readFile(
          join(repository, ".opencode", "skills", "goulart-plan", "SKILL.md"),
          "utf8",
        ),
      ).resolves.toContain("goulart-plan");

      // Every installed skill routes backend operations through the
      // version-pinned Goulart workflow bridge.
      for (const stage of ["plan", "review", "apply", "verify", "archive"]) {
        const skill = await readFile(
          join(repository, ".opencode", "skills", `goulart-${stage}`, "SKILL.md"),
          "utf8",
        );
        expect(
          skill,
          `skill goulart-${stage} lacks the pinned bridge locator`,
        ).toContain("npx --yes goulart-sdd@");
      }

      // The bridge resolves the initialized project's backend context
      // through the Goulart-owned composition.
      const context = await runGoulart(
        ["workflow", "context", "--dir", repository],
        { cwd: repository },
      );
      expect(context.exitCode).toBe(0);
      expect(context.stderr).toBe("");
      const envelope = JSON.parse(context.stdout) as {
        contractVersion: number;
        operation: string;
        ok: boolean;
        data: {
          rootPath: string;
          backend: { name: string; version: string };
        };
      };
      expect(envelope).toMatchObject({
        contractVersion: 1,
        operation: "context",
        ok: true,
      });
      expect(envelope.data.rootPath).toBe(repository);
      expect(envelope.data.backend).toEqual({
        name: "openspec",
        version: "1.13.0",
      });
    },
    30_000,
  );

  it(
    "backendPreparationIsOwnedByEngine",
    async () => {
      // project-state "Backend preparation ownership" (TP-107): backend
      // files are created and reconciled by the workflow engine; the
      // three ownership trees stay separate — `.goulart/` carries only
      // the authoritative config, `.opencode/` carries only the adapter
      // manifest payloads (no backend-specific path), and the backend
      // tree carries exactly the engine-managed files, byte-identical to
      // the canonical core assets. A clean re-init reconciles
      // byte-identically with no prompts.
      const repository = await initializeRepository();

      // `.goulart/` carries only the authoritative config.
      expect(
        await listTreeFiles(join(repository, GOULART_CONFIG_DIRECTORY)),
      ).toEqual([GOULART_CONFIG_FILENAME]);

      // `.opencode/` carries exactly the adapter manifest payloads — no
      // backend-specific path is installed under the adapter tree.
      const opencodeFiles = (await listTreeFiles(repository)).filter(
        (relativePath) => relativePath.startsWith(".opencode/"),
      );
      expect(opencodeFiles).toEqual(
        OPENCODE_ADAPTER_ASSET_MANIFEST.map(
          (mapping) => mapping.targetPath,
        ).sort(),
      );

      // The backend tree carries exactly the engine-managed files.
      const schemaAssets = canonicalGoulartSchemaAssets();
      const expectedBackendFiles = [
        BACKEND_CONFIG_MANAGED_PATH,
        ...schemaAssets.relativePaths,
      ].sort();
      const backendFiles = (await listTreeFiles(repository)).filter(
        (relativePath) => relativePath.startsWith("openspec/"),
      );
      expect(backendFiles).toEqual(expectedBackendFiles);

      // The backend files are byte-identical to the canonical core
      // assets: the engine installed them from the core-owned tree.
      const decoder = new TextDecoder();
      for (const expectation of schemaAssets.expectations) {
        const expectedContent =
          typeof expectation.expectedContent === "string"
            ? expectation.expectedContent
            : decoder.decode(expectation.expectedContent);
        expect(
          decoder.decode(
            await readFile(join(repository, expectation.relativePath)),
          ),
          `backend asset ${expectation.relativePath} is not canonical`,
        ).toBe(expectedContent);
      }

      // The required backend directories exist.
      for (const directory of REQUIRED_BACKEND_DIRECTORIES) {
        expect(
          (await stat(join(repository, directory))).isDirectory(),
          `required backend directory ${directory} is missing`,
        ).toBe(true);
      }

      // A clean re-init reconciles byte-identically with no prompts: the
      // engine's reconciliation is deterministic and idempotent.
      const stateBefore = await snapshotRepositoryTree(repository);
      const confirmation = new ScriptedInitConfirmationPrompter(false);
      const reinit = await runGoulart(["init", "--agent", "opencode"], {
        cwd: repository,
        confirmationPrompter: confirmation,
      });
      expect(reinit.exitCode).toBe(0);
      expect(reinit.stderr).toBe("");
      expect(confirmation.requests).toHaveLength(0);
      expect(await snapshotRepositoryTree(repository)).toEqual(stateBefore);
    },
    30_000,
  );

  // ---------------------------------------------------------------------
  // Hand-editability of the authoritative configuration through the real
  // CLI surface (project-state "Goulart configuration is authoritative"
  // and "Hand-editable"; task 9.8 / TP-108 human semantic evaluation
  // correction). The workflow bridge resolves the engine from the
  // discovered `.goulart/config.yaml` on every invocation: a hand-edited
  // unsupported engine is rejected with the structured stable error and
  // no mutation, the valid `openspec` config keeps selecting the
  // configured engine, and the discovery starts at the requested `--dir`
  // and walks ancestors.
  // ---------------------------------------------------------------------

  /** The hand-edited config content selecting the given workflow engine. */
  function handEditedConfig(workflowEngine: string): string {
    return [
      "schema: goulart-sdd",
      "agent: opencode",
      `adapterVersion: ${OPENCODE_ADAPTER_VERSION}`,
      `workflowEngine: ${workflowEngine}`,
      "",
    ].join("\n");
  }

  it(
    "handEditedUnsupportedEngineIsRespected",
    async () => {
      // project-state "Hand-editable" + "Goulart configuration is
      // authoritative": a developer hand-edits `.goulart/config.yaml` to
      // select an unsupported engine; the workflow bridge respects the
      // edit instead of silently composing the default engine — the
      // operation fails with the structured, stable
      // UNSUPPORTED_WORKFLOW_ENGINE error and performs no mutation. This
      // is the regression evidence for the task 9.8 (TP-108) human
      // semantic evaluation FAIL: the command used to return the success
      // envelope with `backend.name: openspec` despite the edited config.
      const repository = await initializeRepository();

      // The baseline: before the hand edit, the initialized repository's
      // context resolves through the configured engine.
      const baseline = await runGoulart(
        ["workflow", "context", "--dir", repository],
        { cwd: repository },
      );
      expect(baseline.exitCode).toBe(0);
      expect(baseline.stderr).toBe("");

      // The hand edit selects an unsupported engine.
      const configPath = join(
        repository,
        GOULART_CONFIG_DIRECTORY,
        GOULART_CONFIG_FILENAME,
      );
      const unsupportedConfig = handEditedConfig("unsupported-engine");
      await writeFile(configPath, unsupportedConfig, "utf8");
      const stateBefore = await snapshotRepositoryTree(repository);

      // The bridge respects the edited configuration: the operation fails
      // with the structured stable error on stderr and a non-zero exit,
      // and the error names the unsupported engine and the supported set.
      const run = await runGoulart(
        ["workflow", "context", "--dir", repository],
        { cwd: repository },
      );
      expect(run.exitCode).not.toBe(0);
      expect(run.stdout).toBe("");
      const envelope = JSON.parse(run.stderr) as {
        contractVersion: number;
        operation: string;
        ok: boolean;
        data?: unknown;
        error?: { code: string; message: string };
      };
      expect(envelope).toMatchObject({
        contractVersion: 1,
        operation: "context",
        ok: false,
        error: { code: "UNSUPPORTED_WORKFLOW_ENGINE" },
      });
      expect(envelope.data).toBeUndefined();
      expect(envelope.error?.message).toContain("unsupported-engine");
      expect(envelope.error?.message).toContain("openspec");

      // No mutation: the failed invocation leaves the edited config and
      // every other managed file byte-identical.
      expect(await readFile(configPath, "utf8")).toBe(unsupportedConfig);
      expect(await snapshotRepositoryTree(repository)).toEqual(stateBefore);
    },
    30_000,
  );

  it(
    "handEditedOpenspecConfigSelectsConfiguredEngine",
    async () => {
      // The same hand-edit flow with the valid `openspec` engine keeps
      // selecting the configured engine through the configuration-driven
      // selection: the context envelope reports the backend identity of
      // the engine named in the hand-edited authoritative configuration.
      const repository = await initializeRepository();

      const configPath = join(
        repository,
        GOULART_CONFIG_DIRECTORY,
        GOULART_CONFIG_FILENAME,
      );
      await writeFile(
        configPath,
        handEditedConfig(DEFAULT_WORKFLOW_ENGINE),
        "utf8",
      );

      const run = await runGoulart(
        ["workflow", "context", "--dir", repository],
        { cwd: repository },
      );
      expect(run.exitCode).toBe(0);
      expect(run.stderr).toBe("");
      const envelope = JSON.parse(run.stdout) as {
        contractVersion: number;
        operation: string;
        ok: boolean;
        data: {
          rootPath: string;
          backend: { name: string; version: string };
        };
      };
      expect(envelope).toMatchObject({
        contractVersion: 1,
        operation: "context",
        ok: true,
      });
      expect(envelope.data.rootPath).toBe(repository);
      expect(envelope.data.backend).toEqual({
        name: "openspec",
        version: "1.13.0",
      });
    },
    30_000,
  );

  it(
    "authoritativeConfigIsDiscoveredFromAncestorsOfTheRequestedDirectory",
    async () => {
      // The authoritative configuration search starts at the requested
      // `--dir` and walks ancestors until `.goulart/config.yaml` is found:
      // an operation against a nested directory is still governed by the
      // repository-root configuration — the hand-edited unsupported
      // engine fails with the same structured stable error instead of
      // composing the default engine for the nested directory.
      const repository = await initializeRepository();
      await writeFile(
        join(
          repository,
          GOULART_CONFIG_DIRECTORY,
          GOULART_CONFIG_FILENAME,
        ),
        handEditedConfig("unsupported-engine"),
        "utf8",
      );
      const nested = join(repository, "planning", "area");
      await mkdir(nested, { recursive: true });

      const run = await runGoulart(
        ["workflow", "context", "--dir", nested],
        { cwd: repository },
      );
      expect(run.exitCode).not.toBe(0);
      expect(run.stdout).toBe("");
      const envelope = JSON.parse(run.stderr) as {
        contractVersion: number;
        operation: string;
        ok: boolean;
        error?: { code: string };
      };
      expect(envelope).toMatchObject({
        contractVersion: 1,
        operation: "context",
        ok: false,
        error: { code: "UNSUPPORTED_WORKFLOW_ENGINE" },
      });
    },
    30_000,
  );
});