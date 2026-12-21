// Deterministic packaging of the runtime asset allow-list into
// `packages/cli/assets/` (task 8.2; design.md "Package and release
// contract"; specs/runtime-packaging/spec.md "Published tarball contains the
// executable runtime").
//
// Runs as the first step of the CLI package `prepack` script, so every
// `npm pack` produces the tarball from a freshly generated asset tree:
//
// - the 19 core-owned canonical payloads (five commands, five skills, the
//   Goulart schema, and its eight templates) are rendered from
//   `packages/core/assets/` — the single canonical source (core ownership is
//   preserved; this generated tree is a packaging artifact, gitignored) —
//   through the single centralized adapter-version substitution rule: the
//   `__GOULART_ADAPTER_VERSION__` token embedded by the canonical skill
//   payloads resolves to the exact published package version, so the
//   packaged payload carries the build-time embedded, version-pinned bridge
//   locator (design.md "Package and release contract"; task 8.5 pinning
//   correction);
// - the adapter-owned OpenCode asset manifest is serialized deterministically
//   from the single pack asset manifest.
//
// The target tree is regenerated from scratch on every run, so stale files
// can never survive into the tarball and identical inputs always yield
// byte-identical output.
//
// stdout is kept silent: `npm pack --json` parses the command's stdout as
// pure JSON, so all progress output goes to stderr.
//
// Usage:
//   node scripts/prepare-pack-assets.mjs

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ADAPTER_MANIFEST_ASSET_PATH,
  CLI_ASSET_TREE_ROOT,
  CORE_ASSET_TREE_ROOT,
  PACK_PACKAGE_VERSION,
  canonicalCoreLogicalAssetPaths,
  cliAssetTreeRelativePath,
  serializeAdapterAssetManifest,
} from "./pack-asset-manifest.mjs";
import { renderCanonicalAssetBytes } from "./canonical-asset-rendering.mjs";

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

async function main() {
  const coreTreeRoot = join(repositoryRoot, CORE_ASSET_TREE_ROOT);
  const cliTreeRoot = join(repositoryRoot, CLI_ASSET_TREE_ROOT);

  // Regenerate from scratch: the generated tree is a packaging artifact, so
  // a clean rebuild is the deterministic guarantee against stale content.
  await rm(cliTreeRoot, { recursive: true, force: true });

  // 1. Core-owned canonical payloads, version-rendered at build time.
  //    Canonical logical paths are relative to the core assets tree; the CLI
  //    assets tree mirrors that layout under the package-root `assets/`
  //    prefix.
  const logicalPaths = canonicalCoreLogicalAssetPaths();
  for (const logicalPath of logicalPaths) {
    const sourcePath = join(coreTreeRoot, logicalPath);
    // The canonical assets are UTF-8 text: rendering resolves the embedded
    // adapter-version token to the exact published package version through
    // the single centralized substitution rule (mirrored by
    // `scripts/canonical-asset-rendering.mjs`, kept in sync with the core
    // rule by the core test suite). Token-free payloads render
    // byte-identically, so identical inputs always yield byte-identical
    // output.
    const content = await readFile(sourcePath);
    const rendered = renderCanonicalAssetBytes(content, PACK_PACKAGE_VERSION);
    const targetPath = join(cliTreeRoot, logicalPath);
    await mkdir(dirname(targetPath), { recursive: true });
    await writeFile(targetPath, rendered);
  }

  // 2. Adapter-owned OpenCode asset manifest (deterministic serialization).
  const adapterManifestPath = join(
    cliTreeRoot,
    cliAssetTreeRelativePath(ADAPTER_MANIFEST_ASSET_PATH),
  );
  await mkdir(dirname(adapterManifestPath), { recursive: true });
  await writeFile(adapterManifestPath, serializeAdapterAssetManifest(), "utf8");

  // Progress goes to stderr only: `npm pack --json` owns stdout.
  console.error(
    `prepare-pack-assets: generated ${String(logicalPaths.length + 1)} ` +
      `runtime asset files in ${CLI_ASSET_TREE_ROOT}/`,
  );
}

main().catch((error) => {
  console.error(
    `prepare-pack-assets: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
