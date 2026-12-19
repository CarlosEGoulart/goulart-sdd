import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { hashManagedFileContent } from "./hashing.js";
import { hasParentEscapeSegment, normalizeManagedFilePath } from "./paths.js";
import type { ManagedFileStateProvider } from "./types.js";

/**
 * Filesystem-backed managed-file state provider.
 *
 * The provider reads file content and hashes it through the shared content
 * hasher. It never inspects filesystem timestamps, so a timestamp-only change
 * cannot make a clean managed file look modified (safe-initialization
 * "Modified files are detected by content" / "Timestamp-only change").
 */

function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}

/**
 * Create a state provider rooted at `rootPath`.
 *
 * @throws {Error} when asked for an empty or root-escaping managed path.
 * @returns a provider whose `readContentHash` resolves to the content hash of
 *   the file, or `undefined` when the file is absent.
 */
export function createFileSystemManagedFileStateProvider(
  rootPath: string,
): ManagedFileStateProvider {
  return {
    async readContentHash(relativePath: string): Promise<string | undefined> {
      const normalized = normalizeManagedFilePath(relativePath);
      if (normalized === "") {
        throw new Error(
          "managed file relativePath must be a non-empty path",
        );
      }
      if (hasParentEscapeSegment(normalized)) {
        throw new Error(
          `managed file relativePath must not escape the project root: ${normalized}`,
        );
      }
      try {
        const content = await readFile(join(rootPath, normalized));
        return hashManagedFileContent(content);
      } catch (error) {
        if (isNotFoundError(error)) {
          return undefined;
        }
        throw error;
      }
    },
  };
}
