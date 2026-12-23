/**
 * Centralized coding-agent metadata for the `goulart init` surface.
 *
 * coding-agent-selection spec "Agent selection presents supported
 * options": only agents with installed adapters are functional; other
 * agents are display-only placeholders marked experimental. This module is
 * the single definition of which coding agents the initializer presents
 * and which of them are functional in the current release. The planned
 * agents mirror the product documentation's supported-agent table (the
 * OpenCode reference adapter plus the planned Claude Code, Codex, Cursor,
 * and Generic adapters); they become functional only when a later release
 * installs their adapters.
 */

/** Presentation status of a coding agent in the selection catalog. */
export type CodingAgentStatus = "functional" | "experimental";

/** One coding agent entry of the selection catalog. */
export interface CodingAgentMetadata {
  /** Stable agent identifier recorded as the `agent` config value. */
  readonly id: string;
  /** Human-readable agent name shown in the selection presentation. */
  readonly label: string;
  /** Whether the agent has an installed adapter in this release. */
  readonly status: CodingAgentStatus;
}

/**
 * The coding-agent catalog presented by `goulart init`: OpenCode is the
 * only functional agent; the planned agents are experimental placeholders.
 */
export const CODING_AGENTS: readonly CodingAgentMetadata[] = [
  { id: "opencode", label: "OpenCode", status: "functional" },
  { id: "claude-code", label: "Claude Code", status: "experimental" },
  { id: "codex", label: "Codex", status: "experimental" },
  { id: "cursor", label: "Cursor", status: "experimental" },
  { id: "generic", label: "Generic", status: "experimental" },
];

/** Looks up one catalog entry by agent identifier. */
export function findCodingAgent(
  id: string,
): CodingAgentMetadata | undefined {
  return CODING_AGENTS.find((agent) => agent.id === id);
}

/** The functional coding agents of this release. */
export function listFunctionalCodingAgents(): readonly CodingAgentMetadata[] {
  return CODING_AGENTS.filter((agent) => agent.status === "functional");
}