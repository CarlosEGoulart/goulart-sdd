import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as core from "@goulart-sdd/core";
import * as adapter from "@goulart-sdd/opencode-adapter";

const repositoryRoot = process.cwd();
const adapterRoot = resolve(repositoryRoot, "packages/opencode-adapter");

const canonicalStages = ["plan", "review", "apply", "verify", "archive"] as const;
const schemaTemplateNames = [
  "code-review.md",
  "design.md",
  "plan-review.md",
  "proposal.md",
  "spec.md",
  "tasks.md",
  "test-plan.md",
  "verify.md",
] as const;

// Logical core asset paths (relative to packages/core/assets) mapped to the
// v0.1 bootstrap repository reference mirrors. Task 1.3 establishes the core
// tree as the canonical source; the mirrors remain reference copies of the
// bytes that were canonical before the move. Task 6.2 will intentionally
// revise the canonical payload semantics and this comparison with it.
const canonicalPayloadMirrors: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    canonicalStages.map(
      (stage): [string, string] => [
        `methodology/commands/goulart-${stage}.md`,
        `.opencode/commands/goulart-${stage}.md`,
      ],
    ),
  ),
  ...Object.fromEntries(
    canonicalStages.map(
      (stage): [string, string] => [
        `methodology/skills/goulart-${stage}/SKILL.md`,
        `.opencode/skills/goulart-${stage}/SKILL.md`,
      ],
    ),
  ),
  "openspec/schemas/goulart-sdd/schema.yaml":
    "openspec/schemas/goulart-sdd/schema.yaml",
  ...Object.fromEntries(
    schemaTemplateNames.map(
      (name): [string, string] => [
        `openspec/schemas/goulart-sdd/templates/${name}`,
        `openspec/schemas/goulart-sdd/templates/${name}`,
      ],
    ),
  ),
};

const methodologyDirectoryNames = new Set([
  "commands",
  "skills",
  "schemas",
  "templates",
]);

function isMethodologyFileName(name: string): boolean {
  return name === "SKILL.md" || /^goulart-.*\.md$/.test(name);
}

async function findAdapterOwnedMethodology(
  root: string,
): Promise<string[]> {
  const findings: string[] = [];

  async function walk(directory: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === "dist") {
        continue;
      }
      const entryPath = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (methodologyDirectoryNames.has(entry.name)) {
          findings.push(relative(repositoryRoot, entryPath));
        }
        await walk(entryPath);
      } else if (entry.isFile() && isMethodologyFileName(entry.name)) {
        findings.push(relative(repositoryRoot, entryPath));
      }
    }
  }

  await walk(root);
  return findings.sort();
}

describe("OpenCode adapter installation", () => {
  it("installsCanonicalCorePayloads", async () => {
    // The adapter installs core-owned payloads; core must export them.
    expect(typeof core.getCanonicalMethodologyAssets).toBe("function");

    const first = core.getCanonicalMethodologyAssets();
    const second = core.getCanonicalMethodologyAssets();

    // Exactly the canonical five commands, five skills, Goulart schema, and
    // schema templates are exposed — no more, no less.
    expect(Object.keys(first).sort()).toEqual(
      Object.keys(canonicalPayloadMirrors).sort(),
    );

    for (const [logicalPath, mirrorPath] of Object.entries(
      canonicalPayloadMirrors,
    )) {
      const payload = first[logicalPath];
      expect(payload, `missing canonical payload ${logicalPath}`).toBeInstanceOf(
        Uint8Array,
      );
      const payloadBytes = Buffer.from(payload ?? new Uint8Array());
      expect(
        payloadBytes.length,
        `empty canonical payload ${logicalPath}`,
      ).toBeGreaterThan(0);

      // The canonical payload is the established byte content: byte-identical
      // to the repository reference mirrors (TP-060 core ownership).
      const mirrorBytes = await readFile(resolve(repositoryRoot, mirrorPath));
      expect(
        payloadBytes.equals(mirrorBytes),
        `canonical payload ${logicalPath} drifted from its reference mirror`,
      ).toBe(true);

      // Byte-by-byte stability across exports of the same canonical source.
      const repeated = second[logicalPath];
      expect(repeated, `unstable canonical payload ${logicalPath}`).toBeInstanceOf(
        Uint8Array,
      );
      expect(
        Buffer.from(repeated ?? new Uint8Array()).equals(mirrorBytes),
        `canonical payload ${logicalPath} is not byte-stable`,
      ).toBe(true);
    }

    // No duplicate adapter-owned methodology: the adapter package must not
    // carry command/skill/schema/template payload files of its own.
    expect(await findAdapterOwnedMethodology(adapterRoot)).toEqual([]);
  });
});

/**
 * Task 6.1 — install the five canonical commands and five skill directories
 * at OpenCode's native `.opencode/commands` and `.opencode/skills` paths.
 *
 * Primary coverage: TP-058 (opencode-adapter "Commands installed").
 * Related coverage: TP-059 ("Skills installed") and TP-066 ("OpenCode
 * discovery paths"). The basic flow must be additive and idempotent; the
 * versioned conflict policy/confirmations belong to task 6.4 and the bridge
 * payload rewrite to task 6.2, so neither is exercised here.
 */

async function withTempTargetRoot(
  run: (targetRoot: string) => Promise<void>,
): Promise<void> {
  const targetRoot = await mkdtemp(join(tmpdir(), "goulart-adapter-install-"));
  try {
    await run(targetRoot);
  } finally {
    await rm(targetRoot, { recursive: true, force: true });
  }
}

async function listInstalledRelativeFiles(
  root: string,
  prefix = "",
): Promise<string[]> {
  const collected: string[] = [];
  const entries = await readdir(join(root, prefix), { withFileTypes: true });
  for (const entry of entries) {
    const relativePath = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      collected.push(...(await listInstalledRelativeFiles(root, relativePath)));
    } else {
      collected.push(relativePath);
    }
  }
  return collected.sort();
}

describe("OpenCode adapter native asset installation (task 6.1)", () => {
  it("installsAllGoulartCommands", async () => {
    // TP-058: `.opencode/commands/` contains the five Goulart commands, each
    // byte-identical to its canonical core payload.
    expect(typeof adapter.installOpenCodeAdapterAssets).toBe("function");

    const canonical = core.getCanonicalMethodologyAssets();

    await withTempTargetRoot(async (targetRoot) => {
      await adapter.installOpenCodeAdapterAssets({ targetRoot });

      const commandsDirectory = join(targetRoot, ".opencode", "commands");
      const installedNames = (await readdir(commandsDirectory)).sort();
      expect(installedNames).toEqual(
        canonicalStages.map((stage) => `goulart-${stage}.md`).sort(),
      );

      for (const stage of canonicalStages) {
        const logicalPath = `methodology/commands/goulart-${stage}.md`;
        const payload = canonical[logicalPath];
        expect(
          payload,
          `missing canonical command payload ${logicalPath}`,
        ).toBeDefined();
        const installedBytes = await readFile(
          join(commandsDirectory, `goulart-${stage}.md`),
        );
        expect(
          installedBytes.equals(Buffer.from(payload ?? new Uint8Array())),
          `installed command goulart-${stage}.md is not byte-identical to the canonical core payload`,
        ).toBe(true);
      }
    });
  });

  it("installsAllGoulartSkills", async () => {
    // TP-059: `.opencode/skills/` contains the five Goulart skill directories,
    // each containing SKILL.md byte-identical to its canonical core payload.
    expect(typeof adapter.installOpenCodeAdapterAssets).toBe("function");

    const canonical = core.getCanonicalMethodologyAssets();

    await withTempTargetRoot(async (targetRoot) => {
      await adapter.installOpenCodeAdapterAssets({ targetRoot });

      const skillsDirectory = join(targetRoot, ".opencode", "skills");
      const entries = await readdir(skillsDirectory, { withFileTypes: true });
      const installedSkillDirs = entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      expect(installedSkillDirs).toEqual(
        canonicalStages.map((stage) => `goulart-${stage}`).sort(),
      );

      for (const stage of canonicalStages) {
        const logicalPath = `methodology/skills/goulart-${stage}/SKILL.md`;
        const payload = canonical[logicalPath];
        expect(
          payload,
          `missing canonical skill payload ${logicalPath}`,
        ).toBeDefined();

        const skillDirectory = join(skillsDirectory, `goulart-${stage}`);
        expect(await readdir(skillDirectory)).toEqual(["SKILL.md"]);
        const installedBytes = await readFile(join(skillDirectory, "SKILL.md"));
        expect(
          installedBytes.equals(Buffer.from(payload ?? new Uint8Array())),
          `installed skill goulart-${stage}/SKILL.md is not byte-identical to the canonical core payload`,
        ).toBe(true);
      }
    });
  });

  it("usesOpencodeNativePaths", async () => {
    // TP-066: the v0.2 adapter targets the documented OpenCode V2 project
    // locations exclusively — commands under `.opencode/commands` and skills
    // under `.opencode/skills` — and the install creates no other location.
    expect(typeof adapter.installOpenCodeAdapterAssets).toBe("function");
    expect(Array.isArray(adapter.OPENCODE_ADAPTER_ASSET_MANIFEST)).toBe(true);

    const nativeRoots = [".opencode/commands", ".opencode/skills"];
    for (const mapping of adapter.OPENCODE_ADAPTER_ASSET_MANIFEST) {
      expect(
        nativeRoots.some((nativeRoot) =>
          mapping.targetPath.startsWith(`${nativeRoot}/`),
        ),
        `manifest target ${mapping.targetPath} is outside the OpenCode native locations`,
      ).toBe(true);
    }

    await withTempTargetRoot(async (targetRoot) => {
      await adapter.installOpenCodeAdapterAssets({ targetRoot });

      // The install creates exactly the native OpenCode location and nothing
      // else (no alternative/experimental destination directories).
      expect(await readdir(targetRoot)).toEqual([".opencode"]);

      // Every installed file is exactly one manifest target: flat
      // `goulart-*.md` command files and `goulart-*/SKILL.md` skill files.
      expect(await listInstalledRelativeFiles(targetRoot)).toEqual(
        adapter.OPENCODE_ADAPTER_ASSET_MANIFEST.map(
          (mapping) => mapping.targetPath,
        ).sort(),
      );
    });
  });

  it("basicInstallIsAdditiveAndIdempotent", async () => {
    // Basic-flow guarantee for task 6.1: installation is additive (unrelated
    // and modified content is never destroyed) and idempotent (re-running
    // rewrites nothing). The versioned conflict policy and confirmations are
    // task 6.4 and are deliberately not implemented here.
    expect(typeof adapter.installOpenCodeAdapterAssets).toBe("function");

    await withTempTargetRoot(async (targetRoot) => {
      // Unrelated pre-existing content is preserved by an additive install.
      await mkdir(join(targetRoot, "src"), { recursive: true });
      await writeFile(
        join(targetRoot, "src", "index.ts"),
        "export const value = 1;\n",
      );

      const first = await adapter.installOpenCodeAdapterAssets({ targetRoot });
      expect(first.written).toHaveLength(
        adapter.OPENCODE_ADAPTER_ASSET_MANIFEST.length,
      );
      expect(first.unchanged).toEqual([]);
      expect(first.conflicts).toEqual([]);

      // A second install is idempotent: nothing rewritten, everything already
      // byte-identical, no conflicts.
      const second = await adapter.installOpenCodeAdapterAssets({ targetRoot });
      expect(second.written).toEqual([]);
      expect([...second.unchanged].sort()).toEqual([...first.written].sort());
      expect(second.conflicts).toEqual([]);

      // Unrelated content is untouched.
      expect(await readFile(join(targetRoot, "src", "index.ts"), "utf8")).toBe(
        "export const value = 1;\n",
      );

      // A user-modified adapter file is never silently overwritten by the
      // basic flow; it is reported as a conflict for the later versioned
      // conflict policy (task 6.4) instead.
      const modifiedTarget = ".opencode/commands/goulart-plan.md";
      await writeFile(join(targetRoot, modifiedTarget), "user-modified\n");
      const third = await adapter.installOpenCodeAdapterAssets({ targetRoot });
      expect(third.conflicts).toEqual([modifiedTarget]);
      expect(third.written).toEqual([]);
      expect(await readFile(join(targetRoot, modifiedTarget), "utf8")).toBe(
        "user-modified\n",
      );
    });
  });
});