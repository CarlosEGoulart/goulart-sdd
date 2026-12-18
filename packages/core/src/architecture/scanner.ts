import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import {
  ARCHITECTURE_BOOTSTRAP_SOURCE_ROOT,
  BOUNDARY_RULES,
  ENGINE_PACKAGE_SOURCE_ROOT,
  PRODUCTION_SOURCE_ROOTS,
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
 * Scan one file's text against the centralized boundary rules. Exempt
 * sources return no violations; otherwise each rule may report at most one
 * violation per line, in deterministic line order.
 */
export function scanFile(
  input: ScanFileInput,
): readonly ArchitectureViolation[] {
  if (isExemptFromBackendRules(input.path)) {
    return [];
  }
  const violations: ArchitectureViolation[] = [];
  const lines = input.text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined) {
      continue;
    }
    for (const rule of BOUNDARY_RULES) {
      if (rule.exemptFiles?.includes(input.path)) {
        continue;
      }
      const match = rule.pattern.exec(line);
      if (match !== null) {
        violations.push({
          file: input.path,
          line: index + 1,
          rule: rule.id,
          detail: match[0] ?? "",
        });
      }
    }
  }
  return violations;
}

/** Scan an explicit set of files against the boundary rules. */
export function scanArchitectureBoundary(
  files: readonly ScanFileInput[],
): ArchitectureScanResult {
  const scannedFiles: string[] = [];
  const violations: ArchitectureViolation[] = [];
  for (const file of files) {
    scannedFiles.push(file.path);
    violations.push(...scanFile(file));
  }
  return { violations, scannedFiles };
}

function compareEntries(leftName: string, rightName: string): number {
  if (leftName < rightName) {
    return -1;
  }
  return leftName > rightName ? 1 : 0;
}

function collectTypeScriptFiles(
  absoluteDirectory: string,
  relativeDirectory: string,
  collected: string[],
): void {
  const entries = readdirSync(absoluteDirectory, { withFileTypes: true }).sort(
    (left, right) => compareEntries(left.name, right.name),
  );
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (ignoredDirectories.has(entry.name)) {
        continue;
      }
      collectTypeScriptFiles(
        join(absoluteDirectory, entry.name),
        join(relativeDirectory, entry.name),
        collected,
      );
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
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
    collectTypeScriptFiles(absoluteRoot, sourceRoot, collected);
  }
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
