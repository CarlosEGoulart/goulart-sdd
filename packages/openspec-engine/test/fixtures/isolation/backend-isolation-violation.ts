/**
 * Intentional OpenSpec isolation violation fixture (TP-087, TP-088).
 *
 * This module references backend workflow files directly through a backend
 * path token and executes the backend process, outside
 * `packages/openspec-engine`. The engine isolation test scans this file to
 * prove the centralized architecture scanner reports the violating file and
 * line. It is never imported or executed by production code.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

export function readBackendConfigDirectly(rootPath: string): string {
  return readFileSync(`${rootPath}/openspec/config.yaml`, "utf8");
}

export function runBackendDirectly(
  args: readonly string[],
  rootPath: string,
): void {
  spawn("openspec", [...args], { cwd: rootPath });
}
