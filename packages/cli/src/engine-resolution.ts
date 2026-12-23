import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  GOULART_CONFIG_DIRECTORY,
  GOULART_CONFIG_FILENAME,
  loadGoulartConfig,
  type WorkflowEngine,
} from "@goulart-sdd/core";
import {
  OpenSpecEngine,
  resolveWorkflowEngine,
} from "@goulart-sdd/openspec-engine";

/**
 * Configuration-driven workflow engine selection for the CLI workflow
 * bridge.
 *
 * `.goulart/config.yaml` is the authoritative source of truth for the
 * workflow engine (design.md "Configuration ownership"; project-state spec
 * "Goulart configuration is authoritative" and "Hand-editable"): a hand
 * edit to the `workflowEngine` field must be respected by every workflow
 * operation, not silently overridden by the default engine. This module
 * composes the selection entirely through public contracts — the core
 * authoritative config loader and the engine package's
 * configuration-driven engine-selection seam — so no backend policy leaks
 * into the CLI beyond this composition, and core/adapter code stays
 * backend-neutral.
 *
 * Resolution for one workflow invocation:
 *
 * 1. an explicitly injected engine (the test substitution seam) always
 *    takes precedence;
 * 2. otherwise the authoritative configuration is discovered from the
 *    invocation's starting directory (`--dir` when given, the process
 *    current directory otherwise) by walking ancestors until
 *    `.goulart/config.yaml` is found; the directory containing it is the
 *    config root;
 * 3. a discovered config selects the engine through
 *    {@link resolveWorkflowEngine}: an unsupported engine fails with the
 *    structured, stable `UNSUPPORTED_WORKFLOW_ENGINE` error (and an
 *    invalid config with the structured `GoulartConfigError` codes) before
 *    any backend operation runs — no mutation;
 * 4. when no config exists in the ancestry (an uninitialized repository),
 *    the default engine is composed instead, so the operation keeps
 *    reporting the backend's structured `NO_SCOPE` scope error rather than
 *    a config error.
 *
 * This corrects the gap discovered by the task 9.8 (TP-108) human semantic
 * evaluation: a hand-edited `unsupported-engine` config was previously
 * ignored because the bridge composed the default engine unconditionally.
 */

/**
 * Resolves the workflow engine for one invocation from the invocation's
 * starting directory. The resolver always returns an engine: the injected
 * engine when present, the configured engine when a config exists, or the
 * default engine otherwise.
 */
export type WorkflowEngineResolver = (startDir: string) => WorkflowEngine;

/**
 * Finds the authoritative Goulart configuration root: the nearest ancestor
 * of `startDir` (including `startDir` itself) that contains
 * `.goulart/config.yaml`.
 *
 * The search starts at the resolved `startDir` and walks up ancestors
 * until the config file is found, so an operation invoked from a nested
 * directory is governed by the configuration of the project root that
 * contains it.
 *
 * @returns the directory containing `.goulart/config.yaml`, or `undefined`
 *   when no ancestor carries the authoritative configuration.
 */
export function findGoulartConfigRoot(startDir: string): string | undefined {
  let current = resolve(startDir);
  for (;;) {
    const configPath = join(
      current,
      GOULART_CONFIG_DIRECTORY,
      GOULART_CONFIG_FILENAME,
    );
    if (existsSync(configPath)) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      // The filesystem root carries no `.goulart/config.yaml`: no
      // authoritative configuration exists in this ancestry.
      return undefined;
    }
    current = parent;
  }
}

/**
 * Resolves the workflow engine named by the authoritative configuration
 * discovered from `startDir`.
 *
 * @throws {GoulartConfigError} when a discovered config is unreadable or
 *   invalid (`INVALID_YAML` / `INVALID_CONFIG`), or
 *   {UnsupportedWorkflowEngineError} when the discovered config selects an
 *   engine this package cannot instantiate — the structured, actionable
 *   failure replaces any silent fallback to the default engine.
 * @returns the configured engine, or `undefined` when no authoritative
 *   configuration exists in the ancestry (the caller composes the default
 *   engine so uninitialized repositories keep the `NO_SCOPE` behavior).
 */
export function resolveConfiguredWorkflowEngine(
  startDir: string,
): WorkflowEngine | undefined {
  const configRoot = findGoulartConfigRoot(startDir);
  if (configRoot === undefined) {
    return undefined;
  }
  const config = loadGoulartConfig(configRoot);
  return resolveWorkflowEngine(config);
}

/**
 * Builds the per-invocation engine resolver for the workflow bridge.
 *
 * The injected engine — the test substitution seam — takes precedence over
 * every configuration-driven path. Without an injected engine, the
 * resolver composes the engine from the authoritative configuration
 * discovered from the invocation's starting directory, falling back to the
 * default engine when no configuration exists.
 */
export function createWorkflowEngineResolver(
  injectedEngine?: WorkflowEngine,
): WorkflowEngineResolver {
  return (startDir: string): WorkflowEngine => {
    if (injectedEngine !== undefined) {
      return injectedEngine;
    }
    return resolveConfiguredWorkflowEngine(startDir) ?? new OpenSpecEngine();
  };
}