// Deterministic README product-landing-page contract checker (task 9.3).
//
// Test-plan entries covered:
//   TP-092 checksRequiredReadmeSections        (specs/product-documentation/spec.md
                                                // "README sections present")
//   TP-097 generatedLayoutIsDocumented         ("Generated layout documented")
//   TP-098 backendRelationshipIsDocumented     ("Backend relationship documented")
//   TP-099 bridgeRoleIsDocumented              ("Bridge role clear")
//   TP-100 nodePrerequisiteIsDocumented        ("Prerequisite documented")
//   TP-101 uninstallDeferralIsDocumented       ("Removal guidance present")
//   TP-020 workflowDoesNotRequireRawOpsxCommands
//         (specs/cli-contract/spec.md "Human workflow does not require raw
//         backend commands" / "Documentation workflow commands")
//
// Run: node scripts/check-readme-headings.mjs [path-to-readme]
// Default target: README.md at the repository root.
//
// Pure static inspection of the README Markdown: no network access, no
// subprocesses, no writes; every output line is prefixed
// `check-readme-headings:`. Exit code 0 only when every check passes; any
// failure prints `check-readme-headings: FAIL ...` and exits 1.
//
// The check functions are exported (`parseReadmeHeadings`, `runReadmeChecks`)
// so task 9.7's documentation tests can reuse the exact same deterministic
// rules in-process instead of duplicating them or spawning a subprocess.
//
// Checks, grouped by test-plan entry:
//
// TP-092 checksRequiredReadmeSections:
//   - the required sections exist and appear in the documented practical
//     order: overview, quick start, installation, workflow, command
//     reference, core principles, supported coding agents, generated project
//     layout, architecture, relationship with OpenSpec, roadmap,
//     documentation;
//   - the documentation section links to docs/methodology.md and
//     docs/getting-started.md.
//
// TP-097 generatedLayoutIsDocumented:
//   - the generated project layout section identifies the installed file
//     groups (`.goulart/`, `.opencode/`, `openspec/`) with ownership and
//     purpose wording.
//
// TP-098 backendRelationshipIsDocumented:
//   - the relationship section explains that OpenSpec is the v0.2 backend,
//     that a future engine can replace it, and that normal use does not
//     require raw backend commands.
//
// TP-099 bridgeRoleIsDocumented:
//   - `goulart workflow` is documented as a machine-oriented
//     adapter/integration contract and not the recommended human entry
//     point; the installed `goulart-*` commands are presented as the normal
//     workflow in the command reference.
//
// TP-100 nodePrerequisiteIsDocumented:
//   - the Node.js `>=20.19.0` baseline and the pinned OpenSpec backend
//     dependency (`@fission-ai/openspec`, `1.13.0`) are stated before the
//     first install command.
//
// TP-101 uninstallDeferralIsDocumented:
//   - an uninstall/removal section states the v0.2 deferral, lists the
//     owned paths, and warns against deleting user-modified artifacts
//     without review.
//
// TP-020 workflowDoesNotRequireRawOpsxCommands:
//   - the normal-workflow sections (quick start, installation, workflow,
//     command reference) contain no raw `opsx-*` commands;
//   - a raw `opsx-*` mention anywhere else is permitted only inside the
//     relationship-with-OpenSpec section and only with an explicit
//     negation (not required/recommended/part of the normal workflow);
//   - the documented workflow presents `goulart init` and the installed
//     `goulart-*` commands.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptsDirectory = fileURLToPath(new URL(".", import.meta.url));
const repositoryRoot = resolve(scriptsDirectory, "..");
const DEFAULT_README = resolve(repositoryRoot, "README.md");

const LOG_PREFIX = "check-readme-headings";

const log = (message) => {
  console.log(`${LOG_PREFIX}: ${message}`);
};

/**
 * Normalizes a heading text for exact matching: lowercase, trimmed,
 * internal whitespace collapsed, trailing sentence punctuation removed.
 */
function normalizeHeading(text) {
  return text
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!?]+$/, "")
    .trim();
}

/**
 * Parses Markdown headings outside fenced code blocks. Fence state is
 * tracked so `#`-prefixed lines inside code samples are never headings.
 * Returns one entry per heading: { level, text, normalized, line } where
 * `line` is the 0-based source line index.
 */
export function parseReadmeHeadings(text) {
  const lines = text.split("\n");
  const headings = [];
  let inFence = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }
    const match = /^(#{1,6})[ \t]+(.+?)[ \t]*$/.exec(line);
    if (match !== null) {
      const raw = match[2];
      headings.push({
        level: match[1].length,
        text: raw,
        normalized: normalizeHeading(raw),
        line: index,
      });
    }
  }
  return headings;
}

/**
 * Builds sections from parsed headings: each section spans its heading line
 * (exclusive) up to the next heading of the same or higher level (or EOF).
 */
function buildSections(headings, lines) {
  return headings.map((heading, position) => {
    const next = headings[position + 1];
    const end =
      next !== undefined && next.level <= heading.level
        ? next.line
        : lines.length;
    return {
      heading,
      startLine: heading.line,
      body: lines.slice(heading.line + 1, end).join("\n"),
    };
  });
}

function findSection(sections, matcher) {
  return sections.find((section) => matcher.test(section.heading.normalized)) ?? null;
}

// ---------------------------------------------------------------------------
// Required-section contract (TP-092). `match` is tested against the
// normalized heading text; `ids` keep the practical order contract.
// ---------------------------------------------------------------------------

const REQUIRED_SECTIONS = [
  { id: "overview", tp: "TP-092", match: /^(?:overview|why goulart sdd)$/ },
  { id: "quick-start", tp: "TP-092", match: /^quick start$/ },
  { id: "installation", tp: "TP-092", match: /^installation$/ },
  { id: "workflow", tp: "TP-092", match: /^workflow$/ },
  { id: "command-reference", tp: "TP-092", match: /^command reference$/ },
  { id: "core-principles", tp: "TP-092", match: /^core principles$/ },
  {
    id: "supported-coding-agents",
    tp: "TP-092",
    match: /^supported coding agents$/,
  },
  {
    id: "generated-project-layout",
    tp: "TP-092",
    match: /^generated project layout$/,
  },
  { id: "architecture", tp: "TP-092", match: /^architecture$/ },
  {
    id: "relationship-with-openspec",
    tp: "TP-092",
    match: /^relationship with openspec$/,
  },
  { id: "roadmap", tp: "TP-092", match: /^roadmap$/ },
  { id: "documentation", tp: "TP-092", match: /^(?:documentation|docs)$/ },
];

/** Uninstall/removal section (TP-101); placement is not order-constrained. */
const UNINSTALL_SECTION_MATCH =
  /^(?:uninstall(?: and removal)?|removal(?: and uninstall)?)$/;

/** Sections that document the normal human workflow (TP-020). */
const NORMAL_WORKFLOW_SECTION_IDS = [
  "quick-start",
  "installation",
  "workflow",
  "command-reference",
];

// ---------------------------------------------------------------------------
// Content checks. Each returns null when satisfied, else a reason string.
// ---------------------------------------------------------------------------

function checkRequiredSections(sections) {
  const missing = [];
  const positions = [];
  for (const required of REQUIRED_SECTIONS) {
    const section = findSection(sections, required.match);
    if (section === null) {
      missing.push(required.id);
      positions.push(null);
    } else {
      positions.push(section.startLine);
    }
  }
  if (missing.length > 0) {
    return `missing required section(s): ${missing.join(", ")}`;
  }
  for (let index = 1; index < positions.length; index += 1) {
    if (positions[index] <= positions[index - 1]) {
      return `section order violated: "${REQUIRED_SECTIONS[index].id}" must appear after "${REQUIRED_SECTIONS[index - 1].id}"`;
    }
  }
  return null;
}

function checkDocumentationLinks(sections) {
  const documentation = findSection(sections, /^(?:documentation|docs)$/);
  if (documentation === null) {
    return "documentation section is missing";
  }
  for (const target of ["docs/methodology.md", "docs/getting-started.md"]) {
    if (!documentation.body.includes(target)) {
      return `documentation section does not link to ${target}`;
    }
  }
  return null;
}

function checkGeneratedLayout(section) {
  if (section === null) {
    return "generated project layout section is missing";
  }
  const body = section.body;
  for (const token of [".goulart/", ".opencode/", "openspec/"]) {
    if (!body.includes(token)) {
      return `generated project layout section does not identify the "${token}" file group`;
    }
  }
  if (!/(?:owner|owned|ownership|managed|reconcil|responsible)/i.test(body)) {
    return "generated project layout section does not state file-group ownership";
  }
  if (
    !/(?:purpose|stores|holds|contains|used by|provides|state|commands|skills|schema|templates)/i.test(
      body,
    )
  ) {
    return "generated project layout section does not state file-group purpose";
  }
  return null;
}

function checkBackendRelationship(section) {
  if (section === null) {
    return "relationship-with-OpenSpec section is missing";
  }
  const body = section.body;
  if (!/openspec/i.test(body)) {
    return "relationship section does not name OpenSpec";
  }
  if (!/v0\.2/.test(body)) {
    return "relationship section does not identify OpenSpec as the v0.2 backend";
  }
  if (!/backend/i.test(body)) {
    return "relationship section does not describe OpenSpec as the backend";
  }
  if (!/engine/i.test(body) || !/(?:replac|swap|different|future|substitut)/i.test(body)) {
    return "relationship section does not explain that a future engine can replace OpenSpec";
  }
  if (!/raw/i.test(body)) {
    return "relationship section does not address raw backend commands";
  }
  if (!/(?:not|never|without|no)\b[^.]{0,140}\b(?:require|need|recommend)\b/i.test(body)) {
    return "relationship section does not state that normal use does not require raw backend commands";
  }
  return null;
}

function checkBridgeRole(sections) {
  const commandReference = findSection(sections, /^command reference$/);
  if (commandReference === null) {
    return "command reference section is missing";
  }
  const body = commandReference.body;
  if (!/goulart workflow/.test(body)) {
    return "command reference does not document `goulart workflow`";
  }
  if (!/(?:machine-oriented|machine oriented|integration|adapter|contract|bridge)/i.test(body)) {
    return "command reference does not document `goulart workflow` as a machine-oriented adapter/integration contract";
  }
  if (
    !/(?:not|never)\b[^.]{0,80}\brecommended\b/i.test(body) &&
    !/\brecommended\b[^.]{0,60}\bhuman\b/i.test(body)
  ) {
    return "command reference does not state `goulart workflow` is not the recommended human entry point";
  }
  for (const token of ["/goulart-plan", "/goulart-archive"]) {
    if (!body.includes(token)) {
      return `command reference does not present the installed \`${token}\` command as part of the normal workflow`;
    }
  }
  if (!/(?:normal|human)[^.]{0,100}\bworkflow\b/i.test(body)) {
    return "command reference does not present the `goulart-*` commands as the normal workflow";
  }
  return null;
}

function checkNodePrerequisite(text) {
  const baseline = text.search(/>=\s*20\.19\.0/);
  if (baseline === -1) {
    return "README does not state the Node.js >= 20.19.0 baseline";
  }
  const installMatch =
    /npx\s[^\n]*goulart-sdd|npm\s+install\s[^\n]*goulart-sdd/.exec(text);
  if (installMatch === null) {
    return "README does not document an install command for the published package";
  }
  if (baseline > installMatch.index) {
    return "the Node.js >= 20.19.0 prerequisite must be stated before the first install command";
  }
  if (!/@fission-ai\/openspec/.test(text)) {
    return "README does not state that the package installs the pinned OpenSpec backend dependency (@fission-ai/openspec)";
  }
  if (!/1\.13\.0/.test(text)) {
    return "README does not state the pinned OpenSpec backend version (1.13.0)";
  }
  return null;
}

function checkUninstallDeferral(sections) {
  const section = findSection(sections, UNINSTALL_SECTION_MATCH);
  if (section === null) {
    return "uninstall/removal section is missing";
  }
  const body = section.body;
  if (!/v0\.2/.test(body)) {
    return "uninstall section does not scope the deferral to v0.2";
  }
  if (
    !/(?:no|not|without)\b[^.]{0,80}\bautomated\b[^.]{0,40}\b(?:uninstall|removal)/i.test(
      body,
    )
  ) {
    return "uninstall section does not state that v0.2 has no automated uninstall command";
  }
  for (const token of [".goulart/", ".opencode/", "openspec/"]) {
    if (!body.includes(token)) {
      return `uninstall section does not list the owned path "${token}"`;
    }
  }
  if (!/manual/i.test(body)) {
    return "uninstall section does not describe manual removal";
  }
  if (
    !/(?:do not|avoid|never)\b[^.]{0,100}\bdelet\w*/i.test(body) &&
    !/modif\w*[^.]{0,80}(?:review|data loss)/i.test(body) &&
    !/without\b[^.]{0,40}\breview/i.test(body)
  ) {
    return "uninstall section does not warn against deleting user-modified artifacts without review";
  }
  return null;
}

function checkWorkflowWithoutRawOpsx(sections) {
  const byId = new Map(
    REQUIRED_SECTIONS.map((required) => [
      required.id,
      findSection(sections, required.match),
    ]),
  );

  // The normal-workflow sections must present the Goulart entry points.
  const quickStart = byId.get("quick-start");
  if (quickStart === null) {
    return "quick start section is missing";
  }
  if (!/goulart\s+init|goulart-sdd\S*\s+init/.test(quickStart.body)) {
    return "quick start does not present `goulart init` as the initialization workflow";
  }
  const commandReference = byId.get("command-reference");
  if (commandReference !== null && !commandReference.body.includes("/goulart-plan")) {
    return "command reference does not present the installed `goulart-*` commands";
  }

  // Raw `opsx-*` commands must not appear in the normal-workflow sections.
  for (const id of NORMAL_WORKFLOW_SECTION_IDS) {
    const section = byId.get(id);
    if (section !== null && /opsx-/.test(section.body)) {
      return `raw \`opsx-*\` command appears in the normal-workflow section "${id}"`;
    }
  }

  // Elsewhere, `opsx-*` is permitted only in the relationship section and
  // only with an explicit negation of requiring/recommending it.
  const relationship = findSection(sections, /^relationship with openspec$/);
  for (const section of sections) {
    if (!/opsx-/.test(section.body)) {
      continue;
    }
    if (relationship !== null && section === relationship) {
      if (
        !/(?:not|never|no|without)\b[^.]{0,140}\b(?:require|recommend|part|normal)\b/i.test(
          section.body,
        )
      ) {
        return "relationship section mentions raw `opsx-*` commands without an explicit negation";
      }
      continue;
    }
    return `raw \`opsx-*\` command appears outside the relationship section (heading "${section.heading.text}") without normal-workflow status`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Orchestration.
// ---------------------------------------------------------------------------

const CHECKS = [
  {
    tp: "TP-092",
    name: "checksRequiredReadmeSections",
    run: (context) =>
      checkRequiredSections(context.sections) ??
      checkDocumentationLinks(context.sections),
  },
  {
    tp: "TP-097",
    name: "generatedLayoutIsDocumented",
    run: (context) =>
      checkGeneratedLayout(findSection(context.sections, /^generated project layout$/)),
  },
  {
    tp: "TP-098",
    name: "backendRelationshipIsDocumented",
    run: (context) =>
      checkBackendRelationship(findSection(context.sections, /^relationship with openspec$/)),
  },
  {
    tp: "TP-099",
    name: "bridgeRoleIsDocumented",
    run: (context) => checkBridgeRole(context.sections),
  },
  {
    tp: "TP-100",
    name: "nodePrerequisiteIsDocumented",
    run: (context) => checkNodePrerequisite(context.text),
  },
  {
    tp: "TP-101",
    name: "uninstallDeferralIsDocumented",
    run: (context) => checkUninstallDeferral(context.sections),
  },
  {
    tp: "TP-020",
    name: "workflowDoesNotRequireRawOpsxCommands",
    run: (context) => checkWorkflowWithoutRawOpsx(context.sections),
  },
];

/**
 * Runs every README contract check against the given README text.
 * Returns `{ results, failed }` where each result is
 * `{ tp, name, ok, reason }`. Deterministic and side-effect free.
 */
export function runReadmeChecks(text) {
  const lines = text.split("\n");
  const context = {
    text,
    lines,
    headings: parseReadmeHeadings(text),
    sections: [],
  };
  context.sections = buildSections(context.headings, lines);
  const results = CHECKS.map((check) => {
    let reason;
    try {
      reason = check.run(context);
    } catch (error) {
      reason = `checker error: ${error instanceof Error ? error.message : String(error)}`;
    }
    return { tp: check.tp, name: check.name, ok: reason === null, reason };
  });
  return { results, failed: results.filter((result) => !result.ok) };
}

function main() {
  const target = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_README;
  log(`inspecting README contract at ${target}`);

  let text;
  try {
    text = readFileSync(target, "utf8");
  } catch {
    log(`FAIL: README not readable at ${target}`);
    process.exitCode = 1;
    return;
  }

  const { results, failed } = runReadmeChecks(text);
  for (const result of results) {
    if (result.ok) {
      log(`${result.tp}: PASS ${result.name}`);
    } else {
      log(`FAIL ${result.tp} ${result.name}: ${result.reason}`);
    }
  }

  if (failed.length === 0) {
    log(`PASS: all ${results.length} checks satisfied`);
    process.exitCode = 0;
  } else {
    log(
      `FAIL: ${failed.length} of ${results.length} checks failed — see the FAIL lines above`,
    );
    process.exitCode = 1;
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  main();
}