import { execFileSync } from "node:child_process";
import { delimiter } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createIsolatedWorkRoot,
  ensureCliBuildOutput,
  globalPrefixBinDir,
  installTarballIntoIsolatedPrefix,
  packCliTarball,
  packedTarballPath,
  removeIsolatedWorkRoot,
  repositoryFreePath,
} from "./helpers/pack-harness.js";
import {
  EXPECTED_MANAGED_FILES,
  assertPersistentBridgeContextEnvelope,
  extractInstalledPinnedLocator,
  initializeCleanRepository,
  initializeRepositoryWithOneShotPackageRunner,
  invokePersistentBridgeInSeparateProcess,
  snapshotManagedAssets,
} from "./helpers/e2e-harness.js";
import {
  publishPackageToRegistry,
  resolveRegistryPackageVersion,
  startLocalRegistry,
  type LocalRegistry,
} from "./helpers/local-registry-harness.js";

// TP-114 (specs/runtime-packaging/spec.md, "Runtime assets are versioned and
// reproducible" / "Reproducible clean install"): the same package version
// initializing two clean repositories SHALL produce byte-identical managed
// Goulart, adapter, and backend assets. The installer records the adapter
// version and generates every managed asset deterministically — no
// nondeterministic content, and stable ordering/generation for every managed
// payload.

describe("CLI temporary-repository E2E", () => {
  it("cleanInstallsAreReproducible", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      const report = packCliTarball(workRoot);
      const prefix = installTarballIntoIsolatedPrefix(
        workRoot,
        packedTarballPath(workRoot, report),
      );

      // Isolated execution: only the installed `goulart` plus a
      // repository-free PATH, so both repositories are initialized by the
      // exact same package version from the tarball.
      const env = {
        ...process.env,
        PATH: `${globalPrefixBinDir(prefix)}${delimiter}${repositoryFreePath()}`,
      };

      const repoA = initializeCleanRepository(workRoot, "repo-a", env);
      const repoB = initializeCleanRepository(workRoot, "repo-b", env);

      const snapshotA = snapshotManagedAssets(repoA);
      const snapshotB = snapshotManagedAssets(repoB);

      // No vacuous pass: both clean installs must carry the complete frozen
      // managed-asset set before byte identity is meaningful.
      expect(
        [...snapshotA.keys()].sort(),
        "repo A must contain the complete managed-asset set",
      ).toEqual(EXPECTED_MANAGED_FILES);
      expect(
        [...snapshotB.keys()].sort(),
        "repo B must contain the complete managed-asset set",
      ).toEqual(EXPECTED_MANAGED_FILES);

      // Reproducible clean install: the managed Goulart, adapter, and backend
      // assets are byte-identical between the two clean repositories.
      const differingFiles = [...snapshotA.entries()]
        .filter(
          ([relativePath, digest]) => snapshotB.get(relativePath) !== digest,
        )
        .map(([relativePath]) => relativePath);
      expect(
        differingFiles,
        "managed assets of two clean installs of the same version must be byte-identical",
      ).toEqual([]);
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Pack, isolated global install of the tarball (runtime dependency tree),
    // and two clean-repository initializations form one integration boundary.
  }, 300_000);
});

describe("CLI persistent-bridge E2E (local registry)", () => {
  // TP-115/TP-036 (specs/runtime-packaging/spec.md, "The bridge remains
  // available after one-shot initialization" / "Persistent bridge availability
  // in local registry"; specs/goulart-init/spec.md, "init leaves the bridge
  // callable after the process exits" / "Bridge after one-shot init against
  // local registry"): initialization runs through an ephemeral package runner
  // against the local test registry and the process exits; a later invocation
  // with the local registry configured resolves the same package version and
  // succeeds. Pre-publication validation only — nothing is published to any
  // public registry (design.md "Persistent bridge invocation after `npx
  // init`").
  it("bridgeWorksAfterInitializerExitsInLocalRegistry", async () => {
    const workRoot = await createIsolatedWorkRoot();
    let registry: LocalRegistry | undefined;
    try {
      const report = packCliTarball(workRoot);

      // Deterministic loopback-only registry with isolated storage.
      registry = await startLocalRegistry(workRoot);

      // Publish the exact package version to the local registry only.
      publishPackageToRegistry(
        workRoot,
        packedTarballPath(workRoot, report),
        registry,
      );

      // One-shot initialization through the ephemeral package runner against
      // the local test registry: the runner process exits after init, leaving
      // no binary on PATH.
      const repo = initializeRepositoryWithOneShotPackageRunner(
        workRoot,
        report.filename,
        registry,
        "repo",
      );

      // The installed payloads carry the unchanged version-pinned locator.
      const locatorSpec = extractInstalledPinnedLocator(repo, report.version);
      expect(locatorSpec).toBe(`goulart-sdd@${report.version}`);

      // A later invocation with the local registry configured resolves the
      // same package version from that registry (separate process, isolated
      // cold cache).
      const registryVersion = resolveRegistryPackageVersion(
        workRoot,
        registry,
        `goulart-sdd@${report.version}`,
      );
      expect(registryVersion).toBe(report.version);

      // ... and the installed bridge succeeds after the initializer exited.
      const bridgeOutput = invokePersistentBridgeInSeparateProcess(
        workRoot,
        registry,
        locatorSpec,
        repo,
      );
      assertPersistentBridgeContextEnvelope(bridgeOutput, repo);
    } finally {
      await registry?.stop();
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Pack, loopback-registry publication, ephemeral-runner init, and the
    // cross-process pinned-bridge resolution form one integration boundary.
    // The isolated cold caches download the runtime dependency tree through
    // the registry uplink; keep this boundary above the unit-test timeout.
  }, 420_000);

  // TP-045 (specs/installation-tests/spec.md, "The bridge remains callable
  // after initialization exits" / "Persistent bridge process in local
  // registry"): the E2E test completes initialization against the local test
  // registry and starts a separate bridge process; the unchanged pinned
  // locator resolves from that registry and returns a successful versioned
  // response.
  it("separateProcessInvokesPersistentLocalRegistryBridge", async () => {
    const workRoot = await createIsolatedWorkRoot();
    let registry: LocalRegistry | undefined;
    try {
      const report = packCliTarball(workRoot);

      registry = await startLocalRegistry(workRoot);
      publishPackageToRegistry(
        workRoot,
        packedTarballPath(workRoot, report),
        registry,
      );

      // Complete initialization against the local test registry through the
      // ephemeral package runner; that process exits before the bridge call.
      const repo = initializeRepositoryWithOneShotPackageRunner(
        workRoot,
        report.filename,
        registry,
        "repo",
      );

      // The unchanged pinned locator is extracted from the installed skill
      // payloads themselves — not reconstructed from expectations.
      const locatorSpec = extractInstalledPinnedLocator(repo, report.version);

      // A separate process invokes the installed bridge command with the
      // local registry configured and an isolated (cold) npm cache.
      const bridgeOutput = invokePersistentBridgeInSeparateProcess(
        workRoot,
        registry,
        locatorSpec,
        repo,
      );

      // Successful versioned response: contract-version-1 envelope for the
      // initialized repository.
      assertPersistentBridgeContextEnvelope(bridgeOutput, repo);
    } finally {
      await registry?.stop();
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // One-shot init and the separate cross-process bridge invocation form one
    // integration boundary; the isolated cold caches download the runtime
    // dependency tree through the registry uplink.
  }, 420_000);
});