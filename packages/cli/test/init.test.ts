import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import {
  BACKEND_CLI_INVOCATION_PATTERN,
  DEFAULT_WORKFLOW_ENGINE,
  loadGoulartConfig,
} from "@goulart-sdd/core";
import { OPENCODE_ADAPTER_VERSION } from "@goulart-sdd/opencode-adapter";
import {
  BACKEND_CONFIG_MANAGED_PATH,
  REQUIRED_BACKEND_DIRECTORIES,
  canonicalGoulartSchemaAssets,
} from "@goulart-sdd/openspec-engine";
import { runCli } from "../src/index.js";
import type { InitOrchestrator, InitTarget } from "../src/init.js";
import type {
  AgentPrompter,
  AgentPromptOptions,
} from "../src/agent-selection.js";
import type {
  InitConfirmationPrompter,
  InitConfirmationRequest,
} from "../src/init-orchestration.js";

/**
 * `goulart init` target selection, validation, coding-agent selection,
 * interactive initialization, authoritative configuration, and re-init
 * config preservation contract (goulart-init "init command scaffolds the
 * complete Goulart runtime", TP-026 through TP-028; "init is interactive
 * by default" and "init creates project configuration", TP-029 through
 * TP-032; coding-agent-selection "Agent selection presents supported
 * options", "Auto-detect existing agent configuration", and "Selected
 * agent is recorded", TP-021 through TP-025).
 *
 * Task 7.5 owns target selection (current directory vs explicit `--dir`)
 * and git repository validation; Task 7.6 owns supported-agent
 * presentation, unimplemented-agent rejection, OpenCode auto-detection,
 * the no-default fallback, and propagation of the selected agent to the
 * configuration seam; Task 7.7 owns the interactive init flow, the
 * `--agent opencode` no-prompt path, the authoritative
 * `.goulart/config.yaml` creation, and re-init config preservation.
 *
 * Task 7.8 owns the composed init: backend preparation delegated to the
 * selected workflow engine (goulart-init "init prepares the selected
 * backend", TP-033/TP-034) and the self-contained OpenCode runtime
 * (goulart-init "init installs a self-contained agent runtime", TP-035).
 * Those composition tests run the real default orchestration against
 * temporary git repositories with the real installed backend dependency,
 * exactly as the engine integration tests do.
 *
 * The tests exercise the real CLI runner in-process with injected output
 * capture, an injected current directory, a scripted agent prompter, a
 * scripted re-init confirmation prompter, and a recording orchestrator,
 * so they assert observable behavior — target resolution,
 * git-repository validation, agent presentation/detection/rejection,
 * selected-agent propagation, authoritative config creation, re-init
 * preservation, backend preparation, and runtime self-containment —
 * without calling process.exit.
 */

/**
 * Shared fixture roots for every init test: each temporary directory is
 * removed after its test, so fixtures never leak between tests.
 */
const fixtureRoots: string[] = [];

afterEach(async () => {
  const roots = fixtureRoots.splice(0, fixtureRoots.length);
  await Promise.all(
    roots.map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function createFixtureDirectory(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "goulart-init-"));
  fixtureRoots.push(dir);
  return dir;
}

/**
 * A real `git init` fixture keeps the positive-target evidence honest:
 * repository detection runs against a genuine repository layout.
 */
async function createGitRepository(): Promise<string> {
  const dir = await createFixtureDirectory();
  execFileSync("git", ["init", "--quiet", dir], { stdio: "pipe" });
  return dir;
}

/**
 * Sorted POSIX-relative paths of every file under `root`, skipping the
 * `.git` directory. Used to assert the exact installed runtime surface.
 */
async function listTreeFiles(root: string): Promise<string[]> {
  const collected: string[] = [];
  async function walk(directory: string, prefix: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === ".git") {
        continue;
      }
      const relativePath =
        prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(join(directory, entry.name), relativePath);
      } else if (entry.isFile()) {
        collected.push(relativePath);
      }
    }
  }
  await walk(root, "");
  return collected.sort();
}

/**
 * Deterministic snapshot of every file under `root` (skipping `.git`) as a
 * path -> UTF-8 content map. Used to prove byte-identical clean re-init
 * (safe-initialization "Clean re-init").
 */
async function snapshotRepositoryTree(
  root: string,
): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const relativePath of await listTreeFiles(root)) {
    files[relativePath] = await readFile(join(root, relativePath), "utf8");
  }
  return files;
}

/**
 * Recording substitution for the init orchestration seam: it captures every
 * initialization target the command delegates, proving which directory the
 * command selected without running any later initialization step.
 */
class RecordingInitOrchestrator implements InitOrchestrator {
  readonly targets: InitTarget[] = [];

  async run(target: InitTarget): Promise<void> {
    this.targets.push(target);
  }
}

/**
 * Scripted substitution for the injectable interactive agent-selection
 * port: it records every presentation the init command offers and returns
 * the scripted selection (default: the functional OpenCode agent), so the
 * tests observe selection behavior without a TTY or the real `prompts`
 * interactive UI.
 */
class ScriptedAgentPrompter implements AgentPrompter {
  /** Every presentation the command offered, in invocation order. */
  readonly presented: AgentPromptOptions[] = [];

  private readonly selection: string | null;

  constructor(selection: string | null = "opencode") {
    this.selection = selection;
  }

  async select(options: AgentPromptOptions): Promise<string | null> {
    this.presented.push(options);
    return this.selection;
  }
}

/**
 * Scripted substitution for the injectable re-init confirmation port: it
 * records every confirmation request the init orchestration offers and
 * returns the scripted decision, so the tests observe the re-init
 * preservation policy without a TTY or the real `prompts` interactive UI.
 * The default decision is decline, so a test that forgets to script a
 * confirmation can never silently authorize an overwrite.
 */
class ScriptedInitConfirmationPrompter implements InitConfirmationPrompter {
  /** Every confirmation request the orchestration offered, in order. */
  readonly requests: InitConfirmationRequest[] = [];

  private readonly confirmed: boolean;

  constructor(confirmed: boolean) {
    this.confirmed = confirmed;
  }

  async confirm(request: InitConfirmationRequest): Promise<boolean> {
    this.requests.push(request);
    return this.confirmed;
  }
}

const CURRENT_NODE = process.versions.node;

interface CapturedInitRun {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

interface InitRunDeps {
  readonly cwd?: string;
  readonly orchestrator?: RecordingInitOrchestrator;
  readonly prompter?: ScriptedAgentPrompter;
  readonly confirmationPrompter?: ScriptedInitConfirmationPrompter;
}

async function runInit(
  argv: readonly string[],
  deps: InitRunDeps = {},
): Promise<CapturedInitRun> {
  let stdout = "";
  let stderr = "";
  // Awaited so the helper stays valid whether the runner resolves
  // synchronously or asynchronously.
  const result = await runCli(argv, {
    nodeVersion: CURRENT_NODE,
    ...(deps.cwd === undefined ? {} : { cwd: deps.cwd }),
    ...(deps.orchestrator === undefined
      ? {}
      : { initOrchestrator: deps.orchestrator }),
    // The init surface includes the interactive agent-selection step, so
    // every run injects a deterministic scripted prompter; tests never
    // reach the real `prompts` interactive UI or the process stdin.
    initPrompter: deps.prompter ?? new ScriptedAgentPrompter(),
    // The re-init confirmation port is scripted the same way; the default
    // decline keeps an unscripted overwrite impossible.
    initConfirmationPrompter:
      deps.confirmationPrompter ?? new ScriptedInitConfirmationPrompter(false),
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    },
  });
  return { exitCode: result.exitCode, stdout, stderr };
}

describe("goulart init target selection and validation", () => {
  it("initializesCurrentDirectory", async () => {
    // goulart-init "Initialize in current directory": running `goulart init`
    // inside a git repository selects the current directory as the
    // initialization target and proceeds with initialization.
    const repository = await createGitRepository();
    const orchestrator = new RecordingInitOrchestrator();

    const run = await runInit(["init"], {
      cwd: repository,
      orchestrator,
    });

    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe("");

    // The initialization orchestration ran exactly once against the current
    // directory target; later init steps complete through this seam.
    expect(orchestrator.targets).toHaveLength(1);
    expect(orchestrator.targets[0]?.rootPath).toBe(resolve(repository));
  });

  it("initializesSpecifiedDirectory", async () => {
    // goulart-init "Initialize in specified directory": `goulart init --dir
    // <path>` initializes the specified directory. The process current
    // directory is never consulted as a fallback when --dir is explicit.
    const repository = await createGitRepository();
    const orchestrator = new RecordingInitOrchestrator();

    const run = await runInit(["init", "--dir", repository], {
      // A non-existent current directory proves the explicit --dir target is
      // selected without any cwd fallback.
      cwd: join(tmpdir(), "goulart-init-absent-cwd"),
      orchestrator,
    });

    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe("");
    expect(orchestrator.targets).toHaveLength(1);
    expect(orchestrator.targets[0]?.rootPath).toBe(resolve(repository));
  });

  it("rejectsNonGitDirectory", async () => {
    // goulart-init "Not a git repository": outside a git repository the
    // command explains that a git repository is required and exits with
    // code 1, without running any initialization step.
    const plainDirectory = await createFixtureDirectory();
    const orchestrator = new RecordingInitOrchestrator();

    const run = await runInit(["init"], {
      cwd: plainDirectory,
      orchestrator,
    });

    expect(run.exitCode).toBe(1);
    expect(run.stdout).toBe("");
    // Actionable error in the centralized Task 7.2 CLI error format.
    expect(run.stderr).toMatch(/^error:/);
    expect(run.stderr).toContain("git repository");
    expect(run.stderr).toContain(plainDirectory);
    expect(run.stderr).toContain("goulart --help");
    // No stack trace leaks to the user.
    expect(run.stderr).not.toMatch(/\n\s+at\s+/);
    // A rejected target never reaches the initialization steps.
    expect(orchestrator.targets).toHaveLength(0);
  });

  it("rejectsInvalidSpecifiedDirectory", async () => {
    // Related to TP-027/TP-028: an explicit --dir that is not an existing
    // directory (missing path or a file) is rejected with one actionable
    // error and exit code 1 before any initialization step runs.
    const orchestrator = new RecordingInitOrchestrator();

    const missing = join(tmpdir(), `goulart-init-missing-${Date.now()}`);
    const missingRun = await runInit(["init", "--dir", missing], {
      orchestrator,
    });
    expect(missingRun.exitCode).toBe(1);
    expect(missingRun.stdout).toBe("");
    expect(missingRun.stderr).toMatch(/^error:/);
    expect(missingRun.stderr).toContain("directory");
    expect(missingRun.stderr).toContain(missing);
    expect(missingRun.stderr).toContain("goulart --help");
    expect(missingRun.stderr).not.toMatch(/\n\s+at\s+/);

    const filePath = join(await createFixtureDirectory(), "notes.txt");
    await writeFile(filePath, "not a directory\n", "utf8");
    const fileRun = await runInit(["init", "--dir", filePath], {
      orchestrator,
    });
    expect(fileRun.exitCode).toBe(1);
    expect(fileRun.stdout).toBe("");
    expect(fileRun.stderr).toMatch(/^error:/);
    expect(fileRun.stderr).toContain("directory");
    expect(fileRun.stderr).toContain(filePath);
    expect(fileRun.stderr).toContain("goulart --help");
    expect(fileRun.stderr).not.toMatch(/\n\s+at\s+/);

    // No initialization step ran for either rejected target.
    expect(orchestrator.targets).toHaveLength(0);
  });

  describe("coding-agent selection", () => {
    it("listsOpenCodeAndExperimentalPlaceholders", async () => {
      // coding-agent-selection "Supported agents listed" (TP-021): the
      // selection step displays OpenCode as the functional option and the
      // planned adapters as unimplemented placeholders marked experimental.
      const repository = await createGitRepository();
      const orchestrator = new RecordingInitOrchestrator();
      const prompter = new ScriptedAgentPrompter();

      const run = await runInit(["init"], {
        cwd: repository,
        orchestrator,
        prompter,
      });

      expect(run.exitCode).toBe(0);
      expect(run.stderr).toBe("");
      // The functional option is presented as functional.
      expect(run.stdout).toMatch(/OpenCode\s*\(functional\)/);
      // Planned agents are presented as experimental placeholders.
      for (const placeholder of ["Claude Code", "Codex", "Cursor", "Generic"]) {
        expect(run.stdout).toContain(placeholder);
        expect(run.stdout).toMatch(
          new RegExp(`${placeholder}\\s*\\(experimental`),
        );
      }
      // The selection was offered exactly once through the port, with the
      // full catalog available for the choice.
      expect(prompter.presented).toHaveLength(1);
      expect(
        prompter.presented[0]?.agents.map((agent) => agent.id),
      ).toContain("opencode");
    });

    it("rejectsUnimplementedAgent", async () => {
      // coding-agent-selection "Unimplemented agent selected" (TP-022):
      // selecting an agent without an installed adapter prints an error
      // explaining that the agent is not yet supported and exits with code
      // 1, without running any initialization step.
      const repository = await createGitRepository();
      const orchestrator = new RecordingInitOrchestrator();
      const prompter = new ScriptedAgentPrompter("cursor");

      const run = await runInit(["init"], {
        cwd: repository,
        orchestrator,
        prompter,
      });

      expect(run.exitCode).toBe(1);
      // Actionable error in the centralized Task 7.2 CLI error format.
      expect(run.stderr).toMatch(/^error:/);
      expect(run.stderr).toContain("cursor");
      expect(run.stderr).toContain("not yet supported");
      expect(run.stderr).toContain("goulart --help");
      // No stack trace leaks to the user.
      expect(run.stderr).not.toMatch(/\n\s+at\s+/);
      // The rejected selection never reaches the initialization steps.
      expect(orchestrator.targets).toHaveLength(0);
    });

    it("detectsOpencodeAsDefault", async () => {
      // coding-agent-selection "OpenCode detected" (TP-023): when the
      // target repository contains a `.opencode/` directory the
      // initializer suggests OpenCode as the default selection.
      const repository = await createGitRepository();
      await mkdir(join(repository, ".opencode"), { recursive: true });
      const orchestrator = new RecordingInitOrchestrator();
      const prompter = new ScriptedAgentPrompter();

      const run = await runInit(["init"], {
        cwd: repository,
        orchestrator,
        prompter,
      });

      expect(run.exitCode).toBe(0);
      expect(run.stderr).toBe("");
      // The detection signal is reported and OpenCode is suggested as the
      // default selection.
      expect(run.stdout).toContain(".opencode");
      expect(run.stdout).toContain("suggested default");
      // The selection port receives OpenCode as the suggested default.
      expect(prompter.presented).toHaveLength(1);
      expect(prompter.presented[0]?.suggestedAgentId).toBe("opencode");
      // The suggested default is what the flow resolves to.
      expect(orchestrator.targets[0]?.agent).toBe("opencode");
    });

    it("showsFullListWithoutDefault", async () => {
      // coding-agent-selection "No agent detected" (TP-024): when no
      // coding agent configuration is found the initializer presents the
      // full selection list without a default.
      const repository = await createGitRepository();
      const orchestrator = new RecordingInitOrchestrator();
      const prompter = new ScriptedAgentPrompter();

      const run = await runInit(["init"], {
        cwd: repository,
        orchestrator,
        prompter,
      });

      expect(run.exitCode).toBe(0);
      expect(run.stderr).toBe("");
      // The full selection list is presented.
      expect(prompter.presented).toHaveLength(1);
      expect(prompter.presented[0]?.agents.map((agent) => agent.id)).toEqual([
        "opencode",
        "claude-code",
        "codex",
        "cursor",
        "generic",
      ]);
      // No agent was detected, so no default is suggested.
      expect(prompter.presented[0]?.suggestedAgentId).toBeNull();
      expect(run.stdout).not.toContain("suggested default");
      expect(run.stdout).toContain("OpenCode");
      expect(run.stdout).toContain("experimental");
    });

    it("persistsSelectedAgent", async () => {
      // coding-agent-selection "Agent persisted" (TP-025): the selected
      // coding agent is recorded and propagated to the configuration seam
      // as the `agent` value of the initialization target; Task 7.7
      // completes the authoritative `.goulart/config.yaml` write from this
      // propagated selection.
      const repository = await createGitRepository();
      const orchestrator = new RecordingInitOrchestrator();
      const prompter = new ScriptedAgentPrompter("opencode");

      const run = await runInit(["init"], {
        cwd: repository,
        orchestrator,
        prompter,
      });

      expect(run.exitCode).toBe(0);
      expect(run.stderr).toBe("");
      expect(orchestrator.targets).toHaveLength(1);
      expect(orchestrator.targets[0]?.agent).toBe("opencode");
      expect(orchestrator.targets[0]?.rootPath).toBe(resolve(repository));
    });
  });
});

describe("goulart init interactive selection, authoritative config, and re-init preservation", () => {
  it("presentsInteractiveAgentSelection", async () => {
    // goulart-init "init is interactive by default" / "Interactive
    // selection" (TP-029): `goulart init` without an agent flag presents
    // the selection prompt listing the supported coding agents and
    // completes initialization with the authoritative config of the
    // selected agent.
    const repository = await createGitRepository();
    const prompter = new ScriptedAgentPrompter("opencode");
    const confirmation = new ScriptedInitConfirmationPrompter(false);

    const run = await runInit(["init"], {
      cwd: repository,
      prompter,
      confirmationPrompter: confirmation,
    });

    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe("");
    // The interactive selection prompt was presented exactly once with the
    // full supported-agent catalog available for the choice.
    expect(prompter.presented).toHaveLength(1);
    expect(
      prompter.presented[0]?.agents.map((agent) => agent.id),
    ).toContain("opencode");
    // A fresh installation never asks for a re-init confirmation.
    expect(confirmation.requests).toHaveLength(0);
    // Initialization completed with the authoritative config of the
    // interactively selected agent.
    const configPath = join(repository, ".goulart", "config.yaml");
    expect(await readFile(configPath, "utf8")).toContain("agent: opencode");
    const config = loadGoulartConfig(repository);
    expect(config.agent).toBe("opencode");
    expect(config.workflowEngine).toBe(DEFAULT_WORKFLOW_ENGINE);
  });

  it("agentFlagSkipsPrompt", async () => {
    // goulart-init "Agent specified via flag" (TP-030): `goulart init
    // --agent opencode` skips the selection prompt and completes the
    // initialization with the OpenCode adapter selection recorded.
    const repository = await createGitRepository();
    const prompter = new ScriptedAgentPrompter("opencode");

    const run = await runInit(["init", "--agent", "opencode"], {
      cwd: repository,
      prompter,
    });

    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe("");
    // The selection prompt was never presented on the flag path.
    expect(prompter.presented).toHaveLength(0);
    // The flag-selected agent is what the authoritative config records.
    const config = loadGoulartConfig(repository);
    expect(config.agent).toBe("opencode");
    expect(config.workflowEngine).toBe(DEFAULT_WORKFLOW_ENGINE);
  });

  it("createsAuthoritativeConfig", async () => {
    // goulart-init "Config file created" / project-state "Valid config
    // structure" (TP-031): a completed init creates `.goulart/config.yaml`
    // as plain human-readable YAML containing non-empty `schema`, `agent`,
    // `adapterVersion`, and `workflowEngine` identifiers.
    const repository = await createGitRepository();

    const run = await runInit(["init", "--agent", "opencode"], {
      cwd: repository,
    });

    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe("");

    const configPath = join(repository, ".goulart", "config.yaml");
    const raw = await readFile(configPath, "utf8");
    // Plain YAML a developer can read and edit by hand.
    expect(raw).toContain("schema:");
    expect(raw).toContain("agent:");
    expect(raw).toContain("adapterVersion:");
    expect(raw).toContain("workflowEngine:");

    // The core authoritative loader validates the required-field contract:
    // all four identifiers are present and non-empty.
    const config = loadGoulartConfig(repository);
    expect(config.schema).toBe("goulart-sdd");
    expect(config.agent).toBe("opencode");
    expect(config.adapterVersion).toBe(OPENCODE_ADAPTER_VERSION);
    expect(config.workflowEngine).toBe(DEFAULT_WORKFLOW_ENGINE);
  });

  it("reinitPreservesConfigUntilConfirmed", async () => {
    // goulart-init "Config file preserved on re-init" / safe-initialization
    // "Modified config preserved" (TP-032): re-running init in an
    // already-initialized repository detects the existing configuration and
    // prompts for confirmation before overwriting. Without confirmation the
    // modified config is preserved unchanged; with confirmation the
    // authoritative config is rewritten.
    const repository = await createGitRepository();

    const first = await runInit(["init", "--agent", "opencode"], {
      cwd: repository,
    });
    expect(first.exitCode).toBe(0);
    expect(first.stderr).toBe("");

    const configPath = join(repository, ".goulart", "config.yaml");
    const original = await readFile(configPath, "utf8");
    // The developer hand-edits the human-readable config.
    const edited = `${original}# hand-edited by the developer\n`;
    await writeFile(configPath, edited, "utf8");

    // Re-init without confirmation: the modified config is preserved.
    const declined = new ScriptedInitConfirmationPrompter(false);
    const declinedRun = await runInit(["init", "--agent", "opencode"], {
      cwd: repository,
      confirmationPrompter: declined,
    });
    // The existing installation was detected and confirmation was requested
    // before any overwrite, showing the current config content.
    expect(declined.requests).toHaveLength(1);
    expect(declined.requests[0]?.reasons).toContain("modified-managed-files");
    expect(declined.requests[0]?.currentConfigContent).toBe(edited);
    expect(declinedRun.stdout).toContain("already installed");
    expect(declinedRun.stdout).toContain("# hand-edited by the developer");
    // The invocation reports the preserved outcome as an actionable error.
    expect(declinedRun.exitCode).toBe(1);
    expect(declinedRun.stderr).toMatch(/^error:/);
    expect(declinedRun.stderr).toContain("preserved");
    expect(declinedRun.stderr).not.toMatch(/\n\s+at\s+/);
    // The modified config was NOT overwritten.
    expect(await readFile(configPath, "utf8")).toBe(edited);

    // Re-init with confirmation: the authoritative config is rewritten and
    // the hand-edit is replaced by the canonical content.
    const confirmed = new ScriptedInitConfirmationPrompter(true);
    const confirmedRun = await runInit(["init", "--agent", "opencode"], {
      cwd: repository,
      confirmationPrompter: confirmed,
    });
    expect(confirmedRun.exitCode).toBe(0);
    expect(confirmedRun.stderr).toBe("");
    expect(confirmed.requests).toHaveLength(1);
    const rewritten = await readFile(configPath, "utf8");
    expect(rewritten).toBe(original);
    const config = loadGoulartConfig(repository);
    expect(config.agent).toBe("opencode");
    expect(config.adapterVersion).toBe(OPENCODE_ADAPTER_VERSION);
    expect(config.workflowEngine).toBe(DEFAULT_WORKFLOW_ENGINE);
  });

  it("agentFlagRejectsUnimplementedAgent", async () => {
    // Related to TP-030: the no-prompt `--agent` path enforces the same
    // functional-agent contract as the interactive selection — an agent
    // without an installed adapter is rejected with one actionable error,
    // the prompt is still skipped, and no config is created.
    const repository = await createGitRepository();
    const prompter = new ScriptedAgentPrompter("opencode");

    const run = await runInit(["init", "--agent", "cursor"], {
      cwd: repository,
      prompter,
    });

    expect(run.exitCode).toBe(1);
    expect(run.stderr).toMatch(/^error:/);
    expect(run.stderr).toContain("cursor");
    expect(run.stderr).toContain("not yet supported");
    expect(run.stderr).toContain("goulart --help");
    expect(run.stderr).not.toMatch(/\n\s+at\s+/);
    // The prompt was still skipped on the flag path.
    expect(prompter.presented).toHaveLength(0);
    // A rejected agent never reaches the configuration step.
    await expect(
      readFile(join(repository, ".goulart", "config.yaml"), "utf8"),
    ).rejects.toThrow();
  });
});

/**
 * Task 7.8 — the composed init: backend preparation delegated to the
 * selected workflow engine and the self-contained OpenCode runtime.
 *
 * Primary coverage: TP-033 (goulart-init "init prepares the selected
 * backend" / "OpenSpec backend prepared"). Related coverage: TP-034
 * ("Backend preparation preserves user context") and TP-035 (goulart-init
 * "init installs a self-contained agent runtime" / "No upstream adapter
 * dependency").
 *
 * These composition tests run the real default orchestration — the
 * authoritative config step (Task 7.7), the adapter installation, and the
 * engine-delegated backend preparation — against temporary git
 * repositories with the real installed backend dependency, mirroring the
 * engine integration tests. The backend paths asserted here come from the
 * engine package's public contract, never from CLI-side literals.
 */
describe("goulart init composition: backend preparation and self-contained runtime (task 7.8)", () => {
  it(
    "preparesBackendAssets",
    async () => {
      // goulart-init "OpenSpec backend prepared" (TP-033): a completed
      // `goulart init --agent opencode` delegates backend preparation to
      // the selected workflow engine: the backend configuration, the
      // Goulart schema, and its templates are present, the required
      // backend directories exist, and the workflow bridge can resolve
      // the prepared backend. A clean re-init reconciles
      // byte-identically without prompts (safe-initialization "Clean
      // re-init").
      const repository = await createGitRepository();
      const firstConfirmation = new ScriptedInitConfirmationPrompter(false);

      const run = await runInit(["init", "--agent", "opencode"], {
        cwd: repository,
        confirmationPrompter: firstConfirmation,
      });

      expect(run.exitCode).toBe(0);
      expect(run.stderr).toBe("");
      // A fresh installation never asks for a re-init confirmation.
      expect(firstConfirmation.requests).toHaveLength(0);

      // The backend configuration exists with the managed schema selection.
      const backendConfigPath = join(repository, BACKEND_CONFIG_MANAGED_PATH);
      expect(parseYaml(await readFile(backendConfigPath, "utf8"))).toEqual({
        schema: "goulart-sdd",
      });

      // The canonical Goulart schema and templates are installed
      // byte-identically from the core-owned asset tree.
      const schemaAssets = canonicalGoulartSchemaAssets();
      const decoder = new TextDecoder();
      expect(schemaAssets.schemaName).toBe("goulart-sdd");
      for (const expectation of schemaAssets.expectations) {
        const expectedContent =
          typeof expectation.expectedContent === "string"
            ? expectation.expectedContent
            : decoder.decode(expectation.expectedContent);
        expect(
          decoder.decode(
            await readFile(join(repository, expectation.relativePath)),
          ),
          `backend asset ${expectation.relativePath} is not canonical`,
        ).toBe(expectedContent);
      }

      // The required backend directories exist.
      for (const directory of REQUIRED_BACKEND_DIRECTORIES) {
        expect(
          (await stat(join(repository, directory))).isDirectory(),
          `required backend directory ${directory} is missing`,
        ).toBe(true);
      }

      // The workflow bridge can resolve the prepared backend: the
      // contract-version-1 `prepare` operation delegates to the
      // configured engine and returns the BackendPreparation payload.
      const bridge = await runInit([
        "workflow",
        "prepare",
        "--dir",
        repository,
      ]);
      expect(bridge.exitCode).toBe(0);
      expect(bridge.stderr).toBe("");
      expect(JSON.parse(bridge.stdout)).toMatchObject({
        contractVersion: 1,
        operation: "prepare",
        ok: true,
        data: {
          rootPath: repository,
          schemaName: "goulart-sdd",
          contextPreserved: true,
        },
      });

      // A clean re-init reconciles byte-identically without prompts.
      const stateBefore = await snapshotRepositoryTree(repository);
      const reinitConfirmation = new ScriptedInitConfirmationPrompter(false);
      const reinit = await runInit(["init", "--agent", "opencode"], {
        cwd: repository,
        confirmationPrompter: reinitConfirmation,
      });
      expect(reinit.exitCode).toBe(0);
      expect(reinit.stderr).toBe("");
      expect(reinitConfirmation.requests).toHaveLength(0);
      expect(await snapshotRepositoryTree(repository)).toEqual(stateBefore);
    },
    30_000,
  );

  it(
    "preservesUserBackendConfiguration",
    async () => {
      // goulart-init "Backend preparation preserves user context" (TP-034):
      // when backend-owned configuration already contains user-authored
      // context, rules, operations, or other unmanaged configuration, the
      // composed init preserves those values while reconciling the required
      // schema and assets. Related conflict policy: a user-modified managed
      // backend value is preserved and reported as one actionable error
      // instead of being overwritten silently (safe-initialization "User
      // backend context preserved" and "Modified backend assets
      // preserved").
      const repository = await createGitRepository();
      await mkdir(join(repository, "openspec"), { recursive: true });
      await writeFile(
        join(repository, BACKEND_CONFIG_MANAGED_PATH),
        [
          "schema: goulart-sdd",
          'context: "User-authored project context for init tests."',
          "rules:",
          "  specs:",
          "    - Use SHALL or MUST for normative requirements.",
          "operations:",
          "  apply:",
          "    guidance:",
          "      - Follow the task checklist in order.",
          "store: docs-store",
          "",
        ].join("\n"),
        "utf8",
      );

      const run = await runInit(["init", "--agent", "opencode"], {
        cwd: repository,
      });

      expect(run.exitCode).toBe(0);
      expect(run.stderr).toBe("");

      const reconciled = parseYaml(
        await readFile(join(repository, BACKEND_CONFIG_MANAGED_PATH), "utf8"),
      ) as Record<string, unknown>;
      // The managed schema selection is enforced.
      expect(reconciled["schema"]).toBe("goulart-sdd");
      // User-authored configuration is preserved semantically.
      expect(reconciled["context"]).toBe(
        "User-authored project context for init tests.",
      );
      expect(reconciled["rules"]).toEqual({
        specs: ["Use SHALL or MUST for normative requirements."],
      });
      expect(reconciled["operations"]).toEqual({
        apply: { guidance: ["Follow the task checklist in order."] },
      });
      expect(reconciled["store"]).toBe("docs-store");
      // The required schema and template assets are installed alongside.
      for (const relativePath of canonicalGoulartSchemaAssets().relativePaths) {
        await expect(readFile(join(repository, relativePath))).resolves
          .toBeDefined();
      }

      // Related: a user-modified managed backend value is a conflict —
      // the composed init preserves the file and fails with one actionable
      // error instead of overwriting it silently.
      const conflictRepository = await createGitRepository();
      await mkdir(join(conflictRepository, "openspec"), { recursive: true });
      const modifiedBackendConfig = "schema: spec-driven\n";
      await writeFile(
        join(conflictRepository, BACKEND_CONFIG_MANAGED_PATH),
        modifiedBackendConfig,
        "utf8",
      );

      const conflictRun = await runInit(["init", "--agent", "opencode"], {
        cwd: conflictRepository,
      });

      expect(conflictRun.exitCode).toBe(1);
      expect(conflictRun.stderr).toMatch(/^error:/);
      expect(conflictRun.stderr).toContain("preserved");
      expect(conflictRun.stderr).toContain(BACKEND_CONFIG_MANAGED_PATH);
      expect(conflictRun.stderr).not.toMatch(/\n\s+at\s+/);
      // The user-modified backend configuration is preserved
      // byte-identically.
      expect(
        await readFile(join(conflictRepository, BACKEND_CONFIG_MANAGED_PATH), "utf8"),
      ).toBe(modifiedBackendConfig);
      // No backend schema assets were written for the conflicting root.
      await expect(
        stat(join(conflictRepository, "openspec", "schemas")),
      ).rejects.toThrow();
    },
    30_000,
  );

  it(
    "runtimeHasNoUpstreamDependency",
    async () => {
      // goulart-init "No upstream adapter dependency" (TP-035): an
      // initialized OpenCode target contains only the Goulart runtime —
      // the five canonical commands and the five canonical skills — with
      // no upstream `openspec-*` skill or `opsx-*` command installed or
      // referenced. The archive stage routes through the version-pinned
      // Goulart workflow bridge instead of the upstream archive skill.
      const repository = await createGitRepository();

      const run = await runInit(["init", "--agent", "opencode"], {
        cwd: repository,
      });

      expect(run.exitCode).toBe(0);
      expect(run.stderr).toBe("");

      const commandsDirectory = join(repository, ".opencode", "commands");
      const skillsDirectory = join(repository, ".opencode", "skills");

      // Only Goulart assets are installed: no upstream skill directory
      // and no upstream command file exists anywhere in the runtime.
      expect((await readdir(commandsDirectory)).sort()).toEqual([
        "goulart-apply.md",
        "goulart-archive.md",
        "goulart-plan.md",
        "goulart-review.md",
        "goulart-verify.md",
      ]);
      expect((await readdir(skillsDirectory)).sort()).toEqual([
        "goulart-apply",
        "goulart-archive",
        "goulart-plan",
        "goulart-review",
        "goulart-verify",
      ]);

      // No installed instruction references an upstream asset path or
      // invokes the backend directly.
      for (const directory of [commandsDirectory, skillsDirectory]) {
        for (const relativePath of await listTreeFiles(directory)) {
          const content = await readFile(join(directory, relativePath), "utf8");
          expect(content).not.toContain(".opencode/skills/openspec-");
          expect(content).not.toContain(".opencode/commands/opsx-");
          expect(content).not.toMatch(BACKEND_CLI_INVOCATION_PATTERN);
        }
      }

      // The archive route is the engine-backed bridge, not the upstream
      // archive skill.
      const archiveSkill = await readFile(
        join(skillsDirectory, "goulart-archive", "SKILL.md"),
        "utf8",
      );
      expect(archiveSkill).toContain("npx --yes goulart-sdd@");
      expect(archiveSkill).toContain("workflow archive");
      expect(archiveSkill).not.toContain(
        ".opencode/skills/openspec-archive-change",
      );
    },
    30_000,
  );
});