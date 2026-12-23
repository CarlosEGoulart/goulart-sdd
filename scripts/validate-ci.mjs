// Deterministic CI contract validator (task 9.1; TP-056/TP-057 —
// specs/installation-tests/spec.md "CI runs the complete validation suite":
// scenarios "CI validation workflow" and "CI scope is validation-only").
//
// Run: node scripts/validate-ci.mjs
//
// The script is pure static inspection of the repository's GitHub Actions
// configuration — no network access, no subprocesses, deterministic output
// (every line is prefixed `validate-ci:`). Exit code 0 only when every check
// passes; any failure prints `validate-ci: FAIL: ...` and exits 1.
//
// Checks grouped by their test-plan entries:
//
// ciRunsCompleteValidationSuite (TP-056):
//   - at least one workflow under .github/workflows/ parses as YAML and
//     triggers on pull_request;
//   - it sets up Node.js >= 20.19.0 with lockfile-based caching;
//   - it installs dependencies with `npm ci` (package-lock.json present and
//     installed before every suite step);
//   - it runs the complete validation suite:
//       * unit + architecture + E2E tests through the repository Vitest
//         suite (`npm test`): the root Vitest include pattern provably
//         covers the architecture test, the E2E test, and at least one
//         unit test file;
//       * package smoke through `npm run test:pack` (the root script
//         resolves to scripts/release-smoke.mjs);
//       * OpenSpec validation through the lockfile-pinned backend binary
//         `node_modules/@fission-ai/openspec/bin/openspec.js validate --all`;
//   - no suite step can swallow failures (no continue-on-error, no `|| true`
//     short-circuits), so failures produce a non-zero check result;
//   - every job declares a bounded timeout-minutes.
//
// ciDoesNotConfigureMergeEnforcement (TP-057):
//   - no file under .github/ configures branch protection, required checks,
//     automatic merge, or any other merge enforcement (YAML files are
//     scanned as parsed structure — comments excluded — and all other files
//     as comment-stripped text);
//   - no workflow grants write/administration permissions, and the
//     validation workflow declares least-privilege `permissions:
//     contents: read`.
//
// Boundary: this is static inspection of repository configuration.
// Branch protection configured only on the GitHub side (UI/API) is outside
// the repository's inspection scope; the workflow-side prohibition above is
// the enforced, deterministic guarantee.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";

const scriptsDirectory = fileURLToPath(new URL(".", import.meta.url));
const repositoryRoot = resolve(scriptsDirectory, "..");

const SUITE_GROUP = "ciRunsCompleteValidationSuite";
const SCOPE_GROUP = "ciDoesNotConfigureMergeEnforcement";

const LOCKFILE = "package-lock.json";
const PINNED_BACKEND_BIN = "node_modules/@fission-ai/openspec/bin/openspec.js";
const RELEASE_SMOKE_SCRIPT = "scripts/release-smoke.mjs";
const ARCHITECTURE_TEST = "packages/core/test/architecture.test.ts";
const E2E_TEST = "packages/cli/test/e2e.test.ts";

/** Node.js baseline from specs/installation-tests/spec.md (">= 20.19"). */
const NODE_BASELINE = { major: 20, minor: 19 };

/**
 * Forbidden merge-enforcement tokens (lowercased). They cover the GitHub
 * merge/auto-merge CLIs and the repository/branch-protection configuration
 * fields, so a workflow (or any .github file) that configures enforcement is
 * detected even when the surrounding prose is benign.
 */
const FORBIDDEN_TOKENS = [
  "gh pr merge",
  "allow_auto_merge",
  "required_status_checks",
  "required_pull_request_reviews",
  "enforce_admins",
  "branch_protection",
  "branch-protection",
  "branchprotection",
  "protection:",
];

const GH_API_PATTERN = /\bgh\s+api\b/i;
const PROTECTION_FIELD_PATTERN =
  /protection|required_status_checks|required_pull_request_reviews|allow_auto_merge|enforce_admins/i;

const log = (message) => {
  console.log(`validate-ci: ${message}`);
};

const results = [];

function record(group, name, reason) {
  results.push({ group, name, ok: reason === null, reason });
  if (reason === null) {
    log(`${group}: PASS ${name}`);
  } else {
    log(`${group}: FAIL ${name}: ${reason}`);
  }
}

function relative(path) {
  return path.slice(repositoryRoot.length + 1).split("\\").join("/");
}

function readTextFile(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function readJsonFile(path) {
  const text = readTextFile(path);
  if (text === null) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Recursively list files under `dir` as repository-relative POSIX paths. */
function listFilesRecursive(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        out.push(relative(full));
      }
    }
  }
  return out.sort();
}

/**
 * Minimal path glob matcher for Vitest include patterns: `*` matches within
 * one path segment, `**` matches across segments, other characters are
 * literal. Deterministic and dependency-free.
 */
function matchGlobPath(pattern, filePath) {
  const patternSegments = pattern.split("/");
  const pathSegments = filePath.split("/");

  function match(patternIndex, pathIndex) {
    if (patternIndex === patternSegments.length) {
      return pathIndex === pathSegments.length;
    }
    const segment = patternSegments[patternIndex];
    if (segment === "**") {
      for (let skip = pathIndex; skip <= pathSegments.length; skip += 1) {
        if (match(patternIndex + 1, skip)) {
          return true;
        }
      }
      return false;
    }
    if (pathIndex >= pathSegments.length) {
      return false;
    }
    const actual = pathSegments[pathIndex];
    if (segment === "*") {
      return match(patternIndex + 1, pathIndex + 1);
    }
    if (segment.includes("*")) {
      const escaped = segment
        .split("*")
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("[^/]*");
      if (!new RegExp(`^${escaped}$`).test(actual)) {
        return false;
      }
      return match(patternIndex + 1, pathIndex + 1);
    }
    return segment === actual ? match(patternIndex + 1, pathIndex + 1) : false;
  }

  return match(0, 0);
}

// All test files under packages/<pkg>/test (POSIX paths, sorted).
function collectTestFiles() {
  const packagesDir = join(repositoryRoot, "packages");
  const files = [];
  let packageDirs;
  try {
    packageDirs = readdirSync(packagesDir, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of packageDirs) {
    if (!entry.isDirectory()) {
      continue;
    }
    const testDir = join(packagesDir, entry.name, "test");
    for (const file of listFilesRecursive(testDir)) {
      if (file.endsWith(".test.ts")) {
        files.push(file);
      }
    }
  }
  return files.sort();
}

/**
 * A `node-version` value satisfies the >= 20.19.0 baseline when it is an
 * explicit version >= 20.19.0, or a major-only/`x` range whose latest
 * resolution is >= 20.19.0 (`20.x` resolves to the latest 20.x, which is
 * >= 20.19.0; majors >= 21 obviously qualify).
 */
function nodeVersionMeetsBaseline(value) {
  const raw = String(value ?? "").trim();

  let match = /^(\d+)\.x$/i.exec(raw);
  if (match !== null) {
    return Number(match[1]) >= NODE_BASELINE.major;
  }

  match = /^(\d+)$/.exec(raw);
  if (match !== null) {
    return Number(match[1]) >= NODE_BASELINE.major;
  }

  match = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(raw);
  if (match !== null) {
    const major = Number(match[1]);
    const minor = Number(match[2]);
    if (major > NODE_BASELINE.major) {
      return true;
    }
    if (major < NODE_BASELINE.major) {
      return false;
    }
    return minor >= NODE_BASELINE.minor;
  }

  return false;
}

function stepRunText(step) {
  return typeof step?.run === "string" ? step.run.trim() : "";
}

function flattenSteps(doc) {
  const steps = [];
  for (const [jobId, job] of Object.entries(doc?.jobs ?? {})) {
    for (const step of job?.steps ?? []) {
      steps.push({ jobId, step });
    }
  }
  return steps;
}

function isVitestRun(run) {
  return /^(?:npm\s+(?:run\s+)?test|npx\s+vitest\s+run|vitest\s+run)$/.test(run);
}

function isTestPackRun(run) {
  return /^(?:npm\s+(?:run\s+)?test:pack|node\s+scripts\/release-smoke\.mjs)$/.test(run);
}

function isOpenSpecValidateRun(run) {
  return (
    run.includes("@fission-ai/openspec/bin/openspec.js") &&
    /\bvalidate\b/.test(run) &&
    /--all\b/.test(run)
  );
}

function findStepIndex(steps, predicate) {
  return steps.findIndex(({ step }) => predicate(stepRunText(step)));
}

// ---------------------------------------------------------------------------
// TP-056 suite checks. Each returns null when satisfied, else a reason.
// ---------------------------------------------------------------------------

function checkPullRequestTrigger(doc) {
  const triggers = doc?.on ?? doc?.[true];
  if (triggers === null || triggers === undefined || typeof triggers !== "object") {
    return "workflow declares no `on` triggers";
  }
  if (triggers.pull_request === undefined) {
    return "workflow does not trigger on pull_request";
  }
  return null;
}

function findSetupNodeStep(steps) {
  return steps.find(
    ({ step }) =>
      typeof step?.uses === "string" &&
      step.uses.startsWith("actions/setup-node@"),
  );
}

function checkNodeBaseline(doc) {
  const setupNode = findSetupNodeStep(flattenSteps(doc));
  if (setupNode === undefined) {
    return "no actions/setup-node step found";
  }
  const withBlock = setupNode.step.with ?? {};
  const version = withBlock["node-version"] ?? withBlock.nodeVersion;
  if (!nodeVersionMeetsBaseline(version)) {
    return `node-version ${JSON.stringify(version ?? null)} does not satisfy >= 20.19.0`;
  }
  return null;
}

function checkDependencyCache(doc) {
  const setupNode = findSetupNodeStep(flattenSteps(doc));
  if (setupNode === undefined) {
    return "no actions/setup-node step found";
  }
  const withBlock = setupNode.step.with ?? {};
  const cache = String(withBlock.cache ?? "");
  const cachePath = String(
    withBlock["cache-dependency-path"] ?? withBlock.cacheDependencyPath ?? "",
  );
  if (cache !== "npm") {
    return `setup-node cache is ${JSON.stringify(cache)} (expected "npm")`;
  }
  if (cachePath !== LOCKFILE) {
    return `cache-dependency-path is ${JSON.stringify(cachePath)} (expected "${LOCKFILE}")`;
  }
  if (!existsSync(join(repositoryRoot, LOCKFILE))) {
    return `${LOCKFILE} is missing from the repository root`;
  }
  return null;
}

function checkLockfileInstall(doc) {
  const steps = flattenSteps(doc);
  const npmCiIndex = findStepIndex(steps, (run) => /^npm\s+ci$/.test(run));
  if (npmCiIndex === -1) {
    return "no `npm ci` step found";
  }
  if (!existsSync(join(repositoryRoot, LOCKFILE))) {
    return `${LOCKFILE} is missing from the repository root`;
  }
  const suiteIndices = steps
    .map((_, index) => index)
    .filter((index) => {
      const run = stepRunText(steps[index].step);
      return (
        isVitestRun(run) || isTestPackRun(run) || isOpenSpecValidateRun(run)
      );
    });
  if (suiteIndices.length > 0) {
    const firstSuiteIndex = Math.min(...suiteIndices);
    if (npmCiIndex > firstSuiteIndex) {
      return `npm ci (step ${npmCiIndex}) must run before the suite steps (first at ${firstSuiteIndex})`;
    }
  }
  return null;
}

function verifyVitestChain() {
  const packageJson = readJsonFile(join(repositoryRoot, "package.json"));
  if (packageJson === null) {
    return "package.json is missing or unparseable";
  }
  const testScript = packageJson.scripts?.test;
  if (typeof testScript !== "string" || testScript === "") {
    return "root package.json declares no `test` script";
  }
  if (!testScript.includes("vitest")) {
    return `root \`test\` script does not run Vitest: ${testScript}`;
  }

  const vitestConfigText = readTextFile(join(repositoryRoot, "vitest.config.ts"));
  if (vitestConfigText === null) {
    return "vitest.config.ts is missing";
  }
  const includeMatch = /include:\s*\[([^\]]*)\]/s.exec(vitestConfigText);
  if (includeMatch === null) {
    return "vitest.config.ts declares no include patterns";
  }
  const patterns = [...includeMatch[1].matchAll(/["']([^"']+)["']/g)].map(
    (match) => match[1],
  );
  if (patterns.length === 0) {
    return "vitest include array is empty";
  }
  const covers = (path) => patterns.some((pattern) => matchGlobPath(pattern, path));

  for (const [label, path] of [
    ["architecture test", ARCHITECTURE_TEST],
    ["E2E test", E2E_TEST],
  ]) {
    if (!existsSync(join(repositoryRoot, path))) {
      return `${label} ${path} is missing`;
    }
    if (!covers(path)) {
      return `vitest include ${JSON.stringify(patterns)} does not cover ${label} ${path}`;
    }
  }

  const testFiles = collectTestFiles();
  const unitFiles = testFiles.filter(
    (file) => file !== ARCHITECTURE_TEST && file !== E2E_TEST,
  );
  if (unitFiles.length === 0) {
    return "no unit test files found under packages/*/test";
  }
  if (!unitFiles.some(covers)) {
    return `vitest include ${JSON.stringify(patterns)} does not cover any unit test file`;
  }
  return null;
}

function checkVitestSuite(doc) {
  const steps = flattenSteps(doc);
  if (findStepIndex(steps, isVitestRun) === -1) {
    return "no step runs the Vitest suite (`npm test`)";
  }
  return verifyVitestChain();
}

function verifyTestPackChain() {
  const packageJson = readJsonFile(join(repositoryRoot, "package.json"));
  if (packageJson === null) {
    return "package.json is missing or unparseable";
  }
  const script = packageJson.scripts?.["test:pack"];
  if (typeof script !== "string" || script === "") {
    return "root package.json declares no `test:pack` script";
  }
  if (!script.includes(RELEASE_SMOKE_SCRIPT)) {
    return `test:pack script does not run ${RELEASE_SMOKE_SCRIPT}: ${script}`;
  }
  if (!existsSync(join(repositoryRoot, RELEASE_SMOKE_SCRIPT))) {
    return `${RELEASE_SMOKE_SCRIPT} is missing`;
  }
  return null;
}

function checkPackageSmoke(doc) {
  const steps = flattenSteps(doc);
  if (findStepIndex(steps, isTestPackRun) === -1) {
    return "no step runs the package smoke (`npm run test:pack`)";
  }
  return verifyTestPackChain();
}

function checkOpenSpecValidation(doc) {
  const steps = flattenSteps(doc);
  if (findStepIndex(steps, isOpenSpecValidateRun) === -1) {
    return "no step runs OpenSpec validation through the pinned backend binary";
  }
  if (!existsSync(join(repositoryRoot, PINNED_BACKEND_BIN))) {
    return `pinned backend binary not found at ${PINNED_BACKEND_BIN} (run npm ci / npm install)`;
  }
  return null;
}

function checkJobTimeouts(doc) {
  const missing = [];
  for (const [jobId, job] of Object.entries(doc?.jobs ?? {})) {
    const timeout = job?.["timeout-minutes"] ?? job?.timeoutMinutes;
    if (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout <= 0) {
      missing.push(jobId);
    }
  }
  if (missing.length > 0) {
    return `jobs without a positive timeout-minutes: ${missing.join(", ")}`;
  }
  return null;
}

function checkFailureVisibility(doc) {
  for (const { jobId, step } of flattenSteps(doc)) {
    const continueOnError = step?.["continue-on-error"] ?? step?.continueOnError;
    if (continueOnError === true || continueOnError === "true") {
      return `step "${step.name ?? step.uses ?? stepRunText(step)}" in job "${jobId}" sets continue-on-error`;
    }
    const run = stepRunText(step);
    if (/(?:\|\||;)\s*true\b/.test(run)) {
      return `step "${step.name ?? step.uses ?? run}" in job "${jobId}" short-circuits failures with \`${run}\``;
    }
  }
  return null;
}

const SUITE_CHECKS = [
  { name: "pullRequestTrigger", fn: checkPullRequestTrigger },
  { name: "nodeBaseline", fn: checkNodeBaseline },
  { name: "dependencyCache", fn: checkDependencyCache },
  { name: "lockfileInstall", fn: checkLockfileInstall },
  { name: "vitestSuite", fn: checkVitestSuite },
  { name: "packageSmoke", fn: checkPackageSmoke },
  { name: "openspecValidation", fn: checkOpenSpecValidation },
  { name: "jobTimeouts", fn: checkJobTimeouts },
  { name: "failureVisibility", fn: checkFailureVisibility },
];

// ---------------------------------------------------------------------------
// Workflow discovery and validation-workflow selection.
// ---------------------------------------------------------------------------

function loadWorkflows() {
  const workflowsDir = join(repositoryRoot, ".github", "workflows");
  if (!existsSync(workflowsDir)) {
    return { error: ".github/workflows/ directory is missing", files: [] };
  }
  const names = readdirSync(workflowsDir)
    .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
    .sort();
  if (names.length === 0) {
    return {
      error: "no .yml/.yaml workflow files under .github/workflows/",
      files: [],
    };
  }
  const files = names.map((name) => {
    const path = `.github/workflows/${name}`;
    const text = readTextFile(join(workflowsDir, name));
    if (text === null) {
      return { path, error: "file is not readable" };
    }
    try {
      return { path, doc: parseYaml(text) };
    } catch (error) {
      return { path, error: error instanceof Error ? error.message : String(error) };
    }
  });
  return { error: null, files };
}

// ---------------------------------------------------------------------------
// TP-057 validation-only scope checks.
// ---------------------------------------------------------------------------

function stripCommentLines(text) {
  return text
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");
}

function findForbiddenInText(text) {
  const lowered = text.toLowerCase();
  for (const token of FORBIDDEN_TOKENS) {
    if (lowered.includes(token)) {
      return `forbidden merge-enforcement token "${token}"`;
    }
  }
  if (GH_API_PATTERN.test(text) && PROTECTION_FIELD_PATTERN.test(text)) {
    return "GitHub API call combined with a branch-protection/required-check field";
  }
  return null;
}

function checkNoMergeEnforcementConfiguration() {
  const githubDir = join(repositoryRoot, ".github");
  if (!existsSync(githubDir)) {
    return "no .github/ directory: no CI workflow configuration to inspect";
  }
  const files = listFilesRecursive(githubDir);
  if (files.length === 0) {
    return "no files under .github/: no CI workflow configuration to inspect";
  }
  for (const file of files) {
    const text = readTextFile(join(repositoryRoot, file));
    if (text === null) {
      continue;
    }
    let scanTarget;
    if (file.endsWith(".yml") || file.endsWith(".yaml")) {
      try {
        // Scan the parsed structure so prose in YAML comments cannot both
        // hide enforcement and trigger false positives.
        scanTarget = JSON.stringify(parseYaml(text));
      } catch {
        scanTarget = stripCommentLines(text);
      }
    } else {
      scanTarget = stripCommentLines(text);
    }
    const violation = findForbiddenInText(scanTarget);
    if (violation !== null) {
      return `${file}: ${violation}`;
    }
  }
  return null;
}

function collectPermissionMaps(doc) {
  const maps = [];
  if (doc?.permissions !== undefined) {
    maps.push({ scope: "workflow", value: doc.permissions });
  }
  for (const [jobId, job] of Object.entries(doc?.jobs ?? {})) {
    if (job?.permissions !== undefined) {
      maps.push({ scope: `job "${jobId}"`, value: job.permissions });
    }
  }
  return maps;
}

function permissionEntries(value) {
  if (value === null || value === undefined) {
    return [];
  }
  if (typeof value === "string") {
    return [["(all)", value]];
  }
  if (Array.isArray(value)) {
    return value.map((entry) => ["(all)", entry]);
  }
  if (typeof value === "object") {
    return Object.entries(value);
  }
  return [["(all)", String(value)]];
}

function checkNoWritePermissionsGranted(files) {
  for (const { path, doc } of files) {
    if (doc === undefined) {
      continue;
    }
    for (const { scope, value } of collectPermissionMaps(doc)) {
      for (const [permission, entry] of permissionEntries(value)) {
        if (entry === "write" || entry === "admin") {
          return `${path}: ${scope} permissions grant "${entry}" on ${permission}`;
        }
      }
    }
  }
  return null;
}

function checkValidationWorkflowLeastPrivilege(doc) {
  const permissions = doc?.permissions;
  if (permissions === null || permissions === undefined || typeof permissions !== "object") {
    return "validation workflow declares no top-level `permissions` block";
  }
  const entries = Object.entries(permissions);
  if (entries.length === 0) {
    return "validation workflow `permissions` block is empty";
  }
  for (const [scope, value] of entries) {
    if (value !== "read") {
      return `validation workflow grants ${scope}: ${JSON.stringify(value)} (only "read" is validation-only)`;
    }
  }
  if (permissions.contents !== "read") {
    return 'validation workflow must declare `permissions: contents: read`';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Main flow.
// ---------------------------------------------------------------------------

function main() {
  log(`inspecting repository CI configuration at ${repositoryRoot}`);

  const { error: discoveryError, files } = loadWorkflows();
  record(SUITE_GROUP, "workflowDiscovery", discoveryError);

  function suiteFailuresFor(doc) {
    return SUITE_CHECKS.map((check) => ({
      name: check.name,
      reason: check.fn(doc),
    })).filter((failure) => failure.reason !== null);
  }

  let selected = null;
  if (discoveryError === null) {
    const parseable = files.filter((file) => file.doc !== undefined);
    for (const file of parseable) {
      if (suiteFailuresFor(file.doc).length === 0) {
        selected = file;
        break;
      }
    }
    if (selected === null) {
      const details = files
        .map((file) => {
          if (file.doc === undefined) {
            return `${file.path}: YAML parse error: ${file.error}`;
          }
          const failures = suiteFailuresFor(file.doc);
          return `${file.path}: missing ${failures.map((failure) => failure.name).join(", ")}`;
        })
        .join("; ");
      record(SUITE_GROUP, "validationWorkflowIdentified", `no workflow satisfies the complete-suite contract — ${details}`);
    } else {
      record(SUITE_GROUP, "validationWorkflowIdentified", null);
    }
  } else {
    record(SUITE_GROUP, "validationWorkflowIdentified", `not evaluated: ${discoveryError}`);
  }

  if (selected !== null) {
    log(`selected validation workflow: ${selected.path}`);
    for (const check of SUITE_CHECKS) {
      record(SUITE_GROUP, check.name, check.fn(selected.doc));
    }
  } else if (discoveryError === null) {
    record(SUITE_GROUP, "suiteChecks", "not evaluated: no validation workflow identified");
  }

  record(SCOPE_GROUP, "noMergeEnforcementConfiguration", checkNoMergeEnforcementConfiguration());
  record(
    SCOPE_GROUP,
    "noWritePermissionsGranted",
    discoveryError === null
      ? checkNoWritePermissionsGranted(files)
      : `not evaluated: ${discoveryError}`,
  );
  record(
    SCOPE_GROUP,
    "validationWorkflowLeastPrivilege",
    selected === null
      ? discoveryError === null
        ? "not evaluated: no validation workflow identified"
        : `not evaluated: ${discoveryError}`
      : checkValidationWorkflowLeastPrivilege(selected.doc),
  );

  const failed = results.filter((result) => !result.ok);
  if (failed.length === 0) {
    log(
      `PASS: all ${results.length} checks satisfied (${SUITE_GROUP} + ${SCOPE_GROUP})`,
    );
    process.exitCode = 0;
  } else {
    log(
      `FAIL: ${failed.length} of ${results.length} checks failed — see the FAIL lines above`,
    );
    process.exitCode = 1;
  }
}

main();