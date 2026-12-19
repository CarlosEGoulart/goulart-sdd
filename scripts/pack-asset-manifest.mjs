// The single asset manifest of the published `goulart-sdd` tarball.
//
// This module is the one definition of the tarball content contract shared
// by the pack tooling:
//
// - `scripts/prepare-pack-assets.mjs` generates `packages/cli/assets/`
//   deterministically from it (prepack step of `npm pack`);
// - `scripts/verify-pack.mjs` verifies the packed tarball against it
//   (TP-111, specs/runtime-packaging/spec.md "Published tarball contains
//   the executable runtime").
//
// Contract source: design.md "Package and release contract" and
// specs/runtime-packaging/spec.md. The canonical methodology payloads and
// backend schema/templates are core-owned (`packages/core/assets/`) and are
// packaged byte-verbatim; the adapter contributes only its OpenCode asset
// manifest (opencode-adapter spec "Adapter assets preserve core ownership").
// The stage list and template names are the frozen canonical constants
// shared with `OPENCODE_ADAPTER_STAGES` / `CANONICAL_STAGES`.

/** Published package name (frozen package identity). */
export const PACK_PACKAGE_NAME = "goulart-sdd";

/** Published package version (frozen package identity). */
export const PACK_PACKAGE_VERSION = "0.2.0";

/** Published CLI binary command name. */
export const PACK_BIN_COMMAND = "goulart";

/** Bundled CLI entry point inside the tarball. */
export const PACK_BIN_ENTRY = "dist/cli.js";

/** Published Node.js engine range. */
export const PACK_NODE_ENGINE = ">=20.19.0";

/** The pinned backend dependency declared, never vendored, in the tarball. */
export const BACKEND_DEPENDENCY_NAME = "@fission-ai/openspec";
export const BACKEND_DEPENDENCY_VERSION = "1.13.0";

/**
 * The explicit `files` allow-list of the published package manifest
 * (design.md "Package and release contract": the allow-list contains only
 * these entries; workspace source and test files are excluded).
 */
export const PACK_FILES_ALLOW_LIST = Object.freeze([
  "dist/",
  "assets/methodology/commands/",
  "assets/methodology/skills/",
  "assets/opencode/",
  "assets/openspec/schemas/goulart-sdd/",
]);

/** The five canonical Goulart lifecycle stages the tarball assets cover. */
export const PACK_ASSET_STAGES = Object.freeze([
  "plan",
  "review",
  "apply",
  "verify",
  "archive",
]);

/** The eight canonical Goulart schema templates. */
export const SCHEMA_TEMPLATE_NAMES = Object.freeze([
  "code-review.md",
  "design.md",
  "plan-review.md",
  "proposal.md",
  "spec.md",
  "tasks.md",
  "test-plan.md",
  "verify.md",
]);

/** OpenCode native commands location mapped by the adapter manifest. */
export const OPENCODE_COMMANDS_DIRECTORY = ".opencode/commands";

/** OpenCode native skills location mapped by the adapter manifest. */
export const OPENCODE_SKILLS_DIRECTORY = ".opencode/skills";

/** Repository-relative root of the core-owned canonical asset tree. */
export const CORE_ASSET_TREE_ROOT = "packages/core/assets";

/** Repository-relative root of the generated CLI package asset tree. */
export const CLI_ASSET_TREE_ROOT = "packages/cli/assets";

/**
 * The adapter-owned OpenCode asset manifest packaged under the tarball
 * allow-list (the adapter's only owned runtime data: the canonical
 * payload → OpenCode native path mapping).
 */
export const ADAPTER_MANIFEST_ASSET_PATH =
  "assets/opencode/adapter-asset-manifest.json";

/** Package-root prefix shared by every packaged runtime asset. */
export const PACK_ASSET_ROOT_PREFIX = "assets/";

/**
 * Maps a package-root-relative packaged asset path (as it appears inside
 * the tarball and the `files` allow-list) to its on-disk path under
 * {@link CLI_ASSET_TREE_ROOT}. One rule for every packaged asset.
 */
export function cliAssetTreeRelativePath(packageRootPath) {
  if (!packageRootPath.startsWith(PACK_ASSET_ROOT_PREFIX)) {
    throw new Error(
      `packaged asset path must live under "${PACK_ASSET_ROOT_PREFIX}": ${packageRootPath}`,
    );
  }
  return packageRootPath.slice(PACK_ASSET_ROOT_PREFIX.length);
}

/**
 * The 19 canonical core logical asset paths (relative to
 * `packages/core/assets`), sorted: five commands, five skills, the Goulart
 * schema, and its eight templates.
 */
export function canonicalCoreLogicalAssetPaths() {
  const paths = [];
  for (const stage of PACK_ASSET_STAGES) {
    paths.push(`methodology/commands/goulart-${stage}.md`);
  }
  for (const stage of PACK_ASSET_STAGES) {
    paths.push(`methodology/skills/goulart-${stage}/SKILL.md`);
  }
  paths.push("openspec/schemas/goulart-sdd/schema.yaml");
  for (const templateName of SCHEMA_TEMPLATE_NAMES) {
    paths.push(`openspec/schemas/goulart-sdd/templates/${templateName}`);
  }
  return paths.sort();
}

/**
 * Every runtime asset file the published tarball must contain, package-root
 * relative and sorted: the 19 core-owned canonical payloads under `assets/`
 * plus the adapter-owned OpenCode asset manifest.
 */
export function expectedPackAssetFiles() {
  return [
    ...canonicalCoreLogicalAssetPaths().map(
      (logicalPath) => `${PACK_ASSET_ROOT_PREFIX}${logicalPath}`,
    ),
    ADAPTER_MANIFEST_ASSET_PATH,
  ].sort();
}

/**
 * The deterministic OpenCode adapter asset manifest object: the canonical
 * payload → OpenCode native path mapping in canonical lifecycle-stage order
 * (the same mapping `OPENCODE_ADAPTER_ASSET_MANIFEST` drives at install
 * time; the adapter never redefines methodology content).
 */
export function buildOpenCodeAdapterAssetManifest() {
  const assets = [];
  for (const stage of PACK_ASSET_STAGES) {
    assets.push(
      Object.freeze({
        sourceLogicalPath: `methodology/commands/goulart-${stage}.md`,
        targetPath: `${OPENCODE_COMMANDS_DIRECTORY}/goulart-${stage}.md`,
      }),
    );
  }
  for (const stage of PACK_ASSET_STAGES) {
    assets.push(
      Object.freeze({
        sourceLogicalPath: `methodology/skills/goulart-${stage}/SKILL.md`,
        targetPath: `${OPENCODE_SKILLS_DIRECTORY}/goulart-${stage}/SKILL.md`,
      }),
    );
  }
  return Object.freeze({
    adapterPackage: "@goulart-sdd/opencode-adapter",
    adapterVersion: PACK_PACKAGE_VERSION,
    commandsDirectory: OPENCODE_COMMANDS_DIRECTORY,
    skillsDirectory: OPENCODE_SKILLS_DIRECTORY,
    assets: Object.freeze(assets),
  });
}

/** The deterministic serialized adapter asset manifest (trailing newline). */
export function serializeAdapterAssetManifest() {
  return `${JSON.stringify(buildOpenCodeAdapterAssetManifest(), null, 2)}\n`;
}
