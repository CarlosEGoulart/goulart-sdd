import { corePackageBoundary } from "@goulart-sdd/core";

export const opencodeAdapterPackageBoundary = {
  core: corePackageBoundary,
  package: "@goulart-sdd/opencode-adapter",
} as const;

export * from "./manifest.js";
export * from "./install.js";
export * from "./version.js";
