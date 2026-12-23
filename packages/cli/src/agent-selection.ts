import { statSync } from "node:fs";
import { join } from "node:path";
import prompts from "prompts";
import {
  CODING_AGENTS,
  findCodingAgent,
  listFunctionalCodingAgents,
  type CodingAgentMetadata,
} from "./agent-catalog.js";

/**
 * Coding-agent selection for the `goulart init` surface.
 *
 * Implements the coding-agent-selection requirements: supported-agent
 * presentation (OpenCode functional, planned agents as experimental
 * placeholders), OpenCode auto-detection from a `.opencode/` directory in
 * the target repository, the no-default fallback when no agent is
 * detected, and actionable rejection of agents without an installed
 * adapter. The selected agent is resolved to catalog metadata and handed
 * to the caller for propagation to the configuration seam.
 *
 * The interactive selection runs through the injectable `AgentPrompter`
 * port: the default implementation uses the `prompts` library, and tests
 * substitute a scripted prompter through the CLI runner seam. This module
 * holds no adapter or backend policy — detection only observes the
 * spec-defined `.opencode/` signal and selection only resolves catalog
 * metadata; adapter installation and backend preparation belong to the
 * later init orchestration tasks.
 */

/** The agent identifier suggested by OpenCode auto-detection. */
const OPENCODE_AGENT_ID = "opencode";

/** The directory whose presence in a target repository signals OpenCode. */
const OPENCODE_CONFIGURATION_DIRECTORY = ".opencode";

/** One agent-selection presentation offered through the port. */
export interface AgentPromptOptions {
  /** The full catalog offered for selection. */
  readonly agents: readonly CodingAgentMetadata[];
  /**
   * Suggested default agent identifier, or `null` when no agent
   * configuration was detected (no-default fallback).
   */
  readonly suggestedAgentId: string | null;
}

/**
 * Injectable interactive selection port: presents one agent-selection
 * prompt and resolves the chosen agent identifier, or `null` when the
 * user cancelled the selection.
 */
export interface AgentPrompter {
  select(options: AgentPromptOptions): Promise<string | null>;
}

/**
 * Outcome of the coding-agent selection flow for one init invocation:
 *
 * - `selected` — a functional agent was chosen; `agentId` propagates to
 *   the configuration seam;
 * - `unimplemented` — an agent without an installed adapter was chosen;
 *   `message` is the actionable rejection explanation;
 * - `unsupported` — an identifier outside the supported catalog was
 *   chosen; `message` is the actionable rejection explanation;
 * - `cancelled` — the selection was cancelled; `message` explains that
 *   initialization did not run.
 */
export type AgentSelectionResult =
  | { readonly kind: "selected"; readonly agentId: string }
  | {
      readonly kind: "unimplemented";
      readonly agentId: string;
      readonly message: string;
    }
  | {
      readonly kind: "unsupported";
      readonly agentId: string;
      readonly message: string;
    }
  | { readonly kind: "cancelled"; readonly message: string };

/** Ports of the coding-agent selection flow. */
export interface AgentSelectionFlowDeps {
  /** Validated initialization target directory. */
  readonly rootPath: string;
  /** Injectable interactive selection port. */
  readonly prompter: AgentPrompter;
  /** stdout writer for the supported-agent presentation. */
  readonly stdout: (chunk: string) => void;
}

/** Auto-detection result of existing agent configuration. */
export interface AgentDetection {
  /**
   * Suggested default agent identifier, or `null` when no agent
   * configuration was detected.
   */
  readonly suggestedAgentId: string | null;
}

/**
 * Detects existing agent configuration in the target repository. The
 * coding-agent-selection spec defines the v0.2 detection signal: a
 * `.opencode/` directory in the target repository suggests OpenCode as
 * the default selection. When no signal is found the result carries no
 * default, so the selection is presented without a default fallback.
 */
export function detectConfiguredAgent(rootPath: string): AgentDetection {
  try {
    const stats = statSync(join(rootPath, OPENCODE_CONFIGURATION_DIRECTORY));
    if (stats.isDirectory()) {
      return { suggestedAgentId: OPENCODE_AGENT_ID };
    }
  } catch {
    // No `.opencode/` entry at the target root: no agent detected.
  }
  return { suggestedAgentId: null };
}

/** Renders one catalog entry for the presentation and prompt choices. */
function describeAgentChoice(agent: CodingAgentMetadata): string {
  return agent.status === "functional"
    ? `${agent.label} (functional)`
    : `${agent.label} (experimental, not yet implemented)`;
}

/**
 * Formats the supported-agent presentation printed before the selection
 * prompt: the detected default suggestion (when one exists) followed by
 * the full catalog with each agent's functional/experimental status.
 */
export function formatAgentCatalog(detection: AgentDetection): string {
  const lines: string[] = [];
  if (detection.suggestedAgentId !== null) {
    const suggested = findCodingAgent(detection.suggestedAgentId);
    lines.push(
      `Detected ${OPENCODE_CONFIGURATION_DIRECTORY}/ in the target repository; ${suggested?.label ?? detection.suggestedAgentId} is the suggested default selection.`,
    );
  }
  lines.push("Supported coding agents:");
  for (const agent of CODING_AGENTS) {
    lines.push(`  ${describeAgentChoice(agent)}`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * The default interactive selection port: the real `prompts` selection
 * built from the centralized catalog. A suggested default becomes the
 * initial choice; a cancelled prompt resolves `null` so the caller can
 * report an actionable error.
 */
export const promptsAgentPrompter: AgentPrompter = {
  async select(options: AgentPromptOptions): Promise<string | null> {
    const choices = options.agents.map((agent) => ({
      title: describeAgentChoice(agent),
      value: agent.id,
    }));
    const suggestedIndex =
      options.suggestedAgentId === null
        ? -1
        : choices.findIndex((choice) => choice.value === options.suggestedAgentId);
    const answers = await prompts([
      {
        type: "select",
        name: "agent",
        message: "Select your coding agent",
        choices,
        // prompts' select uses the initial choice index; no index is set
        // when no default was detected (no-default fallback).
        ...(suggestedIndex >= 0 ? { initial: suggestedIndex } : {}),
      },
    ]);
    return typeof answers.agent === "string" ? answers.agent : null;
  },
};

/** The actionable rejection message for an agent without an installed adapter. */
function describeUnimplementedAgent(agentId: string): string {
  const functionalLabels = listFunctionalCodingAgents()
    .map((functional) => functional.label)
    .join(", ");
  return `the coding agent "${agentId}" is not yet supported: only agents with an installed adapter are functional, and this release provides ${functionalLabels}. Select a functional agent to continue.`;
}

/** The actionable rejection message for an identifier outside the catalog. */
function describeUnknownAgent(agentId: string): string {
  const supportedLabels = CODING_AGENTS.map((agent) => agent.label).join(", ");
  const functionalLabels = listFunctionalCodingAgents()
    .map((functional) => functional.label)
    .join(", ");
  return `the coding agent "${agentId}" is not a supported coding agent. Supported coding agents: ${supportedLabels}. Only agents with an installed adapter are functional, and this release provides ${functionalLabels}. Re-run goulart init --agent <id> with a functional agent, or omit --agent to choose interactively.`;
}

/**
 * Resolves one selected agent identifier against the catalog into a
 * functional selection, an actionable unimplemented-agent rejection, or an
 * actionable unknown-agent rejection. Shared by the interactive selection
 * and the no-prompt `--agent` flag path so both enforce the identical
 * functional-agent contract.
 */
function resolveSelectedAgent(selectedId: string): AgentSelectionResult {
  const agent = findCodingAgent(selectedId);
  if (agent === undefined) {
    return {
      kind: "unsupported",
      agentId: selectedId,
      message: describeUnknownAgent(selectedId),
    };
  }
  if (agent.status !== "functional") {
    return {
      kind: "unimplemented",
      agentId: selectedId,
      message: describeUnimplementedAgent(selectedId),
    };
  }
  return { kind: "selected", agentId: agent.id };
}

/**
 * Resolves the no-prompt `--agent <id>` selection path (goulart-init "Agent
 * specified via flag"): the agent is resolved from the supported-agent
 * catalog without any presentation or prompt. Unknown identifiers and
 * agents without an installed adapter are rejected with the same actionable
 * contract as the interactive selection.
 */
export function resolveAgentFlag(agentId: string): AgentSelectionResult {
  return resolveSelectedAgent(agentId);
}

/**
 * Runs the coding-agent selection flow for one validated init target:
 * detects existing agent configuration, presents the supported-agent
 * catalog, resolves the selection through the injectable port, and maps
 * the outcome to a functional selection, an actionable unimplemented-agent
 * rejection, or an actionable cancelled-selection report. Only functional
 * agents (agents with an installed adapter) can be selected; selecting an
 * experimental placeholder is rejected with an explanation.
 */
export async function selectCodingAgent(
  deps: AgentSelectionFlowDeps,
): Promise<AgentSelectionResult> {
  const detection = detectConfiguredAgent(deps.rootPath);
  deps.stdout(formatAgentCatalog(detection));

  const selectedId = await deps.prompter.select({
    agents: CODING_AGENTS,
    suggestedAgentId: detection.suggestedAgentId,
  });

  if (selectedId === null) {
    return {
      kind: "cancelled",
      message:
        "no coding agent was selected, so initialization did not run. Re-run goulart init and choose a coding agent.",
    };
  }

  return resolveSelectedAgent(selectedId);
}