/**
 * Authoritative Goulart project configuration surface.
 *
 * Single export point for the `.goulart/config.yaml` contract types, the
 * structured loading errors, and the pure parse/load functions consumed by
 * the workflow service, the CLI, and the init policy.
 */

export * from "./types.js";
export * from "./loader.js";
