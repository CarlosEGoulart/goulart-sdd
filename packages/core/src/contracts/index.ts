/**
 * Contract version 1 surface owned by core.
 *
 * This module is the single export point for the versioned workflow envelope
 * and every operation payload type. Engines normalize backend output into
 * these shapes, and the golden JSON fixtures under
 * `packages/core/test/fixtures/contracts/` lock them.
 */

export * from "./envelope.js";
export * from "./payloads.js";