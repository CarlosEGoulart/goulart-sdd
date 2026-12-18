import { corePackageBoundary } from "@goulart-sdd/core";

export const openspecEnginePackageBoundary = {
  core: corePackageBoundary,
  package: "@goulart-sdd/openspec-engine",
} as const;

export * from "./backend/commands.js";
export * from "./backend/dependency.js";
export * from "./backend/errors.js";
export * from "./backend/normalizers.js";
export * from "./backend/preflight.js";
export * from "./backend/preparation.js";
export * from "./backend/runner.js";
export * from "./engine.js";
