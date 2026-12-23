// Centralized canonical-asset version rendering shared by the pack tooling
// (task 8.5 pinning correction; design.md "Package and release contract":
// the packaged payload carries the build-time embedded published version,
// and specs/opencode-adapter "Installed skills use a persistent pinned
// bridge invocation": installed skill payloads use the adapter version's
// pinned Goulart package).
//
// The canonical core assets embed the single adapter-version token in the
// pinned bridge locator of the five skill payloads. Core owns the
// substitution rule (`CANONICAL_ASSET_VERSION_TOKEN` and
// `substituteCanonicalAssetVersion` in
// `packages/core/src/methodology/assets.ts`), and installers MUST substitute
// through it. The pack scripts run outside the TypeScript package graph
// (plain Node ESM), so this module mirrors that single rule; the
// synchronization evidence lives in
// `packages/core/test/methodology-assets.test.ts`
// (`buildTimeRenderingHelperStaysInSyncWithCoreSubstitution`), which fails
// whenever the mirror and the core rule diverge.
//
// Usage: internal to `scripts/prepare-pack-assets.mjs` and
// `scripts/verify-pack.mjs`.

/**
 * The version token reserved in canonical payload content — mirror of the
 * core `CANONICAL_ASSET_VERSION_TOKEN`, kept in sync by the core
 * methodology-assets test.
 */
export const CANONICAL_ASSET_VERSION_TOKEN = "__GOULART_ADAPTER_VERSION__";

/**
 * The single centralized substitution rule — mirror of the core
 * `substituteCanonicalAssetVersion`: replaces every occurrence of
 * {@link CANONICAL_ASSET_VERSION_TOKEN} with the given adapter version.
 * Token-free content renders unchanged; an empty version is rejected exactly
 * as the core rule rejects it.
 */
export function substituteCanonicalAssetVersion(content, adapterVersion) {
  if (adapterVersion.length === 0) {
    throw new Error("adapterVersion must be a non-empty string");
  }
  return content.split(CANONICAL_ASSET_VERSION_TOKEN).join(adapterVersion);
}

/**
 * Renders one canonical asset payload: UTF-8 decode, substitute the version
 * token, UTF-8 encode. The canonical assets are UTF-8 text (the same
 * representation the core generated module inlines and `getCanonicalMethodologyAssets`
 * encodes), so rendering is byte-deterministic; token-free payloads render
 * byte-identically.
 */
export function renderCanonicalAssetBytes(content, adapterVersion) {
  return new TextEncoder().encode(
    substituteCanonicalAssetVersion(
      new TextDecoder().decode(content),
      adapterVersion,
    ),
  );
}
