/**
 * Loopback Verdaccio registry harness for local-registry validation
 * (task 8.5; design.md "Persistent bridge invocation after `npx init`";
 * specs/runtime-packaging/spec.md "Publication validation precedes release").
 *
 * The harness starts a deterministic loopback-only Verdaccio registry with
 * isolated storage inside an isolated work root, publishes the exact packed
 * version to it — never to any public registry — and provides the isolated
 * npm environment (registry URL + isolated cache + repository-free PATH)
 * that separate processes use to resolve the unchanged installed pinned
 * locator after a one-shot initializer exits.
 *
 * The registry lifecycle (start/ready/stop), publication, version resolution,
 * and the isolated npm environment/cache mechanics are shared with the task
 * 8.6 release-smoke command (`scripts/release-smoke.mjs`) and the
 * public-registry validation harness (`scripts/verify-registry-release.mjs`)
 * through `scripts/registry-helpers.mjs` — one definition of the
 * registry/cache helpers (task 8.6 REFACTOR). This module preserves the
 * established test-helper API for the E2E suite.
 *
 * The registry's npmjs uplink is read-only proxying for dependency
 * resolution; the published package itself is local-only, so only the local
 * publication can ever satisfy `goulart-sdd` resolution.
 */
export {
  isolatedRegistryNpmEnv,
  publishPackageToRegistry,
  resolveRegistryPackageVersion,
  startLocalRegistry,
} from "../../../../scripts/registry-helpers.mjs";
export type { LocalRegistry } from "../../../../scripts/registry-helpers.mjs";