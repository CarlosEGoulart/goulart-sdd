import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getCanonicalMethodologyAssets } from "@goulart-sdd/core";
import { OPENCODE_ADAPTER_STAGES } from "@goulart-sdd/opencode-adapter";
import { runReadmeChecks } from "../../../scripts/check-readme-headings.mjs";
import { runCli } from "../src/index.js";
import { CLI_COMMANDS } from "../src/metadata.js";
import { WORKFLOW_OPERATION_NAMES } from "../src/workflow-registry.js";

// Documentation command contract (task 9.7; TP-096).
//
// specs/product-documentation/spec.md "Documentation reflects actual
// implementation" / "Commands match implementation": every command the
// README and Getting Started documents must exist on the real CLI and
// installed-agent surface. specs/cli-contract/spec.md "Human workflow does
// not require raw backend commands" / "Documentation workflow commands":
// the README normal workflow must not use or recommend raw `opsx-*`
// commands.
//
// The expected surfaces are derived from the single deterministic metadata
// sources — the CLI command metadata (`src/metadata.ts`), the workflow
// operation registry (`src/workflow-registry.ts`), the adapter installation
// manifest (`@goulart-sdd/opencode-adapter`), and the core-owned canonical
// methodology assets — so the documentation tests and the runtime cannot
// drift from one command definition. The README raw-command rule is reused
// in-process from `scripts/check-readme-headings.mjs` (the task 9.3
// mechanical checker) through its exported `runReadmeChecks`, so no rule is
// duplicated. Everything runs in-process: no subprocesses, no network, no
// writes.

const repositoryRoot = fileURLToPath(new URL("../../../", import.meta.url));

/** The single documented command surface shared by the runtime and tests. */
const PUBLIC_CLI_COMMANDS: readonly string[] = CLI_COMMANDS.map(
  (command) => command.name,
);

/** The single registry of documented `goulart workflow` operations. */
const WORKFLOW_OPERATIONS: readonly string[] = WORKFLOW_OPERATION_NAMES;

/** The single manifest list of installed `goulart-*` lifecycle stages. */
const INSTALLED_AGENT_STAGES: readonly string[] = OPENCODE_ADAPTER_STAGES;

/** Canonical command payload path convention owned by core. */
function canonicalCommandAssetPath(stage: string): string {
  return `methodology/commands/goulart-${stage}.md`;
}

/**
 * Mentions of a command the documentation explicitly states does not exist
 * (the Getting Started "Common Mistakes" entries). Such tokens document the
 * absence of a command, not the command itself, and are not command claims.
 */
const NON_EXISTENCE_MENTION =
  /no such command|does not exist|not a command|not a real command/i;

/** `goulart <subcommand>` tokens documented in one file. */
function documentedCliCommands(text: string): readonly string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/\bgoulart ([a-z][a-z-]*)/g)) {
    const command = match[1];
    if (command !== undefined) {
      found.add(command);
    }
  }
  return [...found];
}

/**
 * `/goulart-<stage>` commands documented as real workflow entry points in
 * one file: tokens presented at the start of a line inside a fenced code
 * block, or wrapped in backticks. Mentions on lines that explicitly state
 * the command does not exist are excluded.
 */
function documentedAgentCommands(text: string): readonly string[] {
  const found = new Set<string>();
  let inFence = false;
  for (const line of text.split("\n")) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (NON_EXISTENCE_MENTION.test(line)) {
      continue;
    }
    if (inFence) {
      const start = /^\s*(\/goulart-[a-z-]+)\b/.exec(line);
      if (start?.[1] !== undefined) {
        found.add(start[1]);
      }
    }
    for (const match of line.matchAll(
      /`(\/goulart-[a-z-]+)(?:\s[^`]*)?`/g,
    )) {
      if (match[1] !== undefined) {
        found.add(match[1]);
      }
    }
  }
  return [...found];
}

/** `--flag` init options documented (backtick-wrapped) in one file. */
function documentedInitOptions(text: string): readonly string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/`(--[a-z-]+)(?: <[a-z-]+>)?`/g)) {
    const flag = match[1];
    if (flag !== undefined) {
      found.add(flag);
    }
  }
  return [...found];
}

/** `--flag` options advertised by the real `goulart init --help` output. */
function advertisedInitOptions(helpStdout: string): readonly string[] {
  const found = new Set<string>();
  for (const match of helpStdout.matchAll(
    /^ {2}(--[a-z-]+)(?: <[a-z-]+>)?/gm,
  )) {
    const flag = match[1];
    if (flag !== undefined) {
      found.add(flag);
    }
  }
  return [...found];
}

/** Runs the real CLI in-process and captures its help output. */
async function runHelpCaptured(
  argv: readonly string[],
): Promise<{ readonly exitCode: number; readonly stdout: string }> {
  let stdout = "";
  const { exitCode } = await runCli(argv, {
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: () => {},
  });
  return { exitCode, stdout };
}

describe("documentation command contract", () => {
  it("documentedCommandsExist", async () => {
    const readme = readFileSync(join(repositoryRoot, "README.md"), "utf8");
    const guide = readFileSync(
      join(repositoryRoot, "docs", "getting-started.md"),
      "utf8",
    );
    const documentation: Readonly<Record<string, string>> = {
      "README.md": readme,
      "docs/getting-started.md": guide,
    };

    // 1. Documented `goulart` CLI commands exist on the real command
    //    surface, and the public command surface is documented.
    const documentedCommands = new Set([
      ...documentedCliCommands(readme),
      ...documentedCliCommands(guide),
    ]);
    expect(
      documentedCommands.size,
      "the documentation must document at least one `goulart` command",
    ).toBeGreaterThan(0);
    for (const command of documentedCommands) {
      expect(
        PUBLIC_CLI_COMMANDS,
        `the documented CLI command "goulart ${command}" must exist`,
      ).toContain(command);
    }
    for (const command of PUBLIC_CLI_COMMANDS) {
      expect(
        documentedCommands,
        `the public CLI command "${command}" must be documented`,
      ).toContain(command);
    }

    // The real program advertises them (built from the same metadata).
    const help = await runHelpCaptured(["--help"]);
    expect(help.exitCode).toBe(0);
    for (const command of PUBLIC_CLI_COMMANDS) {
      const advertised = help.stdout
        .split("\n")
        .map((line) => line.trim())
        .some(
          (line) =>
            line.startsWith(`${command} `) &&
            line.slice(command.length).trim().length > 0,
        );
      expect(
        advertised,
        `goulart --help must advertise "${command}" with a description`,
      ).toBe(true);
    }

    // 2. The documented `goulart workflow` operation set equals the single
    //    operation registry, and the real bridge advertises every operation.
    const operationsSentence = /operations are ([^.]+)\./.exec(readme);
    expect(
      operationsSentence,
      "the README must enumerate the `goulart workflow` operations",
    ).not.toBeNull();
    const documentedOperations = [
      ...(operationsSentence?.[1] ?? "").matchAll(/`([a-z]+)`/g),
    ]
      .map((match) => match[1])
      .filter((name): name is string => name !== undefined);
    for (const operation of WORKFLOW_OPERATIONS) {
      expect(
        documentedOperations,
        `the workflow operation "${operation}" must be documented`,
      ).toContain(operation);
    }
    for (const operation of documentedOperations) {
      expect(
        WORKFLOW_OPERATIONS,
        `the documented workflow operation "${operation}" must exist`,
      ).toContain(operation);
    }
    const workflowHelp = await runHelpCaptured(["workflow", "--help"]);
    expect(workflowHelp.exitCode).toBe(0);
    for (const operation of WORKFLOW_OPERATIONS) {
      const matches = workflowHelp.stdout
        .split("\n")
        .filter(
          (line) =>
            line === `  ${operation}` || line.startsWith(`  ${operation} `),
        );
      expect(
        matches.length,
        `goulart workflow --help must list "${operation}"`,
      ).toBe(1);
    }

    // 3. Documented `/goulart-*` lifecycle commands exist as installed
    //    adapter commands with core-owned canonical payloads, and every
    //    installed command is documented in each documentation file.
    const canonicalAssets = Object.keys(getCanonicalMethodologyAssets());
    const documentedStages = [
      ...new Set([
        ...documentedAgentCommands(readme),
        ...documentedAgentCommands(guide),
      ]),
    ].map((token) => token.slice("/goulart-".length));
    expect(
      documentedStages.length,
      "the documentation must document at least one `/goulart-*` command",
    ).toBeGreaterThan(0);
    for (const stage of documentedStages) {
      expect(
        INSTALLED_AGENT_STAGES,
        `the documented /goulart-${stage} command must be installed by the adapter`,
      ).toContain(stage);
      expect(
        canonicalAssets,
        `the documented /goulart-${stage} command must have a canonical core payload`,
      ).toContain(canonicalCommandAssetPath(stage));
    }
    for (const [name, text] of Object.entries(documentation)) {
      const stages = new Set(
        documentedAgentCommands(text).map((token) =>
          token.slice("/goulart-".length),
        ),
      );
      for (const stage of INSTALLED_AGENT_STAGES) {
        expect(
          stages,
          `the installed /goulart-${stage} command must be documented in ${name}`,
        ).toContain(stage);
      }
    }

    // 4. Documented `goulart init` options exist on the real init command.
    const initHelp = await runHelpCaptured(["init", "--help"]);
    expect(initHelp.exitCode).toBe(0);
    const initOptions = advertisedInitOptions(initHelp.stdout);
    expect(
      initOptions.length,
      "goulart init --help must advertise its options",
    ).toBeGreaterThan(0);
    for (const [name, text] of Object.entries(documentation)) {
      for (const flag of documentedInitOptions(text)) {
        expect(
          initOptions,
          `the init option "${flag}" documented in ${name} must exist`,
        ).toContain(flag);
      }
    }

    // 5. README raw-command assertion: the normal workflow does not use or
    //    recommend raw `opsx-*` commands. The rule is reused in-process
    //    from the task 9.3 mechanical checker (TP-020
    //    `workflowDoesNotRequireRawOpsxCommands`); the checker's remaining
    //    rules stay mechanical-check coverage and are not duplicated here.
    const { results } = runReadmeChecks(readme);
    const rawCommandResult = results.find(
      (result) => result.name === "workflowDoesNotRequireRawOpsxCommands",
    );
    expect(
      rawCommandResult,
      "the README contract checker must expose the raw-command rule",
    ).toBeDefined();
    expect(
      rawCommandResult?.ok,
      rawCommandResult?.reason ?? "the raw-command check did not run",
    ).toBe(true);
  });
});