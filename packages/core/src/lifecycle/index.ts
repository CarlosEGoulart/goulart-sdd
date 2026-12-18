/**
 * Core-owned Goulart lifecycle policy: the deterministic stage/transition
 * contract, the structural evidence types it evaluates, the read-only
 * resolver producing contract-version-1 `LifecycleDecision` values, and the
 * single `assertAllowed` gate check enforcing mutating-operation preconditions.
 */

export * from "./evidence.js";
export * from "./extract.js";
export * from "./freshness.js";
export * from "./transitions.js";
export * from "./resolve.js";
export * from "./gate.js";
export * from "./collect.js";
