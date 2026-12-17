/**
 * Core-owned safe and idempotent initialization policy.
 *
 * This module provides the deterministic, backend-neutral primitives behind
 * re-init safety: content-hash managed-file detection, the managed-file
 * inventory, per-file conflict decisions for Goulart config, adapter assets,
 * and backend assets, explicit orchestrator confirmation before any modified
 * file may be overwritten, deterministic reconciliation of backend-owned
 * configuration that preserves user-authored unmanaged keys, and the composed
 * re-init decision: deterministic existing-installation detection,
 * byte-identical clean re-init, and explicit prompt on an incompatible/older
 * config instead of a silent reset. Filesystem timestamps never influence a
 * decision (safe-initialization spec "User changes are preserved", "Modified
 * files are detected by content", "User backend context preserved", "Re-init
 * detects existing installation", "Init is idempotent for unmodified state",
 * and "Config schema evolution is acknowledged"; design.md "Runtime
 * manifest").
 *
 * The CLI prompt flow and the concrete backend preparation that consume this
 * policy are implemented by later tasks; this module stays pure and
 * injectable.
 */

export * from "./backend-config.js";
export * from "./conflicts.js";
export * from "./filesystem.js";
export * from "./hashing.js";
export * from "./inventory.js";
export * from "./paths.js";
export * from "./reinit.js";
export * from "./types.js";
