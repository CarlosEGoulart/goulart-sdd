/**
 * The single registry of the documented `goulart workflow` operation set.
 *
 * Every consumer of the public operation surface — help listing, input
 * validation, dispatch, and future error reporting — derives from this one
 * table, so the bridge cannot drift from the documented contract. The
 * registry is backend-neutral: it names operations and their declared inputs
 * only, never a concrete workflow backend.
 */

/** The ten documented bridge operations, in contract order. */
export const WORKFLOW_OPERATION_NAMES = [
  "prepare",
  "context",
  "stores",
  "create",
  "list",
  "status",
  "instructions",
  "validate",
  "lifecycle",
  "archive",
] as const;

/** A documented bridge operation name. */
export type WorkflowOperationName = (typeof WORKFLOW_OPERATION_NAMES)[number];

/** How a registered operation is handled by this build of the bridge. */
export type WorkflowOperationExecution =
  /** The operation executes through the core workflow service. */
  | "core-service"
  /**
   * The operation is part of the documented surface but its execution
   * composition (lifecycle-gated mutation) is introduced by a later bridge
   * task; invoking it reports an actionable error instead of mutating.
   */
  | "deferred";

/** One declared input of a workflow operation. */
export type WorkflowOperationInput =
  | {
      readonly kind: "argument";
      readonly valueName: string;
      readonly description: string;
    }
  | {
      readonly kind: "requiredOption";
      readonly flags: string;
      readonly description: string;
    };

/** One documented workflow operation and its public surface. */
export interface WorkflowOperationDefinition {
  readonly name: WorkflowOperationName;
  readonly description: string;
  readonly inputs: readonly WorkflowOperationInput[];
  readonly execution: WorkflowOperationExecution;
}

/** The change-name option shared by every change-scoped operation. */
const CHANGE_OPTION: WorkflowOperationInput = {
  kind: "requiredOption",
  flags: "--change <name>",
  description: "target change name",
};

/**
 * The documented operation definitions, in the order the versioned bridge
 * contract lists them.
 */
export const WORKFLOW_OPERATIONS: readonly WorkflowOperationDefinition[] = [
  {
    name: "prepare",
    description:
      "Prepare or reconcile the workflow backend assets for the resolved scope",
    inputs: [],
    execution: "core-service",
  },
  {
    name: "context",
    description: "Return the resolved planning context for the current scope",
    inputs: [],
    execution: "core-service",
  },
  {
    name: "stores",
    description: "List the workflow stores registered for the resolved scope",
    inputs: [],
    execution: "core-service",
  },
  {
    name: "create",
    description: "Create a new change from the project schema",
    inputs: [
      {
        kind: "argument",
        valueName: "name",
        description: "change name",
      },
    ],
    execution: "core-service",
  },
  {
    name: "list",
    description: "List changes with their structural task status",
    inputs: [],
    execution: "core-service",
  },
  {
    name: "status",
    description: "Return the artifact status graph of a change",
    inputs: [CHANGE_OPTION],
    execution: "core-service",
  },
  {
    name: "instructions",
    description: "Return enriched instructions for one artifact of a change",
    inputs: [
      {
        kind: "argument",
        valueName: "artifact-id",
        description: "artifact identifier",
      },
      CHANGE_OPTION,
    ],
    execution: "core-service",
  },
  {
    name: "validate",
    description: "Validate artifact readiness and delta specs for a change",
    inputs: [
      {
        kind: "argument",
        valueName: "artifact-id",
        description: "artifact identifier",
      },
      CHANGE_OPTION,
    ],
    execution: "core-service",
  },
  {
    name: "lifecycle",
    description: "Return the lifecycle decision for a change",
    inputs: [CHANGE_OPTION],
    execution: "core-service",
  },
  {
    name: "archive",
    description: "Archive a completed change",
    inputs: [CHANGE_OPTION],
    execution: "core-service",
  },
];