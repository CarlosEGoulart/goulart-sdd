import { readFile, readdir } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as core from "@goulart-sdd/core";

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