import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  BACKEND_CLI_INVOCATION_PATTERN,
  getCanonicalMethodologyAssets,
  type ArchiveResult,
  type ArtifactInstructions,
  type ChangeHandle,
  type ChangeStatus,
  type ChangeSummary,
  type LifecycleDecision,
  type StoreSummary,
  type ValidationResult,
  type WorkflowContext,
} from "@goulart-sdd/core";
import {
  createIsolatedWorkRoot,
  ensureCliBuildOutput,
  packCliTarball,
  packedTarballPath,
  removeIsolatedWorkRoot,
  repositoryRoot,
} from "./helpers/pack-harness.js";
import {
  E2E_ARCHIVE_FIXTURE_CAPABILITY,
  E2E_SCHEMA_TEMPLATE_NAMES,
  E2E_STAGES,
  EXPECTED_MANAGED_FILES,
  assertPersistentBridgeContextEnvelope,
  createTemporaryGitRepository,
  extractInstalledPinnedLocator,
  initializeCleanRepository,
  initializeRepositoryWithOneShotPackageRunner,
  invokePersistentBridgeInSeparateProcess,
  invokeWorkflowBridge,
  isolatedBackendXdgEnv,
  listInstalledOpencodeRuntimeFiles,
  listPackagedAssetRelativePaths,
  readInstalledFileBytes,
  readPackagedAdapterAssetManifest,
  readPackagedAssetBytes,
  registerIsolatedStore,
  resolveInstalledBackendBinary,
  runPackedGoulartInit,
  runWorkflowBridge,
  seedCompletedArchiveFixture,
  setupPackedIsolatedCli,
  snapshotManagedAssets,
  writeRepositoryFile,
  type WorkflowBridgeEnvelope,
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
        ).not.toMatch(BACKEND_CLI_INVOCATION_PATTERN);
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

describe("CLI workflow-bridge E2E (initialized temp repository)", () => {
  // Task 8.9 workflow-bridge E2E coverage: every run below exercises the
  // isolated packed binary (tarball → isolated global install → repository-
  // free PATH) against an initialized temporary git repository, and publishes
  // nothing to any registry. Coverage:
  // - TP-047 (specs/installation-tests/spec.md "Create and inspect a
  //   change");
  // - TP-048 (specs/installation-tests/spec.md "Explicit scope is
  //   preserved"; specs/workflow-engine/spec.md "Explicit root is
  //   propagated" / "Explicit store is propagated");
  // - TP-049 (specs/installation-tests/spec.md "Lifecycle decision");
  // - TP-050 (specs/installation-tests/spec.md "Premature archive is
  //   blocked"; specs/workflow-engine/spec.md "Premature archive is
  //   rejected");
  // - TP-051/TP-089 (specs/installation-tests/spec.md "Archive through
  //   engine"; specs/openspec-engine/spec.md "Archive without upstream
  //   skill").

  /** The registered store id used by the explicit-scope E2E fixture. */
  const E2E_STORE_ID = "e2e-scope-store";

  it("bridgePreservesExplicitScope", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      const packaged = setupPackedIsolatedCli(workRoot);
      // Isolated XDG directories keep the store registry and global config
      // inside the work root — no machine-global state is read or written.
      const env = isolatedBackendXdgEnv(packaged.env, workRoot);
      const repo = initializeCleanRepository(workRoot, "repo", env);

      // A second Goulart-initialized planning root, registered as a backend
      // store: the explicit-scope fixture's registered store.
      const storeRoot = createTemporaryGitRepository(workRoot, "store", env);
      runPackedGoulartInit(env, workRoot, storeRoot);
      registerIsolatedStore(
        env,
        resolveInstalledBackendBinary(packaged),
        storeRoot,
        E2E_STORE_ID,
      );

      // specs/installation-tests/spec.md "Explicit scope is preserved":
      // bridge operations invoked with an explicit root and a registered
      // store use that resolved scope without falling back to the current
      // directory or the default store. Every invocation below runs from
      // `workRoot` — a directory with no OpenSpec root of its own — so a
      // cwd fallback could only fail or resolve a different root.

      // 1. Explicit root only: the operation resolves the explicit planning
      //    root, not the process current directory.
      const repoContext = invokeWorkflowBridge<WorkflowContext>(
        env,
        workRoot,
        "context",
        ["context", "--dir", repo],
      );
      expect(resolve(repoContext.data?.rootPath ?? "")).toBe(resolve(repo));
      expect(repoContext.data?.storeId).toBeUndefined();
      expect(repoContext.data?.planningHome.root).toBe(resolve(repo));

      // 2. Explicit registered store: the store is the authoritative scope —
      //    its root and id are resolved and echoed, not the --dir root, the
      //    cwd, or a default store.
      const storeContext = invokeWorkflowBridge<WorkflowContext>(
        env,
        workRoot,
        "context",
        ["context", "--dir", repo, "--store", E2E_STORE_ID],
      );
      expect(resolve(storeContext.data?.rootPath ?? "")).toBe(
        resolve(storeRoot),
      );
      expect(storeContext.data?.storeId).toBe(E2E_STORE_ID);

      // 3. Store discovery in the resolved scope lists the registered store.
      const stores = invokeWorkflowBridge<StoreSummary[]>(
        env,
        workRoot,
        "stores",
        ["stores", "--dir", repo],
      );
      const registered = (stores.data ?? []).find(
        (store) => store.id === E2E_STORE_ID,
      );
      expect(registered, "the registered store must be discoverable").toBeDefined();
      expect(resolve(registered?.root ?? "")).toBe(resolve(storeRoot));

      // 4. A mutating operation lands in the store scope: the change is
      //    scaffolded under the store root, never under the --dir root or
      //    the process current directory.
      const created = invokeWorkflowBridge<ChangeHandle>(
        env,
        workRoot,
        "create",
        ["create", "scope-store-demo", "--dir", repo, "--store", E2E_STORE_ID],
      );
      expect(created.data).toMatchObject({
        name: "scope-store-demo",
        schemaName: "goulart-sdd",
      });
      expect(resolve(created.data?.changeRoot ?? "")).toBe(
        resolve(join(storeRoot, "openspec", "changes", "scope-store-demo")),
      );
      expect(
        existsSync(
          join(storeRoot, "openspec", "changes", "scope-store-demo", ".openspec.yaml"),
        ),
        "the created change must live in the store scope",
      ).toBe(true);
      expect(
        existsSync(join(repo, "openspec", "changes", "scope-store-demo")),
        "the created change must not leak into the --dir root",
      ).toBe(false);

      // 5. A read operation on the change scope uses the same resolved
      //    store scope.
      const listed = invokeWorkflowBridge<ChangeSummary[]>(
        env,
        workRoot,
        "list",
        ["list", "--dir", repo, "--store", E2E_STORE_ID],
      );
      expect(
        (listed.data ?? []).map((change) => change.name),
        "the store-scoped list must report the store-scoped change",
      ).toContain("scope-store-demo");

      // 6. An unregistered store is rejected as a structured NO_SCOPE error
      //    naming the requested store: no silent fallback to the default
      //    store occurs.
      const unknownStore = runWorkflowBridge(env, workRoot, [
        "context",
        "--dir",
        repo,
        "--store",
        "ghost-store",
      ]);
      expect(unknownStore.exitCode).not.toBe(0);
      const unknownEnvelope = JSON.parse(
        unknownStore.stderr,
      ) as WorkflowBridgeEnvelope;
      expect(unknownEnvelope).toMatchObject({
        contractVersion: 1,
        operation: "context",
        ok: false,
      });
      expect(unknownEnvelope.error?.code).toBe("NO_SCOPE");
      const requested = (unknownEnvelope.error?.details ?? {}) as {
        requested?: { storeId?: string };
      };
      expect(requested.requested?.storeId).toBe("ghost-store");
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Pack, isolated install, two initialized planning roots, store
    // registration, and the explicit-scope bridge invocations form one
    // integration boundary.
  }, 300_000);

  it("bridgeExercisesChangeOperations", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      const packaged = setupPackedIsolatedCli(workRoot);
      const env = isolatedBackendXdgEnv(packaged.env, workRoot);
      const repo = initializeCleanRepository(workRoot, "repo", env);

      // specs/installation-tests/spec.md "Create and inspect a change":
      // invoking the workflow bridge to create, list, inspect, and validate
      // a change returns a successful structured result for each operation,
      // and the Goulart schema is resolved.

      // 1. Create: the change is scaffolded from the project schema — the
      //    authoritative Goulart config resolves `goulart-sdd`.
      const created = invokeWorkflowBridge<ChangeHandle>(
        env,
        workRoot,
        "create",
        ["create", "e2e-demo-change", "--dir", repo],
      );
      expect(created.data).toMatchObject({
        name: "e2e-demo-change",
        schemaName: "goulart-sdd",
      });
      expect(resolve(created.data?.changeRoot ?? "")).toBe(
        resolve(join(repo, "openspec", "changes", "e2e-demo-change")),
      );

      // 2. List: the created change is reported with its structural task
      //    status.
      const listed = invokeWorkflowBridge<ChangeSummary[]>(
        env,
        workRoot,
        "list",
        ["list", "--dir", repo],
      );
      expect(listed.data).toContainEqual(
        expect.objectContaining({
          name: "e2e-demo-change",
          status: "no-tasks",
          completedTasks: 0,
          totalTasks: 0,
        }),
      );

      // 3. Status: the artifact dependency graph of the change is returned.
      const status = invokeWorkflowBridge<ChangeStatus>(
        env,
        workRoot,
        "status",
        ["status", "--change", "e2e-demo-change", "--dir", repo],
      );
      expect(status.data).toMatchObject({
        name: "e2e-demo-change",
        schemaName: "goulart-sdd",
        isPlanningComplete: false,
      });
      expect(resolve(status.data?.changeRoot ?? "")).toBe(
        resolve(join(repo, "openspec", "changes", "e2e-demo-change")),
      );
      expect(Object.keys(status.data?.artifactPaths ?? {})).toHaveLength(8);
      // The fresh scaffold has no artifact output yet: the first artifact is
      // ready to author, the rest are blocked by their dependencies.
      expect(status.data?.artifactStatuses?.["proposal"]).toBe("ready");
      expect(status.data?.artifactStatuses?.["tasks"]).toBe("blocked");

      // 4. Instructions: the enriched instruction for one artifact carries
      //    the template, context, rules, and dependency information.
      const instructions = invokeWorkflowBridge<ArtifactInstructions>(
        env,
        workRoot,
        "instructions",
        [
          "instructions",
          "proposal",
          "--change",
          "e2e-demo-change",
          "--dir",
          repo,
        ],
      );
      expect(instructions.data).toMatchObject({ artifactId: "proposal" });
      expect((instructions.data?.instruction ?? "").length).toBeGreaterThan(0);
      expect((instructions.data?.template ?? "").length).toBeGreaterThan(0);
      // The proposal artifact declares no dependencies in the Goulart schema.
      expect(instructions.data?.dependencies).toEqual({});

      // 5. Validate: the composed validation result distinguishes artifact
      //    readiness from strict delta-spec validation. The fresh scaffold
      //    has no artifact output and no delta yet, so both outcomes are
      //    false with the reported issues — a successful structured result,
      //    not a transport failure.
      const validated = invokeWorkflowBridge<ValidationResult>(
        env,
        workRoot,
        "validate",
        [
          "validate",
          "proposal",
          "--change",
          "e2e-demo-change",
          "--dir",
          repo,
        ],
      );
      expect(validated.data).toMatchObject({
        changeName: "e2e-demo-change",
        artifactId: "proposal",
      });
      expect(validated.data?.artifactReady).toBe(false);
      expect(validated.data?.deltaSpecsValid).toBe(false);
      expect((validated.data?.issues ?? []).length).toBeGreaterThan(0);
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Pack, isolated install, initialization, and the create/list/status/
    // instructions/validate bridge flow form one integration boundary.
  }, 300_000);

  it("bridgeReturnsLifecycleDecision", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      const packaged = setupPackedIsolatedCli(workRoot);
      const env = isolatedBackendXdgEnv(packaged.env, workRoot);
      const repo = initializeCleanRepository(workRoot, "repo", env);

      // specs/installation-tests/spec.md "Lifecycle decision": invoking the
      // lifecycle operation for an initialized change identifies the current
      // stage, the unresolved gates, and the allowed next Goulart actions.
      invokeWorkflowBridge<ChangeHandle>(
        env,
        workRoot,
        "create",
        ["create", "lifecycle-demo", "--dir", repo],
      );

      // The decision is read-only (specs/workflow-engine/spec.md "Decision
      // does not mutate artifacts"): the managed tree is byte-identical
      // before and after the invocation.
      const before = snapshotManagedAssets(repo);

      const decision = invokeWorkflowBridge<LifecycleDecision>(
        env,
        workRoot,
        "lifecycle",
        ["lifecycle", "--change", "lifecycle-demo", "--dir", repo],
      );

      // The fresh change has no planning artifact output: the decision
      // reports the planning stage, the plan action, and every incomplete
      // planning artifact as an unresolved gate.
      expect(decision.data).toMatchObject({
        changeName: "lifecycle-demo",
        stage: "planning",
        allowedActions: ["plan"],
      });
      expect(
        (decision.data?.unresolvedGates ?? []).map((gate) => gate.id),
      ).toEqual([
        "PROPOSAL_INCOMPLETE",
        "SPECS_INCOMPLETE",
        "DESIGN_INCOMPLETE",
        "TEST_PLAN_INCOMPLETE",
        "TASKS_INCOMPLETE",
      ]);
      expect(decision.data?.evidence).toMatchObject({
        changeExists: true,
        completedTasks: 0,
        totalTasks: 0,
      });

      const after = snapshotManagedAssets(repo);
      const differingFiles = [...after.entries()]
        .filter(
          ([relativePath, digest]) => before.get(relativePath) !== digest,
        )
        .map(([relativePath]) => relativePath);
      expect(
        differingFiles,
        "the lifecycle decision must not mutate any managed artifact",
      ).toEqual([]);
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Pack, isolated install, initialization, change creation, and the
    // lifecycle decision invocation form one integration boundary.
  }, 300_000);

  it("bridgeBlocksPrematureArchive", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      const packaged = setupPackedIsolatedCli(workRoot);
      const env = isolatedBackendXdgEnv(packaged.env, workRoot);
      const repo = initializeCleanRepository(workRoot, "repo", env);

      // specs/installation-tests/spec.md "Premature archive is blocked" and
      // specs/workflow-engine/spec.md "Premature archive is rejected":
      // requesting archive before a fresh permitting verification result
      // returns a stable GATE_BLOCKED error and the backend change is not
      // archived.
      invokeWorkflowBridge<ChangeHandle>(
        env,
        workRoot,
        "create",
        ["create", "premature-demo", "--dir", repo],
      );

      const before = snapshotManagedAssets(repo);
      const blocked = runWorkflowBridge(env, workRoot, [
        "archive",
        "--change",
        "premature-demo",
        "--dir",
        repo,
      ]);

      // The bridge reports the structured gate rejection and exits
      // non-zero.
      expect(blocked.exitCode).not.toBe(0);
      const envelope = JSON.parse(blocked.stderr) as WorkflowBridgeEnvelope;
      expect(envelope).toMatchObject({
        contractVersion: 1,
        operation: "archive",
        ok: false,
      });
      expect(envelope.error?.code).toBe("GATE_BLOCKED");
      const details = (envelope.error?.details ?? {}) as {
        action?: string;
        stage?: string;
        unresolvedGateIds?: string[];
      };
      expect(details.action).toBe("archive");
      expect(details.stage).toBe("planning");
      expect(details.unresolvedGateIds).toContain("PROPOSAL_INCOMPLETE");

      // No mutation: every managed file is byte-identical, the change is
      // still active, and the backend archive directory holds no entries.
      const after = snapshotManagedAssets(repo);
      const differingFiles = [...after.entries()]
        .filter(
          ([relativePath, digest]) => before.get(relativePath) !== digest,
        )
        .map(([relativePath]) => relativePath);
      expect(
        differingFiles,
        "the blocked archive must not mutate any managed file",
      ).toEqual([]);
      expect(
        existsSync(join(repo, "openspec", "changes", "premature-demo")),
        "the blocked change must remain active",
      ).toBe(true);
      const archiveDirectory = join(repo, "openspec", "changes", "archive");
      expect(
        existsSync(archiveDirectory) ? readdirSync(archiveDirectory) : [],
        "the blocked archive must not create archive entries",
      ).toEqual([]);
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Pack, isolated install, initialization, change creation, and the
    // blocked archive invocation form one integration boundary.
  }, 300_000);

  it("bridgeArchivesWithoutUpstreamSkill", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      const packaged = setupPackedIsolatedCli(workRoot);
      const env = isolatedBackendXdgEnv(packaged.env, workRoot);
      const repo = initializeCleanRepository(workRoot, "repo", env);

      // specs/installation-tests/spec.md "Archive through engine" and
      // specs/openspec-engine/spec.md "Archive without upstream skill": the
      // initialized runtime — Goulart runtime only — archives a completed
      // fixture through `goulart workflow archive`, and the engine performs
      // the single backend archive operation without any upstream archive
      // skill dependency.

      // The installed runtime carries only the Goulart archive stage, routed
      // through the engine-backed bridge; no upstream archive skill exists.
      expect(
        existsSync(join(repo, ".opencode", "skills", "openspec-archive-change")),
        "the runtime must not carry the upstream archive skill",
      ).toBe(false);
      const archiveSkill = readInstalledFileBytes(
        repo,
        ".opencode/skills/goulart-archive/SKILL.md",
      ).toString("utf8");
      expect(archiveSkill).toContain("workflow archive");

      // The completed fixture: a bridge-created change whose artifacts carry
      // the full permitting lifecycle evidence contract.
      const created = invokeWorkflowBridge<ChangeHandle>(
        env,
        workRoot,
        "create",
        ["create", "archive-demo", "--dir", repo],
      );
      expect(created.data?.schemaName).toBe("goulart-sdd");
      seedCompletedArchiveFixture(repo, "archive-demo");

      // The lifecycle decision recognizes the completed fixture as
      // archive-ready with no unresolved gates.
      const ready = invokeWorkflowBridge<LifecycleDecision>(
        env,
        workRoot,
        "lifecycle",
        ["lifecycle", "--change", "archive-demo", "--dir", repo],
      );
      expect(ready.data).toMatchObject({
        changeName: "archive-demo",
        stage: "archive-ready",
        allowedActions: ["archive"],
      });
      expect(ready.data?.unresolvedGates).toEqual([]);

      // The engine-backed archive succeeds through the bridge alone.
      const archived = invokeWorkflowBridge<ArchiveResult>(
        env,
        workRoot,
        "archive",
        ["archive", "--change", "archive-demo", "--dir", repo],
      );
      expect(archived.data).toMatchObject({
        changeName: "archive-demo",
        completed: true,
      });
      expect(archived.data?.archivedPath).toContain(
        join("openspec", "changes", "archive"),
      );
      expect(archived.data?.specSync.updated).toBe(true);
      expect((archived.data?.specSync.totals?.added ?? 0)).toBeGreaterThanOrEqual(1);
      expect(archived.data?.warnings).toEqual([]);

      // The single archive operation performed the spec synchronization
      // internally: the change moved to the archive directory and the
      // capability's main spec now exists.
      expect(
        existsSync(join(repo, "openspec", "changes", "archive-demo")),
        "the archived change must no longer be active",
      ).toBe(false);
      const archiveDirectory = join(repo, "openspec", "changes", "archive");
      expect(
        readdirSync(archiveDirectory).some((entry) =>
          entry.endsWith("-archive-demo"),
        ),
        "the archive directory must hold the archived change",
      ).toBe(true);
      expect(
        existsSync(
          join(
            repo,
            "openspec",
            "specs",
            E2E_ARCHIVE_FIXTURE_CAPABILITY,
            "spec.md",
          ),
        ),
        "the archive operation must synchronize the main spec internally",
      ).toBe(true);
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Pack, isolated install, initialization, fixture seeding, and the
    // engine-backed archive invocation form one integration boundary.
  }, 300_000);
});

// TP-095 (specs/product-documentation/spec.md "Getting Started works for
// external repositories" / "External repo initialization", with the
// "Prerequisite documented" and removal-deferral requirements that apply to
// Getting Started as well): the Getting Started guide SHALL allow a user to
// initialize Goulart SDD in a repository other than `goulart-sdd`, using the
// real published CLI — never the bootstrap repository. The guide contract is
// asserted statically against `docs/getting-started.md`, and the documented
// flow is executed by the guide fixture in a fresh external git repository
// through the isolated packed CLI (the same package the guide documents).

describe("Getting Started guide E2E (fresh external repository)", () => {
  it("gettingStartedWorksInFreshRepo", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      // 1. Guide contract: the documented install path is the real published
      //    `goulart-sdd` package — not a global OpenSpec install and not the
      //    bootstrap repository.
      const guide = readFileSync(
        join(repositoryRoot, "docs", "getting-started.md"),
        "utf8",
      );

      // The documented initialization entry points (one-shot and global).
      expect(
        guide,
        "the guide must document the one-shot `npx goulart-sdd init` path",
      ).toContain("npx goulart-sdd init");
      expect(
        guide,
        "the guide must document the global `npm install -g goulart-sdd` path",
      ).toContain("npm install -g goulart-sdd");
      expect(
        guide,
        "the guide must document the explicit `goulart init` command",
      ).toContain("goulart init");

      // specs/product-documentation/spec.md "Prerequisite documented": the
      // supported Node.js range is stated before the install command, and
      // the guide explains that the published package installs the pinned
      // OpenSpec backend dependency — the user never installs OpenSpec.
      const nodeBaselineIndex = guide.indexOf("20.19.0");
      const firstInstallIndex = guide.indexOf("npx goulart-sdd init");
      expect(
        nodeBaselineIndex,
        "the guide must state the Node.js 20.19.0 baseline",
      ).toBeGreaterThanOrEqual(0);
      expect(
        nodeBaselineIndex,
        "the Node.js baseline must be stated before the install command",
      ).toBeLessThan(firstInstallIndex);
      expect(
        guide,
        "the guide must document the pinned OpenSpec backend dependency",
      ).toContain("@fission-ai/openspec");
      expect(
        guide,
        "the guide must not instruct a global OpenSpec installation",
      ).not.toContain("npm install -g @fission-ai/openspec");

      // The normal user workflow is `goulart init` plus the installed
      // `goulart-*` commands: no raw `opsx-*` command is part of the guide.
      expect(
        guide,
        "the guide must not present raw opsx-* commands",
      ).not.toContain("/opsx-");
      for (const stage of E2E_STAGES) {
        expect(
          guide,
          `the guide must document the /goulart-${stage} lifecycle command`,
        ).toContain(`/goulart-${stage}`);
      }

      // The removal/uninstall deferral is documented for Getting Started.
      expect(
        guide.toLowerCase(),
        "the guide must document the v0.2 uninstall/removal deferral",
      ).toContain("uninstall");

      // 2. Executable guide fixture: the documented flow works in a fresh
      //    external git repository — created outside this repository and
      //    initialized through the isolated packed CLI on a repository-free
      //    PATH, so neither the bootstrap repository nor workspace sources
      //    are referenced.
      const { env } = setupPackedIsolatedCli(workRoot);
      const repo = createTemporaryGitRepository(
        workRoot,
        "external-repo",
        env,
      );
      runPackedGoulartInit(env, workRoot, repo);

      // The guide's authoritative configuration: `.goulart/config.yaml`
      // records the selected agent and engine in the fresh repository.
      const config = parseYaml(
        readInstalledFileBytes(repo, ".goulart/config.yaml").toString("utf8"),
      ) as Record<string, unknown>;
      expect(config["schema"]).toBe("goulart-sdd");
      expect(config["agent"]).toBe("opencode");
      expect(config["workflowEngine"]).toBe("openspec");

      // The guide's lifecycle entry points exist in the fresh repository:
      // every documented `/goulart-*` command has its installed command and
      // skill payload.
      for (const stage of E2E_STAGES) {
        expect(
          existsSync(join(repo, ".opencode", "commands", `goulart-${stage}.md`)),
          `the guide's /goulart-${stage} command must be installed`,
        ).toBe(true);
        expect(
          existsSync(
            join(repo, ".opencode", "skills", `goulart-${stage}`, "SKILL.md"),
          ),
          `the /goulart-${stage} skill must be installed`,
        ).toBe(true);
      }

      // The installed runtime carries the backend state — the fresh repo
      // needs no globally installed OpenSpec.
      expect(
        existsSync(join(repo, "openspec", "config.yaml")),
        "the backend configuration must be installed",
      ).toBe(true);
      expect(
        existsSync(join(repo, "openspec", "schemas", "goulart-sdd", "schema.yaml")),
        "the Goulart schema must be installed",
      ).toBe(true);

      // The guide's documented machine contract: `goulart workflow` resolves
      // the installed backend from the fresh repository without any global
      // executable.
      const context = invokeWorkflowBridge<WorkflowContext>(
        env,
        workRoot,
        "context",
        ["context", "--dir", repo],
      );
      expect(resolve(context.data?.rootPath ?? "")).toBe(resolve(repo));
      expect(context.data?.backend).toEqual({
        name: "openspec",
        version: "1.13.0",
      });
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Pack, isolated install, fresh-external-repository initialization, and
    // the bridge context invocation form one integration boundary.
  }, 300_000);
});