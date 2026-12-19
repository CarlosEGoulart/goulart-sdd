import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import {
  authorizeManagedFileOverwrites,
  buildManagedFileInventory,
  checkGoulartConfigCompatibility,
  createFileSystemManagedFileStateProvider,
  detectExistingInstallation,
  hashManagedFileContent,
  planSafeReinit,
  reconcileBackendConfig,
  resolveManagedFileConflicts,
  USER_BACKEND_CONFIG_KEYS,
  type ManagedFileStateProvider,
} from "@goulart-sdd/core";

/**
 * Safe and idempotent initialization policy (tasks 4.1 and 4.2).
 *
 * Task 4.1 primary coverage: TP-124 (safe-initialization "Modified config
 * preserved"), TP-125 ("Modified adapter files preserved"), TP-126 ("Modified
 * backend assets preserved"), and TP-129 ("Timestamp-only change").
 *
 * Task 4.2 primary coverage: TP-127 (safe-initialization "User backend context
 * preserved") — backend-owned configuration reconciliation keeps user-authored
 * `context`, `rules`, `operations`, and other unmanaged keys while updating
 * only managed fields.
 *
 * Task 4.3 primary coverage: TP-123 (safe-initialization "Re-init detects
 * existing installation" / "Already initialized"), related TP-128 ("Clean
 * re-init") and TP-130 ("Incompatible config triggers re-init prompt") —
 * deterministic existing-installation detection, byte-identical clean re-init
 * without prompts, and explicit prompt/confirmation on an incompatible/older
 * config instead of a silent reset.
 *
 * The policy is exercised through its pure, injectable surface: a managed-file
 * inventory built from canonical expectations, a state provider supplying
 * content hashes (never filesystem timestamps), per-file conflict resolution,
 * explicit orchestrator confirmation before any modified file may be
 * overwritten, deterministic backend-config reconciliation, and the composed
 * safe re-init decision (task 4.3). No CLI flow and no concrete
 * backend/filesystem integration is involved; those belong to tasks 5.6/7.x.
 */

/** Canonical `.goulart/config.yaml` content the initializer would write. */
const CANONICAL_CONFIG = [
  "schema: goulart-sdd",
  "agent: opencode",
  "adapterVersion: 0.2.0",
  "",
].join("\n");

/** The same config after a manual user edit. */
const MODIFIED_CONFIG = [
  "schema: goulart-sdd",
  "agent: user-customized-agent",
  "adapterVersion: 0.2.0",
  "",
].join("\n");

/**
 * Deterministic in-memory state provider: current content stands in for disk,
 * and only content hashes are observable through the provider contract.
 */
function memoryProvider(
  contents: Readonly<Record<string, string>>,
): ManagedFileStateProvider {
  return {
    async readContentHash(relativePath: string): Promise<string | undefined> {
      const content = contents[relativePath];
      return content === undefined
        ? undefined
        : hashManagedFileContent(content);
    },
  };
}

describe("safe initialization managed-file conflict policy", () => {
  it("preservesModifiedConfigUntilConfirmed", async () => {
    // A manually edited `.goulart/config.yaml` must not be overwritten
    // silently: re-init requires the orchestrator to surface the conflict and
    // obtain explicit confirmation (safe-initialization "Modified config
    // preserved"; re-init prompts before overwriting).
    const inventory = buildManagedFileInventory([
      {
        relativePath: ".goulart/config.yaml",
        kind: "goulart-config",
        expectedContent: CANONICAL_CONFIG,
      },
    ]);

    const report = await resolveManagedFileConflicts(
      inventory,
      memoryProvider({ ".goulart/config.yaml": MODIFIED_CONFIG }),
    );

    expect(report.requiresConfirmation).toBe(true);
    expect(report.decisions).toHaveLength(1);
    const [decision] = report.decisions;
    expect(decision?.relativePath).toBe(".goulart/config.yaml");
    expect(decision?.kind).toBe("goulart-config");
    expect(decision?.state).toBe("modified");
    expect(decision?.action).toBe("requires-confirmation");
    expect(decision?.confirmationRequired).toBe(true);
    expect(report.conflicts).toHaveLength(1);
    expect(report.conflicts[0]?.expectedHash).toBe(
      hashManagedFileContent(CANONICAL_CONFIG),
    );
    expect(report.conflicts[0]?.observedHash).toBe(
      hashManagedFileContent(MODIFIED_CONFIG),
    );

    // Without explicit confirmation the modified config stays preserved: no
    // overwrite is authorized for it.
    const unconfirmed = authorizeManagedFileOverwrites(report, []);
    expect(unconfirmed.decisions).toEqual([
      {
        relativePath: ".goulart/config.yaml",
        kind: "goulart-config",
        authorization: "preserved-until-confirmed",
      },
    ]);

    // Only an explicit orchestrator confirmation unlocks the overwrite.
    const confirmed = authorizeManagedFileOverwrites(report, [
      ".goulart/config.yaml",
    ]);
    expect(confirmed.decisions).toEqual([
      {
        relativePath: ".goulart/config.yaml",
        kind: "goulart-config",
        authorization: "overwrite-authorized",
      },
    ]);

    // Results are stable and JSON-serializable.
    expect(JSON.parse(JSON.stringify(report))).toEqual(report);
  });

  it("preservesModifiedAdapterFileUntilConfirmed", async () => {
    // A modified adapter command/skill file is prompted for specifically, and
    // clean adapter files remain reconcilable (safe-initialization "Modified
    // adapter files preserved"; design.md "Runtime manifest").
    const inventory = buildManagedFileInventory([
      {
        relativePath: ".opencode/commands/goulart-apply.md",
        kind: "adapter-asset",
        expectedContent: "# goulart apply\n\ncanonical payload\n",
      },
      {
        relativePath: ".opencode/commands/goulart-plan.md",
        kind: "adapter-asset",
        expectedContent: "# goulart plan\n",
      },
      {
        relativePath: ".opencode/skills/goulart-apply/SKILL.md",
        kind: "adapter-asset",
        expectedContent: "# goulart-apply skill\n",
      },
    ]);

    const report = await resolveManagedFileConflicts(
      inventory,
      memoryProvider({
        ".opencode/commands/goulart-apply.md":
          "# goulart apply\n\nuser edited this command\n",
        ".opencode/commands/goulart-plan.md": "# goulart plan\n",
        // The skill file is absent from disk: it may be created freely.
      }),
    );

    const decisionsByPath = new Map(
      report.decisions.map((entry) => [entry.relativePath, entry]),
    );

    // Per-file decision: only the modified adapter file requires confirmation.
    const modified = decisionsByPath.get(".opencode/commands/goulart-apply.md");
    expect(modified?.state).toBe("modified");
    expect(modified?.action).toBe("requires-confirmation");
    expect(modified?.confirmationRequired).toBe(true);

    // Clean adapter files are reconciled without prompts.
    const clean = decisionsByPath.get(".opencode/commands/goulart-plan.md");
    expect(clean?.state).toBe("unmodified");
    expect(clean?.action).toBe("reconcile");
    expect(clean?.confirmationRequired).toBe(false);

    // Absent adapter files are created without confirmation.
    const absent = decisionsByPath.get(
      ".opencode/skills/goulart-apply/SKILL.md",
    );
    expect(absent?.state).toBe("absent");
    expect(absent?.action).toBe("create");
    expect(absent?.confirmationRequired).toBe(false);

    // The modified file is preserved until the orchestrator confirms it
    // explicitly; the confirmation names that exact file.
    const unconfirmed = authorizeManagedFileOverwrites(report, []);
    expect(unconfirmed.decisions).toHaveLength(1);
    expect(unconfirmed.decisions[0]?.relativePath).toBe(
      ".opencode/commands/goulart-apply.md",
    );
    expect(unconfirmed.decisions[0]?.authorization).toBe(
      "preserved-until-confirmed",
    );

    const confirmed = authorizeManagedFileOverwrites(report, [
      ".opencode/commands/goulart-apply.md",
    ]);
    expect(confirmed.decisions[0]?.authorization).toBe("overwrite-authorized");
  });

  it("preservesModifiedBackendAssetUntilConfirmed", async () => {
    // A modified managed backend schema/template is prompted for specifically
    // and never silently overwritten; clean backend assets stay reconcilable
    // (safe-initialization "Modified backend assets preserved"; design.md
    // "Runtime manifest": modified managed backend files follow the same
    // conflict policy as adapter files).
    const inventory = buildManagedFileInventory([
      {
        relativePath: "openspec/schemas/goulart-sdd/schema.yaml",
        kind: "backend-asset",
        expectedContent: "name: goulart-sdd\n",
      },
      {
        relativePath: "openspec/schemas/goulart-sdd/templates/proposal.md",
        kind: "backend-asset",
        expectedContent: "# Proposal\n",
      },
    ]);

    const report = await resolveManagedFileConflicts(
      inventory,
      memoryProvider({
        "openspec/schemas/goulart-sdd/schema.yaml":
          "name: user-forked-schema\n",
        "openspec/schemas/goulart-sdd/templates/proposal.md": "# Proposal\n",
      }),
    );

    expect(report.requiresConfirmation).toBe(true);
    expect(report.conflicts).toHaveLength(1);
    expect(report.conflicts[0]?.relativePath).toBe(
      "openspec/schemas/goulart-sdd/schema.yaml",
    );
    expect(report.conflicts[0]?.kind).toBe("backend-asset");

    const decisionsByPath = new Map(
      report.decisions.map((entry) => [entry.relativePath, entry]),
    );
    expect(decisionsByPath.get("openspec/schemas/goulart-sdd/schema.yaml")?.action).toBe(
      "requires-confirmation",
    );
    expect(
      decisionsByPath.get(
        "openspec/schemas/goulart-sdd/templates/proposal.md",
      )?.action,
    ).toBe("reconcile");

    // The modified backend asset is preserved until explicit confirmation.
    const unconfirmed = authorizeManagedFileOverwrites(report, []);
    expect(unconfirmed.decisions).toEqual([
      {
        relativePath: "openspec/schemas/goulart-sdd/schema.yaml",
        kind: "backend-asset",
        authorization: "preserved-until-confirmed",
      },
    ]);

    const confirmed = authorizeManagedFileOverwrites(report, [
      "openspec/schemas/goulart-sdd/schema.yaml",
    ]);
    expect(confirmed.decisions[0]?.authorization).toBe("overwrite-authorized");
  });

  it("usesContentHashesNotTimestamps", async () => {
    // Modification is decided by content hash only: a timestamp-only change
    // leaves the file unmodified, while a real content change is detected
    // (safe-initialization "Modified files are detected by content" /
    // "Timestamp-only change"; design.md risk mitigation "Use content hashing
    // rather than timestamps").
    const rootPath = await mkdtemp(join(tmpdir(), "goulart-safe-init-"));
    try {
      const relativePath = ".goulart/config.yaml";
      const absolutePath = join(rootPath, ".goulart", "config.yaml");
      await mkdir(join(rootPath, ".goulart"), { recursive: true });
      await writeFile(absolutePath, CANONICAL_CONFIG, "utf8");

      const inventory = buildManagedFileInventory([
        {
          relativePath,
          kind: "goulart-config",
          expectedContent: CANONICAL_CONFIG,
        },
      ]);
      const provider = createFileSystemManagedFileStateProvider(rootPath);

      // The filesystem provider hashes content through the shared hasher.
      expect(await provider.readContentHash(relativePath)).toBe(
        hashManagedFileContent(CANONICAL_CONFIG),
      );

      const before = await resolveManagedFileConflicts(inventory, provider);
      expect(before.requiresConfirmation).toBe(false);
      expect(before.decisions[0]?.state).toBe("unmodified");
      expect(before.decisions[0]?.action).toBe("reconcile");

      // Timestamp-only change: move atime/mtime without touching content.
      const future = new Date(Date.now() + 60_000);
      await utimes(absolutePath, future, future);

      const afterTimestampChange = await resolveManagedFileConflicts(
        inventory,
        provider,
      );
      expect(afterTimestampChange).toEqual(before);
      expect(afterTimestampChange.decisions[0]?.state).toBe("unmodified");
      expect(afterTimestampChange.requiresConfirmation).toBe(false);

      // A real content change is detected by the content hash.
      await writeFile(absolutePath, MODIFIED_CONFIG, "utf8");
      const afterContentChange = await resolveManagedFileConflicts(
        inventory,
        provider,
      );
      expect(afterContentChange.decisions[0]?.state).toBe("modified");
      expect(afterContentChange.decisions[0]?.action).toBe(
        "requires-confirmation",
      );
      expect(afterContentChange.requiresConfirmation).toBe(true);
      expect(afterContentChange.decisions[0]?.confirmationRequired).toBe(true);
    } finally {
      await rm(rootPath, { recursive: true, force: true });
    }
  });
});

/**
 * Realistic backend-owned `openspec/config.yaml` content (OpenSpec 1.13.0
 * project-config shape) with user-authored `context`, `rules`, `operations`,
 * and an extra unmanaged key (`store`).
 */
const USER_BACKEND_CONFIG = [
  "schema: goulart-sdd",
  "context: |",
  "  User-authored project context.",
  "  Second line preserved verbatim.",
  "rules:",
  "  specs:",
  "    - Use SHALL for normative requirements.",
  "  tasks:",
  "    - Keep tasks small and focused.",
  "operations:",
  "  apply:",
  "    guidance:",
  "      - Follow the task checklist in order.",
  "  archive:",
  "    guidance:",
  "      - Run the archive preflight first.",
  "store: docs-store",
  "",
].join("\n");

describe("safe initialization backend config reconciliation", () => {
  it("preservesUserBackendConfiguration", () => {
    // Backend reconciliation must preserve user-authored `context`, `rules`,
    // `operations`, and other unmanaged configuration while reconciling only
    // the fields required by the current backend version (safe-initialization
    // "User backend context preserved"; design.md "Runtime manifest" /
    // "OpenSpec process execution and backend preparation").
    const report = reconcileBackendConfig({
      currentContent: USER_BACKEND_CONFIG,
      managedFields: { schema: "goulart-sdd" },
    });

    // User-authored unmanaged configuration is not a managed-content
    // conflict: reconciliation proceeds without prompting.
    expect(report.requiresConfirmation).toBe(false);
    expect(report.action).toBe("reconcile");

    const reconciled = parse(report.reconciledContent) as Record<
      string,
      unknown
    >;

    // Only the managed schema selection is reconciled.
    expect(reconciled["schema"]).toBe("goulart-sdd");

    // User-authored content is preserved semantically, verbatim, and in the
    // serialized output: nothing is silently discarded.
    expect(reconciled["context"]).toBe(
      "User-authored project context.\nSecond line preserved verbatim.\n",
    );
    expect(reconciled["rules"]).toEqual({
      specs: ["Use SHALL for normative requirements."],
      tasks: ["Keep tasks small and focused."],
    });
    expect(reconciled["operations"]).toEqual({
      apply: { guidance: ["Follow the task checklist in order."] },
      archive: { guidance: ["Run the archive preflight first."] },
    });
    expect(reconciled["store"]).toBe("docs-store");
    expect(report.reconciledContent).toContain(
      "User-authored project context.",
    );

    // Managed vs unmanaged keys are modeled explicitly: no managed value was
    // written, every unmanaged key from the current content is reported as
    // preserved (sorted, deterministic), and the spec-named unmanaged keys
    // are all covered.
    expect(report.updatedManagedKeys).toEqual([]);
    expect(report.replacedManagedKeys).toEqual([]);
    expect(report.preservedUserKeys).toEqual([
      "context",
      "operations",
      "rules",
      "store",
    ]);
    for (const key of USER_BACKEND_CONFIG_KEYS) {
      expect(report.preservedUserKeys).toContain(key);
    }

    // The reconciled content is hashed through the shared safe-init content
    // hasher (task 4.1 policy reuse).
    expect(report.reconciledHash).toBe(
      hashManagedFileContent(report.reconciledContent),
    );
  });

  it("backendConfigReconciliationIsIdempotent", () => {
    // An absent backend config is created with only managed fields; repeated
    // reconciliation is byte-identical and deterministic.
    const created = reconcileBackendConfig({
      managedFields: { schema: "goulart-sdd" },
    });
    expect(created.action).toBe("create");
    expect(created.requiresConfirmation).toBe(false);
    expect(parse(created.reconciledContent)).toEqual({
      schema: "goulart-sdd",
    });

    const recreated = reconcileBackendConfig({
      currentContent: created.reconciledContent,
      managedFields: { schema: "goulart-sdd" },
    });
    expect(recreated.reconciledContent).toBe(created.reconciledContent);
    expect(recreated.action).toBe("reconcile");
    expect(recreated.updatedManagedKeys).toEqual([]);
    expect(recreated.requiresConfirmation).toBe(false);

    // User configuration survives repeated reconciliation byte-identically.
    const first = reconcileBackendConfig({
      currentContent: USER_BACKEND_CONFIG,
      managedFields: { schema: "goulart-sdd" },
    });
    const again = reconcileBackendConfig({
      currentContent: first.reconciledContent,
      managedFields: { schema: "goulart-sdd" },
    });
    expect(again.reconciledContent).toBe(first.reconciledContent);
    expect(again.action).toBe("reconcile");
    expect(again.updatedManagedKeys).toEqual([]);
  });

  it("flagsModifiedManagedBackendValueForConfirmation", () => {
    // A user-modified managed value is managed-content modification: under
    // the task 4.1 conflict policy it requires explicit confirmation instead
    // of being silently overwritten — while user-authored unmanaged content
    // is still preserved in the proposed reconciled content.
    const report = reconcileBackendConfig({
      currentContent: [
        "schema: spec-driven",
        "context: |",
        "  User context must survive the conflict decision.",
        "",
      ].join("\n"),
      managedFields: { schema: "goulart-sdd" },
    });

    expect(report.action).toBe("requires-confirmation");
    expect(report.requiresConfirmation).toBe(true);
    expect(report.replacedManagedKeys).toEqual(["schema"]);
    expect(report.updatedManagedKeys).toEqual(["schema"]);
    expect(report.preservedUserKeys).toEqual(["context"]);

    const proposed = parse(report.reconciledContent) as Record<string, unknown>;
    expect(proposed["schema"]).toBe("goulart-sdd");
    expect(proposed["context"]).toBe(
      "User context must survive the conflict decision.\n",
    );

    // A missing managed key is added without confirmation: nothing
    // user-authored is overwritten, so no prompt is needed.
    const added = reconcileBackendConfig({
      currentContent: ["context: |", "  kept", ""].join("\n"),
      managedFields: { schema: "goulart-sdd" },
    });
    expect(added.action).toBe("reconcile");
    expect(added.requiresConfirmation).toBe(false);
    expect(added.updatedManagedKeys).toEqual(["schema"]);
    expect(added.replacedManagedKeys).toEqual([]);
    expect(parse(added.reconciledContent)["context"]).toBe("kept\n");

    // The managed/unmanaged model is explicit: an unmanaged key can never be
    // passed as a managed field.
    expect(() =>
      reconcileBackendConfig({ managedFields: { context: "user text" } }),
    ).toThrow(/not a managed/);
  });
});

/**
 * Task 4.3: deterministic existing-installation detection, byte-identical
 * clean re-init, and explicit prompt on an incompatible/older config.
 *
 * Primary coverage: TP-123 (safe-initialization "Re-init detects existing
 * installation" / "Already initialized"). Related coverage: TP-128 ("Clean
 * re-init") and TP-130 ("Incompatible config triggers re-init prompt").
 *
 * Filesystem access stays isolated behind the injected state provider and the
 * temp-repository fixture; no CLI command and no concrete backend preparation
 * is exercised here (those belong to tasks 5.6 and 7.x).
 */
describe("safe re-initialization detection and prompts", () => {
  /** Canonical managed-file set for one initialization. */
  const REINIT_EXPECTATIONS = [
    {
      relativePath: ".goulart/config.yaml",
      kind: "goulart-config" as const,
      expectedContent: CANONICAL_CONFIG,
    },
    {
      relativePath: ".opencode/commands/goulart-apply.md",
      kind: "adapter-asset" as const,
      expectedContent: "# goulart apply\n",
    },
    {
      relativePath: "openspec/schemas/goulart-sdd/schema.yaml",
      kind: "backend-asset" as const,
      expectedContent: "name: goulart-sdd\n",
    },
  ];

  it("detectsExistingInstallation", async () => {
    // The initializer must detect an existing Goulart installation and inform
    // the user before re-initializing (safe-initialization "Re-init detects
    // existing installation" / "Already initialized"). Detection is
    // deterministic and content-based: the authoritative `.goulart/config.yaml`
    // marker or any other managed runtime artifact on disk is evidence.

    // A fresh repository has no Goulart installation.
    const emptyRoot = await mkdtemp(join(tmpdir(), "goulart-reinit-empty-"));
    try {
      const fresh = await detectExistingInstallation(
        buildManagedFileInventory(REINIT_EXPECTATIONS),
        createFileSystemManagedFileStateProvider(emptyRoot),
      );
      expect(fresh.installed).toBe(false);
      expect(fresh.evidence.goulartConfigPresent).toBe(false);
      expect(fresh.evidence.managedFilesPresent).toEqual([]);
    } finally {
      await rm(emptyRoot, { recursive: true, force: true });
    }

    // An already-initialized repository is detected through its authoritative
    // config marker, with the observed managed files reported as evidence.
    const installedRoot = await mkdtemp(join(tmpdir(), "goulart-reinit-installed-"));
    try {
      await mkdir(join(installedRoot, ".goulart"), { recursive: true });
      await writeFile(
        join(installedRoot, ".goulart", "config.yaml"),
        CANONICAL_CONFIG,
        "utf8",
      );
      await mkdir(join(installedRoot, ".opencode", "commands"), {
        recursive: true,
      });
      await writeFile(
        join(installedRoot, ".opencode", "commands", "goulart-apply.md"),
        "# goulart apply\n",
        "utf8",
      );

      const detection = await detectExistingInstallation(
        buildManagedFileInventory(REINIT_EXPECTATIONS),
        createFileSystemManagedFileStateProvider(installedRoot),
      );
      expect(detection.installed).toBe(true);
      expect(detection.evidence.goulartConfigPresent).toBe(true);
      expect(detection.evidence.managedFilesPresent).toEqual([
        ".goulart/config.yaml",
        ".opencode/commands/goulart-apply.md",
      ]);

      // Detection is deterministic and JSON-serializable: repeated runs with
      // identical state produce identical results and no timestamps.
      const repeated = await detectExistingInstallation(
        buildManagedFileInventory(REINIT_EXPECTATIONS),
        createFileSystemManagedFileStateProvider(installedRoot),
      );
      expect(JSON.parse(JSON.stringify(repeated))).toEqual(
        JSON.parse(JSON.stringify(detection)),
      );
    } finally {
      await rm(installedRoot, { recursive: true, force: true });
    }

    // A partial installation (managed runtime artifacts without the config
    // marker) is still detected: the user must be informed before any
    // re-initialization overwrites those artifacts.
    const partial = await detectExistingInstallation(
      buildManagedFileInventory(REINIT_EXPECTATIONS),
      memoryProvider({
        ".opencode/commands/goulart-apply.md": "# goulart apply\n",
      }),
    );
    expect(partial.installed).toBe(true);
    expect(partial.evidence.goulartConfigPresent).toBe(false);
    expect(partial.evidence.managedFilesPresent).toEqual([
      ".opencode/commands/goulart-apply.md",
    ]);
  });

  it("cleanReinitIsByteIdentical", async () => {
    // A clean re-init — no user changes between runs — completes without
    // prompts and leaves the repository state byte-identical
    // (safe-initialization "Init is idempotent for unmodified state" /
    // "Clean re-init"). The policy reuses the task 4.1 managed-file inventory,
    // content hashes, and conflict resolution: every clean managed file is
    // `reconcile` (byte-identical rewrite) and nothing requires confirmation.

    const rootPath = await mkdtemp(join(tmpdir(), "goulart-reinit-clean-"));
    try {
      // First initialization: write the canonical managed state.
      for (const expectation of REINIT_EXPECTATIONS) {
        await mkdir(join(rootPath, dirname(expectation.relativePath)), {
          recursive: true,
        });
        await writeFile(
          join(rootPath, expectation.relativePath),
          expectation.expectedContent,
          "utf8",
        );
      }
      // Backend-owned config with user-authored content (task 4.2 policy).
      await mkdir(join(rootPath, "openspec"), { recursive: true });
      const backendConfigPath = join(rootPath, "openspec", "config.yaml");
      await writeFile(backendConfigPath, USER_BACKEND_CONFIG, "utf8");

      const inventory = buildManagedFileInventory(REINIT_EXPECTATIONS);
      const provider = createFileSystemManagedFileStateProvider(rootPath);
      const backendContentBefore = await readFile(backendConfigPath, "utf8");

      // Second run: the re-init plan detects the installation, finds the
      // config compatible, and requires no confirmation — no prompts.
      const plan = await planSafeReinit({
        inventory,
        provider,
        goulartConfigContent: CANONICAL_CONFIG,
      });
      expect(plan.detection.installed).toBe(true);
      expect(plan.configCompatibility.status).toBe("compatible");
      expect(plan.requiresConfirmation).toBe(false);
      expect(plan.reasons).toEqual([]);
      expect(plan.conflicts.requiresConfirmation).toBe(false);
      expect(plan.conflicts.conflicts).toEqual([]);
      for (const decision of plan.conflicts.decisions) {
        expect(decision.confirmationRequired).toBe(false);
        expect(decision.state).toBe("unmodified");
        expect(decision.action).toBe("reconcile");
      }

      // Byte-identity: rewriting the canonical content over the clean state
      // reproduces identical bytes, so the repository state after the clean
      // re-init equals the state before it.
      for (const entry of inventory.entries) {
        const observedHash = await provider.readContentHash(entry.relativePath);
        expect(observedHash).toBe(entry.expectedHash);
      }
      const backendReport = reconcileBackendConfig({
        currentContent: backendContentBefore,
        managedFields: { schema: "goulart-sdd" },
      });
      expect(backendReport.reconciledContent).toBe(backendContentBefore);
      expect(backendReport.requiresConfirmation).toBe(false);

      // The plan is deterministic and stable: a repeated clean re-init
      // produces an identical, JSON-serializable result (no timestamps).
      const repeated = await planSafeReinit({
        inventory,
        provider,
        goulartConfigContent: CANONICAL_CONFIG,
      });
      expect(JSON.parse(JSON.stringify(repeated))).toEqual(
        JSON.parse(JSON.stringify(plan)),
      );
    } finally {
      await rm(rootPath, { recursive: true, force: true });
    }
  });

  it("incompatibleConfigTriggersPrompt", async () => {
    // An incompatible/older config — missing fields required by the current
    // package version or an unusable document — must trigger an explicit
    // prompt/confirmation instead of a silent reset (safe-initialization
    // "Config schema evolution is acknowledged" / "Incompatible config
    // triggers re-init prompt"; goulart-init "Config file preserved on
    // re-init").

    // Compatibility classification reuses the authoritative config contract.
    expect(checkGoulartConfigCompatibility(undefined)).toEqual({
      status: "absent",
      issues: [],
    });
    expect(checkGoulartConfigCompatibility(CANONICAL_CONFIG)).toEqual({
      status: "compatible",
      issues: [],
    });
    // Hand-edited configs stay forward compatible when required fields remain.
    expect(
      checkGoulartConfigCompatibility(
        `${CANONICAL_CONFIG}futureField: value\n`,
      ).status,
    ).toBe("compatible");

    // An older config missing a required field is incompatible, with
    // actionable deterministic issues naming the missing field.
    const olderConfig = [
      "schema: goulart-sdd",
      "adapterVersion: 0.1.0",
      "",
    ].join("\n");
    const older = checkGoulartConfigCompatibility(olderConfig);
    expect(older.status).toBe("incompatible");
    expect(older.issues.join(" ")).toMatch(/agent/);

    // Unusable documents are incompatible too.
    expect(checkGoulartConfigCompatibility("schema: [unclosed").status).toBe(
      "incompatible",
    );
    expect(checkGoulartConfigCompatibility("- just\n- a list\n").status).toBe(
      "incompatible",
    );

    // The re-init plan surfaces the incompatibility as an explicit
    // confirmation requirement instead of silently resetting the config.
    const plan = await planSafeReinit({
      inventory: buildManagedFileInventory(REINIT_EXPECTATIONS),
      provider: memoryProvider({
        ".goulart/config.yaml": olderConfig,
        ".opencode/commands/goulart-apply.md": "# goulart apply\n",
        "openspec/schemas/goulart-sdd/schema.yaml": "name: goulart-sdd\n",
      }),
      goulartConfigContent: olderConfig,
    });
    expect(plan.detection.installed).toBe(true);
    expect(plan.configCompatibility.status).toBe("incompatible");
    expect(plan.requiresConfirmation).toBe(true);
    expect(plan.reasons).toContain("config-incompatible");

    // The incompatible config is preserved until the orchestrator obtains and
    // records explicit confirmation (task 4.1 conflict policy reuse): nothing
    // is overwritten silently.
    const unconfirmed = authorizeManagedFileOverwrites(plan.conflicts, []);
    const configDecision = unconfirmed.decisions.find(
      (decision) => decision.relativePath === ".goulart/config.yaml",
    );
    expect(configDecision?.authorization).toBe("preserved-until-confirmed");

    // A compatible but user-modified config still requires confirmation
    // through the managed-file policy (no silent overwrite), without being
    // classified as incompatible.
    const modifiedPlan = await planSafeReinit({
      inventory: buildManagedFileInventory(REINIT_EXPECTATIONS),
      provider: memoryProvider({
        ".goulart/config.yaml": MODIFIED_CONFIG,
        ".opencode/commands/goulart-apply.md": "# goulart apply\n",
        "openspec/schemas/goulart-sdd/schema.yaml": "name: goulart-sdd\n",
      }),
      goulartConfigContent: MODIFIED_CONFIG,
    });
    expect(modifiedPlan.configCompatibility.status).toBe("compatible");
    expect(modifiedPlan.requiresConfirmation).toBe(true);
    expect(modifiedPlan.reasons).toContain("modified-managed-files");
    expect(modifiedPlan.reasons).not.toContain("config-incompatible");
  });
});
