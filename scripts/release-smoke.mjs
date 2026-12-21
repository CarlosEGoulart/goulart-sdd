// Pre-publication release-smoke command (task 8.6; TP-117 —
// specs/runtime-packaging/spec.md "Publication validation precedes release"
// / "Release smoke succeeds"). Invoked as `npm run test:pack`.
//
// The complete pre-publication release-smoke pipeline, reusing the Task 8.5
// registry harness helpers (`scripts/registry-helpers.mjs`) and the
// canonical pack inspection (`scripts/verify-pack.mjs`):
//
//   step 1/5 pack:             npm pack the CLI workspace and verify the
//                              tarball against the explicit allow-list;
//   step 2/5 isolated-install: install the tarball into an isolated prefix
//                              and execute its binary from packaged files;
//   step 3/5 local-registry:   publish the exact version to the
//                              deterministic loopback-only registry
//                              (isolated storage) — never to any public
//                              registry;
//   step 4/5 pinned-bridge:    one-shot init through the ephemeral package
//                              runner against the local registry, then a
//                              separate process resolving the unchanged
//                              installed pinned locator with a cold cache;
//   step 5/5 public-registry:  the public-registry validation harness in its
//                              dormant default mode — it remains dormant
//                              until the package exists publicly
//                              (design.md "Package and release contract").
//
// This command validates the published CLI boundary only: it NEVER publishes
// to any public registry and never runs the release. Public publication and
// public-registry verification are post-code-review release operations
// (canonical release order, design.md "Package and release contract").
//
// Output is deterministic: every line is prefixed `release-smoke:`, success
// ends with the explicit PASS summary, and any failure reports
// `release-smoke: FAIL: <step>: <reason>` on stderr with exit code 1 and no
// success claim.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CANONICAL_ASSET_VERSION_TOKEN } from "./canonical-asset-rendering.mjs";
import {
  BACKEND_DEPENDENCY_VERSION,
  PACK_ASSET_STAGES,
  PACK_BIN_COMMAND,
  PACK_PACKAGE_NAME,
  PACK_PACKAGE_VERSION,
} from "./pack-asset-manifest.mjs";
import {
  isolatedRegistryNpmEnv,
  publishPackageToRegistry,
  repositoryFreePath,
  resolveRegistryPackageVersion,
  startLocalRegistry,
} from "./registry-helpers.mjs";

const scriptsDirectory = fileURLToPath(new URL(".", import.meta.url));
const repositoryRoot = resolve(scriptsDirectory, "..");
const verifyPackScript = join(scriptsDirectory, "verify-pack.mjs");
const verifyRegistryScript = join(scriptsDirectory, "verify-registry-release.mjs");

/** Bounded, robust timeouts for every spawned command. */
const PACK_TIMEOUT_MS = 240_000;
const VERIFY_PACK_TIMEOUT_MS = 120_000;
const ISOLATED_INSTALL_TIMEOUT_MS = 300_000;
const BINARY_EXECUTION_TIMEOUT_MS = 60_000;
const GIT_INIT_TIMEOUT_MS = 60_000;
const ONE_SHOT_INIT_TIMEOUT_MS = 300_000;
const BRIDGE_TIMEOUT_MS = 300_000;
const PUBLIC_HARNESS_TIMEOUT_MS = 120_000;

const log = (message) => {
  console.log(`release-smoke: ${message}`);
};

const fail = (message) => {
  console.error(`release-smoke: FAIL: ${message}`);
  process.exitCode = 1;
};

/**
 * Extracts a bounded, deterministic failure detail from a failed child
 * command: the captured stderr when present, otherwise the error message.
 */
function commandFailureDetail(error) {
  const stderr = typeof error?.stderr === "string" ? error.stderr.trim() : "";
  if (stderr !== "") {
    return stderr.slice(-2000);
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Step 1/5 — pack: `npm pack --workspace` the CLI (its prepack regenerates
 * the packaged assets and bundle deterministically) and verify the tarball
 * through the canonical pack inspection (`scripts/verify-pack.mjs`).
 */
function packAndVerifyTarball(workRoot) {
  let stdout;
  try {
    stdout = execFileSync(
      "npm",
      [
        "pack",
        "--workspace",
        PACK_PACKAGE_NAME,
        "--pack-destination",
        workRoot,
        "--json",
      ],
      {
        cwd: repositoryRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: PACK_TIMEOUT_MS,
      },
    );
  } catch (error) {
    throw new Error(`npm pack failed: ${commandFailureDetail(error)}`);
  }

  let reports;
  try {
    reports = JSON.parse(stdout);
  } catch {
    throw new Error("npm pack --json produced unparseable stdout");
  }
  if (!Array.isArray(reports) || reports.length !== 1) {
    throw new Error(
      `npm pack --json must report exactly one package (got ${String(reports?.length ?? "none")})`,
    );
  }
  const report = reports[0];
  const tarballPath = join(workRoot, report.filename);

  // Reuse the canonical deterministic tarball inspection (TP-111) instead
  // of re-implementing the allow-list contract here.
  let verifyOutput;
  try {
    verifyOutput = execFileSync(
      process.execPath,
      [verifyPackScript, "--tarball", tarballPath],
      {
        cwd: workRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: VERIFY_PACK_TIMEOUT_MS,
      },
    );
  } catch (error) {
    throw new Error(
      `tarball verification failed: ${commandFailureDetail(error)}`,
    );
  }
  if (!verifyOutput.includes("tarball verified")) {
    throw new Error(
      `verify-pack did not verify the tarball:\n${verifyOutput.trim()}`,
    );
  }
  return { report, tarballPath };
}

/**
 * Step 2/5 — isolated install: install the tarball as a global package into
 * an isolated prefix and execute its binary with a repository-free PATH, so
 * execution comes from packaged files only.
 */
function installIsolatedAndExecute(workRoot, tarballPath) {
  const prefix = join(workRoot, "prefix");
  try {
    execFileSync(
      "npm",
      [
        "install",
        "-g",
        "--prefix",
        prefix,
        tarballPath,
        "--no-audit",
        "--no-fund",
        "--ignore-scripts",
      ],
      {
        cwd: workRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: ISOLATED_INSTALL_TIMEOUT_MS,
      },
    );
  } catch (error) {
    throw new Error(
      `isolated tarball installation failed: ${commandFailureDetail(error)}`,
    );
  }

  const env = {
    ...process.env,
    PATH: `${join(prefix, "bin")}${delimiter}${repositoryFreePath()}`,
  };
  let version;
  try {
    version = execFileSync(
      PACK_BIN_COMMAND,
      ["--version"],
      {
        cwd: workRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env,
        timeout: BINARY_EXECUTION_TIMEOUT_MS,
      },
    ).trim();
  } catch (error) {
    throw new Error(
      `isolated ${PACK_BIN_COMMAND} --version failed: ${commandFailureDetail(error)}`,
    );
  }
  if (version !== PACK_PACKAGE_VERSION) {
    throw new Error(
      `isolated ${PACK_BIN_COMMAND} --version reports "${version}", ` +
        `expected "${PACK_PACKAGE_VERSION}"`,
    );
  }
  try {
    execFileSync(
      PACK_BIN_COMMAND,
      ["init", "--help"],
      {
        cwd: workRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env,
        timeout: BINARY_EXECUTION_TIMEOUT_MS,
      },
    );
  } catch (error) {
    throw new Error(
      `isolated ${PACK_BIN_COMMAND} init --help failed: ${commandFailureDetail(error)}`,
    );
  }
  return version;
}

/**
 * Step 4/5 — extract the unchanged version-pinned bridge locator from the
 * installed skill payloads themselves (not reconstructed from expectations)
 * and assert every installed skill carries the same pinned spec with no
 * unresolved adapter-version token.
 */
function extractInstalledPinnedLocator(repoRoot, expectedVersion) {
  const expectedSpec = `${PACK_PACKAGE_NAME}@${expectedVersion}`;
  const locatorPattern = new RegExp(`npx --yes (${PACK_PACKAGE_NAME}@\\S+) workflow`);
  const observedSpecs = new Set();
  for (const stage of PACK_ASSET_STAGES) {
    const skillPath = join(
      repoRoot,
      ".opencode",
      "skills",
      `goulart-${stage}`,
      "SKILL.md",
    );
    const content = readFileSync(skillPath, "utf8");
    if (content.includes(CANONICAL_ASSET_VERSION_TOKEN)) {
      throw new Error(
        `${skillPath} must not retain the unresolved adapter-version token`,
      );
    }
    const match = locatorPattern.exec(content);
    if (match === null) {
      throw new Error(`${skillPath} must carry the version-pinned bridge locator`);
    }
    observedSpecs.add(match[1] ?? "");
  }
  const specs = [...observedSpecs];
  if (specs.length !== 1 || specs[0] !== expectedSpec) {
    throw new Error(
      `every installed skill payload must carry the same unchanged pinned ` +
        `locator "${expectedSpec}" (observed: ${specs.join(", ")})`,
    );
  }
  return expectedSpec;
}

/**
 * Step 4/5 — one-shot initialization through the ephemeral package runner
 * (npx against the exact packed tarball) configured against the local test
 * registry. The runner process exits when init completes, leaving no binary
 * on PATH.
 */
function initializeWithOneShotPackageRunner(
  workRoot,
  registry,
  tarballFileName,
) {
  const repo = join(workRoot, "repo");
  mkdirSync(repo, { recursive: true });
  try {
    execFileSync("git", ["init", "-q", "."], {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: GIT_INIT_TIMEOUT_MS,
    });
  } catch (error) {
    throw new Error(`git init failed: ${commandFailureDetail(error)}`);
  }

  // The `./`-prefixed relative spec is how npm parses local tarball files.
  let output;
  try {
    output = execFileSync(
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
        stdio: ["ignore", "pipe", "pipe"],
        env: isolatedRegistryNpmEnv(workRoot, registry, "runner-cache"),
        timeout: ONE_SHOT_INIT_TIMEOUT_MS,
      },
    );
  } catch (error) {
    throw new Error(
      `one-shot init through the ephemeral package runner failed: ${commandFailureDetail(error)}`,
    );
  }
  if (!output.includes("Initialized Goulart SDD")) {
    throw new Error(
      "one-shot init through the ephemeral package runner must succeed " +
        `(output: ${output.trim().slice(-500)})`,
    );
  }
  return repo;
}

/**
 * Step 4/5 — cross-process pinned bridge: after the one-shot initializer
 * exited, a separate process invokes the unchanged installed locator with
 * the local registry configured and an isolated (cold) npm cache, and the
 * successful versioned context envelope is asserted.
 */
function invokePinnedBridgeAndAssertEnvelope(workRoot, registry, locatorSpec, repoRoot) {
  let stdout;
  try {
    stdout = execFileSync(
      "npx",
      ["--yes", locatorSpec, "workflow", "context", "--dir", repoRoot],
      {
        cwd: workRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: isolatedRegistryNpmEnv(workRoot, registry, "bridge-cache"),
        timeout: BRIDGE_TIMEOUT_MS,
      },
    );
  } catch (error) {
    throw new Error(
      `cross-process pinned bridge invocation failed: ${commandFailureDetail(error)}`,
    );
  }

  let envelope;
  try {
    envelope = JSON.parse(stdout);
  } catch {
    throw new Error(
      `bridge invocation did not return a JSON envelope: ${stdout.trim().slice(-500)}`,
    );
  }
  if (envelope?.contractVersion !== 1) {
    throw new Error(
      `bridge envelope contractVersion is "${String(envelope?.contractVersion)}", expected 1`,
    );
  }
  if (envelope?.operation !== "context") {
    throw new Error(
      `bridge envelope operation is "${String(envelope?.operation)}", expected "context"`,
    );
  }
  if (envelope?.ok !== true) {
    throw new Error(`bridge envelope reports ok=false: ${stdout.trim().slice(-500)}`);
  }
  // The registry-resolved package executes the pinned backend dependency
  // from its installed module graph — the full runtime works post-exit.
  const backend = envelope?.data?.backend;
  if (
    backend?.name !== "openspec" ||
    backend?.version !== BACKEND_DEPENDENCY_VERSION
  ) {
    throw new Error(
      `bridge envelope backend is "${String(backend?.name)}@${String(backend?.version)}", ` +
        `expected "openspec@${BACKEND_DEPENDENCY_VERSION}"`,
    );
  }
  const reportedRoot = envelope?.data?.rootPath;
  if (typeof reportedRoot !== "string" || resolve(reportedRoot) !== resolve(repoRoot)) {
    throw new Error(
      `bridge envelope rootPath "${String(reportedRoot)}" does not match the initialized repository`,
    );
  }
}

/**
 * Step 5/5 — public-registry validation harness in its dormant default mode:
 * it remains dormant until the package exists publicly. A harness failure
 * fails the smoke controlled; neither mode publishes anything.
 */
function runPublicRegistryHarnessDormant(workRoot) {
  const packageSpec = `${PACK_PACKAGE_NAME}@${PACK_PACKAGE_VERSION}`;
  let stdout = "";
  let stderr = "";
  let status = 0;
  try {
    stdout = execFileSync(
      process.execPath,
      [verifyRegistryScript],
      {
        cwd: workRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: { PATH: repositoryFreePath() },
        timeout: PUBLIC_HARNESS_TIMEOUT_MS,
      },
    );
  } catch (error) {
    status = typeof error?.status === "number" ? error.status : 1;
    stdout = typeof error?.stdout === "string" ? error.stdout : "";
    stderr = typeof error?.stderr === "string" ? error.stderr : "";
  }
  const output = `${stdout}${stderr}`;
  if (status !== 0) {
    throw new Error(
      `the public-registry validation harness failed:\n${output.trim()}`,
    );
  }
  if (output.includes("DORMANT")) {
    log(
      `step 5/5 public-registry: DORMANT - ${packageSpec} is not published; ` +
        "public-registry validation is deferred to the post-review release procedure",
    );
    return;
  }
  if (output.includes("PUBLIC")) {
    log(
      `step 5/5 public-registry: PUBLIC - ${packageSpec} is published; ` +
        "full verification runs via --require-published in the release procedure",
    );
    return;
  }
  throw new Error(
    `the public-registry validation harness reported neither DORMANT nor PUBLIC:\n${output.trim()}`,
  );
}

async function main() {
  const workRoot = mkdtempSync(join(tmpdir(), "goulart-release-smoke-"));
  let registry;
  let currentStep = "startup";
  try {
    log(
      `${PACK_PACKAGE_NAME}@${PACK_PACKAGE_VERSION} pre-publication release smoke`,
    );

    currentStep = "step 1/5 pack";
    const { report, tarballPath } = packAndVerifyTarball(workRoot);
    log(
      `step 1/5 pack: tarball verified (${String(report.files.length)} files) ` +
        "within the explicit allow-list",
    );

    currentStep = "step 2/5 isolated-install";
    const installedVersion = installIsolatedAndExecute(workRoot, tarballPath);
    log(
      `step 2/5 isolated-install: ${PACK_BIN_COMMAND} --version ${installedVersion}; ` +
        "init --help succeeded",
    );

    currentStep = "step 3/5 local-registry";
    registry = await startLocalRegistry(workRoot);
    publishPackageToRegistry(workRoot, tarballPath, registry);
    const pinnedSpec = `${PACK_PACKAGE_NAME}@${PACK_PACKAGE_VERSION}`;
    log(
      `step 3/5 local-registry: published ${pinnedSpec} to the loopback-only ` +
        `registry at ${registry.url} (no public publication)`,
    );

    currentStep = "step 4/5 pinned-bridge";
    const repo = initializeWithOneShotPackageRunner(
      workRoot,
      registry,
      report.filename,
    );
    const locatorSpec = extractInstalledPinnedLocator(repo, report.version);
    const registryVersion = resolveRegistryPackageVersion(
      workRoot,
      registry,
      pinnedSpec,
    );
    if (registryVersion !== report.version) {
      throw new Error(
        `the local registry resolved "${registryVersion}", expected "${report.version}"`,
      );
    }
    invokePinnedBridgeAndAssertEnvelope(workRoot, registry, locatorSpec, repo);
    log(
      `step 4/5 pinned-bridge: one-shot init exited; separate process ` +
        `resolved ${pinnedSpec} from the local registry with a cold cache`,
    );
    log("step 4/5 pinned-bridge: contract-version-1 context envelope verified");

    currentStep = "step 5/5 public-registry";
    runPublicRegistryHarnessDormant(workRoot);

    log("PASS: local release smoke complete; public publication not attempted");
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    fail(`${currentStep}: ${reason}`);
  } finally {
    if (registry !== undefined) {
      try {
        await registry.stop();
      } catch {
        // Registry shutdown is best-effort cleanup; the smoke result is
        // already reported and `stop()` escalates SIGTERM to SIGKILL.
      }
    }
    rmSync(workRoot, { recursive: true, force: true });
  }
}

main();