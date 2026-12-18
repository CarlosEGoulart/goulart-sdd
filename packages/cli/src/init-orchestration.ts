import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import prompts from "prompts";
import { Document } from "yaml";
import {
  DEFAULT_WORKFLOW_ENGINE,
  GOULART_CONFIG_DIRECTORY,
  GOULART_CONFIG_FILENAME,
  GOULART_CONFIG_MANAGED_PATH,
  authorizeManagedFileOverwrites,
  buildManagedFileInventory,
  createFileSystemManagedFileStateProvider,
  planSafeReinit,
  type GoulartConfig,
  type ManagedFileConflict,
  type SafeReinitConfirmationReason,
} from "@goulart-sdd/core";
import { canonicalGoulartSchemaAssets } from "@goulart-sdd/openspec-engine";
import { OPENCODE_ADAPTER_VERSION } from "@goulart-sdd/opencode-adapter";
import type { InitOrchestrator, InitTarget } from "./init.js";

/**
 * The `goulart init` initialization orchestration (Task 7.7).
 *
 * The default orchestration creates the authoritative
 * `.goulart/config.yaml` — the Goulart-owned source of truth for `schema`,
 * `agent`, `adapterVersion`, and `workflowEngine` (design.md "Configuration
 * ownership"; project-state spec "Configuration file format" and "Goulart
 * configuration is authoritative") — under the safe re-initialization
 * policy owned by core (safe-initialization spec "Re-init detects existing
 * installation", "User changes are preserved", "Init is idempotent for
 * unmodified state", and "Config schema evolution is acknowledged";
 * goulart-init "Config file preserved on re-init").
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
 *   the `workflowEngine` identifier resolves through the core default.
 *
 * Adapter installation and backend-preparation composition belong to
 * Task 7.8; this orchestration stays config-scoped and keeps every prompt
 * behind the injectable ports so tests never reach the interactive UI.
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
}

/**
 * Creates the default init orchestrator for one invocation's ports. The
 * orchestrator runs the authoritative configuration step under the core
 * safe re-init policy; Task 7.8 extends it with adapter installation and
 * backend preparation.
 */
export function createInitOrchestrator(
  deps: InitOrchestratorDeps,
): InitOrchestrator {
  return {
    async run(target: InitTarget): Promise<void> {
      await runAuthoritativeConfigStep(target, deps);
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
 * `.goulart/config.yaml` for the selected agent.
 *
 * The core safe re-init decision decides whether the run may proceed
 * silently: an existing installation is reported; a clean re-init (no
 * modified files, compatible or absent config) reconciles byte-identically
 * without prompts; an incompatible config or modified managed files require
 * explicit confirmation, which is recorded through the core overwrite-
 * authorization policy before anything is written. A declined confirmation
 * preserves every modified file unchanged and fails the invocation with one
 * actionable error — the installation is never silently reset.
 */
async function runAuthoritativeConfigStep(
  target: InitTarget,
  deps: InitOrchestratorDeps,
): Promise<void> {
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

  deps.stdout(`Initialized Goulart SDD in ${target.rootPath}.\n`);
  deps.stdout(
    `Wrote ${GOULART_CONFIG_MANAGED_PATH} ` +
      `(schema: ${authoritative.config.schema}, ` +
      `agent: ${authoritative.config.agent}, ` +
      `adapterVersion: ${authoritative.config.adapterVersion}, ` +
      `workflowEngine: ${authoritative.config.workflowEngine}).\n`,
  );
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