import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  authorizeManagedFileOverwrites,
  buildManagedFileInventory,
  createFileSystemManagedFileStateProvider,
  hashManagedFileContent,
  resolveManagedFileConflicts,
  type ManagedFileStateProvider,
} from "@goulart-sdd/core";

/**
 * Safe and idempotent initialization policy (task 4.1).
 *
 * Primary coverage: TP-124 (safe-initialization "Modified config preserved"),
 * TP-125 ("Modified adapter files preserved"), TP-126 ("Modified backend
 * assets preserved"), and TP-129 ("Timestamp-only change").
 *
 * The policy is exercised through its pure, injectable surface: a managed-file
 * inventory built from canonical expectations, a state provider supplying
 * content hashes (never filesystem timestamps), per-file conflict resolution,
 * and explicit orchestrator confirmation before any modified file may be
 * overwritten. No CLI flow and no concrete backend integration is involved;
 * those belong to tasks 4.2/4.3/7.x.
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
