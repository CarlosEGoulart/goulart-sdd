import { Command } from "commander";
import {
  WorkflowGateError,
  WorkflowScopeError,
  WorkflowService,
  errorEnvelope,
  successEnvelope,
  type WorkflowEngine,
  type WorkflowEnvelope,
  type WorkflowScope,
} from "@goulart-sdd/core";
import { OpenSpecEngine } from "@goulart-sdd/openspec-engine";
import { formatPlainCliError } from "./errors.js";
import { WORKFLOW_COMMAND_DESCRIPTION } from "./metadata.js";
import {
  WORKFLOW_OPERATIONS,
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
 * accepted for explicit adapter use.
 *
 * The bridge is backend-neutral: it never references a concrete workflow
 * backend beyond composing the default engine through the engine package's
 * public contract, and tests substitute a backend-neutral mock engine.
 */

/** Inputs extracted from one parsed workflow operation invocation. */
interface WorkflowOperationRequest {
  /** Positional arguments in declaration order. */
  readonly args: readonly string[];
  /** Parsed option values relevant to the operation. */
  readonly options: { readonly change?: string };
}

/** Executes one operation against the resolved scope and returns its data. */
type WorkflowOperationExecutor = (
  service: WorkflowService,
  scope: WorkflowScope,
  request: WorkflowOperationRequest,
) => Promise<unknown>;

/**
 * The service delegations for the executable operations. Every entry is a
 * direct `WorkflowService` call; the bridge adds no backend-specific logic.
 * The map is partial by design: registry entries marked `deferred` have no
 * executor until their lifecycle-gated composition lands.
 */
const WORKFLOW_OPERATION_EXECUTORS: Readonly<
  Partial<Record<WorkflowOperationName, WorkflowOperationExecutor>>
> = {
  prepare: (service, scope) => service.prepare(scope),
  context: (service, scope) => service.context(scope),
  stores: (service, scope) => service.stores(scope),
  list: (service, scope) => service.list(scope),
  status: (service, scope, request) =>
    service.status(scope, requireChange(request)),
  instructions: (service, scope, request) =>
    service.instructions(scope, requireChange(request), requireArgument(request, 0)),
  validate: (service, scope, request) =>
    service.validate(scope, requireChange(request), requireArgument(request, 0)),
};

/**
 * Stable bridge-level code for an operation failure that carries no more
 * specific stable code. The envelope contract requires every structured
 * error to expose a stable code; engine and core errors supply their own.
 */
const WORKFLOW_OPERATION_FAILED_ERROR_CODE = "WORKFLOW_OPERATION_FAILED";

/** The output and failure-reporting ports of one bridge invocation. */
export interface WorkflowBridgeDeps {
  /** The core workflow service every executable operation delegates to. */
  readonly service: WorkflowService;
  /** stdout writer; successful envelopes are printed here. */
  readonly stdout: (chunk: string) => void;
  /** stderr writer; error envelopes and actionable errors are printed here. */
  readonly stderr: (chunk: string) => void;
  /** Reports that the current invocation failed and must exit non-zero. */
  readonly markFailed: () => void;
}

/**
 * Builds the workflow service for one invocation.
 *
 * An injected engine (the test substitution seam) is used when present;
 * otherwise the default engine is composed here through the engine package's
 * public contract. Configuration-driven engine selection is composed by the
 * initialization flow, which owns reading the authoritative project config.
 */
export function createWorkflowService(
  engine?: WorkflowEngine,
): WorkflowService {
  return new WorkflowService(engine ?? new OpenSpecEngine());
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
      .option("--json", "emit the versioned JSON envelope (the default output)");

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
      const request: WorkflowOperationRequest = {
        args: actionArgs.slice(0, -1).map(String),
        options: invokedCommand.opts() as { change?: string },
      };
      await executeOperation(definition.name, request, deps);
    });
  }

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
    const scope = await deps.service.resolveScope({});
    const data = await executor(deps.service, scope, request);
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