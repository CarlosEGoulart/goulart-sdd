// Type declarations for `pack-asset-manifest.mjs` — the single asset
// manifest of the published `goulart-sdd` tarball, shared by
// `scripts/prepare-pack-assets.mjs` and `scripts/verify-pack.mjs`.

/**
 * Repository-relative path of the published CLI package manifest — the
 * single source of the frozen package identity.
 */
export declare const CLI_PACKAGE_MANIFEST_PATH: string;

/** The parsed published package manifest (name and version validated). */
export interface PublishedPackageManifest {
  readonly name: string;
  readonly version: string;
  [key: string]: unknown;
}

/**
 * Reads the published package manifest and validates the frozen identity
 * fields.
 *
 * @throws when the manifest is missing or lacks a name or version.
 */
export declare function readPublishedPackageManifest(): PublishedPackageManifest;

/** Published package name (frozen package identity, read from the manifest). */
export declare const PACK_PACKAGE_NAME: string;

/** Published package version (frozen package identity, read from the manifest). */
export declare const PACK_PACKAGE_VERSION: string;

/** Published CLI binary command name. */
export declare const PACK_BIN_COMMAND: string;

/** Bundled CLI entry point inside the tarball. */
export declare const PACK_BIN_ENTRY: string;

/** Published Node.js engine range. */
export declare const PACK_NODE_ENGINE: string;

/** The pinned backend dependency declared in the tarball. */
export declare const BACKEND_DEPENDENCY_NAME: string;
export declare const BACKEND_DEPENDENCY_VERSION: string;

/** The explicit `files` allow-list of the published package manifest. */
export declare const PACK_FILES_ALLOW_LIST: readonly string[];

/** The five canonical Goulart lifecycle stages the tarball assets cover. */
export declare const PACK_ASSET_STAGES: readonly string[];

/** The eight canonical Goulart schema templates. */
export declare const SCHEMA_TEMPLATE_NAMES: readonly string[];

/** OpenCode native commands location mapped by the adapter manifest. */
export declare const OPENCODE_COMMANDS_DIRECTORY: string;

/** OpenCode native skills location mapped by the adapter manifest. */
export declare const OPENCODE_SKILLS_DIRECTORY: string;

/** Repository-relative root of the core-owned canonical asset tree. */
export declare const CORE_ASSET_TREE_ROOT: string;

/** Repository-relative root of the generated CLI package asset tree. */
export declare const CLI_ASSET_TREE_ROOT: string;

/**
 * The adapter-owned OpenCode asset manifest packaged under the tarball
 * allow-list.
 */
export declare const ADAPTER_MANIFEST_ASSET_PATH: string;

/** Package-root prefix shared by every packaged runtime asset. */
export declare const PACK_ASSET_ROOT_PREFIX: string;

/**
 * Maps a package-root-relative packaged asset path to its on-disk path
 * under `CLI_ASSET_TREE_ROOT`.
 */
export declare function cliAssetTreeRelativePath(
  packageRootPath: string,
): string;

/**
 * The 19 canonical core logical asset paths (relative to
 * `packages/core/assets`), sorted.
 */
export declare function canonicalCoreLogicalAssetPaths(): string[];

/**
 * Every runtime asset file the published tarball must contain,
 * package-root relative and sorted.
 */
export declare function expectedPackAssetFiles(): string[];

/** One canonical payload → OpenCode native path manifest entry. */
export interface OpenCodeAdapterAssetManifestEntry {
  readonly sourceLogicalPath: string;
  readonly targetPath: string;
}

/** The deterministic OpenCode adapter asset manifest object. */
export interface OpenCodeAdapterAssetManifest {
  readonly adapterPackage: string;
  readonly adapterVersion: string;
  readonly commandsDirectory: string;
  readonly skillsDirectory: string;
  readonly assets: readonly OpenCodeAdapterAssetManifestEntry[];
}

/** Builds the deterministic OpenCode adapter asset manifest object. */
export declare function buildOpenCodeAdapterAssetManifest(): OpenCodeAdapterAssetManifest;

/** The deterministic serialized adapter asset manifest (trailing newline). */
export declare function serializeAdapterAssetManifest(): string;
