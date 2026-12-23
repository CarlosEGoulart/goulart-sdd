// Deterministic generator for the core-owned canonical methodology asset
// module.
//
// Canonical source: packages/core/assets/ (exact bytes, core-owned).
// Output:           packages/core/src/methodology/generated-canonical-methodology-assets.ts
//
// The generator is the single deterministic copy rule between the canonical
// asset tree and the exported module:
//
// - only the fixed payload whitelist below is accepted;
// - logical asset paths are relative to the asset tree root;
// - entries are serialized in sorted logical-path order;
// - payload content is embedded as JSON-stringified UTF-8 strings;
// - the header, quoting, ordering, and trailing newline are fixed;
// - unmanaged files in the asset tree fail generation.
//
// Usage:
//   node packages/core/scripts/generate-methodology-assets.mjs           # write
//   node packages/core/scripts/generate-methodology-assets.mjs --check   # verify only (exit 1 on drift)

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const coreRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const assetsRoot = join(coreRoot, "assets");
const outputPath = join(
  coreRoot,
  "src/methodology/generated-canonical-methodology-assets.ts",
);

const CANONICAL_STAGES = ["plan", "review", "apply", "verify", "archive"];
const SCHEMA_TEMPLATE_NAMES = [
  "code-review.md",
  "design.md",
  "plan-review.md",
  "proposal.md",
  "spec.md",
  "tasks.md",
  "test-plan.md",
  "verify.md",
];
const ALLOWED_NON_PAYLOAD_FILES = new Set(["README.md"]);

function canonicalLogicalPaths() {
  const paths = [];
  for (const stage of CANONICAL_STAGES) {
    paths.push(`methodology/commands/goulart-${stage}.md`);
  }
  for (const stage of CANONICAL_STAGES) {
    paths.push(`methodology/skills/goulart-${stage}/SKILL.md`);
  }
  paths.push("openspec/schemas/goulart-sdd/schema.yaml");
  for (const templateName of SCHEMA_TEMPLATE_NAMES) {
    paths.push(`openspec/schemas/goulart-sdd/templates/${templateName}`);
  }
  return paths.sort();
}

async function walkRelativeFiles(root) {
  const files = [];

  async function walk(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const entryPath = join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(entryPath);
      } else if (entry.isFile()) {
        files.push(relative(root, entryPath).split("\\").join("/"));
      }
    }
  }

  await walk(root);
  return files.sort();
}

async function collectCanonicalAssets() {
  const logicalPaths = canonicalLogicalPaths();

  const treeFiles = await walkRelativeFiles(assetsRoot);
  const allowed = new Set([...logicalPaths, ...ALLOWED_NON_PAYLOAD_FILES]);
  const unexpected = treeFiles.filter((path) => !allowed.has(path));
  if (unexpected.length > 0) {
    throw new Error(
      `unmanaged files in canonical asset tree: ${unexpected.join(", ")}`,
    );
  }
  const missing = logicalPaths.filter((path) => !treeFiles.includes(path));
  if (missing.length > 0) {
    throw new Error(
      `missing canonical assets in asset tree: ${missing.join(", ")}`,
    );
  }

  const assets = new Map();
  for (const logicalPath of logicalPaths) {
    const content = await readFile(join(assetsRoot, logicalPath), "utf8");
    assets.set(logicalPath, content);
  }
  return assets;
}

function serializeAssetModule(assets) {
  const lines = [
    "// @generated — DO NOT EDIT.",
    "// Canonical source: packages/core/assets/ (core-owned methodology payloads).",
    "// Regenerate with: node packages/core/scripts/generate-methodology-assets.mjs",
    "",
    "export const GENERATED_CANONICAL_METHODOLOGY_ASSET_CONTENT:",
    "  Readonly<Record<string, string>> = Object.freeze({",
  ];
  for (const [logicalPath, content] of assets) {
    lines.push(
      `    ${JSON.stringify(logicalPath)}: ${JSON.stringify(content)},`,
    );
  }
  lines.push("  });", "");
  return lines.join("\n");
}

async function main() {
  const checkOnly = process.argv.includes("--check");
  const assets = await collectCanonicalAssets();
  const output = serializeAssetModule(assets);

  if (checkOnly) {
    let committed = "";
    try {
      committed = await readFile(outputPath, "utf8");
    } catch {
      committed = "";
    }
    if (committed !== output) {
      console.error(
        "generated methodology asset module is out of sync with packages/core/assets; run the generator",
      );
      process.exitCode = 1;
      return;
    }
    console.log("generated methodology asset module is in sync");
    return;
  }

  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, output, "utf8");
  console.log(`wrote ${relative(process.cwd(), outputPath)}`);
}

await main();