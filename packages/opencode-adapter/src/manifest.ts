/**
 * The single OpenCode adapter installation manifest.
 *
 * This manifest is the adapter's only knowledge of the OpenCode runtime
 * layout: it maps canonical core methodology payloads (owned by
 * `@goulart-sdd/core`) onto OpenCode's native v0.2 discovery locations. The
 * adapter holds no methodology content of its own — the installer renders
 * each canonical payload through the single centralized adapter-version
 * substitution and writes exactly those bytes, so installed payloads stay
 * byte-identical to the core-owned rendered sources (opencode-adapter spec
 * "Adapter assets preserve core ownership"; design.md "OpenCode adapter
 * boundary" / "Runtime manifest").
 */

/** OpenCode native commands location for the v0.2 adapter. */
export const OPENCODE_COMMANDS_DIRECTORY = ".opencode/commands";

/** OpenCode native skills location for the v0.2 adapter. */
export const OPENCODE_SKILLS_DIRECTORY = ".opencode/skills";

/** The five canonical Goulart lifecycle stages the adapter maps. */
export const OPENCODE_ADAPTER_STAGES = [
  "plan",
  "review",
  "apply",
  "verify",
  "archive",
] as const;

/** One manifest entry: a canonical core payload and its OpenCode target. */
export interface OpenCodeAdapterAssetMapping {
  /** Canonical logical asset path within the core-owned asset tree. */
  readonly sourceLogicalPath: string;
  /** Installation target path relative to the initialization target root. */
  readonly targetPath: string;
}

function commandMapping(stage: string): OpenCodeAdapterAssetMapping {
  return Object.freeze({
    sourceLogicalPath: `methodology/commands/goulart-${stage}.md`,
    targetPath: `${OPENCODE_COMMANDS_DIRECTORY}/goulart-${stage}.md`,
  });
}

function skillMapping(stage: string): OpenCodeAdapterAssetMapping {
  return Object.freeze({
    sourceLogicalPath: `methodology/skills/goulart-${stage}/SKILL.md`,
    targetPath: `${OPENCODE_SKILLS_DIRECTORY}/goulart-${stage}/SKILL.md`,
  });
}

/**
 * The one manifest driving adapter installation: the five canonical commands
 * and the five canonical skills, in deterministic lifecycle-stage order.
 */
export const OPENCODE_ADAPTER_ASSET_MANIFEST: readonly OpenCodeAdapterAssetMapping[] =
  Object.freeze([
    ...OPENCODE_ADAPTER_STAGES.map(commandMapping),
    ...OPENCODE_ADAPTER_STAGES.map(skillMapping),
  ]);
