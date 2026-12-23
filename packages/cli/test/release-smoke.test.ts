import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { repositoryRoot } from "./helpers/pack-harness.js";

// TP-117 (specs/runtime-packaging/spec.md, "Publication validation precedes
// release" / "Release smoke succeeds"): the repository SHALL provide an
// automated release-smoke command (`npm run test:pack`) that packs, installs,
// and exercises the published CLI boundary. Before public publication it
// validates the tarball contents, isolated binary execution, local-registry
// publication, and the cross-process pinned bridge before a public publish is
// attempted (design.md "Package and release contract" and "Persistent bridge
// invocation after `npx init`").
//
// The public-registry validation harness (`scripts/verify-registry-release.mjs`,
// the TP-118/TP-119 harness location) remains dormant until the package exists
// publicly: before publication it reports an explicit skip; when
// post-publication verification is requested without the artifact, it fails
// controlled and never claims success (design.md "Package and release
// contract": publication failure is reported without claiming release
// success). Nothing in this suite publishes to any public registry.

/** Path of the public-registry validation harness (task 8.6). */
const verifyRegistryScript = resolve(
  repositoryRoot,
  "scripts",
  "verify-registry-release.mjs",
);

/** The outcome of one spawned command run: exit status plus captured output. */
interface CommandRunResult {
  readonly status: number;
  readonly output: string;
}

/**
 * Runs one command deterministically and captures its combined stdout/stderr
 * and exit status instead of throwing, so failure modes (missing command,
 * controlled harness failure) are asserted as observable behavior.
 *
 * The runner is spawn-based (non-blocking) rather than `execFileSync`: the
 * release-smoke boundary runs for minutes, and a synchronously blocked test
 * worker would stall the vitest RPC channel. The spawned command itself is
 * unaffected — the orchestrator keeps its own deterministic output.
 */
function runCommand(
  command: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<CommandRunResult> {
  return new Promise((resolveResult) => {
    const child = spawn(command, [...args], {
      cwd: repositoryRoot,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    const timeoutHandle = setTimeout(() => {
      child.kill("SIGKILL");
    }, timeoutMs);
    child.once("error", (error: Error) => {
      clearTimeout(timeoutHandle);
      resolveResult({
        status: 1,
        output: `${stdout}${stderr}${error.message}`,
      });
    });
    child.once("close", (code: number | null, signal: NodeJS.Signals | null) => {
      clearTimeout(timeoutHandle);
      resolveResult({
        status: signal !== null ? 1 : (code ?? 1),
        output: `${stdout}${stderr}`,
      });
    });
  });
}

describe("pre-publication release-smoke command (TP-117)", () => {
  // TP-117 (MECHANICAL, `npm run test:pack`): the complete pre-publication
  // release-smoke pipeline — pack, tarball verification, isolated install,
  // loopback-registry publication of the exact version, and the cross-process
  // pinned-bridge proof — runs as one deterministic command. This is the
  // integration boundary for the whole smoke; like the existing pack/E2E
  // boundaries it triggers the canonical `npm pack` prepack build and an
  // isolated dependency download, so it stays above the unit-test timeout.
  it("releaseSmokeValidatesPackedRuntime", async () => {
    const result = await runCommand("npm", ["run", "test:pack"], 1_200_000);
    expect(
      result.status,
      `the pre-publication release-smoke command must run successfully:\n${result.output}`,
    ).toBe(0);

    // Step 1/5: the tarball contents are validated against the explicit
    // allow-list through the deterministic pack inspection.
    expect(result.output).toContain("step 1/5 pack");
    expect(result.output).toContain("tarball verified");

    // Step 2/5: the packed CLI installs into an isolated prefix and its
    // binary executes from packaged files only.
    expect(result.output).toContain("step 2/5 isolated-install");

    // Step 3/5: the exact version is published to the deterministic
    // loopback-only local registry — never to any public registry.
    expect(result.output).toContain("step 3/5 local-registry");
    expect(result.output).toContain("published");

    // Step 4/5: after the one-shot initializer exits, a separate process
    // resolves the unchanged installed pinned locator from the local registry
    // and returns the successful versioned envelope.
    expect(result.output).toContain("step 4/5 pinned-bridge");
    expect(result.output).toContain(
      "contract-version-1 context envelope verified",
    );

    // Step 5/5: the public-registry validation harness remains dormant while
    // the package does not exist publicly (pre-publication run).
    expect(result.output).toContain("step 5/5 public-registry");
    expect(result.output).toContain("DORMANT");

    // The smoke completes with an explicit success summary and makes no
    // public publication claim: publication is a post-review release
    // operation, never part of this pre-publication command.
    expect(result.output).toContain("PASS");
    expect(result.output).toContain("public publication not attempted");
  }, 1_200_000);
});

describe("public-registry validation harness (dormant until published)", () => {
  // TP-118/TP-119 harness readiness (task 8.6): the public-registry
  // validation harness exists and, before the package is published, reports
  // the explicit dormant skip instead of failing (specs/runtime-packaging/
  // spec.md "Publication validation precedes release"; the post-review
  // release procedure executes the full verification after publication).
  it("publicRegistryHarnessRemainsDormantBeforePublication", async () => {
    expect(
      existsSync(verifyRegistryScript),
      "the public-registry validation harness must exist: scripts/verify-registry-release.mjs",
    ).toBe(true);

    // `goulart-sdd@0.2.0` is not published (pre-publication state): the
    // default dormant probe must skip explicitly and exit successfully.
    const result = await runCommand(
      process.execPath,
      [verifyRegistryScript],
      120_000,
    );
    expect(
      result.status,
      `the dormant harness probe must exit successfully:\n${result.output}`,
    ).toBe(0);
    expect(result.output).toContain("DORMANT");
    expect(result.output).toContain("dormant until publication");
  }, 150_000);

  // When post-publication verification is explicitly requested but the
  // artifact is absent, the harness fails controlled: non-zero exit, a clear
  // diagnostic, and no success claim (design.md "Package and release
  // contract": "Publication failure SHALL be reported without claiming
  // release success").
  it("publicRegistryHarnessFailsControlledWithoutPublishedArtifact", async () => {
    expect(
      existsSync(verifyRegistryScript),
      "the public-registry validation harness must exist: scripts/verify-registry-release.mjs",
    ).toBe(true);

    const result = await runCommand(
      process.execPath,
      [verifyRegistryScript, "--require-published"],
      120_000,
    );
    expect(
      result.status,
      "post-publication verification without the artifact must fail controlled",
    ).not.toBe(0);
    expect(result.output).toContain("FAIL");
    expect(result.output).toContain("missing");
    expect(
      result.output,
      "a controlled failure must never claim verification success",
    ).not.toContain("PASS");
  }, 150_000);
});