import { corePackageBoundary } from "@goulart-sdd/core";

export const openspecEnginePackageBoundary = {
  core: corePackageBoundary,
  package: "@goulart-sdd/openspec-engine",
} as const;

export * from "./backend/dependency.js";
export * from "./backend/runner.js";
export * from "./engine.js";
