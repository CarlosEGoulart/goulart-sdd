import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Document, isMap, isScalar, parseDocument } from "yaml";
import {
  GOULART_CONFIG_DIRECTORY,
  GOULART_CONFIG_FILENAME,
  GOULART_CONFIG_MANAGED_PATH,
  type ManagedFileAction,
} from "@goulart-sdd/core";

/**
 * The installed Goulart adapter version (task 6.4; opencode-adapter spec
 * "Adapter files are versioned"; TP-064).
 *
 * Single adapter-side source for the version recorded in
 * `.goulart/config.yaml` and pinned by the canonical payloads' bridge
 * locator. It matches the published `goulart-sdd` package version
 * (design.md "Package and release contract"); the adapter test suite
 * asserts the two stay in sync.
 */
export const OPENCODE_ADAPTER_VERSION = "0.2.0";

/**
 * The Goulart config field recording the installed adapter version. It is
 * the adapter's single managed field in `.goulart/config.yaml`; every other
 * field is Goulart/user-owned and preserved verbatim (project-state spec
 * "Configuration file format" and "Configuration is human-readable").
 */
const ADAPTER_VERSION_CONFIG_FIELD = "adapterVersion";

/** Options for {@link recordOpenCodeAdapterVersion}. */
export interface RecordOpenCodeAdapterVersionOptions {
  /** Absolute path of the target repository root being initialized. */
  readonly targetRoot: string;
}

/**
 * Deterministic result of one adapter-version recording.
 *
 * `action` uses the core managed-file policy vocabulary: `create` when the
 * config was absent, `reconcile` when it existed. Recording never returns
 * `requires-confirmation`: the adapter enforces only its own single managed
 * field, while whole-file modification protection for the config belongs to
 * the init orchestrator's config policy (core task 4.3; CLI task 7.7).
 */
export interface RecordOpenCodeAdapterVersionResult {
  /** Root-relative POSIX path of the recorded config file. */
  readonly configPath: string;
  /** The adapter version recorded in the config. */
  readonly adapterVersion: string;
  /** Core managed-file policy action for the config file. */
  readonly action: ManagedFileAction;
  /** True when the recorded field value changed during this call. */
  readonly adapterVersionUpdated: boolean;
  /**
   * Unmanaged top-level config keys preserved verbatim from the existing
   * content, sorted. Empty when the config was created by this call.
   */
  readonly preservedKeys: readonly string[];
}

function collectTopLevelConfigKeys(contents: unknown): string[] {
  if (!isMap(contents)) {
    return [];
  }
  const keys = new Set<string>();
  for (const pair of contents.items) {
    if (isScalar(pair.key) && typeof pair.key.value === "string") {
      keys.add(pair.key.value);
    }
  }
  return [...keys];
}

async function readExistingFile(
  filePath: string,
): Promise<string | undefined> {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

/**
 * Record the installed adapter version in the authoritative
 * `.goulart/config.yaml` (task 6.4; opencode-adapter spec "Adapter files are
 * versioned" / "Version recorded"; TP-064; project-state spec "Configuration
 * file format").
 *
 * The recording reuses the core configuration contract for the config path
 * and the `adapterVersion` field and enforces only the adapter's single
 * managed field:
 *
 * - an absent config is created carrying `adapterVersion`;
 * - an existing config keeps every other top-level key verbatim (user-
 *   authored `schema`, `agent`, `workflowEngine`, and unknown extras), with
 *   user formatting preserved for untouched parts;
 * - a config whose `adapterVersion` already matches is returned
 *   byte-identically, so a clean re-install changes nothing.
 *
 * Whole-file modification protection (diff prompts, compatibility
 * classification) belongs to the init orchestrator's config policy (core
 * task 4.3; CLI task 7.7); this function never discards unmanaged content.
 */
export async function recordOpenCodeAdapterVersion(
  options: RecordOpenCodeAdapterVersionOptions,
): Promise<RecordOpenCodeAdapterVersionResult> {
  const adapterVersion = OPENCODE_ADAPTER_VERSION;
  if (adapterVersion.trim() === "") {
    throw new Error("OPENCODE_ADAPTER_VERSION must be a non-empty string");
  }

  const configPath = join(
    options.targetRoot,
    GOULART_CONFIG_DIRECTORY,
    GOULART_CONFIG_FILENAME,
  );
  const currentContent = await readExistingFile(configPath);

  if (currentContent === undefined) {
    // Absent config: create it with the single managed field, serialized
    // deterministically.
    const document = new Document();
    document.set(ADAPTER_VERSION_CONFIG_FIELD, adapterVersion);
    await mkdir(dirname(configPath), { recursive: true });
    await writeFile(configPath, document.toString(), "utf8");
    return Object.freeze({
      configPath: GOULART_CONFIG_MANAGED_PATH,
      adapterVersion,
      action: "create" satisfies ManagedFileAction,
      adapterVersionUpdated: true,
      preservedKeys: Object.freeze([]),
    });
  }

  const document = parseDocument(currentContent);
  if (document.errors.length > 0) {
    throw new Error(
      `Goulart config at ${GOULART_CONFIG_MANAGED_PATH} is not valid YAML: ` +
        `${document.errors[0]?.message ?? "unknown parse error"}`,
    );
  }

  // An empty document (null contents) is a valid starting point with no
  // user content to preserve; scalars/sequences cannot be reconciled.
  const contents = document.contents;
  if (contents !== null && !isMap(contents)) {
    throw new Error(
      `Goulart config at ${GOULART_CONFIG_MANAGED_PATH} must be a YAML mapping`,
    );
  }
  const contentsMap = isMap(contents) ? contents : null;

  const preservedKeys = collectTopLevelConfigKeys(contents)
    .filter((key) => key !== ADAPTER_VERSION_CONFIG_FIELD)
    .sort();

  const present =
    contentsMap !== null && contentsMap.has(ADAPTER_VERSION_CONFIG_FIELD);
  // The parsed scalar value of the managed field, typed as `unknown`: only a
  // string equal to the installed version counts as already recorded.
  const currentValue: unknown =
    contentsMap !== null
      ? contentsMap.get(ADAPTER_VERSION_CONFIG_FIELD)
      : undefined;

  if (present && currentValue === adapterVersion) {
    // The managed field already carries the installed version: keep the
    // current content verbatim so a clean re-install is byte-identical.
    return Object.freeze({
      configPath: GOULART_CONFIG_MANAGED_PATH,
      adapterVersion,
      action: "reconcile" satisfies ManagedFileAction,
      adapterVersionUpdated: false,
      preservedKeys: Object.freeze(preservedKeys),
    });
  }

  // Enforce the single managed field; every unmanaged key and the untouched
  // user formatting are preserved by the document model.
  document.set(ADAPTER_VERSION_CONFIG_FIELD, adapterVersion);
  await mkdir(dirname(configPath), { recursive: true });
  await writeFile(configPath, document.toString(), "utf8");
  return Object.freeze({
    configPath: GOULART_CONFIG_MANAGED_PATH,
    adapterVersion,
    action: "reconcile" satisfies ManagedFileAction,
    adapterVersionUpdated: true,
    preservedKeys: Object.freeze(preservedKeys),
  });
}