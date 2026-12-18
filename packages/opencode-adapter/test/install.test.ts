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
import { reconcileBackendAssets } from "@goulart-sdd/openspec-engine";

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
// repository reference mirrors under `.opencode/` and `openspec/schemas/`.
// Task 1.3 established the core tree as the canonical source; task 6.2
// intentionally revised the canonical payload semantics (version-pinned
// bridge invocation with the centralized version token), so the mirrors hold
// the RENDERED canonical bytes — the exact installed payload — and the
// comparison below renders the canonical payload through the single
// centralized adapter-version substitution rule (design.md "Persistent bridge
// invocation after `npx init`": installed and repository-local payloads
// remain byte-identical).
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

    // The published package identity supplies the installed adapter version
    // used by the centralized substitution rule (task 6.2: the canonical
    // payloads embed the version token in the pinned bridge locator, and the
    // installed/repository-local bytes are the rendered payload).
    const publishedPackage = JSON.parse(
      await readFile(
        resolve(repositoryRoot, "packages/cli/package.json"),
        "utf8",
      ),
    ) as { name: string; version: string };
    expect(publishedPackage.name).toBe("goulart-sdd");
    const adapterVersion = publishedPackage.version;
    const decoder = new TextDecoder();

    const renderCanonical = (payload: Uint8Array | undefined): Buffer =>
      Buffer.from(
        core.substituteCanonicalAssetVersion(
          decoder.decode(payload ?? new Uint8Array()),
          adapterVersion,
        ),
        "utf8",
      );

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
      expect(
        Buffer.from(payload ?? new Uint8Array()).length,
        `empty canonical payload ${logicalPath}`,
      ).toBeGreaterThan(0);

      // The canonical payload is the established byte content: its rendered
      // form is byte-identical to the repository reference mirrors (TP-060
      // core ownership), the mirrors being the exact installed payload.
      const renderedBytes = renderCanonical(payload);
      const mirrorBytes = await readFile(resolve(repositoryRoot, mirrorPath));
      expect(
        renderedBytes.equals(mirrorBytes),
        `canonical payload ${logicalPath} drifted from its rendered reference mirror`,
      ).toBe(true);

      // Byte-by-byte stability across exports of the same canonical source.
      const repeated = second[logicalPath];
      expect(repeated, `unstable canonical payload ${logicalPath}`).toBeInstanceOf(
        Uint8Array,
      );
      expect(
        renderCanonical(repeated).equals(mirrorBytes),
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

/**
 * Task 6.2 — the installed runtime invokes the workflow backend only through
 * the version-pinned `goulart workflow` bridge.
 *
 * Primary coverage: TP-061 (opencode-adapter "No raw OpenSpec invocation";
 * also TP-155, workflow-engine "No direct OpenSpec calls in installed
 * assets") and TP-062 (opencode-adapter "Pinned package invocation").
 *
 * The scan installs the complete Goulart runtime instruction surface — the
 * adapter commands/skills through the adapter installer and the backend
 * schema/templates through the engine's direct backend preparation — into a
 * temporary root, then scans every installed command, skill, schema, and
 * template instruction file. The self-contained archive route and the removal
 * of upstream `openspec-*`/`opsx-*` dependencies belong to task 6.3 and are
 * deliberately not exercised here.
 */

/**
 * A direct backend CLI invocation: the lowercase backend executable token
 * followed by horizontal whitespace and an argument. Not invocations — and
 * therefore not matches — are backend-owned path references (`openspec/...`),
 * the `.openspec.yaml` marker, hyphenated upstream asset names
 * (`openspec-*`, `openspec-archive-change`), and the capitalized product name
 * (`OpenSpec`).
 */
const RAW_BACKEND_INVOCATION = /\bopenspec[ \t]+\S/;

/**
 * The centralized version token is the single version placeholder inside the
 * pinned, non-interactive package locator embedded by the canonical skill
 * payloads (design.md "Persistent bridge invocation after `npx init`").
 */
const PINNED_BRIDGE_LOCATOR = `npx --yes goulart-sdd@${core.CANONICAL_ASSET_VERSION_TOKEN} workflow`;

function expectedInstalledInstructionFiles(): string[] {
  return [
    ...canonicalStages.map((stage) => `.opencode/commands/goulart-${stage}.md`),
    ...canonicalStages.map(
      (stage) => `.opencode/skills/goulart-${stage}/SKILL.md`,
    ),
    "openspec/schemas/goulart-sdd/schema.yaml",
    ...schemaTemplateNames.map(
      (name) => `openspec/schemas/goulart-sdd/templates/${name}`,
    ),
  ].sort();
}

async function listFilesUnder(
  root: string,
  prefix: string,
): Promise<string[]> {
  const collected: string[] = [];
  const entries = await readdir(join(root, prefix), { withFileTypes: true });
  for (const entry of entries) {
    const relativePath = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      collected.push(...(await listFilesUnder(root, relativePath)));
    } else {
      collected.push(relativePath);
    }
  }
  return collected;
}

/** Every installed Goulart instruction file under the runtime roots. */
async function listInstalledInstructionFiles(
  targetRoot: string,
): Promise<string[]> {
  const collected: string[] = [];
  for (const prefix of [
    ".opencode/commands",
    ".opencode/skills",
    "openspec/schemas",
  ]) {
    collected.push(...(await listFilesUnder(targetRoot, prefix)));
  }
  return collected.sort();
}

describe("OpenCode adapter installed runtime bridge boundary (task 6.2)", () => {
  it("installedRuntimeHasNoRawBackendCalls", async () => {
    // TP-061 / TP-155: no installed Goulart skill, command, schema, or
    // template instruction file contains a direct backend CLI invocation.
    expect(typeof adapter.installOpenCodeAdapterAssets).toBe("function");

    await withTempTargetRoot(async (targetRoot) => {
      await adapter.installOpenCodeAdapterAssets({ targetRoot });
      await reconcileBackendAssets({ rootPath: targetRoot });

      // The complete installed instruction surface: five commands, five
      // skills, the Goulart schema, and its eight templates — no more, no
      // less.
      expect(await listInstalledInstructionFiles(targetRoot)).toEqual(
        expectedInstalledInstructionFiles(),
      );

      const violations: string[] = [];
      for (const relativePath of expectedInstalledInstructionFiles()) {
        const content = await readFile(
          join(targetRoot, relativePath),
          "utf8",
        );
        content.split("\n").forEach((line, index) => {
          if (RAW_BACKEND_INVOCATION.test(line)) {
            violations.push(`${relativePath}:${index + 1}: ${line.trim()}`);
          }
        });
      }
      expect(
        violations,
        "installed instructions contain raw backend invocations",
      ).toEqual([]);
    });
  });

  it("installedSkillsUsePinnedGoulartPackage", async () => {
    // TP-062: each installed skill payload uses the adapter version's pinned
    // Goulart package through the non-interactive package runner and does not
    // depend on a temporary PATH entry from the init process.
    expect(typeof adapter.installOpenCodeAdapterAssets).toBe("function");

    const publishedPackage = JSON.parse(
      await readFile(
        resolve(repositoryRoot, "packages/cli/package.json"),
        "utf8",
      ),
    ) as { name: string; version: string };
    expect(publishedPackage.name).toBe("goulart-sdd");

    await withTempTargetRoot(async (targetRoot) => {
      await adapter.installOpenCodeAdapterAssets({ targetRoot });

      for (const stage of canonicalStages) {
        const content = await readFile(
          join(
            targetRoot,
            ".opencode",
            "skills",
            `goulart-${stage}`,
            "SKILL.md",
          ),
          "utf8",
        );

        // The pinned, non-interactive package locator with the centralized
        // version token.
        expect(
          content,
          `skill goulart-${stage} lacks the pinned bridge locator`,
        ).toContain(PINNED_BRIDGE_LOCATOR);

        // The local workspace development override is documented.
        expect(
          content,
          `skill goulart-${stage} lacks the GOULART_CLI development override`,
        ).toContain("GOULART_CLI");

        // No dependence on a temporary PATH entry from the init process: no
        // PATH manipulation and no direct node_modules/.bin reference.
        expect(
          content,
          `skill goulart-${stage} depends on PATH manipulation`,
        ).not.toMatch(/PATH=|node_modules\/\.bin/);

        // The single centralized substitution rule renders the token to the
        // published adapter version: the rendered payload is fully pinned and
        // token-free.
        const rendered = core.substituteCanonicalAssetVersion(
          content,
          publishedPackage.version,
        );
        expect(
          rendered,
          `rendered skill goulart-${stage} still contains the version token`,
        ).not.toContain(core.CANONICAL_ASSET_VERSION_TOKEN);
        expect(
          rendered,
          `rendered skill goulart-${stage} is not pinned to the published version`,
        ).toContain(
          `npx --yes goulart-sdd@${publishedPackage.version} workflow`,
        );
      }
    });
  });
});

/**
 * Task 6.3 — the installed runtime is self-contained: no Goulart lifecycle
 * stage depends on an upstream `openspec-*` skill or `opsx-*` command, and
 * the archive stage works without the upstream archive skill.
 *
 * Primary coverage: TP-063 (opencode-adapter "Adapter runtime is self-contained"
 * / "Archive dependency absent").
 *
 * The checks are asset-based (design.md "Archive delegation"): only the
 * Goulart runtime is installed into a temporary root, and the installed
 * instruction bytes are inspected. The engine-side archive route itself is
 * covered by task 5.7 and the CLI bridge E2E belongs to task 8.9 (TP-089);
 * neither is exercised here.
 */
describe("OpenCode adapter self-contained runtime (task 6.3)", () => {
  it("archiveDoesNotRequireUpstreamSkill", async () => {
    expect(typeof adapter.installOpenCodeAdapterAssets).toBe("function");

    await withTempTargetRoot(async (targetRoot) => {
      // Install ONLY the Goulart runtime: the five canonical commands and
      // the five canonical skills, and nothing else.
      await adapter.installOpenCodeAdapterAssets({ targetRoot });

      // The installed runtime contains only Goulart assets — no upstream
      // `openspec-*` skill and no `opsx-*` command is installed anywhere.
      expect(await readdir(join(targetRoot, ".opencode", "commands"))).toEqual(
        canonicalStages.map((stage) => `goulart-${stage}.md`).sort(),
      );
      expect(await readdir(join(targetRoot, ".opencode", "skills"))).toEqual(
        canonicalStages.map((stage) => `goulart-${stage}`).sort(),
      );

      // No installed Goulart instruction file may reference an upstream
      // skill/command asset path: the runtime must remain available without
      // any upstream asset present.
      const installedFiles = await listInstalledRelativeFiles(targetRoot);
      const upstreamPathReferences: string[] = [];
      for (const relativePath of installedFiles) {
        const content = await readFile(join(targetRoot, relativePath), "utf8");
        if (
          content.includes(".opencode/skills/openspec-") ||
          content.includes(".opencode/commands/opsx-")
        ) {
          upstreamPathReferences.push(relativePath);
        }
      }
      expect(
        upstreamPathReferences,
        "installed instructions reference upstream skill/command asset paths",
      ).toEqual([]);

      const archiveSkill = await readFile(
        join(targetRoot, ".opencode", "skills", "goulart-archive", "SKILL.md"),
        "utf8",
      );
      const archiveCommand = await readFile(
        join(targetRoot, ".opencode", "commands", "goulart-archive.md"),
        "utf8",
      );

      // The installed archive route does not gate on the existence of the
      // upstream archive skill ...
      expect(
        archiveSkill,
        "installed archive skill gates on the upstream archive skill path",
      ).not.toContain(".opencode/skills/openspec-archive-change");

      // ... and does not operationally delegate to it.
      expect(
        archiveSkill,
        "installed archive skill still delegates to the upstream archive skill",
      ).not.toMatch(/delegat\w*\s+to\s+(the\s+)?upstream/i);

      // The archive command does not describe an upstream archive route.
      expect(
        archiveCommand,
        "installed archive command still references the upstream OpenSpec archive",
      ).not.toMatch(/upstream OpenSpec archive/i);

      // The archive production route delegates through the version-pinned
      // Goulart workflow bridge: the single `goulart workflow archive`
      // operation, which the bridge resolves through WorkflowService to
      // OpenSpecEngine.archiveChange.
      expect(
        archiveSkill,
        "installed archive skill lacks the bridge archive operation",
      ).toContain("workflow archive");

      // The raw escape hatch boundary is preserved: the installed archive
      // skill still documents raw OpenSpec execution as an explicitly
      // non-compliant escape hatch, not a Goulart lifecycle dependency.
      expect(
        archiveSkill,
        "installed archive skill lost the raw OpenSpec boundary section",
      ).toContain("Raw OpenSpec boundary");
      expect(
        archiveSkill,
        "installed archive skill lost the raw escape hatch boundary",
      ).toContain("escape hatch");
    });
  });
});