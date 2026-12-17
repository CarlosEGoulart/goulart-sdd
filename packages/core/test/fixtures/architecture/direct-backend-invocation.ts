/**
 * Intentional source-architecture boundary violation fixture (TP-154).
 *
 * This module invokes the workflow backend executable and imports the
 * backend package outside `packages/openspec-engine`. The architecture
 * boundary test scans this file to prove the scanner reports the violating
 * file and line. It is never imported or executed by production code.
 */
import { spawn } from "node:child_process";
import * as backendPackage from "@fission-ai/openspec";

export const importedBackendPackage = backendPackage;

export function runBackendCommand(args: readonly string[]): void {
  spawn("openspec", [...args], { stdio: "inherit" });
}
