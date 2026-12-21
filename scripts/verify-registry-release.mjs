// Public-registry validation harness (task 8.6; TP-118/TP-119 harness
// location — specs/runtime-packaging/spec.md "The package is published and
// registry-verified" and specs/installation-tests/spec.md "Registry
// publication is verified after release").
//
// The harness validates the PUBLIC npm artifact of the frozen package
// identity. It remains dormant until the package exists publicly:
//
// - default mode (dormant probe): checks whether the exact published version
//   exists in the public registry with a fresh isolated cache. Before
//   publication it reports the explicit DORMANT skip and exits 0 (the
//   pre-publication release-smoke invokes it in this mode); once the package
//   is public it reports PUBLIC and points at `--require-published`.
//
// - `--require-published` mode (post-publication verification, executed by
//   the release procedure after code review — design.md "Package and release
//   contract" canonical order step 4): verifies the registry metadata
//   (TP-118: version, binary, engine range) and performs an isolated
//   public-registry installation whose `goulart` binary executes from
//   registry-resolved files (TP-119). When the artifact is absent it fails
//   controlled: non-zero exit, a clear diagnostic, and no success claim
//   ("Publication failure SHALL be reported without claiming release
//   success").
//
// The cross-process pinned-bridge public proof (TP-116) is the E2E suite's
// responsibility (`packages/cli/test/e2e.test.ts`), executed by the release
// procedure after code review; this harness covers the registry-artifact
// validations TP-118/TP-119. This harness NEVER publishes anything.
//
// Usage:
//   node scripts/verify-registry-release.mjs                     # dormant probe
//   node scripts/verify-registry-release.mjs --require-published # full verification
//
// Exit code 0 on success/dormant skip, 1 on any controlled failure.

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import {
  PACK_BIN_COMMAND,
  PACK_BIN_ENTRY,
  PACK_NODE_ENGINE,
  PACK_PACKAGE_NAME,
  PACK_PACKAGE_VERSION,
} from "./pack-asset-manifest.mjs";
import {
  isolatedPublicRegistryNpmEnv,
  probePublicRegistryPackageVersion,
  queryPublicRegistryPackageMetadata,
  repositoryFreePath,
} from "./registry-helpers.mjs";

/** Timeout for the isolated public-registry installation. */
const ISOLATED_INSTALL_TIMEOUT_MS = 300_000;

/** Timeout for an executed installed-binary invocation. */
const BINARY_EXECUTION_TIMEOUT_MS = 60_000;

const log = (message) => {
  console.log(`verify-registry-release: ${message}`);
};

const fail = (message) => {
  console.error(`verify-registry-release: FAIL: ${message}`);
  process.exitCode = 1;
};

/**
 * Verifies the public registry metadata document against the frozen package
 * identity (TP-118: `npm view goulart-sdd@0.2.0` reports the expected
 * version, binary, and engine range). Throws a deterministic diagnostic on
 * any mismatch.
 */
function verifyPublishedMetadata(document, packageSpec) {
  const violations = [];
  if (document?.name !== PACK_PACKAGE_NAME) {
    violations.push(`name "${String(document?.name)}" != "${PACK_PACKAGE_NAME}"`);
  }
  if (document?.version !== PACK_PACKAGE_VERSION) {
    violations.push(
      `version "${String(document?.version)}" != "${PACK_PACKAGE_VERSION}"`,
    );
  }
  const bin = document?.bin ?? {};
  if (bin[PACK_BIN_COMMAND] !== PACK_BIN_ENTRY) {
    violations.push(
      `bin.${PACK_BIN_COMMAND} "${String(bin[PACK_BIN_COMMAND])}" != "${PACK_BIN_ENTRY}"`,
    );
  }
  const engines = document?.engines ?? {};
  if (engines.node !== PACK_NODE_ENGINE) {
    violations.push(
      `engines.node "${String(engines.node)}" != "${PACK_NODE_ENGINE}"`,
    );
  }
  if (violations.length > 0) {
    throw new Error(
      `published metadata mismatch for ${packageSpec}: ${violations.join("; ")}`,
    );
  }
}

/**
 * Installs the published package from the public registry into an isolated
 * prefix with a fresh isolated cache and executes its `goulart` binary from
 * registry-resolved files (TP-119). Throws a deterministic diagnostic on any
 * failure.
 */
function verifyIsolatedRegistryInstall(workRoot, packageSpec) {
  const prefix = join(workRoot, "prefix");
  execFileSync(
    "npm",
    [
      "install",
      "-g",
      "--prefix",
      prefix,
      packageSpec,
      "--no-audit",
      "--no-fund",
      "--ignore-scripts",
    ],
    {
      cwd: workRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: isolatedPublicRegistryNpmEnv(workRoot, "verify-install-cache"),
      timeout: ISOLATED_INSTALL_TIMEOUT_MS,
    },
  );

  // Isolated execution: the prefix bin dir plus a repository-free PATH, so
  // the binary can only come from the registry-resolved installation.
  const env = {
    PATH: `${join(prefix, "bin")}${delimiter}${repositoryFreePath()}`,
    HOME: join(workRoot, "isolated-home"),
  };
  const version = execFileSync(
    PACK_BIN_COMMAND,
    ["--version"],
    {
      cwd: workRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env,
      timeout: BINARY_EXECUTION_TIMEOUT_MS,
    },
  ).trim();
  if (version !== PACK_PACKAGE_VERSION) {
    throw new Error(
      `registry-installed ${PACK_BIN_COMMAND} --version reports ` +
        `"${version}", expected "${PACK_PACKAGE_VERSION}"`,
    );
  }
  execFileSync(
    PACK_BIN_COMMAND,
    ["init", "--help"],
    {
      cwd: workRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env,
      timeout: BINARY_EXECUTION_TIMEOUT_MS,
    },
  );
}

function main() {
  const args = process.argv.slice(2);
  const requirePublished = args.includes("--require-published");
  const unknownArgs = args.filter((arg) => arg !== "--require-published");
  if (unknownArgs.length > 0) {
    fail(`unknown argument(s): ${unknownArgs.join(", ")}`);
    return;
  }

  const workRoot = mkdtempSync(join(tmpdir(), "goulart-registry-release-"));
  try {
    const packageSpec = `${PACK_PACKAGE_NAME}@${PACK_PACKAGE_VERSION}`;
    const probe = probePublicRegistryPackageVersion(workRoot, packageSpec);

    if (!probe.found) {
      if (requirePublished) {
        // Controlled failure: the release procedure requested post-
        // publication verification, but the artifact does not exist. Report
        // the failure without claiming any success.
        fail(
          `published artifact missing: ${packageSpec} is not available in the public registry`,
        );
        return;
      }
      // Dormant pre-publication state: an explicit skip, never a failure.
      log(
        `DORMANT: ${packageSpec} is not available in the public registry; ` +
          "public-registry validation remains dormant until publication",
      );
      return;
    }

    if (!requirePublished) {
      log(
        `PUBLIC: ${packageSpec} is available in the public registry; ` +
          "run with --require-published for full post-publication verification",
      );
      return;
    }

    // Full post-publication verification (TP-118 + TP-119).
    const metadata = queryPublicRegistryPackageMetadata(workRoot, packageSpec);
    if (!metadata.found || metadata.document === null) {
      fail(
        `published artifact missing: ${packageSpec} is not available in the public registry`,
      );
      return;
    }
    verifyPublishedMetadata(metadata.document, packageSpec);
    log(
      `metadata verified: ${packageSpec} ` +
        `(bin ${PACK_BIN_COMMAND} -> ${PACK_BIN_ENTRY}, engines ${PACK_NODE_ENGINE})`,
    );

    verifyIsolatedRegistryInstall(workRoot, packageSpec);
    log(
      `isolated install verified: ${PACK_BIN_COMMAND} --version ` +
        `${PACK_PACKAGE_VERSION} from registry-resolved files`,
    );

    log("PASS: published package verified (metadata + isolated install)");
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  } finally {
    rmSync(workRoot, { recursive: true, force: true });
  }
}

main();