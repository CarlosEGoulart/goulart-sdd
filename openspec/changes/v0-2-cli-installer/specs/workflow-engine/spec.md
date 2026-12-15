## Purpose

Defines the WorkflowEngine abstraction, versioned operation contracts, and core workflow service that separate lifecycle policy from workflow-backend execution.

## ADDED Requirements

### Requirement: WorkflowEngine interface exists
The Goulart core SHALL define a `WorkflowEngine` interface that abstracts workflow-backend operations.

#### Scenario: Interface defined
- **WHEN** the core package is imported
- **THEN** a `WorkflowEngine` type or interface is exported with these methods:
  - `prepareBackend(root)` — create or reconcile backend-owned configuration and assets
  - `getContext(storeId)` — return the resolved planning root, project context/rules, store selection, and planning-home information
  - `listStores()` — return registered backend stores
  - `createChange(name, schemaName)` — scaffold a new change from a schema
  - `listChanges()` — return all changes with structural status
  - `getStatus(changeName)` — return the artifact dependency graph and completion state, including resolved output paths and action context
  - `getInstructions(changeName, artifactId)` — return enriched instructions, template, context, rules, and dependency information
  - `validateArtifact(changeName, artifactId)` — validate artifact structure and dependency state
  - `archiveChange(changeName)` — archive a completed change, sync delta specs, and return a structured result

### Requirement: Core workflow service owns lifecycle sequencing
The core SHALL expose a workflow service that evaluates a versioned lifecycle state model and sequences engine primitives according to Goulart lifecycle policy. Backend interfaces SHALL NOT own Goulart stage sequencing.

#### Scenario: Engine delegation
- **WHEN** a lifecycle operation requires workflow execution
- **THEN** the operation is delegated to the configured `WorkflowEngine` implementation through the core service

#### Scenario: Backend primitive terminology
- **WHEN** the engine contract is reviewed
- **THEN** it defines backend primitives rather than plan, review, apply, verify, and archive methodology stages

### Requirement: Lifecycle stages and transitions are explicit
The core SHALL define the stages `planning`, `plan-review`, `planning-complete`, `implementation`, `code-review`, `verification`, `archive-ready`, and `archived`, together with the artifact and evidence conditions required for each transition.

#### Scenario: Initial planning decision
- **WHEN** proposal, specs, and design are complete but no current plan-review evidence permits continuation
- **THEN** the lifecycle decision reports `plan-review` as the current stage and identifies the plan-review action as the only allowed next Goulart action

#### Scenario: Planning complete decision
- **WHEN** the review and human gate permit progression and test-plan and tasks are complete
- **THEN** the lifecycle decision reports `planning-complete` and identifies the apply action as the next stage

#### Scenario: Implementation complete decision
- **WHEN** every implementation task is complete
- **THEN** the lifecycle decision reports `code-review` and does not permit verify before code-review evidence exists

#### Scenario: Archive-ready decision
- **WHEN** code-review and verification evidence permit archive
- **THEN** the lifecycle decision reports `archive-ready` and identifies the archive action

#### Scenario: STOP is not an automatic transition
- **WHEN** the lifecycle decision is produced
- **THEN** producing it does not create, modify, or advance any lifecycle artifact

### Requirement: Core does not call a backend directly
Once the engine boundary exists, Goulart core, CLI, and agent adapters SHALL NOT invoke `openspec` commands directly or import backend internals.

#### Scenario: No direct OpenSpec calls in source
- **WHEN** the core, CLI, and adapter source trees are inspected
- **THEN** no file contains direct `openspec` CLI invocation or an import of OpenSpec internals

#### Scenario: No direct OpenSpec calls in installed assets
- **WHEN** all installed Goulart skill payloads are scanned
- **THEN** no file contains a direct `openspec` CLI invocation

### Requirement: Engine is configurable
The workflow engine implementation SHALL be configurable via `.goulart/config.yaml`.

#### Scenario: Engine field present
- **WHEN** `.goulart/config.yaml` is read
- **THEN** it contains a `workflowEngine` field identifying the active engine

#### Scenario: Default engine
- **WHEN** no `workflowEngine` field is present
- **THEN** the system defaults to `openspec` for v0.2

### Requirement: Adapter bridge is backend-neutral
The CLI workflow bridge SHALL delegate every operation to the core service and SHALL NOT expose backend-specific commands or paths.

#### Scenario: Bridge delegates through core
- **WHEN** any `goulart workflow` operation is invoked
- **THEN** the CLI calls the core service and returns the engine result

### Requirement: Operation contracts are versioned and backend-neutral
The core SHALL export a versioned envelope and operation-specific data types for context, stores, create, list, status, instructions, validation, lifecycle, and archive.

#### Scenario: Context data contract
- **WHEN** a context operation succeeds
- **THEN** its data contains the resolved root, planning home, project context/rules, and store selection in the core-defined shape

#### Scenario: Archive data contract
- **WHEN** an archive operation succeeds
- **THEN** its data contains the change name, archived destination, spec-sync result, and completion status in the core-defined shape

#### Scenario: A different backend remains viable
- **WHEN** a test substitutes a mock engine for OpenSpec
- **THEN** the CLI and adapter bridge continue to expose the same operation, envelope, and result contracts
