import { Command } from "commander";
import {
  WorkflowGateError,
  WorkflowScopeError,
  WorkflowService,
  decideLifecycle,
  errorEnvelope,
  loadGoulartConfig,
  successEnvelope,
  type WorkflowEnvelope,
  type WorkflowScope,
  type WorkflowScopeInput,
} from "@goulart-sdd/core";
import { formatPlainCliError } from "./errors.js";
import type { WorkflowEngineResolver } from "./engine-resolution.js";
import { WORKFLOW_COMMAND_DESCRIPTION } from "./metadata.js";
import {
  WORKFLOW_OPERATIONS,
  WORKFLOW_OPERATION_NAMES,
  type WorkflowOperationName,
} from "./workflow-registry.js";

/**
 * The `goulart workflow` command bridge.
 *
 * The command group exposes the documented operation set from the single
 * operation registry and delegates every executable operation to the core
 * `WorkflowService`, emitting the contract-version-1 JSON envelope:
 * successful operations print the success envelope to stdout and exit 0;
 * failed operations print the error envelope to stderr and exit non-zero.
 * JSON output is the default for every operation; the `--json` flag is
 * accepted for explicit adapter use. An operation outside the documented set
 * is rejected with one actionable error listing the supported operations.
 *
 * Scope is selected with the shared `--dir`/`--store` options: the explicit
 * root/store is resolved once per invocation through the core service and
 * the same resolved scope propagates to the operation, with no fallback to
 * the process current directory or a default store. The `lifecycle`
 * operation composes the core-owned lifecycle decision, and `archive` runs
 * the single `assertAllowed` gate check before the mutating operation, so a
 * blocked archive performs no backend mutation. Lifecycle policy itself
 * stays in core; the bridge adds no policy of its own.
 *
 * The workflow engine is resolved once per invocation through the injected
 * resolver (`engine-resolution.ts`): an injected engine (the test
 * substitution seam) takes precedence; otherwise the authoritative
 * `.goulart/config.yaml` discovered from the invocation's starting
 * directory selects the engine through the engine package's public
 * contract, and an unsupported configured engine fails with the structured
 * `UNSUPPORTED_WORKFLOW_ENGINE` error before any backend operation runs.
 * When no configuration exists in the ancestry, the default engine is
 * composed instead, so an uninitialized repository keeps reporting the
 * structured `NO_SCOPE` scope error.
 *
 * The bridge is backend-neutral: it never references a concrete workflow
 * backend — engine composition happens only through the injected resolver,
 * which reaches the engine package through its public contract — and tests
 * substitute a backend-neutral mock engine.
 */

/**
 * The parsed option values of one workflow operation invocation. The scope
 * options (`--dir`, `--store`) and the explicit `--json` flag are shared by
 * every operation; `--change` belongs to the change-scoped operations.
 */
interface WorkflowOperationOptions {
  readonly change?: string;
  readonly dir?: string;
  readonly store?: string;
  readonly json?: boolean;
}

/** Inputs extracted from one parsed workflow operation invocation. */
interface WorkflowOperationRequest {
  /** Positional arguments in declaration order. */
  readonly args: readonly string[];
  /** Parsed option values relevant to the operation. */
  readonly options: WorkflowOperationOptions;
}

/**
 * Centralized option parsing for one operation invocation: the positional
 * arguments in declaration order and the parsed option values, extracted
 * once so every executor reads the same shape.
 */
function parseOperationRequest(
  invokedCommand: Command,
): WorkflowOperationRequest {
  return {
    args: invokedCommand.processedArgs.map(String),
    options: invokedCommand.opts() as WorkflowOperationOptions,
  };
}

/**
 * The explicit scope request from the shared `--dir`/`--store` options.
 * Absent options stay absent: the bridge never substitutes a process-current
 * directory or a default store at this level; the engine resolves whatever
 * the caller explicitly requested.
 */
function scopeInputFromOptions(
  options: WorkflowOperationOptions,
): WorkflowScopeInput {
  return {
    ...(options.dir === undefined ? {} : { root: options.dir }),
    ...(options.store === undefined ? {} : { storeId: options.store }),
  };
}

/** Executes one operation against the resolved scope and returns its data. */
type WorkflowOperationExecutor = (
  service: WorkflowService,
  scope: WorkflowScope,
  request: WorkflowOperationRequest,
) => Promise<unknown>;

/**
 * The service delegations for the executable operations. Every entry is a
 * `WorkflowService` call, optionally composed with core-owned lifecycle
 * functions (`decideLifecycle`, `assertAllowed`); the bridge adds no policy
 * and no backend-specific logic. The map is partial by design: registry
 * entries marked `deferred` have no executor until their implementation task
 * lands.
 */
const WORKFLOW_OPERATION_EXECUTORS: Readonly<
  Partial<Record<WorkflowOperationName, WorkflowOperationExecutor>>
> = {
  prepare: (service, scope) => service.prepare(scope),
  context: (service, scope) => service.context(scope),
  stores: (service, scope) => service.stores(scope),
  create: async (service, scope, request) => {
    const changeName = requireArgument(request, 0);
    // The single lifecycle gate check runs before the mutating operation:
    // create is permitted only at the planning stage (a not-yet-existing
    // change resolves to planning), and a blocked create performs no
    // mutation (workflow-engine spec "Mutating operations enforce lifecycle
    // gates" / "Premature create is rejected").
    const decision = await decideLifecycle(service, scope, changeName);
    service.assertAllowed("create", decision);
    // The change schema comes from the authoritative Goulart configuration
    // (project-state spec "Goulart configuration is authoritative"); the
    // bridge never invents or substitutes a schema identifier.
    const config = loadGoulartConfig(scope.rootPath);
    return service.create(scope, changeName, config.schema);
  },
  list: (service, scope) => service.list(scope),
  status: (service, scope, request) =>
    service.status(scope, requireChange(request)),
  instructions: (service, scope, request) =>
    service.instructions(scope, requireChange(request), requireArgument(request, 0)),
  validate: (service, scope, request) =>
    service.validate(scope, requireChange(request), requireArgument(request, 0)),
  lifecycle: (service, scope, request) =>
    decideLifecycle(service, scope, requireChange(request)),
  archive: async (service, scope, request) => {
    const changeName = requireChange(request);
    // The single lifecycle gate check runs before the mutating operation:
    // archive is permitted only at the archive-ready stage, and a blocked
    // archive performs no backend mutation.
    const decision = await decideLifecycle(service, scope, changeName);
    service.assertAllowed("archive", decision);
    return service.archive(scope, changeName);
  },
};

/**
 * Stable bridge-level code for an operation failure that carries no more
 * specific stable code. The envelope contract requires every structured
 * error to expose a stable code; engine and core errors supply their own.
 */
const WORKFLOW_OPERATION_FAILED_ERROR_CODE = "WORKFLOW_OPERATION_FAILED";

/** The output and failure-reporting ports of one bridge invocation. */
export interface WorkflowBridgeDeps {
  /**
   * Resolves the workflow engine for one invocation from the invocation's
   * starting directory (the explicit `--dir` root, or the process current
   * directory when `--dir` is absent): the injected engine takes
   * precedence, otherwise the authoritative `.goulart/config.yaml`
   * discovered from the starting directory selects the engine, falling
   * back to the default engine when no configuration exists.
   */
  readonly resolveEngine: WorkflowEngineResolver;
  /** stdout writer; successful envelopes are printed here. */
  readonly stdout: (chunk: string) => void;
  /** stderr writer; error envelopes and actionable errors are printed here. */
  readonly stderr: (chunk: string) => void;
  /** Reports that the current invocation failed and must exit non-zero. */
  readonly markFailed: () => void;
}

/**
 * Builds the `workflow` command group under `parent` from the single
 * operation table: every documented operation is registered with its
 * description and declared inputs, and executable operations run through the
 * core service pipeline. The group is created through Commander's command
 * factory so inherited program settings (output configuration and the exit
 * override) propagate to every operation.
 */
export function buildWorkflowCommand(
  parent: Command,
  deps: WorkflowBridgeDeps,
): Command {
  const group = parent
    .command("workflow")
    .description(WORKFLOW_COMMAND_DESCRIPTION);

  for (const definition of WORKFLOW_OPERATIONS) {
    const command = group
      .command(definition.name)
      .description(definition.description)
      // JSON envelope output is the default for every operation; the flag
      // exists so adapters can request it explicitly.
      .option("--json", "emit the versioned JSON envelope (the default output)")
      // The shared scope-selection options: the bridge resolves the explicit
      // root/store once per invocation and propagates it to the operation.
      .option(
        "--dir <path>",
        "resolve the workflow scope from this planning directory instead of the current directory",
      )
      .option(
        "--store <id>",
        "select a registered workflow store explicitly instead of the default",
      );

    for (const input of definition.inputs) {
      if (input.kind === "argument") {
        command.argument(`<${input.valueName}>`, input.description);
      } else {
        command.requiredOption(input.flags, input.description);
      }
    }

    if (definition.execution === "deferred") {
      command.action(() => {
        deps.stderr(
          formatPlainCliError(
            `the workflow operation "${definition.name}" is registered but not executable in this build yet.`,
          ),
        );
        deps.markFailed();
      });
      continue;
    }

    command.action(async (...actionArgs: readonly unknown[]) => {
      const invokedCommand = actionArgs[actionArgs.length - 1] as Command;
      await executeOperation(
        definition.name,
        parseOperationRequest(invokedCommand),
        deps,
      );
    });
  }

  // An operand outside the documented operation set never reaches an
  // executor: the group reports one actionable error listing the supported
  // operations and exits non-zero.
  group.on("command:*", (operands: readonly string[]) => {
    const requested = String(operands[0] ?? "");
    deps.stderr(
      formatPlainCliError(
        `unknown workflow operation "${requested}". Supported operations: ${WORKFLOW_OPERATION_NAMES.join(", ")}.`,
      ),
    );
    deps.markFailed();
  });

  return group;
}

/**
 * Runs one executable operation: resolve the scope once through the core
 * service, delegate the operation, and emit the versioned envelope. Failures
 * emit the structured error envelope on stderr and report a non-zero exit.
 */
async function executeOperation(
  operation: WorkflowOperationName,
  request: WorkflowOperationRequest,
  deps: WorkflowBridgeDeps,
): Promise<void> {
  const executor = WORKFLOW_OPERATION_EXECUTORS[operation];
  if (executor === undefined) {
    // The operation table and the executor table are defined together; this
    // guard keeps the dispatch total without a runtime crash.
    throw new Error(`No workflow executor is registered for "${operation}".`);
  }

  try {
    // The engine is resolved once per invocation for the invocation's
    // starting directory: an injected engine takes precedence, otherwise
    // the authoritative configuration discovered from the starting
    // directory selects the engine (an unsupported configured engine
    // fails here, before any backend operation runs).
    const startDir = request.options.dir ?? process.cwd();
    const service = new WorkflowService(deps.resolveEngine(startDir));
    // The explicit scope is resolved once per invocation and the same
    // resolved scope is propagated to the operation.
    const scope = await service.resolveScope(
      scopeInputFromOptions(request.options),
    );
    const data = await executor(service, scope, request);
    deps.stdout(formatEnvelope(successEnvelope(operation, data)));
  } catch (error) {
    deps.stderr(formatEnvelope(toOperationError(operation, error)));
    deps.markFailed();
  }
}

/** Formats one envelope as the JSON document printed by the bridge. */
function formatEnvelope(envelope: WorkflowEnvelope<unknown>): string {
  return `${JSON.stringify(envelope, null, 2)}\n`;
}

/**
 * Maps one thrown failure to the structured envelope error. Core and engine
 * errors carry stable codes and actionable details; anything unexpected falls
 * back to the bridge-level stable code without leaking stack frames.
 */
function toOperationError(
  operation: WorkflowOperationName,
  error: unknown,
): WorkflowEnvelope<never> {
  if (
    error instanceof WorkflowScopeError ||
    error instanceof WorkflowGateError
  ) {
    return errorEnvelope(operation, {
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    });
  }

  const coded = error instanceof Error ? (error as Error & { code?: unknown }) : undefined;
  if (coded !== undefined && typeof coded.code === "string") {
    const details = (coded as Error & { details?: unknown }).details;
    return errorEnvelope(operation, {
      code: coded.code,
      message: coded.message,
      ...(details === undefined ? {} : { details }),
    });
  }

  return errorEnvelope(operation, {
    code: WORKFLOW_OPERATION_FAILED_ERROR_CODE,
    message:
      error instanceof Error && error.message !== ""
        ? error.message
        : "The workflow operation failed unexpectedly.",
  });
}

/** Reads the required `--change` option of a change-scoped operation. */
function requireChange(request: WorkflowOperationRequest): string {
  if (request.options.change === undefined) {
    // Commander's required-option validation rejects this invocation before
    // the action runs; the guard keeps the extraction total.
    throw new Error("A workflow change operation requires --change <name>.");
  }
  return request.options.change;
}

/** Reads one required positional argument of an operation. */
function requireArgument(
  request: WorkflowOperationRequest,
  index: number,
): string {
  const value = request.args[index];
  if (value === undefined) {
    // Commander's required-argument validation rejects this invocation
    // before the action runs; the guard keeps the extraction total.
    throw new Error("A workflow operation requires its positional argument.");
  }
  return value;
}