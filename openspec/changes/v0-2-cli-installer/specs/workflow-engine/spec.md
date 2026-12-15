## Purpose

Defines the WorkflowEngine abstraction and core workflow service that separate lifecycle policy from workflow-backend execution.

## ADDED Requirements

### Requirement: WorkflowEngine interface exists
The Goulart core SHALL define a `WorkflowEngine` interface that abstracts workflow-backend operations.

#### Scenario: Interface defined
- **WHEN** the core package is imported
- **THEN** a `WorkflowEngine` type or interface is exported with these methods:
  - `prepareBackend(root)` — create or reconcile backend-owned configuration and assets
  - `createChange(name, schemaName)` — scaffold a new change from a schema
  - `listChanges()` — return all changes with structural status
  - `getStatus(changeName)` — return the artifact dependency graph and completion state
  - `getInstructions(changeName, artifactId)` — return enriched instructions for artifact generation
  - `validateArtifact(changeName, artifactId)` — validate artifact structure and dependency state
  - `archiveChange(changeName)` — archive a completed change and sync delta specs

### Requirement: Core workflow service owns lifecycle sequencing
The core SHALL expose a workflow service that sequences engine primitives according to Goulart lifecycle policy. Backend interfaces SHALL NOT own Goulart stage sequencing.

#### Scenario: Engine delegation
- **WHEN** a lifecycle operation requires workflow execution
- **THEN** the operation is delegated to the configured `WorkflowEngine` implementation through the core service

#### Scenario: Backend primitive terminology
- **WHEN** the engine contract is reviewed
- **THEN** it defines backend primitives rather than plan, review, apply, verify, and archive methodology stages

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

### Requirement: A different backend remains viable
The public CLI and adapter contracts SHALL remain usable when the OpenSpec implementation is replaced by another `WorkflowEngine` implementation.

#### Scenario: Mock engine substitution
- **WHEN** a test substitutes a mock engine for OpenSpec
- **THEN** the CLI and adapter bridge continue to expose the same operation and result contracts
