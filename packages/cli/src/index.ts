import { corePackageBoundary } from "@goulart-sdd/core";
import { opencodeAdapterPackageBoundary } from "@goulart-sdd/opencode-adapter";
import { openspecEnginePackageBoundary } from "@goulart-sdd/openspec-engine";

export const compositionRoot = {
  adapter: opencodeAdapterPackageBoundary,
  core: corePackageBoundary,
  engine: openspecEnginePackageBoundary,
} as const;
