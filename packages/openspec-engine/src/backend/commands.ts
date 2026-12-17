/**
 * Backend CLI command builders for delegated operations (Task 5.3).
 *
 * Every builder returns a pure argument array consumed by the single
 * deterministic JSON runner ({@link runBackendJson} in `./runner.js`); the
 * engine never assembles backend command strings anywhere else. Commands
 * that support a store receive the resolved `--store` id (design.md "OpenSpec
 * process execution and backend preparation"); `store list` has no store
 * selector in OpenSpec 1.13.0, so it never receives one.
 */

/**
 * Argument array for `openspec context --json`, the authoritative root and
 * working-set discovery command, optionally scoped to a registered store.
 */
export function buildContextCommandArgs(storeId?: string): readonly string[] {
  return storeId === undefined
    ? ["context", "--json"]
    : ["context", "--json", "--store", storeId];
}

/**
 * Argument array for `openspec store list --json`, the registered-store
 * discovery command. It has no `--store` selector in OpenSpec 1.13.0.
 */
export function buildStoreListCommandArgs(): readonly string[] {
  return ["store", "list", "--json"];
}