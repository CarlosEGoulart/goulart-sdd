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
import { parse as parseYaml } from "yaml";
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

// The published package identity supplies the installed adapter version used
// by the single centralized substitution rule: the installed payload is the
// RENDERED canonical payload — the `__GOULART_ADAPTER_VERSION__` token
// embedded by the canonical skill payloads resolves to the published version,
// so installed bytes are version-pinned and byte-identical to the repository
// rendered mirrors above (task 6.2 correction: the spec requires the installed
// payload to use the adapter version's pinned package, opencode-adapter
// "Installed skills use a persistent pinned bridge invocation").
const canonicalPayloadDecoder = new TextDecoder();

async function readPublishedAdapterVersion(): Promise<string> {
  const publishedPackage = JSON.parse(
    await readFile(
      resolve(repositoryRoot, "packages/cli/package.json"),
      "utf8",
    ),
  ) as { name: string; version: string };
  expect(publishedPackage.name).toBe("goulart-sdd");
  return publishedPackage.version;
}

/**
 * Renders one canonical payload through the single centralized
 * adapter-version substitution rule (the exact installed payload).
 */
function renderCanonicalPayload(
  payload: Uint8Array,
  adapterVersion: string,
): Buffer {
  return Buffer.from(
    core.substituteCanonicalAssetVersion(
      canonicalPayloadDecoder.decode(payload),
      adapterVersion,
    ),
    "utf8",
  );
}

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
    const adapterVersion = await readPublishedAdapterVersion();

    const renderCanonical = (payload: Uint8Array | undefined): Buffer =>
      renderCanonicalPayload(payload ?? new Uint8Array(), adapterVersion);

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
    // byte-identical to its canonical core payload rendered through the
    // single centralized adapter-version substitution (the installed payload
    // is the rendered canonical payload).
    expect(typeof adapter.installOpenCodeAdapterAssets).toBe("function");

    const canonical = core.getCanonicalMethodologyAssets();
    const adapterVersion = await readPublishedAdapterVersion();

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
          installedBytes.equals(
            renderCanonicalPayload(payload ?? new Uint8Array(), adapterVersion),
          ),
          `installed command goulart-${stage}.md is not byte-identical to the rendered canonical core payload`,
        ).toBe(true);
      }
    });
  });

  it("installsAllGoulartSkills", async () => {
    // TP-059: `.opencode/skills/` contains the five Goulart skill directories,
    // each containing SKILL.md byte-identical to its canonical core payload
    // rendered through the single centralized adapter-version substitution
    // (the installed payload is the rendered canonical payload).
    expect(typeof adapter.installOpenCodeAdapterAssets).toBe("function");

    const canonical = core.getCanonicalMethodologyAssets();
    const adapterVersion = await readPublishedAdapterVersion();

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
          installedBytes.equals(
            renderCanonicalPayload(payload ?? new Uint8Array(), adapterVersion),
          ),
          `installed skill goulart-${stage}/SKILL.md is not byte-identical to the rendered canonical core payload`,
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
 * A direct backend CLI invocation, using the single centralized rule pattern
 * from the core architecture boundary rules (task 9.2): the lowercase
 * backend executable token followed by horizontal whitespace and an
 * argument. Not invocations — and therefore not matches — are backend-owned
 * path references (`openspec/...`), the `.openspec.yaml` marker, hyphenated
 * upstream asset names (`openspec-*`, `openspec-archive-change`), and the
 * capitalized product name (`OpenSpec`).
 */
const RAW_BACKEND_INVOCATION = core.BACKEND_CLI_INVOCATION_PATTERN;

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
    // depend on a temporary PATH entry from the init process. The assertions
    // evaluate the REAL installed output (task 6.2 correction): the installed
    // payload is the rendered canonical payload — the pinned locator carries
    // the published adapter version and no unresolved version token remains
    // (opencode-adapter "Installed skills use a persistent pinned bridge
    // invocation"; design.md "Persistent bridge invocation after `npx init`").
    expect(typeof adapter.installOpenCodeAdapterAssets).toBe("function");

    const adapterVersion = await readPublishedAdapterVersion();
    const pinnedBridgeLocator = `npx --yes goulart-sdd@${adapterVersion} workflow`;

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

        // The installed skill payload is version-pinned: the pinned,
        // non-interactive package locator carries the published adapter
        // version.
        expect(
          content,
          `skill goulart-${stage} lacks the version-pinned bridge locator`,
        ).toContain(pinnedBridgeLocator);

        // No unresolved adapter-version token survives into the installed
        // payload: the locator is resolvable by the package runner.
        expect(
          content,
          `skill goulart-${stage} retains the unresolved version token`,
        ).not.toContain(core.CANONICAL_ASSET_VERSION_TOKEN);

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

/**
 * Task 6.4 — record the adapter version and apply the core safe
 * modified-file policy to adapter assets.
 *
 * Primary coverage: TP-064 (opencode-adapter "Adapter files are versioned" /
 * "Version recorded"). Related coverage: TP-065 ("Existing adapter files are
 * handled safely" / "Modified file detected").
 *
 * Version recording goes through the core configuration contract
 * (`.goulart/config.yaml`, `adapterVersion` field matching the package
 * version). The modified-file surface is the core task 4.1 content-hash
 * conflict policy applied to `adapter-asset` managed files: a modified file
 * is never overwritten silently and the explicit per-file decision
 * (overwrite/keep/skip) is obtained through an injectable prompt seam that
 * the init orchestrator (task 7.x) drives with its real confirmation flow.
 * A clean re-install stays byte-identical and never prompts.
 */
describe("OpenCode adapter version recording and safe conflict policy (task 6.4)", () => {
  it("recordsAdapterVersion", async () => {
    // TP-064: the installed adapter version is recorded in
    // `.goulart/config.yaml` through the core configuration contract.
    expect(typeof adapter.recordOpenCodeAdapterVersion).toBe("function");

    // The published package identity supplies the adapter version recorded
    // in the config and pinned by the bridge (same source as the task
    // 6.1/6.2 checks above).
    const publishedPackage = JSON.parse(
      await readFile(
        resolve(repositoryRoot, "packages/cli/package.json"),
        "utf8",
      ),
    ) as { name: string; version: string };
    expect(publishedPackage.name).toBe("goulart-sdd");

    // The adapter's single version constant matches the published package
    // version.
    expect(adapter.OPENCODE_ADAPTER_VERSION).toBe(publishedPackage.version);

    await withTempTargetRoot(async (targetRoot) => {
      await adapter.installOpenCodeAdapterAssets({ targetRoot });

      // Fresh target: recording creates the config carrying the
      // adapterVersion field matching the package version.
      const created = await adapter.recordOpenCodeAdapterVersion({
        targetRoot,
      });
      expect(created.action).toBe("create");
      expect(created.adapterVersionUpdated).toBe(true);
      expect(created.adapterVersion).toBe(publishedPackage.version);
      expect(created.preservedKeys).toEqual([]);

      const configPath = join(targetRoot, ".goulart", "config.yaml");
      const createdSource = await readFile(configPath, "utf8");
      expect(parseYaml(createdSource)).toMatchObject({
        adapterVersion: publishedPackage.version,
      });

      // Recording is idempotent: re-recording an already-recorded config is
      // byte-identical (clean re-install stays identical).
      const recorded = await adapter.recordOpenCodeAdapterVersion({
        targetRoot,
      });
      expect(recorded.action).toBe("reconcile");
      expect(recorded.adapterVersionUpdated).toBe(false);
      expect(await readFile(configPath, "utf8")).toBe(createdSource);

      // Existing user-authored config: recording enforces only the
      // adapterVersion field, preserves every other key verbatim, and stays
      // valid under the core configuration contract.
      await writeFile(
        configPath,
        [
          "schema: goulart-sdd",
          "agent: opencode",
          "workflowEngine: openspec",
          "customUserKey: preserved-value",
          "",
        ].join("\n"),
      );
      const updated = await adapter.recordOpenCodeAdapterVersion({
        targetRoot,
      });
      expect(updated.action).toBe("reconcile");
      expect(updated.adapterVersionUpdated).toBe(true);
      expect([...updated.preservedKeys].sort()).toEqual(
        ["agent", "customUserKey", "schema", "workflowEngine"].sort(),
      );

      const updatedSource = await readFile(configPath, "utf8");
      const config = core.parseGoulartConfig(updatedSource);
      expect(config.adapterVersion).toBe(publishedPackage.version);
      expect(config.schema).toBe("goulart-sdd");
      expect(config.agent).toBe("opencode");
      expect(config.workflowEngine).toBe("openspec");
      expect(parseYaml(updatedSource)).toMatchObject({
        customUserKey: "preserved-value",
      });
    });
  });

  it("promptsBeforeOverwritingModifiedFile", async () => {
    // TP-065: a user-modified adapter file is never overwritten silently.
    // The installer obtains an explicit per-file decision
    // (overwrite/keep/skip) through the injected prompt seam, and a clean
    // re-install is identical without prompting.
    expect(typeof adapter.installOpenCodeAdapterAssets).toBe("function");

    const canonical = core.getCanonicalMethodologyAssets();
    const canonicalCommand =
      canonical["methodology/commands/goulart-plan.md"];
    const canonicalSkill =
      canonical["methodology/skills/goulart-review/SKILL.md"];
    expect(canonicalCommand).toBeInstanceOf(Uint8Array);
    expect(canonicalSkill).toBeInstanceOf(Uint8Array);
    if (canonicalCommand === undefined || canonicalSkill === undefined) {
      throw new Error(
        "canonical command/skill payloads are required for the TP-065 checks",
      );
    }

    // The installed/expected bytes are the canonical payloads rendered
    // through the single centralized adapter-version substitution (the exact
    // installed payload).
    const adapterVersion = await readPublishedAdapterVersion();
    const renderedCommand = renderCanonicalPayload(
      canonicalCommand,
      adapterVersion,
    );
    const renderedSkill = renderCanonicalPayload(canonicalSkill, adapterVersion);

    await withTempTargetRoot(async (targetRoot) => {
      await adapter.installOpenCodeAdapterAssets({ targetRoot });

      const modifiedCommand = ".opencode/commands/goulart-plan.md";
      const modifiedSkill = ".opencode/skills/goulart-review/SKILL.md";
      const userCommandContent = "user-modified command\n";
      const userSkillContent = "user-modified skill\n";

      // Clean re-install is identical: every file already matches by content
      // hash, nothing is rewritten, and the prompt seam is never consulted.
      const cleanResult = await adapter.installOpenCodeAdapterAssets({
        targetRoot,
        conflictPrompt: () => {
          throw new Error(
            "clean re-install must not prompt for modified files",
          );
        },
      });
      expect(cleanResult.written).toEqual([]);
      expect(cleanResult.conflicts).toEqual([]);
      expect([...cleanResult.unchanged].sort()).toEqual(
        adapter.OPENCODE_ADAPTER_ASSET_MANIFEST.map(
          (mapping) => mapping.targetPath,
        ).sort(),
      );

      // Two adapter files are user-modified.
      await writeFile(join(targetRoot, modifiedCommand), userCommandContent);
      await writeFile(join(targetRoot, modifiedSkill), userSkillContent);

      // Without the decision seam, modified files are only reported and
      // never overwritten (basic flow frozen by task 6.1): no silent
      // overwrite happens.
      const undecided = await adapter.installOpenCodeAdapterAssets({
        targetRoot,
      });
      expect([...undecided.conflicts].sort()).toEqual(
        [modifiedCommand, modifiedSkill].sort(),
      );
      expect(await readFile(join(targetRoot, modifiedCommand), "utf8")).toBe(
        userCommandContent,
      );
      expect(await readFile(join(targetRoot, modifiedSkill), "utf8")).toBe(
        userSkillContent,
      );

      // With the prompt seam, the installer asks for each modified file
      // specifically, carrying the content-hash conflict evidence through
      // the core managed-file conflict type.
      const prompts: core.ManagedFileConflict[] = [];
      const keepResult = await adapter.installOpenCodeAdapterAssets({
        targetRoot,
        conflictPrompt: (conflict) => {
          prompts.push(conflict);
          return conflict.relativePath === modifiedCommand ? "keep" : "skip";
        },
      });
      expect(prompts.map((prompt) => prompt.relativePath).sort()).toEqual(
        [modifiedCommand, modifiedSkill].sort(),
      );
      for (const prompt of prompts) {
        expect(prompt.kind).toBe("adapter-asset");
        expect(prompt.expectedHash).toBe(
          core.hashManagedFileContent(
            prompt.relativePath === modifiedCommand
              ? renderedCommand
              : renderedSkill,
          ),
        );
        expect(prompt.observedHash).toBe(
          core.hashManagedFileContent(
            prompt.relativePath === modifiedCommand
              ? userCommandContent
              : userSkillContent,
          ),
        );
      }

      // "keep" and "skip" preserve the user's file; nothing is overwritten
      // without an explicit overwrite decision.
      expect(keepResult.written).toEqual([]);
      expect([...keepResult.conflicts].sort()).toEqual(
        [modifiedCommand, modifiedSkill].sort(),
      );
      expect(keepResult.resolutions).toEqual(
        expect.arrayContaining([
          { relativePath: modifiedCommand, resolution: "keep" },
          { relativePath: modifiedSkill, resolution: "skip" },
        ]),
      );
      expect(await readFile(join(targetRoot, modifiedCommand), "utf8")).toBe(
        userCommandContent,
      );
      expect(await readFile(join(targetRoot, modifiedSkill), "utf8")).toBe(
        userSkillContent,
      );

      // An explicit "overwrite" decision applies the canonical payload to
      // the modified files.
      const overwriteResult = await adapter.installOpenCodeAdapterAssets({
        targetRoot,
        conflictPrompt: () => "overwrite",
      });
      expect([...overwriteResult.written].sort()).toEqual(
        [modifiedCommand, modifiedSkill].sort(),
      );
      expect(overwriteResult.conflicts).toEqual([]);
      expect(
        (await readFile(join(targetRoot, modifiedCommand))).equals(
          renderedCommand,
        ),
      ).toBe(true);
      expect(
        (await readFile(join(targetRoot, modifiedSkill))).equals(
          renderedSkill,
        ),
      ).toBe(true);

      // After the explicit overwrite, re-installing is clean and identical
      // again: every file matches by content hash and no prompt occurs.
      const finalResult = await adapter.installOpenCodeAdapterAssets({
        targetRoot,
        conflictPrompt: () => {
          throw new Error(
            "clean re-install after explicit overwrite must not prompt",
          );
        },
      });
      expect(finalResult.written).toEqual([]);
      expect(finalResult.conflicts).toEqual([]);
    });
  });
});