import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Pinned backend dependency resolution.
 *
 * The published CLI declares `@fission-ai/openspec` at exact version
 * `1.13.0` as a runtime dependency (design.md "OpenSpec backend dependency
 * and version"). The engine resolves that installed package from the runtime
 * module graph, verifies the exact version, and locates the binary declared
 * by the package manifest. There is no fallback to a global executable or a
 * `node_modules/.bin` PATH entry.
 *
 * Factual constraint of OpenSpec 1.13.0: the package exports map does not
 * expose `./package.json`, so the manifest is located by resolving the
 * exported entrypoint and walking up to the package root whose manifest
 * declares the backend package name.
 */

/** The backend npm package pinned by the published CLI runtime dependency. */
export const BACKEND_PACKAGE_NAME = "@fission-ai/openspec";

/** The exact backend version Goulart requires; no range tolerance. */
export const BACKEND_REQUIRED_VERSION = "1.13.0";

/** The declared bin key of the backend package entrypoint. */
export const BACKEND_BINARY_NAME = "openspec";

/** Stable codes for structured backend dependency resolution failures. */
export type BackendDependencyErrorCode =
  | "BACKEND_DEPENDENCY_NOT_FOUND"
  | "BACKEND_VERSION_MISMATCH"
  | "BACKEND_BINARY_NOT_DECLARED"
  | "BACKEND_MANIFEST_INVALID";

/** The subset of the backend package manifest consumed by the resolver. */
export interface BackendPackageManifest {
  readonly name?: string;
  readonly version?: string;
  readonly bin?: string | Record<string, string>;
}

/** Actionable structured details for a backend dependency failure. */
export interface BackendDependencyErrorDetails {
  readonly packageName: string;
  readonly requiredVersion: string;
  /** Machine-readable failure branch identifier. */
  readonly reason: string;
  readonly actualVersion?: string | null;
  readonly resolveFrom?: string;
  readonly packageRoot?: string;
  readonly manifestPath?: string;
  readonly cause?: unknown;
}

/** Structured, actionable backend dependency resolution error. */
export class BackendDependencyError extends Error {
  /** Stable machine-readable error code. */
  readonly code: BackendDependencyErrorCode;

  /** Actionable context identifying the dependency, version, and branch. */
  readonly details: BackendDependencyErrorDetails;

  constructor(
    code: BackendDependencyErrorCode,
    message: string,
    details: BackendDependencyErrorDetails,
  ) {
    super(message);
    this.name = "BackendDependencyError";
    this.code = code;
    this.details = details;
  }
}

/** The resolved, version-verified backend dependency locations. */
export interface ResolvedBackendDependency {
  readonly packageName: string;
  readonly requiredVersion: string;
  readonly version: string;
  /** Absolute path of the installed backend package root. */
  readonly packageRoot: string;
  /** Absolute path of the installed backend package manifest. */
  readonly manifestPath: string;
  /** Absolute path of the resolved exported module entrypoint. */
  readonly entrypoint: string;
  /** Absolute path of the binary declared by the package manifest. */
  readonly binaryPath: string;
}

/**
 * Injectable ports isolating the resolver from the real module graph and
 * filesystem so tests can simulate missing or mismatched installs without
 * touching the ambient environment.
 */
export interface BackendDependencyPorts {
  /** Resolve a module specifier through the Node module graph. */
  resolveModule(specifier: string): string;
  /** Read and parse a JSON file at an absolute path. */
  readJsonFile(path: string): unknown;
  /** Report whether an absolute filesystem path exists. */
  pathExists(path: string): boolean;
}

/** Options for {@link resolveBackendDependency}. */
export interface ResolveBackendDependencyOptions {
  /**
   * File path or file URL used as the module-resolution anchor. Defaults to
   * this module's own URL, which is the runtime module graph of the bundled
   * CLI in production.
   */
  readonly resolveFrom?: string;
  /** Injected ports; unspecified ports fall back to real implementations. */
  readonly ports?: Partial<BackendDependencyPorts>;
}

function toAnchorPath(resolveFrom: string): string {
  return resolveFrom.startsWith("file:")
    ? fileURLToPath(resolveFrom)
    : resolveFrom;
}

function createDefaultPorts(resolveFrom: string): BackendDependencyPorts {
  return {
    resolveModule(specifier: string): string {
      const require = createRequire(toAnchorPath(resolveFrom));
      return require.resolve(specifier);
    },
    readJsonFile(path: string): unknown {
      return JSON.parse(readFileSync(path, "utf8")) as unknown;
    },
    pathExists(path: string): boolean {
      return existsSync(path);
    },
  };
}

function readManifest(
  ports: BackendDependencyPorts,
  manifestPath: string,
): BackendPackageManifest {
  try {
    const parsed: unknown = ports.readJsonFile(manifestPath);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("package manifest is not a JSON object");
    }
    return parsed as BackendPackageManifest;
  } catch (cause) {
    throw new BackendDependencyError(
      "BACKEND_MANIFEST_INVALID",
      `The package manifest for "${BACKEND_PACKAGE_NAME}" could not be read or parsed at ${manifestPath}. Reinstall the pinned backend dependency to restore a valid package.`,
      {
        packageName: BACKEND_PACKAGE_NAME,
        requiredVersion: BACKEND_REQUIRED_VERSION,
        reason: "manifest-unreadable",
        manifestPath,
        cause,
      },
    );
  }
}

/**
 * Walk up from a resolved module entrypoint to the ancestor directory whose
 * `package.json` declares the backend package name. The walk tolerates
 * intermediate `package.json` files (for example a `dist/package.json` type
 * marker) by only accepting a manifest whose name matches.
 */
function findPackageRoot(
  ports: BackendDependencyPorts,
  entrypoint: string,
): { packageRoot: string; manifest: BackendPackageManifest } | null {
  let directory = dirname(entrypoint);
  for (;;) {
    const manifestPath = join(directory, "package.json");
    if (ports.pathExists(manifestPath)) {
      const manifest = readManifest(ports, manifestPath);
      if (manifest.name === BACKEND_PACKAGE_NAME) {
        return { packageRoot: directory, manifest };
      }
    }
    const parent = dirname(directory);
    if (parent === directory) {
      return null;
    }
    directory = parent;
  }
}

/**
 * Resolve the installed backend dependency from the runtime module graph,
 * verify the exact pinned version, and locate the declared binary.
 *
 * @throws {BackendDependencyError} with a stable code and actionable details
 *   when the dependency is missing, the version diverges from the pin, the
 *   declared binary is unavailable, or the manifest is unreadable.
 */
export function resolveBackendDependency(
  options: ResolveBackendDependencyOptions = {},
): ResolvedBackendDependency {
  const resolveFrom = options.resolveFrom ?? import.meta.url;
  const ports: BackendDependencyPorts = {
    ...createDefaultPorts(resolveFrom),
    ...options.ports,
  };

  let entrypoint: string;
  try {
    entrypoint = ports.resolveModule(BACKEND_PACKAGE_NAME);
  } catch (cause) {
    throw new BackendDependencyError(
      "BACKEND_DEPENDENCY_NOT_FOUND",
      `The pinned backend dependency "${BACKEND_PACKAGE_NAME}" version "${BACKEND_REQUIRED_VERSION}" could not be resolved from the runtime module graph. Reinstall the goulart-sdd package (for example, \`npm install\` in the project root) so npm restores the pinned backend dependency; the engine never falls back to a global openspec executable.`,
      {
        packageName: BACKEND_PACKAGE_NAME,
        requiredVersion: BACKEND_REQUIRED_VERSION,
        reason: "module-not-resolvable",
        resolveFrom: toAnchorPath(resolveFrom),
        cause,
      },
    );
  }

  const located = findPackageRoot(ports, entrypoint);
  if (located === null) {
    throw new BackendDependencyError(
      "BACKEND_DEPENDENCY_NOT_FOUND",
      `The "${BACKEND_PACKAGE_NAME}" package root could not be identified from the resolved module graph entrypoint ${entrypoint}. Reinstall the pinned backend dependency version "${BACKEND_REQUIRED_VERSION}" so npm restores a valid package layout.`,
      {
        packageName: BACKEND_PACKAGE_NAME,
        requiredVersion: BACKEND_REQUIRED_VERSION,
        reason: "package-root-not-identified",
        resolveFrom: toAnchorPath(resolveFrom),
      },
    );
  }

  const { packageRoot, manifest } = located;
  const manifestPath = join(packageRoot, "package.json");
  const version = manifest.version;
  if (version !== BACKEND_REQUIRED_VERSION) {
    throw new BackendDependencyError(
      "BACKEND_VERSION_MISMATCH",
      `The installed backend dependency "${BACKEND_PACKAGE_NAME}" resolved to version "${version ?? "unknown"}", but Goulart requires exactly "${BACKEND_REQUIRED_VERSION}". The backend will not be executed; reinstall the pinned dependency so npm restores version "${BACKEND_REQUIRED_VERSION}".`,
      {
        packageName: BACKEND_PACKAGE_NAME,
        requiredVersion: BACKEND_REQUIRED_VERSION,
        reason: "version-mismatch",
        actualVersion: version ?? null,
        packageRoot,
        manifestPath,
      },
    );
  }

  const declaredBin =
    typeof manifest.bin === "string"
      ? manifest.bin
      : manifest.bin?.[BACKEND_BINARY_NAME];
  if (declaredBin === undefined || declaredBin === "") {
    throw new BackendDependencyError(
      "BACKEND_BINARY_NOT_DECLARED",
      `The installed backend dependency "${BACKEND_PACKAGE_NAME}" version "${version}" does not declare the expected "${BACKEND_BINARY_NAME}" binary entry. Reinstall the pinned dependency version "${BACKEND_REQUIRED_VERSION}" to restore its declared binary.`,
      {
        packageName: BACKEND_PACKAGE_NAME,
        requiredVersion: BACKEND_REQUIRED_VERSION,
        reason: "binary-not-declared",
        actualVersion: version,
        packageRoot,
        manifestPath,
      },
    );
  }

  const binaryPath = resolvePath(packageRoot, declaredBin);
  if (!ports.pathExists(binaryPath)) {
    throw new BackendDependencyError(
      "BACKEND_BINARY_NOT_DECLARED",
      `The backend binary declared at ${declaredBin} under "${BACKEND_PACKAGE_NAME}" version "${version}" is missing at ${binaryPath}. Reinstall the pinned dependency version "${BACKEND_REQUIRED_VERSION}" to restore the declared binary.`,
      {
        packageName: BACKEND_PACKAGE_NAME,
        requiredVersion: BACKEND_REQUIRED_VERSION,
        reason: "binary-missing",
        actualVersion: version,
        packageRoot,
        manifestPath,
      },
    );
  }

  return {
    packageName: BACKEND_PACKAGE_NAME,
    requiredVersion: BACKEND_REQUIRED_VERSION,
    version,
    packageRoot,
    manifestPath,
    entrypoint,
    binaryPath,
  };
}