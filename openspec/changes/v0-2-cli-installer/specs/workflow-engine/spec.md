## Purpose

Defines the WorkflowEngine abstraction, explicit scope propagation, versioned operation contracts, and core workflow service that separate lifecycle policy from workflow-backend execution.

## ADDED Requirements

### Requirement: WorkflowEngine interface exists
The Goulart core SHALL define a `WorkflowEngine` interface that abstracts workflow-backend operations.

#### Scenario: Interface defined
- **WHEN** the core package is imported
- **THEN** a `WorkflowEngine` type or interface is exported with these methods:
  - `resolveScope(input)` — resolve the authoritative planning root and optional registered store
  - `prepareBackend(scope)` — create or reconcile backend-owned configuration and assets
  - `getContext(scope)` — return the resolved planning root, project context/rules, store selection, and planning-home information
  - `listStores(scope)` — return registered backend stores
  - `createChange(scope, name, schemaName)` — scaffold a new change from a schema
  - `listChanges(scope)` — return all changes with structural status
  - `getStatus(scope, changeName)` — return the artifact dependency graph and completion state, including resolved output paths and action context
  - `getInstructions(scope, changeName, artifactId)` — return enriched instructions, template, context, rules, and dependency information
  - `validateArtifact(scope, changeName, artifactId)` — compose artifact readiness from the backend status graph with strict change/delta-spec validation
  - `archiveChange(scope, changeName)` — archive a completed change, sync delta specs, and return a structured archive result

### Requirement: Root and store scope are resolved once and propagated
Every workflow operation SHALL execute against one resolved `WorkflowScope` containing the authoritative `rootPath` and optional `storeId`. The bridge SHALL resolve the scope from the current directory or explicit `--dir` and explicit `--store`, then pass that same scope to every operation.

#### Scenario: Explicit root is propagated
- **WHEN** a bridge operation is invoked with `--dir /path/to/planning-home`
- **THEN** every backend operation executes with `/path/to/planning-home` as its root

#### Scenario: Explicit store is propagated
- **WHEN** a registered store is selected and a bridge operation is invoked
- **THEN** every backend operation receives that store id, including create, list, status, instructions, validation, lifecycle, and archive

#### Scenario: Missing root is reported
- **WHEN** scope resolution finds no authoritative planning root
- **THEN** the operation returns a structured `NO_SCOPE` error and performs no backend mutation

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

#### Scenario: Planning stage
- **WHEN** a required planning artifact is incomplete or no change exists
- **THEN** the lifecycle decision reports `planning` and identifies the plan action as allowed

#### Scenario: Plan-review stage
- **WHEN** proposal, specs, and design are complete but the plan-review gate does not permit progression
- **THEN** the lifecycle decision reports `plan-review` and identifies the plan-review action as the only allowed next Goulart action

#### Scenario: Planning-complete decision
- **WHEN** the review and human gate permit progression, test-plan and tasks are complete, and no task is checked
- **THEN** the lifecycle decision reports `planning-complete` and identifies the apply action as the next stage

#### Scenario: Implementation stage
- **WHEN** at least one implementation task is checked and at least one remains pending
- **THEN** the lifecycle decision reports `implementation` and identifies the apply action as allowed

#### Scenario: Code-review stage
- **WHEN** every implementation task is checked but code review does not permit verification
- **THEN** the lifecycle decision reports `code-review` and does not permit verify

#### Scenario: Verification stage
- **WHEN** code review permits verification but no fresh permitting verify result exists
- **THEN** the lifecycle decision reports `verification` and identifies the verify action as allowed

#### Scenario: Archive-ready decision
- **WHEN** verify records `PASS` and a fresh result, but archive has not completed
- **THEN** the lifecycle decision reports `archive-ready` and identifies the archive action

#### Scenario: Archived stage
- **WHEN** the engine returns a successful archive result
- **THEN** the lifecycle decision reports `archived`

### Requirement: Mutating operations enforce lifecycle gates
The core SHALL expose one `assertAllowed` gate check used before a mutating workflow operation. `create` SHALL be permitted only in `planning`, `archive` SHALL be permitted only in `archive-ready`, and `prepare` SHALL remain an idempotent setup operation outside the change lifecycle.

#### Scenario: Premature create is rejected
- **WHEN** a create operation is requested outside the `planning` stage
- **THEN** the operation returns a stable `GATE_BLOCKED` error and creates no change

#### Scenario: Premature archive is rejected
- **WHEN** an archive operation is requested before a fresh `PASS` verification result
- **THEN** the operation returns a stable `GATE_BLOCKED` error and performs no backend archive mutation

#### Scenario: Blocked operation reports unresolved gates
- **WHEN** `assertAllowed` rejects an operation
- **THEN** the error data identifies the current stage and the unresolved gate ids

### Requirement: Lifecycle evidence is recognized deterministically
The core SHALL derive lifecycle evidence from canonical task checkbox state and the recorded markers in `plan-review.md`, `code-review.md`, and `verify.md`. Missing, ambiguous, or malformed evidence SHALL be an unresolved gate and SHALL NOT be inferred as acceptance.

#### Scenario: Plan-review evidence recognized
- **WHEN** the plan-review artifact records a review verdict, human disposition, required-change state, and override evidence
- **THEN** the lifecycle evaluator uses those recorded values to determine whether the planning gate permits progression

#### Scenario: Code-review evidence recognized
- **WHEN** the code-review artifact records findings, human triage, blocking conditions, verdict, and required-change state
- **THEN** the lifecycle evaluator uses those recorded values to determine whether verification is permitted

#### Scenario: Verify evidence recognized
- **WHEN** the verify artifact records a decision, blocking/warning counts, and freshness result
- **THEN** the lifecycle evaluator uses only a consistent `PASS` with fresh evidence to permit archive

#### Scenario: Malformed evidence is unresolved
- **WHEN** a required review or verify marker is missing, blank, conflicting, or malformed
- **THEN** the lifecycle decision lists the malformed evidence as an unresolved gate

#### Scenario: Revision freshness is evidence-based
- **WHEN** review freshness is evaluated
- **THEN** the core compares repository revision/diff evidence or uses conservative semantic fallback and never uses filesystem timestamps as proof

### Requirement: STOP is not an automatic transition
The core SHALL report lifecycle decisions without creating, modifying, or advancing any lifecycle artifact.

#### Scenario: Decision does not mutate artifacts
- **WHEN** a lifecycle decision is produced
- **THEN** the decision read leaves tasks, reviews, verification, and backend change artifacts byte-identical

### Requirement: Core does not call a backend directly
Once the engine boundary exists, Goulart core, CLI, and agent adapters SHALL NOT invoke `openspec` commands directly or import backend internals.

#### Scenario: No direct OpenSpec calls in source
- **WHEN** the core, CLI, and adapter source trees are inspected
- **THEN** no file contains direct `openspec` CLI invocation or an import of OpenSpec internals

#### Scenario: No direct OpenSpec calls in installed assets
- **WHEN** all installed Goulart skill, command, schema, and template instruction payloads are scanned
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
The core SHALL export a versioned envelope and operation-specific data types for context, stores, create, list, status, instructions, validation, lifecycle, and archive. Contract version 1 SHALL freeze the required payload fields defined by the design, and golden JSON fixtures SHALL lock those shapes.

#### Scenario: Context data contract
- **WHEN** a context operation succeeds
- **THEN** its data contains the resolved root, planning home, project context/rules, store selection, and backend identity in the contract-version-1 shape

#### Scenario: Archive data contract
- **WHEN** an archive operation succeeds
- **THEN** its data contains the change name, archived destination, spec-sync result, completion status, and warnings in the contract-version-1 shape

#### Scenario: Lifecycle data contract
- **WHEN** a lifecycle operation succeeds
- **THEN** its data contains the change name, stage, allowed actions, unresolved gates, and evidence summary in the contract-version-1 shape

#### Scenario: Golden fixtures preserve the contract
- **WHEN** the core contract tests run
- **THEN** the versioned golden fixtures match the exported operation data types and envelope

### Requirement: A different backend remains viable
The workflow service and bridge SHALL depend only on the `WorkflowEngine` contract.

#### Scenario: A different backend remains viable
- **WHEN** a test substitutes a mock engine for OpenSpec
- **THEN** the CLI and adapter bridge continue to expose the same operation, envelope, scope, and result contracts
