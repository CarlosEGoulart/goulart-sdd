import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";

/**
 * Shared E2E fixtures for the CLI temporary-repository tests
 * (packages/cli/test/e2e.test.ts). These helpers centralize the reusable
 * clean-repository initialization and managed-asset comparison used by the
 * installation E2E suite (TP-114 and the later E2E tasks); they never
 * publish anything and operate only inside an isolated work root.
 */

/** The five canonical Goulart lifecycle stages. */
export const E2E_STAGES = ["plan", "review", "apply", "verify", "archive"] as const;

/** The eight canonical Goulart schema templates. */
export const E2E_SCHEMA_TEMPLATE_NAMES = [
  "code-review.md",
  "design.md",
  "plan-review.md",
  "proposal.md",
  "spec.md",
  "tasks.md",
  "test-plan.md",
  "verify.md",
] as const;

/**
 * The frozen managed-asset file set every clean install must contain,
 * repo-root relative and sorted: the authoritative Goulart config, the five
 * adapter commands and skills, and the backend config, schema, and templates
 * (runtime-packaging spec "Runtime assets are versioned and reproducible" /
 * "Reproducible clean install").
 */
export const EXPECTED_MANAGED_FILES = [
  ".goulart/config.yaml",
  ...E2E_STAGES.map((stage) => `.opencode/commands/goulart-${stage}.md`),
  ...E2E_STAGES.map((stage) => `.opencode/skills/goulart-${stage}/SKILL.md`),
  "openspec/config.yaml",
  "openspec/schemas/goulart-sdd/schema.yaml",
  ...E2E_SCHEMA_TEMPLATE_NAMES.map(
    (template) => `openspec/schemas/goulart-sdd/templates/${template}`,
  ),
].sort();

/** Managed directory roots walked for byte-identity comparisons. */
export const MANAGED_DIRECTORY_ROOTS = [".goulart", ".opencode", "openspec"] as const;

/** Recursively collects every regular file under `directory` as absolute paths. */
function collectFiles(directory: string): string[] {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
  const files: string[] = [];
  for (const entry of entries) {
    const entryPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(entryPath));
    } else if (entry.isFile()) {
      files.push(entryPath);
    }
  }
  return files;
}

/**
 * Snapshots every managed file of one initialized repository as a sorted map
 * of repo-relative POSIX path to the SHA-256 digest of its exact bytes.
 */
export function snapshotManagedAssets(repoRoot: string): Map<string, string> {
  const snapshot = new Map<string, string>();
  for (const root of MANAGED_DIRECTORY_ROOTS) {
    for (const filePath of collectFiles(join(repoRoot, root))) {
      const relativePath = filePath
        .slice(repoRoot.length + 1)
        .split(/[\\/]/)
        .join("/");
      const digest = createHash("sha256")
        .update(readFileSync(filePath))
        .digest("hex");
      snapshot.set(relativePath, digest);
    }
  }
  return snapshot;
}

/**
 * Initializes one clean temporary git repository inside `workRoot` through
 * the `goulart` binary resolved on `env.PATH`, and asserts the initialization
 * succeeded. Returns the repository root path.
 */
export function initializeCleanRepository(
  workRoot: string,
  name: string,
  env: NodeJS.ProcessEnv,
): string {
  const repo = join(workRoot, name);
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "."], {
    cwd: repo,
    encoding: "utf8",
    stdio: "pipe",
    env,
  });
  const initOutput = execFileSync(
    "goulart",
    ["init", "--agent", "opencode", "--dir", repo],
    {
      cwd: workRoot,
      encoding: "utf8",
      stdio: "pipe",
      env,
    },
  );
  expect(initOutput, `init in ${name} must succeed`).toContain(
    "Initialized Goulart SDD",
  );
  return repo;
}