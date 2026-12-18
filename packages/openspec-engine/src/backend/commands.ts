/**
 * Backend CLI command builders for delegated operations (Tasks 5.3–5.5).
 *
 * Every builder returns a pure argument array consumed by the single
 * deterministic JSON runner ({@link runBackendJson} in `./runner.js`); the
 * engine never assembles backend command strings anywhere else. Commands
 * that support a store receive the resolved `--store` id (design.md "OpenSpec
 * process execution and backend preparation"); `store list` has no store
 * selector in OpenSpec 1.13.0, so it never receives one.
 */

/**
 * Append the resolved `--store <id>` selector to a base argument array when a
 * store is selected. Shared by every store-capable command builder so the
 * flag order and presence rule stay identical across operations.
 */
function appendStoreFlag(
  base: readonly string[],
  storeId: string | undefined,
): readonly string[] {
  return storeId === undefined ? base : [...base, "--store", storeId];
}

/**
 * Argument array for `openspec context --json`, the authoritative root and
 * working-set discovery command, optionally scoped to a registered store.
 */
export function buildContextCommandArgs(storeId?: string): readonly string[] {
  return appendStoreFlag(["context", "--json"], storeId);
}

/**
 * Argument array for `openspec store list --json`, the registered-store
 * discovery command. It has no `--store` selector in OpenSpec 1.13.0.
 */
export function buildStoreListCommandArgs(): readonly string[] {
  return ["store", "list", "--json"];
}

/**
 * Argument array for `openspec new change <name> --schema <schema> --json`,
 * the change scaffolding command (Task 5.4), optionally scoped to a store.
 */
export function buildNewChangeCommandArgs(
  name: string,
  schemaName: string,
  storeId?: string,
): readonly string[] {
  return appendStoreFlag(
    ["new", "change", name, "--schema", schemaName, "--json"],
    storeId,
  );
}

/**
 * Argument array for `openspec list --changes --json`, the active-change
 * listing command (Task 5.4), optionally scoped to a store.
 */
export function buildListChangesCommandArgs(storeId?: string): readonly string[] {
  return appendStoreFlag(["list", "--changes", "--json"], storeId);
}

/**
 * Argument array for `openspec status --change <name> --json`, the change
 * artifact-graph status command (Task 5.4), optionally scoped to a store.
 */
export function buildStatusCommandArgs(
  changeName: string,
  storeId?: string,
): readonly string[] {
  return appendStoreFlag(
    ["status", "--change", changeName, "--json"],
    storeId,
  );
}

/**
 * Argument array for `openspec instructions <artifact> --change <name> --json`,
 * the enriched artifact instruction command (Task 5.4), optionally scoped to
 * a store.
 */
export function buildInstructionsCommandArgs(
  artifactId: string,
  changeName: string,
  storeId?: string,
): readonly string[] {
  return appendStoreFlag(
    ["instructions", artifactId, "--change", changeName, "--json"],
    storeId,
  );
}

/**
 * Argument array for `openspec validate <change> --strict --json`, the strict
 * change/delta-spec validation command (Task 5.5), optionally scoped to a
 * store. Fact (OpenSpec 1.13.0 CLI registration): the top-level validate
 * command accepts `--strict`, `--json`, and `--store <id>`; strict mode makes
 * any ERROR or WARNING issue fail the report, and an invalid change exits
 * non-zero while still emitting the JSON validation report.
 */
export function buildValidateCommandArgs(
  changeName: string,
  storeId?: string,
): readonly string[] {
  return appendStoreFlag(
    ["validate", changeName, "--strict", "--json"],
    storeId,
  );
}

/**
 * Argument array for `openspec schema validate <name> --json`, the schema
 * structure/templates validation command used to verify backend preparation
 * (Task 5.6). Fact (OpenSpec 1.13.0 CLI registration): `schema validate`
 * accepts only `--json` and `--verbose`, and it resolves schemas from the
 * working directory's project location, so it never receives a `--store`
 * selector. The experimental notice is emitted on stderr; stdout carries the
 * JSON report.
 */
export function buildSchemaValidateCommandArgs(
  schemaName: string,
): readonly string[] {
  return ["schema", "validate", schemaName, "--json"];
}

/**
 * Argument array for `openspec archive <change> --yes --json`, the single
 * archive operation (Task 5.7), optionally scoped to a store. Fact (OpenSpec
 * 1.13.0 CLI registration): `archive` accepts `-y/--yes`, `--skip-specs`,
 * `--no-validate`, `--json`, and `--store <id>`, and it performs the
 * main-spec synchronization internally — there is no separate sync command,
 * so none is ever invoked. `--yes` is passed because the Goulart preflight
 * (task completion plus strict change validation) runs before this command;
 * with `--yes` the backend itself no longer blocks on incomplete tasks, so
 * the preflight is the enforcement point.
 */
export function buildArchiveCommandArgs(
  changeName: string,
  storeId?: string,
): readonly string[] {
  return appendStoreFlag(["archive", changeName, "--yes", "--json"], storeId);
}
