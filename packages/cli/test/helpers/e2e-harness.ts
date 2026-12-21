import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect } from "vitest";
import { CANONICAL_ASSET_VERSION_TOKEN } from "@goulart-sdd/core";
import {
  isolatedRegistryNpmEnv,
  type LocalRegistry,
} from "./local-registry-harness.js";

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

/**
 * Initializes one temporary git repository through the ephemeral package
 * runner — `npx` against the exact packed tarball — configured against the
 * local test registry, and asserts the one-shot initialization succeeded.
 * The runner process exits when init completes, leaving no binary on PATH
 * (specs/goulart-init/spec.md "Bridge after one-shot init against local
 * registry"; specs/runtime-packaging/spec.md "Persistent bridge availability
 * in local registry").
 */
export function initializeRepositoryWithOneShotPackageRunner(
  workRoot: string,
  tarballFileName: string,
  registry: LocalRegistry,
  repoName: string,
): string {
  const repo = join(workRoot, repoName);
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "."], {
    cwd: repo,
    encoding: "utf8",
    stdio: "pipe",
  });

  // Ephemeral package runner: npx installs the exact packed tarball and runs
  // the one-shot init against the local test registry configuration. The
  // runner process exits when init completes, leaving no binary on PATH. The
  // `./`-prefixed relative spec is how npm parses local tarball files.
  const output = execFileSync(
    "npx",
    [
      "--yes",
      `./${tarballFileName}`,
      "init",
      "--agent",
      "opencode",
      "--dir",
      repo,
    ],
    {
      cwd: workRoot,
      encoding: "utf8",
      stdio: "pipe",
      env: isolatedRegistryNpmEnv(workRoot, registry, "runner-cache"),
      timeout: 300_000,
    },
  );
  expect(
    output,
    "one-shot init through the ephemeral package runner must succeed",
  ).toContain("Initialized Goulart SDD");
  return repo;
}

/**
 * The version-pinned bridge locator carried by every installed skill
 * payload: `npx --yes goulart-sdd@<version> workflow ...` (design.md
 * "Persistent bridge invocation after `npx init`").
 */
const INSTALLED_BRIDGE_LOCATOR_PATTERN = /npx --yes (goulart-sdd@\S+) workflow/;

/**
 * Extracts the unchanged version-pinned bridge locator from the installed
 * skill payloads themselves and asserts every installed skill carries the
 * same pinned spec for `expectedVersion`, with no unresolved adapter-version
 * token retained. Returns the pinned package spec (e.g. `goulart-sdd@0.2.0`).
 */
export function extractInstalledPinnedLocator(
  repoRoot: string,
  expectedVersion: string,
): string {
  const expectedSpec = `goulart-sdd@${expectedVersion}`;
  const observedSpecs = new Set<string>();
  for (const stage of E2E_STAGES) {
    const skillPath = join(
      repoRoot,
      ".opencode",
      "skills",
      `goulart-${stage}`,
      "SKILL.md",
    );
    const content = readFileSync(skillPath, "utf8");
    expect(
      content,
      `${skillPath} must not retain the unresolved adapter-version token`,
    ).not.toContain(CANONICAL_ASSET_VERSION_TOKEN);
    const match = INSTALLED_BRIDGE_LOCATOR_PATTERN.exec(content);
    expect(
      match,
      `${skillPath} must carry the version-pinned bridge locator`,
    ).not.toBeNull();
    observedSpecs.add(match?.[1] ?? "");
  }
  expect(
    [...observedSpecs],
    "every installed skill payload must carry the same unchanged pinned locator",
  ).toEqual([expectedSpec]);
  return expectedSpec;
}

/**
 * Invokes the installed bridge locator from a separate process — after the
 * one-shot initializer exited — with the local registry configured through
 * `npm_config_registry` and an isolated (cold) npm cache, and returns the
 * process stdout.
 */
export function invokePersistentBridgeInSeparateProcess(
  workRoot: string,
  registry: LocalRegistry,
  locatorSpec: string,
  repoRoot: string,
): string {
  // Separate process, after the one-shot initializer exited: the unchanged
  // installed locator resolves through the local registry with an isolated
  // (cold) npm cache — nothing is reused from the initializer process.
  return execFileSync(
    "npx",
    ["--yes", locatorSpec, "workflow", "context", "--dir", repoRoot],
    {
      cwd: workRoot,
      encoding: "utf8",
      stdio: "pipe",
      env: isolatedRegistryNpmEnv(workRoot, registry, "bridge-cache"),
      timeout: 300_000,
    },
  );
}

/**
 * Asserts a bridge invocation stdout is the successful versioned context
 * envelope for the initialized repository (contract-version-1 envelope,
 * resolved backend identity, and resolved scope root).
 */
export function assertPersistentBridgeContextEnvelope(
  stdout: string,
  repoRoot: string,
): void {
  let envelope: {
    contractVersion: number;
    operation: string;
    ok: boolean;
    data: { rootPath: string; backend: { name: string; version: string } };
  };
  try {
    envelope = JSON.parse(stdout) as typeof envelope;
  } catch {
    throw new Error(
      `bridge invocation did not return a JSON envelope: ${stdout}`,
    );
  }
  expect(envelope.contractVersion).toBe(1);
  expect(envelope.operation).toBe("context");
  expect(envelope.ok).toBe(true);
  // The registry-resolved package executes the pinned backend dependency
  // from its installed module graph — the full runtime works post-exit.
  expect(envelope.data.backend).toEqual({
    name: "openspec",
    version: "1.13.0",
  });
  expect(resolve(envelope.data.rootPath)).toBe(resolve(repoRoot));
}