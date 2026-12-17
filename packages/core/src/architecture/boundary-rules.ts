/**
 * Centralized source-architecture boundary rules for the workflow backend.
 *
 * The Goulart source boundary (TP-154, workflow-engine spec "Core does not
 * call a backend directly") requires that core, CLI, and adapter production
 * sources never invoke the workflow backend executable or import the backend
 * package or its internals. Only `packages/openspec-engine` is sanctioned to
 * contain backend references and process execution.
 *
 * This module necessarily names the forbidden backend tokens, so it is
 * excluded from its own scan via
 * {@link ARCHITECTURE_BOOTSTRAP_SOURCE_ROOT}. The exclusion is an exact
 * source root, not a pattern, and the violation fixture under
 * `packages/core/test/fixtures/architecture/` proves detection stays intact.
 */

/** Backend npm package whose module graph must stay inside the engine package. */
export const BACKEND_MODULE_SPECIFIER = "@fission-ai/openspec";

/** Backend executable that only the engine package may spawn. */
export const BACKEND_EXECUTABLE = "openspec";

/** Source root sanctioned to reference the backend package and process. */
export const ENGINE_PACKAGE_SOURCE_ROOT = "packages/openspec-engine/src";

/** Production source roots scanned for backend boundary violations. */
export const PRODUCTION_SOURCE_ROOTS = [
  "packages/core/src",
  "packages/cli/src",
  "packages/opencode-adapter/src",
  "packages/openspec-engine/src",
] as const;

/**
 * Bootstrap exclusion: this rule module defines the forbidden tokens and must
 * not be flagged by its own rules. Excluding the exact architecture source
 * root cannot hide violations in any other production source.
 */
export const ARCHITECTURE_BOOTSTRAP_SOURCE_ROOT =
  "packages/core/src/architecture";

/** One deterministic line-based boundary rule. */
export interface BoundaryRule {
  /** Stable rule identifier reported in violations. */
  readonly id: string;
  /** Human-readable description of the forbidden behavior. */
  readonly description: string;
  /** Line pattern whose match identifies a violation. */
  readonly pattern: RegExp;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const childProcessEntryPoints = [
  "spawn",
  "spawnSync",
  "exec",
  "execSync",
  "execFile",
  "execFileSync",
] as const;

/**
 * The single source of truth for boundary detection. Patterns are derived
 * from the exported tokens so the rule set stays centralized and
 * self-consistent. Each rule reports at most one violation per line, in
 * deterministic file order.
 */
export const BOUNDARY_RULES: readonly BoundaryRule[] = [
  {
    id: "backend-import",
    description:
      "Any reference to the backend module package (import, require, or module resolution) outside the engine package.",
    pattern: new RegExp(`${escapeRegExp(BACKEND_MODULE_SPECIFIER)}\\b`),
  },
  {
    id: "backend-execution",
    description:
      "Process execution of the backend executable outside the engine package.",
    pattern: new RegExp(
      `\\b(?:${childProcessEntryPoints.join("|")})\\s*\\(\\s*['"\`]${escapeRegExp(
        BACKEND_EXECUTABLE,
      )}\\b`,
    ),
  },
];
