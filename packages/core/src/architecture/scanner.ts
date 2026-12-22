import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import {
  ARCHITECTURE_BOOTSTRAP_SOURCE_ROOT,
  BOUNDARY_RULES,
  CANONICAL_ASSET_SOURCE_ROOT,
  ENGINE_PACKAGE_SOURCE_ROOT,
  INSTRUCTION_BOUNDARY_RULES,
  PRODUCTION_SOURCE_ROOTS,
  type BoundaryRule,
} from "./boundary-rules.js";

/** A detected source-architecture boundary violation. */
export interface ArchitectureViolation {
  /** Repository-relative POSIX path of the violating file. */
  readonly file: string;
  /** 1-based line number of the violation. */
  readonly line: number;
  /** Stable identifier of the violated rule (see `BOUNDARY_RULES`). */
  readonly rule: string;
  /** Matched evidence taken from the violating line. */
  readonly detail: string;
}

/** A file to scan: its repository-relative path and full text. */
export interface ScanFileInput {
  readonly path: string;
  readonly text: string;
}

/** Result of a boundary scan over a set of files. */
export interface ArchitectureScanResult {
  /** Violations in deterministic file/line/rule order. */
  readonly violations: readonly ArchitectureViolation[];
  /** Every file walked by the scan, including exempt files. */
  readonly scannedFiles: readonly string[];
}

const ignoredDirectories = new Set(["node_modules", "dist"]);

function toPosixPath(filePath: string): string {
  return filePath.split(sep).join("/");
}

function isInsideSourceRoot(root: string, filePath: string): boolean {
  return filePath === root || filePath.startsWith(`${root}/`);
}

/**
 * Engine sources are the sanctioned location for backend references, and the
 * architecture bootstrap root defines the forbidden tokens themselves; both
 * are exempt from backend-boundary rules by exact source root.
 */
function isExemptFromBackendRules(filePath: string): boolean {
  return (
    isInsideSourceRoot(ENGINE_PACKAGE_SOURCE_ROOT, filePath) ||
    isInsideSourceRoot(ARCHITECTURE_BOOTSTRAP_SOURCE_ROOT, filePath)
  );
}

/**
 * Scan one file's text against a rule set. Each rule may report at most one
 * violation per line, in deterministic line order.
 */
function scanLines(
  filePath: string,
  text: string,
  rules: readonly BoundaryRule[],
): ArchitectureViolation[] {
  const violations: ArchitectureViolation[] = [];
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined) {
      continue;
    }
    for (const rule of rules) {
      if (rule.exemptFiles?.includes(filePath)) {
        continue;
      }
      const match = rule.pattern.exec(line);
      if (match !== null) {
        violations.push({
          file: filePath,
          line: index + 1,
          rule: rule.id,
          detail: match[0] ?? "",
        });
      }
    }
  }
  return violations;
}

/**
 * Scan one file's text against the centralized production-source boundary
 * rules. Exempt sources return no violations.
 */
export function scanFile(
  input: ScanFileInput,
): readonly ArchitectureViolation[] {
  if (isExemptFromBackendRules(input.path)) {
    return [];
  }
  return scanLines(input.path, input.text, BOUNDARY_RULES);
}

/**
 * Scan one file's text against the installed-runtime instruction boundary
 * rules. Instruction payloads have no source-root exemption: the direct
 * backend CLI invocation rule applies to every instruction file, including
 * fixtures.
 */
function scanInstructionFile(
  input: ScanFileInput,
): readonly ArchitectureViolation[] {
  return scanLines(input.path, input.text, INSTRUCTION_BOUNDARY_RULES);
}

function scanFileSet(
  files: readonly ScanFileInput[],
  scanOne: (file: ScanFileInput) => readonly ArchitectureViolation[],
): ArchitectureScanResult {
  const scannedFiles: string[] = [];
  const violations: ArchitectureViolation[] = [];
  for (const file of files) {
    scannedFiles.push(file.path);
    violations.push(...scanOne(file));
  }
  return { violations, scannedFiles };
}

/** Scan an explicit set of files against the production-source rules. */
export function scanArchitectureBoundary(
  files: readonly ScanFileInput[],
): ArchitectureScanResult {
  return scanFileSet(files, scanFile);
}

/**
 * Scan an explicit set of files against the installed-runtime instruction
 * rules (direct backend CLI invocations in command, skill, schema, or
 * template payloads).
 */
export function scanInstructionPayloads(
  files: readonly ScanFileInput[],
): ArchitectureScanResult {
  return scanFileSet(files, scanInstructionFile);
}

function compareEntries(leftName: string, rightName: string): number {
  if (leftName < rightName) {
    return -1;
  }
  return leftName > rightName ? 1 : 0;
}

function collectFilesUnder(
  absoluteDirectory: string,
  relativeDirectory: string,
  collected: string[],
  isCollectableFile: (fileName: string) => boolean,
): void {
  const entries = readdirSync(absoluteDirectory, { withFileTypes: true }).sort(
    (left, right) => compareEntries(left.name, right.name),
  );
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (ignoredDirectories.has(entry.name)) {
        continue;
      }
      collectFilesUnder(
        join(absoluteDirectory, entry.name),
        join(relativeDirectory, entry.name),
        collected,
        isCollectableFile,
      );
    } else if (entry.isFile() && isCollectableFile(entry.name)) {
      collected.push(toPosixPath(join(relativeDirectory, entry.name)));
    }
  }
}

/**
 * Collect every production source TypeScript file under the sanctioned
 * package source roots, as sorted repository-relative POSIX paths.
 */
export function collectProductionSourceFiles(
  repositoryRoot: string,
): readonly string[] {
  const collected: string[] = [];
  for (const sourceRoot of PRODUCTION_SOURCE_ROOTS) {
    const absoluteRoot = join(repositoryRoot, sourceRoot);
    if (!existsSync(absoluteRoot)) {
      continue;
    }
    collectFilesUnder(absoluteRoot, sourceRoot, collected, (name) =>
      name.endsWith(".ts"),
    );
  }
  return collected.sort(compareEntries);
}

/**
 * Collect every file in the canonical core asset tree — the installed
 * Goulart runtime instruction payloads — as sorted repository-relative
 * POSIX paths.
 */
export function collectCanonicalAssetFiles(
  repositoryRoot: string,
): readonly string[] {
  const absoluteRoot = join(repositoryRoot, CANONICAL_ASSET_SOURCE_ROOT);
  if (!existsSync(absoluteRoot)) {
    return [];
  }
  const collected: string[] = [];
  collectFilesUnder(absoluteRoot, CANONICAL_ASSET_SOURCE_ROOT, collected, () => true);
  return collected.sort(compareEntries);
}

/**
 * Scan the production source tree (core, CLI, adapter, and engine sources)
 * for backend boundary violations. Only the engine source root and the
 * architecture bootstrap root are exempt.
 */
export function scanProductionSources(
  repositoryRoot: string,
): ArchitectureScanResult {
  const files: ScanFileInput[] = collectProductionSourceFiles(
    repositoryRoot,
  ).map((relativePath) => ({
    path: relativePath,
    text: readFileSync(join(repositoryRoot, relativePath), "utf8"),
  }));
  return scanArchitectureBoundary(files);
}

/**
 * Scan the installed Goulart runtime instructions — the canonical command,
 * skill, schema, and template payloads installed into the agent runtime —
 * for direct backend CLI invocations.
 */
export function scanInstalledRuntimeInstructions(
  repositoryRoot: string,
): ArchitectureScanResult {
  const files: ScanFileInput[] = collectCanonicalAssetFiles(repositoryRoot).map(
    (relativePath) => ({
      path: relativePath,
      text: readFileSync(join(repositoryRoot, relativePath), "utf8"),
    }),
  );
  return scanInstructionPayloads(files);
}
