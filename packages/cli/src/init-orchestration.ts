import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import prompts from "prompts";
import { Document } from "yaml";
import {
  DEFAULT_WORKFLOW_ENGINE,
  GOULART_CONFIG_DIRECTORY,
  GOULART_CONFIG_FILENAME,
  GOULART_CONFIG_MANAGED_PATH,
  WorkflowService,
  authorizeManagedFileOverwrites,
  buildManagedFileInventory,
  createFileSystemManagedFileStateProvider,
  planSafeReinit,
  type GoulartConfig,
  type ManagedFileConflict,
  type SafeReinitConfirmationReason,
} from "@goulart-sdd/core";
import {
  BackendPreparationConflictError,
  canonicalGoulartSchemaAssets,
  resolveWorkflowEngine,
} from "@goulart-sdd/openspec-engine";
import {
  OPENCODE_ADAPTER_VERSION,
  OPENCODE_ADAPTER_CONFLICT_RESOLUTIONS,
  installOpenCodeAdapterAssets,
  type OpenCodeAdapterConflictResolution,
  type OpenCodeAdapterInstallResult,
} from "@goulart-sdd/opencode-adapter";
import type { InitOrchestrator, InitTarget } from "./init.js";

/**
 * The `goulart init` initialization orchestration (Task 7.7 config step;
 * Task 7.8 full composition).
 *
 * The default orchestration composes the complete Goulart runtime in three
 * deterministic steps (goulart-init "init command scaffolds the complete
 * Goulart runtime"; design.md "Runtime manifest"):
 *
 * 1. the authoritative `.goulart/config.yaml` — the Goulart-owned source
 *    of truth for `schema`, `agent`, `adapterVersion`, and
 *    `workflowEngine` (design.md "Configuration ownership"; project-state
 *    spec "Configuration file format" and "Goulart configuration is
 *    authoritative") — under the safe re-initialization policy owned by
 *    core (safe-initialization spec "Re-init detects existing
 *    installation", "User changes are preserved", "Init is idempotent for
 *    unmodified state", and "Config schema evolution is acknowledged";
 *    goulart-init "Config file preserved on re-init");
 * 2. the self-contained OpenCode runtime — the five canonical commands
 *    and skills at OpenCode's native paths — installed by the adapter
 *    package's manifest-driven installer (opencode-adapter "OpenCode
 *    adapter files are installed" and "Adapter runtime is self-contained");
 * 3. backend preparation delegated to the workflow engine selected by the
 *    authoritative configuration (goulart-init "init prepares the selected
 *    backend"; openspec-engine "OpenSpecEngine prepares backend-owned
 *    assets"), through the core `WorkflowService` entry point.
 *
 * No policy is duplicated here:
 *
 * - the managed-file inventory, content-hash state provider, existing-
 *   installation detection, config compatibility classification, per-file
 *   conflict decisions, and the composed safe re-init decision come from
 *   the core config/safe-init services;
 * - explicit re-init confirmations are recorded through the core
 *   overwrite-authorization policy;
 * - the `schema` identifier is derived from the canonical methodology asset
 *   tree through the engine package's public contract, the `adapterVersion`
 *   identifier comes from the adapter package's single version source, and
 *   the `workflowEngine` identifier resolves through the core default;
 * - the adapter payload bytes, target paths, and adapter-asset conflict
 *   decisions come from the adapter installer on the core managed-file
 *   policy, with one explicit per-file decision for every user-modified
 *   adapter file through the injectable resolver port;
 * - every backend path, reconciliation rule, and backend process execution
 *   stays inside the engine package: the CLI reaches it only through the
 *    configuration-driven engine selection seam and the core
 *    `WorkflowService` contract.
 *
 * Every prompt stays behind the injectable ports so tests never reach the
 * interactive UI.
 */

/** One re-init confirmation request presented to the user. */
export interface InitConfirmationRequest {
  /** Absolute path of the target being re-initialized. */
  readonly rootPath: string;
  /**
   * Stable core reason codes explaining why re-init requires explicit
   * confirmation (sorted); from the core safe re-init decision.
   */
  readonly reasons: readonly SafeReinitConfirmationReason[];
  /**
   * Compatibility issues of the existing config, from the core config
   * compatibility classification; empty unless the config is incompatible.
   */
  readonly configIssues: readonly string[];
  /** Modified managed files awaiting explicit confirmation. */
  readonly conflicts: readonly ManagedFileConflict[];
  /**
   * Current `.goulart/config.yaml` content, or `undefined` when absent.
   * Shown to the user so the prompt presents what would be overwritten.
   */
  readonly currentConfigContent: string | undefined;
  /** Canonical config content written when the confirmation is granted. */
  readonly canonicalConfigContent: string;
}

/**
 * Injectable re-init confirmation port: resolves whether the user confirmed
 * overwriting the existing managed state. A `false` (or cancelled) decision
 * preserves everything until confirmed.
 */
export interface InitConfirmationPrompter {
  confirm(request: InitConfirmationRequest): Promise<boolean>;
}

/**
 * The default interactive confirmation port: the real `prompts` confirm
 * built on the request. The orchestration prints the confirmation context
 * (reasons and the current vs canonical config content) before asking, so
 * this port stays a single question and the default answer is decline.
 */
export const promptsInitConfirmationPrompter: InitConfirmationPrompter = {
  async confirm(request: InitConfirmationRequest): Promise<boolean> {
    const answers = await prompts([
      {
        type: "confirm",
        name: "confirmed",
        message: `Re-initialize ${request.rootPath} and overwrite the existing Goulart configuration?`,
        initial: false,
      },
    ]);
    return answers.confirmed === true;
  },
};

/** One user-modified adapter asset awaiting an explicit per-file decision. */
export interface InitAdapterConflictRequest {
  /** Absolute path of the target being initialized. */
  readonly rootPath: string;
  /**
   * Core managed-file conflict evidence for the modified adapter file
   * (content hashes, never timestamps), from the adapter installer.
   */
  readonly conflict: ManagedFileConflict;
}

/**
 * Injectable per-file decision port for user-modified adapter assets
 * (opencode-adapter "Existing adapter files are handled safely";
 * safe-initialization "Modified adapter files preserved": re-init prompts
 * the user for that file specifically). The orchestrator drives the port
 * once per modified adapter file the installer reports; the returned
 * decision (overwrite/keep/skip) is recorded by the adapter installer
 * through the core managed-file policy.
 */
export interface InitAdapterConflictResolver {
  /** Resolves the explicit decision for one modified adapter file. */
  resolve(
    request: InitAdapterConflictRequest,
  ): Promise<OpenCodeAdapterConflictResolution>;
}

function isAdapterConflictResolution(
  value: unknown,
): value is OpenCodeAdapterConflictResolution {
  return (
    typeof value === "string" &&
    (OPENCODE_ADAPTER_CONFLICT_RESOLUTIONS as readonly string[]).includes(value)
  );
}

/**
 * The default interactive per-file decision port: the real `prompts`
 * selection built on the conflict evidence. The safe default preserves the
 * user-modified file; a cancelled prompt also resolves to `keep`.
 */
export const promptsInitAdapterConflictResolver: InitAdapterConflictResolver = {
  async resolve(
    request: InitAdapterConflictRequest,
  ): Promise<OpenCodeAdapterConflictResolution> {
    const answers = await prompts([
      {
        type: "select",
        name: "resolution",
        message:
          `Adapter file ${request.conflict.relativePath} was modified. ` +
          "Choose what to do with it:",
        choices: [
          {
            title: "Overwrite with the packaged version",
            value: "overwrite",
          },
          { title: "Keep the modified file", value: "keep" },
          { title: "Skip this file (leave it modified)", value: "skip" },
        ],
        // The safe default preserves the user-modified file.
        initial: 1,
      },
    ]);
    return isAdapterConflictResolution(answers.resolution)
      ? answers.resolution
      : "keep";
  },
};

/** The authoritative config values and their deterministic YAML content. */
export interface AuthoritativeGoulartConfig {
  /** The validated config contract values for the selected agent. */
  readonly config: GoulartConfig;
  /** The exact YAML content written for the config file. */
  readonly content: string;
}

/**
 * Builds the authoritative `.goulart/config.yaml` values for one selected
 * coding agent.
 *
 * Every identifier comes from its existing single source — the canonical
 * Goulart schema from the core-owned asset tree (through the engine
 * package's public derivation), the adapter version from the adapter
 * package, and the workflow engine from the core default — so the config
 * never hard-codes or duplicates product policy. The content is serialized
 * as plain, human-readable YAML in the documented field order and is
 * deterministic: identical inputs always produce byte-identical content
 * (safe-initialization "Init is idempotent for unmodified state").
 */
export function buildAuthoritativeGoulartConfig(
  agent: string,
): AuthoritativeGoulartConfig {
  const config: GoulartConfig = {
    schema: canonicalGoulartSchemaAssets().schemaName,
    agent,
    adapterVersion: OPENCODE_ADAPTER_VERSION,
    workflowEngine: DEFAULT_WORKFLOW_ENGINE,
  };

  const document = new Document();
  document.set("schema", config.schema);
  document.set("agent", config.agent);
  document.set("adapterVersion", config.adapterVersion);
  document.set("workflowEngine", config.workflowEngine);

  return Object.freeze({
    config: Object.freeze(config),
    content: document.toString(),
  });
}

/** The output and interactive ports of the init orchestration. */
export interface InitOrchestratorDeps {
  /** stdout writer; initialization progress and prompts context go here. */
  readonly stdout: (chunk: string) => void;
  /** Injectable re-init confirmation port. */
  readonly confirmationPrompter: InitConfirmationPrompter;
  /**
   * Injectable per-file decision port for user-modified adapter assets;
   * unspecified resolvers fall back to the default `prompts`-backed
   * resolver. Tests substitute a scripted resolver through this seam.
   */
  readonly adapterConflictResolver?: InitAdapterConflictResolver;
}

/**
 * Creates the default init orchestrator for one invocation's ports. The
 * orchestrator composes the complete runtime: the authoritative
 * configuration step under the core safe re-init policy (Task 7.7), the
 * adapter installation of the self-contained OpenCode runtime, and the
 * engine-delegated backend preparation (Task 7.8).
 */
export function createInitOrchestrator(
  deps: InitOrchestratorDeps,
): InitOrchestrator {
  return {
    async run(target: InitTarget): Promise<void> {
      // Step 1 (Task 7.7): the authoritative `.goulart/config.yaml` under
      // the core safe re-init policy. A declined re-init confirmation
      // throws here, so no adapter or backend step runs for the target.
      const authoritative = await runAuthoritativeConfigStep(target, deps);

      // Step 2 (Task 7.8): the self-contained OpenCode runtime — the
      // five canonical commands and skills installed by the adapter
      // package under the core managed-file conflict policy.
      await runAdapterInstallationStep(target, deps);

      // Step 3 (Task 7.8): backend preparation delegated to the workflow
      // engine selected by the authoritative configuration.
      await runBackendPreparationStep(target, deps, authoritative.config);

      deps.stdout(`Initialized Goulart SDD in ${target.rootPath}.\n`);
    },
  };
}

async function readOptionalUtf8File(
  filePath: string,
): Promise<string | undefined> {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

/**
 * The Task 7.7 orchestration step: create or reconcile the authoritative
 * `.goulart/config.yaml` for the selected agent, and return the
 * authoritative values for the later composition steps.
 *
 * The core safe re-init decision decides whether the run may proceed
 * silently: an existing installation is reported; a clean re-init (no
 * modified files, compatible or absent config) reconciles byte-identically
 * without prompts; an incompatible config or modified managed files require
 * explicit confirmation, which is recorded through the core overwrite-
 * authorization policy before anything is written. A declined confirmation
 * preserves every modified file unchanged and fails the invocation with one
 * actionable error — the installation is never silently reset, and no later
 * composition step runs.
 */
async function runAuthoritativeConfigStep(
  target: InitTarget,
  deps: InitOrchestratorDeps,
): Promise<AuthoritativeGoulartConfig> {
  const configPath = join(
    target.rootPath,
    GOULART_CONFIG_DIRECTORY,
    GOULART_CONFIG_FILENAME,
  );
  const currentConfigContent = await readOptionalUtf8File(configPath);
  const authoritative = buildAuthoritativeGoulartConfig(target.agent);

  // The core managed-file policy owns detection, compatibility, and the
  // per-file conflict decision; the CLI only drives it and the prompts.
  const inventory = buildManagedFileInventory([
    {
      relativePath: GOULART_CONFIG_MANAGED_PATH,
      kind: "goulart-config",
      expectedContent: authoritative.content,
    },
  ]);
  const provider = createFileSystemManagedFileStateProvider(target.rootPath);
  const plan = await planSafeReinit({
    inventory,
    provider,
    goulartConfigContent: currentConfigContent,
  });

  if (plan.detection.installed) {
    deps.stdout(`Goulart is already installed in ${target.rootPath}.\n`);
  }

  if (plan.requiresConfirmation) {
    const request: InitConfirmationRequest = {
      rootPath: target.rootPath,
      reasons: plan.reasons,
      configIssues: plan.configCompatibility.issues,
      conflicts: plan.conflicts.conflicts,
      currentConfigContent,
      canonicalConfigContent: authoritative.content,
    };
    deps.stdout(formatReinitConfirmationContext(request));

    const confirmed = await deps.confirmationPrompter.confirm(request);
    // The explicit confirmation is recorded through the core
    // overwrite-authorization policy: only confirmed files may be
    // overwritten, everything else stays preserved-until-confirmed.
    const authorization = authorizeManagedFileOverwrites(
      plan.conflicts,
      confirmed
        ? plan.conflicts.conflicts.map((conflict) => conflict.relativePath)
        : [],
    );
    const preserved = authorization.decisions.filter(
      (decision) => decision.authorization === "preserved-until-confirmed",
    );
    if (preserved.length > 0) {
      throw new Error(
        `re-initialization was not confirmed, so the existing managed file(s) ` +
          `(${preserved.map((decision) => decision.relativePath).join(", ")}) ` +
          `were preserved unchanged. Re-run goulart init and confirm the ` +
          `overwrite to re-initialize, or keep the current configuration as is.`,
      );
    }
  }

  await mkdir(dirname(configPath), { recursive: true });
  await writeFile(configPath, authoritative.content, "utf8");

  deps.stdout(
    `Wrote ${GOULART_CONFIG_MANAGED_PATH} ` +
      `(schema: ${authoritative.config.schema}, ` +
      `agent: ${authoritative.config.agent}, ` +
      `adapterVersion: ${authoritative.config.adapterVersion}, ` +
      `workflowEngine: ${authoritative.config.workflowEngine}).\n`,
  );

  return authoritative;
}

/**
 * The Task 7.8 orchestration step: install the self-contained OpenCode
 * runtime — the five canonical commands and five canonical skills at
 * OpenCode's native paths — through the adapter package's manifest-driven
 * installer (opencode-adapter "OpenCode adapter files are installed",
 * "Adapter assets preserve core ownership", and "Adapter runtime is
 * self-contained"; design.md "OpenCode adapter boundary").
 *
 * No adapter policy lives here: payload bytes, target paths, and the
 * content-hash conflict decisions come from the adapter installer on top
 * of the core managed-file policy. Every user-modified adapter file
 * receives one explicit per-file decision (overwrite/keep/skip) through
 * the injectable resolver port — the `prompts` default — and kept/skipped
 * files are reported without ever being overwritten silently
 * (safe-initialization "Modified adapter files preserved"). The installed
 * runtime carries no upstream `openspec-*`/`opsx-*` dependency because the
 * installer only maps the core-owned canonical payloads (task 6.3).
 */
async function runAdapterInstallationStep(
  target: InitTarget,
  deps: InitOrchestratorDeps,
): Promise<void> {
  const conflictResolver =
    deps.adapterConflictResolver ?? promptsInitAdapterConflictResolver;

  const result: OpenCodeAdapterInstallResult =
    await installOpenCodeAdapterAssets({
      targetRoot: target.rootPath,
      conflictPrompt: (conflict) =>
        conflictResolver.resolve({ rootPath: target.rootPath, conflict }),
    });

  deps.stdout(
    `Installed the OpenCode adapter runtime: ${result.written.length} file(s) ` +
      `written, ${result.unchanged.length} already canonical.\n`,
  );
  if (result.conflicts.length > 0) {
    deps.stdout(
      `Preserved user-modified adapter file(s): ` +
        `${result.conflicts.join(", ")}.\n`,
    );
  }
}

/**
 * The Task 7.8 orchestration step: delegate backend preparation to the
 * workflow engine selected by the authoritative configuration (goulart-init
 * "init prepares the selected backend": the Goulart schema, templates, and
 * backend configuration are prepared and the workflow bridge can resolve
 * the backend).
 *
 * The CLI holds no backend policy and no backend paths: the engine is
 * composed through the engine package's configuration-driven selection
 * seam (project-state "Goulart configuration is authoritative" — the
 * engine selection comes from the authoritative config, never from
 * backend-owned configuration), and every backend operation runs through
 * the core `WorkflowService` entry point. A backend that cannot be
 * prepared fails the invocation with one actionable error; user-modified
 * managed backend files stay preserved untouched (safe-initialization
 * "Modified backend assets preserved"; the engine's preserve-and-report
 * contract from task 5.6).
 */
async function runBackendPreparationStep(
  target: InitTarget,
  deps: InitOrchestratorDeps,
  config: GoulartConfig,
): Promise<void> {
  const service = new WorkflowService(resolveWorkflowEngine(config));

  const preparation = await service
    .prepare({ rootPath: target.rootPath })
    .catch((error: unknown) => {
      throw describeBackendPreparationFailure(error, target);
    });

  deps.stdout(
    `Prepared and verified the ${preparation.schemaName} backend schema and ` +
      `templates (${preparation.managedFiles.length} managed file(s)).\n`,
  );
}

/**
 * Maps one backend-preparation failure to one actionable error. The
 * preserved-modified-file conflict is reported with the exact preserved
 * files and the v0.2 resolution path (the engine never overwrites a
 * modified managed backend file, so the user resolves those files before
 * re-running init); every other failure propagates unchanged so the
 * command surface's centralized error formatting reports it.
 */
function describeBackendPreparationFailure(
  error: unknown,
  target: InitTarget,
): Error {
  if (error instanceof BackendPreparationConflictError) {
    const preserved = error.details.conflicts.map(
      (conflict) => conflict.relativePath,
    );
    return new Error(
      `backend preparation of "${target.rootPath}" preserved the ` +
        `user-modified backend file(s) ${preserved.join(", ")} instead of ` +
        "overwriting them. Review or revert those files and re-run " +
        "goulart init; modified managed backend files are never " +
        "overwritten silently.",
    );
  }
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Formats the confirmation context printed before the re-init prompt: the
 * stable confirmation reasons plus the current and canonical config
 * content, so the user sees exactly what would be overwritten (safe-
 * initialization "Modified config preserved" — prompt before overwriting
 * and show the diff).
 */
function formatReinitConfirmationContext(
  request: InitConfirmationRequest,
): string {
  const lines: string[] = [
    "Re-initialization requires confirmation before overwriting:",
  ];
  for (const reason of request.reasons) {
    if (reason === "config-incompatible") {
      lines.push(
        `  - the existing ${GOULART_CONFIG_MANAGED_PATH} is incompatible with this package version:`,
      );
      for (const issue of request.configIssues) {
        lines.push(`      * ${issue}`);
      }
    } else {
      lines.push(
        `  - modified managed files: ${request.conflicts
          .map((conflict) => conflict.relativePath)
          .join(", ")}`,
      );
    }
  }
  lines.push(`Current ${GOULART_CONFIG_MANAGED_PATH}:`);
  lines.push("---");
  lines.push(request.currentConfigContent ?? "(absent)");
  if (
    request.currentConfigContent !== undefined &&
    !request.currentConfigContent.endsWith("\n")
  ) {
    lines.push("");
  }
  lines.push("---");
  lines.push("Content written when confirmed:");
  lines.push("---");
  lines.push(request.canonicalConfigContent);
  lines.push("---");
  return `${lines.join("\n")}\n`;
}