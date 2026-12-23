export {
  ARCHITECTURE_BOOTSTRAP_SOURCE_ROOT,
  BACKEND_CLI_INVOCATION_PATTERN,
  BACKEND_EXECUTABLE,
  BACKEND_MODULE_SPECIFIER,
  BOUNDARY_RULES,
  CANONICAL_ASSET_SOURCE_ROOT,
  ENGINE_PACKAGE_SOURCE_ROOT,
  INSTRUCTION_BOUNDARY_RULES,
  PRODUCTION_SOURCE_ROOTS,
  type BoundaryRule,
} from "./boundary-rules.js";
export {
  collectCanonicalAssetFiles,
  collectProductionSourceFiles,
  scanArchitectureBoundary,
  scanFile,
  scanInstructionPayloads,
  scanInstalledRuntimeInstructions,
  scanProductionSources,
  type ArchitectureScanResult,
  type ArchitectureViolation,
  type ScanFileInput,
} from "./scanner.js";
