import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { getCanonicalMethodologyAssets } from "@goulart-sdd/core";
import {
  createIsolatedWorkRoot,
  ensureCliBuildOutput,
  packCliTarball,
  packedTarballPath,
  removeIsolatedWorkRoot,
} from "./helpers/pack-harness.js";
import {
  E2E_SCHEMA_TEMPLATE_NAMES,
  E2E_STAGES,
  EXPECTED_MANAGED_FILES,
  assertPersistentBridgeContextEnvelope,
  createTemporaryGitRepository,
  extractInstalledPinnedLocator,
  initializeCleanRepository,
  initializeRepositoryWithOneShotPackageRunner,
  invokePersistentBridgeInSeparateProcess,
  listInstalledOpencodeRuntimeFiles,
  listPackagedAssetRelativePaths,
  readInstalledFileBytes,
  readPackagedAdapterAssetManifest,
  readPackagedAssetBytes,
  runPackedGoulartInit,
  setupPackedIsolatedCli,
  snapshotManagedAssets,
  writeRepositoryFile,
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
      // Isolated execution: only the installed `goulart` plus a
      // repository-free PATH, so both repositories are initialized by the
      // exact same package version from the tarball.
      const { env } = setupPackedIsolatedCli(workRoot);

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

describe("CLI temp-repository installation E2E (packed CLI)", () => {
  // Task 8.8 temporary-repository installation E2E: every run below uses the
  // isolated packed package (tarball → isolated global install → repository-
  // free PATH), never workspace source files, and publishes nothing to any
  // registry. Coverage:
  // - TP-038 (specs/installation-tests/spec.md "E2E init in temp repo");
  // - TP-109/TP-110 (specs/runtime-packaging/spec.md "Complete OpenCode
  //   manifest" / "No missing runtime dependency");
  // - TP-039 (specs/installation-tests/spec.md "Idempotent re-init");
  // - TP-040 (specs/installation-tests/spec.md "Config validation";
  //   specs/project-state/spec.md "Valid config structure");
  // - TP-041 (specs/installation-tests/spec.md "File integrity");
  // - TP-052 (specs/installation-tests/spec.md "Existing backend root is
  //   preserved").

  it("initializesCompleteRuntimeInTempRepo", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      const { env } = setupPackedIsolatedCli(workRoot);
      const repo = initializeCleanRepository(workRoot, "repo", env);

      // specs/installation-tests/spec.md "E2E init in temp repo": running
      // `goulart init --agent opencode` in a temporary git repository leaves
      // the repository with the complete runtime manifest — `.goulart/
      // config.yaml`, the OpenCode commands and skills, and the backend
      // assets. The frozen managed-file set is asserted exactly, so the
      // scenario cannot pass vacuously on a partial install.
      const snapshot = snapshotManagedAssets(repo);
      expect(
        [...snapshot.keys()].sort(),
        "the initialized temp repository must contain exactly the complete runtime manifest",
      ).toEqual(EXPECTED_MANAGED_FILES);
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Pack, isolated global install, and one temp-repository initialization
    // form one integration boundary.
  }, 300_000);

  it("reinitProducesIdenticalState", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      const { env } = setupPackedIsolatedCli(workRoot);
      const repo = initializeCleanRepository(workRoot, "repo", env);

      // Non-vacuous baseline: the first init installed the complete managed
      // set before the idempotency comparison is meaningful.
      const before = snapshotManagedAssets(repo);
      expect(
        [...before.keys()].sort(),
        "the first init must install the complete managed set",
      ).toEqual(EXPECTED_MANAGED_FILES);

      // specs/installation-tests/spec.md "Idempotent re-init": running
      // `goulart init --agent opencode` twice in the same temp repository
      // leaves all managed files byte-identical after the second run.
      runPackedGoulartInit(env, workRoot, repo);

      const after = snapshotManagedAssets(repo);
      expect(
        [...after.keys()].sort(),
        "re-init must not add or remove managed files",
      ).toEqual([...before.keys()].sort());
      const differingFiles = [...before.entries()]
        .filter(
          ([relativePath, digest]) => after.get(relativePath) !== digest,
        )
        .map(([relativePath]) => relativePath);
      expect(
        differingFiles,
        "all managed files must be byte-identical after the second init",
      ).toEqual([]);
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Two initializations of the same repository through the same isolated
    // packed package form one integration boundary.
  }, 300_000);

  it("installedConfigHasRequiredFields", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      const { report, env } = setupPackedIsolatedCli(workRoot);
      const repo = initializeCleanRepository(workRoot, "repo", env);

      // specs/installation-tests/spec.md "Config validation" and
      // specs/project-state/spec.md "Valid config structure": the installed
      // `.goulart/config.yaml` parses as valid YAML and contains `schema`,
      // `agent`, `adapterVersion`, and `workflowEngine` with non-empty
      // values.
      const config = parseYaml(
        readInstalledFileBytes(repo, ".goulart/config.yaml").toString("utf8"),
      ) as Record<string, unknown>;

      for (const field of [
        "schema",
        "agent",
        "adapterVersion",
        "workflowEngine",
      ]) {
        expect(typeof config[field], `${field} must be a string`).toBe(
          "string",
        );
        expect(
          String(config[field]).trim().length,
          `${field} must be a non-empty value`,
        ).toBeGreaterThan(0);
      }

      // The recorded identifiers are the installed selection itself
      // (goulart-init "Config file created"; project-state "Goulart
      // configuration is authoritative").
      expect(config["schema"]).toBe("goulart-sdd");
      expect(config["agent"]).toBe("opencode");
      expect(config["workflowEngine"]).toBe("openspec");
      expect(config["adapterVersion"]).toBe(report.version);
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Pack, isolated install, initialization, and config inspection form one
    // integration boundary.
  }, 300_000);

  it("installedAssetsMatchCanonicalPayloads", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      const { packagedPackageDir, env } = setupPackedIsolatedCli(workRoot);
      const repo = initializeCleanRepository(workRoot, "repo", env);

      // specs/installation-tests/spec.md "File integrity": each installed
      // file matches the corresponding canonical payload bundled in the
      // package. The comparison source is the isolated installed package's
      // own bundled asset tree — the exact canonical payloads shipped in the
      // tarball under test.

      // The packaged asset tree bundles exactly the core-owned canonical
      // payload set (five commands, five skills, the schema, and its eight
      // templates) plus the adapter asset manifest.
      const canonicalPayloadPaths = Object.keys(
        getCanonicalMethodologyAssets(),
      ).sort();
      expect(canonicalPayloadPaths).toHaveLength(19);
      expect(
        listPackagedAssetRelativePaths(packagedPackageDir).filter(
          (path) => path !== "opencode/adapter-asset-manifest.json",
        ),
        "the packaged asset tree must bundle exactly the canonical payloads",
      ).toEqual(canonicalPayloadPaths);

      // Adapter commands and skills: installed bytes equal the packaged
      // canonical payloads through the packaged adapter manifest mapping.
      const manifest = readPackagedAdapterAssetManifest(packagedPackageDir);
      expect(manifest.assets).toHaveLength(10);
      for (const asset of manifest.assets) {
        const packagedPayload = readPackagedAssetBytes(
          packagedPackageDir,
          asset.sourceLogicalPath,
        );
        expect(
          readInstalledFileBytes(repo, asset.targetPath).equals(
            packagedPayload,
          ),
          `${asset.targetPath} must match the packaged canonical payload`,
        ).toBe(true);
      }

      // Backend schema family: the canonical schema and its eight templates
      // are installed byte-identically under the backend schema directory.
      const backendSchemaRelativePaths = [
        "openspec/schemas/goulart-sdd/schema.yaml",
        ...E2E_SCHEMA_TEMPLATE_NAMES.map(
          (template) => `openspec/schemas/goulart-sdd/templates/${template}`,
        ),
      ];
      for (const relativePath of backendSchemaRelativePaths) {
        const packagedPayload = readPackagedAssetBytes(
          packagedPackageDir,
          relativePath,
        );
        expect(
          readInstalledFileBytes(repo, relativePath).equals(packagedPayload),
          `${relativePath} must match the packaged canonical payload`,
        ).toBe(true);
      }
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Pack, isolated install, initialization, and byte-level payload
    // comparison against the installed package's own bundled assets form one
    // integration boundary.
  }, 300_000);

  it("runtimeHasNoMissingDependency", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      const { env } = setupPackedIsolatedCli(workRoot);
      const repo = initializeCleanRepository(workRoot, "repo", env);

      // specs/runtime-packaging/spec.md "No missing runtime dependency":
      // the initialized runtime is inspected against the manifest — every
      // manifest entry is present and no Goulart lifecycle stage depends on
      // an absent upstream skill or command.

      // Manifest completeness: no managed manifest entry is missing.
      const snapshot = snapshotManagedAssets(repo);
      expect(
        [...snapshot.keys()].sort(),
        "the runtime manifest must have no missing entries",
      ).toEqual(EXPECTED_MANAGED_FILES);

      // Only the Goulart runtime is installed: exactly the five canonical
      // commands and the five canonical skill directories exist.
      const runtimeFiles = listInstalledOpencodeRuntimeFiles(repo);
      const installedCommands = runtimeFiles
        .filter((path) => path.startsWith(".opencode/commands/"))
        .map((path) => path.slice(".opencode/commands/".length))
        .sort();
      expect(installedCommands).toEqual(
        E2E_STAGES.map((stage) => `goulart-${stage}.md`).sort(),
      );
      const installedSkillDirectories = [
        ...new Set(
          runtimeFiles
            .filter((path) => path.startsWith(".opencode/skills/"))
            .map((path) => path.split("/")[2] ?? ""),
        ),
      ].sort();
      expect(installedSkillDirectories).toEqual(
        E2E_STAGES.map((stage) => `goulart-${stage}`).sort(),
      );

      // No installed instruction references an upstream asset path or
      // invokes the backend directly (goulart-init "No upstream adapter
      // dependency").
      for (const relativePath of runtimeFiles) {
        const content = readInstalledFileBytes(repo, relativePath).toString(
          "utf8",
        );
        expect(
          content,
          `${relativePath} must not reference an upstream skill`,
        ).not.toContain(".opencode/skills/openspec-");
        expect(
          content,
          `${relativePath} must not reference an upstream command`,
        ).not.toContain(".opencode/commands/opsx-");
        expect(
          content,
          `${relativePath} must not invoke the backend directly`,
        ).not.toMatch(/\bopenspec[ \t]+\S/);
      }

      // The archive stage routes through the engine-backed version-pinned
      // bridge, not the upstream archive skill.
      const archiveSkill = readInstalledFileBytes(
        repo,
        ".opencode/skills/goulart-archive/SKILL.md",
      ).toString("utf8");
      expect(archiveSkill).toContain("npx --yes goulart-sdd@");
      expect(archiveSkill).toContain("workflow archive");
      expect(archiveSkill).not.toContain(
        ".opencode/skills/openspec-archive-change",
      );
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Pack, isolated install, initialization, and manifest/upstream
    // inspection form one integration boundary.
  }, 300_000);

  it("preservesExistingBackendRoot", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      const { env } = setupPackedIsolatedCli(workRoot);

      // specs/installation-tests/spec.md "Existing backend root is
      // preserved": initializing a temp repository that already contains
      // OpenSpec files and user configuration does not invoke backend
      // cleanup or migration; existing unmanaged content remains and backend
      // preparation reconciles only managed fields and assets.
      const repo = createTemporaryGitRepository(workRoot, "repo", env);
      const userBackendConfig = [
        "schema: goulart-sdd",
        'context: "User-authored project context for the E2E existing-root test."',
        "rules:",
        "  specs:",
        "    - Use SHALL or MUST for normative requirements.",
        "operations:",
        "  apply:",
        "    guidance:",
        "      - Follow the task checklist in order.",
        "store: docs-store",
        "",
      ].join("\n");
      writeRepositoryFile(repo, "openspec/config.yaml", userBackendConfig);
      const unmanagedNote = [
        "# Project notes",
        "",
        "Unmanaged backend content that must survive initialization.",
        "",
      ].join("\n");
      writeRepositoryFile(repo, "openspec/project-notes.md", unmanagedNote);

      runPackedGoulartInit(env, workRoot, repo);

      // Backend preparation reconciled the managed schema selection ...
      const reconciled = parseYaml(
        readInstalledFileBytes(repo, "openspec/config.yaml").toString("utf8"),
      ) as Record<string, unknown>;
      expect(reconciled["schema"]).toBe("goulart-sdd");
      // ... while user-authored configuration is preserved
      // (goulart-init "Backend preparation preserves user context").
      expect(reconciled["context"]).toBe(
        "User-authored project context for the E2E existing-root test.",
      );
      expect(reconciled["rules"]).toEqual({
        specs: ["Use SHALL or MUST for normative requirements."],
      });
      expect(reconciled["operations"]).toEqual({
        apply: { guidance: ["Follow the task checklist in order."] },
      });
      expect(reconciled["store"]).toBe("docs-store");

      // Existing unmanaged content remains untouched.
      expect(
        readInstalledFileBytes(repo, "openspec/project-notes.md").toString(
          "utf8",
        ),
        "unmanaged backend content must survive initialization",
      ).toBe(unmanagedNote);

      // Backend preparation reconciled only managed fields and assets: the
      // complete managed manifest (including the backend schema family) is
      // present alongside the preserved unmanaged content, and nothing else
      // was added or removed (no backend cleanup or migration side effects).
      expect(
        [...snapshotManagedAssets(repo).keys()].sort(),
        "the existing root must end with the complete runtime manifest plus the preserved unmanaged content",
      ).toEqual([...EXPECTED_MANAGED_FILES, "openspec/project-notes.md"].sort());
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Pack, isolated install, existing-root preparation, and preservation
    // inspection form one integration boundary.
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