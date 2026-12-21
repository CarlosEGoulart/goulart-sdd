// Type declarations for `canonical-asset-rendering.mjs` — the centralized
// canonical-asset version rendering shared by the pack tooling. The
// behavioral contract (byte-equivalence with the single centralized core
// substitution rule) is enforced by
// `packages/core/test/methodology-assets.test.ts`
// (`buildTimeRenderingHelperStaysInSyncWithCoreSubstitution`).

/**
 * The version token reserved in canonical payload content — mirror of the
 * core `CANONICAL_ASSET_VERSION_TOKEN`.
 */
export declare const CANONICAL_ASSET_VERSION_TOKEN: string;

/**
 * The single centralized substitution rule — mirror of the core
 * `substituteCanonicalAssetVersion`: replaces every occurrence of
 * `CANONICAL_ASSET_VERSION_TOKEN` with the given adapter version.
 *
 * @throws when `adapterVersion` is empty.
 */
export declare function substituteCanonicalAssetVersion(
  content: string,
  adapterVersion: string,
): string;

/**
 * Renders one canonical asset payload: UTF-8 decode, substitute the version
 * token, UTF-8 encode. Token-free payloads render byte-identically.
 */
export declare function renderCanonicalAssetBytes(
  content: Uint8Array,
  adapterVersion: string,
): Uint8Array;
