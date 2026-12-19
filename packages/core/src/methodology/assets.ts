import { GENERATED_CANONICAL_METHODOLOGY_ASSET_CONTENT } from "./generated-canonical-methodology-assets.js";

/**
 * Canonical Goulart methodology assets owned by core.
 *
 * The canonical source tree is `packages/core/assets/`; logical asset paths
 * are relative to that tree. The exported bytes are generated verbatim from
 * that tree by `packages/core/scripts/generate-methodology-assets.mjs` and
 * inlined into the generated module, so this API is bundle-safe, pure, and
 * deterministic: identical input tree always yields identical output bytes.
 *
 * Canonical payload set (19 assets):
 * - five commands: `methodology/commands/goulart-{plan,review,apply,verify,archive}.md`
 * - five skills: `methodology/skills/goulart-{plan,review,apply,verify,archive}/SKILL.md`
 * - the Goulart schema and its eight templates, keyed under the canonical
 *   schema asset family (the backend install mapping is owned by the engine)
 *
 * Install mappings owned by downstream consumers (adapter installer and
 * backend preparation) — adapters copy these bytes and only add
 * OpenCode-specific paths/wrappers; they never redefine the methodology:
 * - `methodology/commands/<name>` -> `.opencode/commands/<name>`
 * - `methodology/skills/<dir>/SKILL.md` -> `.opencode/skills/<dir>/SKILL.md`
 * - canonical schema family assets -> the backend schema directory family,
 *   one-to-one (only the engine knows the backend install paths)
 */

/** Canonical methodology payloads keyed by logical asset path, as exact UTF-8 bytes. */
export type CanonicalMethodologyAssets = Readonly<Record<string, Uint8Array>>;

/**
 * Token reserved in canonical payload content for adapter-version
 * substitution. Canonical payloads MAY embed this token where an installed
 * instruction references a versioned Goulart package; installers MUST
 * substitute it through `substituteCanonicalAssetVersion` with the installed
 * adapter version instead of hand-rolling replacement logic.
 */
export const CANONICAL_ASSET_VERSION_TOKEN = "__GOULART_ADAPTER_VERSION__";

const utf8Encoder = new TextEncoder();

function compareLogicalPaths(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

/**
 * Returns the canonical methodology payloads owned by core, keyed by logical
 * asset path. Every call derives fresh bytes from the frozen generated
 * module; repeated calls are byte-identical.
 */
export function getCanonicalMethodologyAssets(): CanonicalMethodologyAssets {
  const assets: Record<string, Uint8Array> = {};
  const entries = Object.entries(
    GENERATED_CANONICAL_METHODOLOGY_ASSET_CONTENT,
  ).sort(([left], [right]) => compareLogicalPaths(left, right));
  for (const [logicalPath, content] of entries) {
    assets[logicalPath] = utf8Encoder.encode(content);
  }
  return Object.freeze(assets);
}

/**
 * Centralized adapter-version substitution for canonical payload content.
 * Replaces every occurrence of {@link CANONICAL_ASSET_VERSION_TOKEN} with the
 * given adapter version. Canonical payloads that embed no token render
 * byte-identically, keeping installed content stable while leaving version
 * injection to this single deterministic rule.
 */
export function substituteCanonicalAssetVersion(
  content: string,
  adapterVersion: string,
): string {
  if (adapterVersion.length === 0) {
    throw new Error("adapterVersion must be a non-empty string");
  }
  return content.split(CANONICAL_ASSET_VERSION_TOKEN).join(adapterVersion);
}