// Type declarations for `registry-helpers.mjs` — the shared npm registry
// and isolated npm-environment helpers used by the local-registry test
// harness (`packages/cli/test/helpers/local-registry-harness.ts`), the
// pre-publication release-smoke command (`scripts/release-smoke.mjs`,
// task 8.6 / TP-117), and the public-registry validation harness
// (`scripts/verify-registry-release.mjs`, TP-118/TP-119 harness).

/** Repository root derived from the shared helpers' own location. */
export declare const repositoryRoot: string;

/**
 * PATH without any entry inside the repository, so isolated executions can
 * never resolve workspace-built binaries instead of the package under test.
 */
export declare function repositoryFreePath(): string;

/** A running loopback-only local npm registry inside an isolated work root. */
export interface LocalRegistry {
  /** Loopback registry URL (e.g. `http://127.0.0.1:43210/`). */
  readonly url: string;
  /** Loopback port the registry listens on. */
  readonly port: number;
  /** Isolated registry storage directory, under the work root. */
  readonly storageDir: string;
  /** Stops the registry process and waits for its exit. */
  stop(): Promise<void>;
}

/**
 * Starts the loopback-only Verdaccio registry with isolated storage under
 * `workRoot` and waits until it is ready to serve.
 *
 * @throws when the verdaccio development dependency is missing or the
 *   registry does not become ready.
 */
export declare function startLocalRegistry(
  workRoot: string,
): Promise<LocalRegistry>;

/**
 * Builds the isolated npm environment for a separate process against the
 * local registry: `npm_config_registry` pointed at the loopback registry,
 * an isolated npm cache, an isolated HOME, and a repository-free PATH.
 */
export declare function isolatedRegistryNpmEnv(
  workRoot: string,
  registry: LocalRegistry,
  cacheDirectoryName: string,
): NodeJS.ProcessEnv;

/**
 * Builds the isolated npm environment for the DEFAULT (public) registry
 * configuration: no registry override, an isolated HOME, a fresh isolated
 * npm cache, and a repository-free PATH.
 */
export declare function isolatedPublicRegistryNpmEnv(
  workRoot: string,
  cacheDirectoryName: string,
): NodeJS.ProcessEnv;

/**
 * Publishes the packed tarball to the local registry — loopback only, never
 * to any public registry.
 *
 * @throws when the publication fails.
 */
export declare function publishPackageToRegistry(
  workRoot: string,
  tarballPath: string,
  registry: LocalRegistry,
): void;

/**
 * Resolves a package version from the local registry in a separate process
 * with an isolated (cold) npm cache.
 *
 * @throws when the package cannot be resolved.
 */
export declare function resolveRegistryPackageVersion(
  workRoot: string,
  registry: LocalRegistry,
  packageSpec: string,
): string;

/** The outcome of a public-registry existence probe. */
export interface RegistryPackageProbe {
  /** Whether the exact package version exists in the public registry. */
  readonly found: boolean;
  /** The resolved version when found, otherwise `null`. */
  readonly version: string | null;
  /** Reserved diagnostic detail (currently always `null`). */
  readonly detail: string | null;
}

/**
 * Probes whether the exact package version exists in the public registry
 * with a fresh isolated cache. A transport failure throws instead of being
 * mistaken for a missing artifact.
 */
export declare function probePublicRegistryPackageVersion(
  workRoot: string,
  packageSpec: string,
): RegistryPackageProbe;

/** The outcome of a public-registry metadata query. */
export interface RegistryPackageMetadata {
  /** Whether the exact package version exists in the public registry. */
  readonly found: boolean;
  /** The parsed metadata document when found, otherwise `null`. */
  readonly document: Record<string, unknown> | null;
  /** Reserved diagnostic detail (currently always `null`). */
  readonly detail: string | null;
}

/**
 * Queries the public registry metadata document for the exact package
 * version (`npm view <spec> --json`) with a fresh isolated cache. A
 * transport failure throws instead of being mistaken for a missing artifact.
 */
export declare function queryPublicRegistryPackageMetadata(
  workRoot: string,
  packageSpec: string,
): RegistryPackageMetadata;