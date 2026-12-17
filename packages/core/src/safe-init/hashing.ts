import { createHash } from "node:crypto";

/**
 * Shared deterministic content hashing for the safe-initialization policy.
 *
 * The managed-file inventory, every state provider, and orchestrator-facing
 * tools hash through this single function so expected and observed hashes are
 * always comparable (design.md risk mitigation: "Use content hashing rather
 * than timestamps"). Identical content always yields an identical digest
 * regardless of when, where, or how many times it is hashed; filesystem
 * timestamps play no role.
 */

/** Hash algorithm used for every managed-file content digest. */
export const MANAGED_FILE_HASH_ALGORITHM = "sha256";

const utf8Encoder = new TextEncoder();

/**
 * Return the deterministic hex digest of one managed file's content.
 *
 * String input is interpreted as UTF-8; byte input is hashed verbatim.
 */
export function hashManagedFileContent(content: Uint8Array | string): string {
  const bytes =
    typeof content === "string" ? utf8Encoder.encode(content) : content;
  return createHash(MANAGED_FILE_HASH_ALGORITHM)
    .update(
      Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    )
    .digest("hex");
}
