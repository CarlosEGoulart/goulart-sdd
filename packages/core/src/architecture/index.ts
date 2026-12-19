export {
  ARCHITECTURE_BOOTSTRAP_SOURCE_ROOT,
  BACKEND_EXECUTABLE,
  BACKEND_MODULE_SPECIFIER,
  BOUNDARY_RULES,
  ENGINE_PACKAGE_SOURCE_ROOT,
  PRODUCTION_SOURCE_ROOTS,
  type BoundaryRule,
} from "./boundary-rules.js";
export {
  collectProductionSourceFiles,
  scanArchitectureBoundary,
  scanFile,
  scanProductionSources,
  type ArchitectureScanResult,
  type ArchitectureViolation,
  type ScanFileInput,
} from "./scanner.js";
