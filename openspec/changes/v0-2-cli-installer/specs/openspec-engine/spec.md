## Purpose

Implements the OpenSpec backend behind the WorkflowEngine interface for v0.2.

## ADDED Requirements

### Requirement: OpenSpecEngine implements WorkflowEngine
An `OpenSpecEngine` class or module SHALL implement the `WorkflowEngine` interface.

#### Scenario: Engine instantiation
- **WHEN** the system resolves the workflow engine from config
- **THEN** it creates an `OpenSpecEngine` instance when the config specifies `openspec`

### Requirement: OpenSpec dependency is pinned
The published CLI SHALL depend on `@fission-ai/openspec` version `1.13.0`, and the engine SHALL resolve that packaged backend dependency.

#### Scenario: Backend dependency available
- **WHEN** the packaged CLI prepares or queries the OpenSpec backend
- **THEN** it invokes the bundled OpenSpec 1.13.0 dependency without requiring a separate global installation

#### Scenario: Backend dependency cannot be resolved
- **WHEN** the required OpenSpec package is unavailable
- **THEN** the engine returns a clear error identifying the required backend dependency and version

### Requirement: OpenSpecEngine prepares backend-owned assets
The engine SHALL create or reconcile the backend configuration and SHALL install the Goulart schema and templates required by the selected backend.

#### Scenario: Backend prepared
- **WHEN** `prepareBackend` completes successfully
- **THEN** backend configuration exists, the Goulart schema is resolvable, and its templates are available

#### Scenario: Backend preparation is idempotent
- **WHEN** backend preparation runs twice without user changes
- **THEN** the resulting backend-owned files are byte-identical

### Requirement: OpenSpecEngine delegates backend operations
The `OpenSpecEngine` SHALL delegate create, list, status, instructions, validation, and archive operations to the OpenSpec CLI.

#### Scenario: Change creation delegation
- **WHEN** a change creation operation is invoked
- **THEN** `OpenSpecEngine` executes the corresponding OpenSpec command and returns its result

#### Scenario: Archive delegation
- **WHEN** an archive operation is invoked
- **THEN** `OpenSpecEngine` executes the OpenSpec archive and spec-sync operation and returns the result

### Requirement: OpenSpec-specific paths are isolated
OpenSpec-specific file paths, formats, and process execution SHALL NOT leak into core, CLI, or OpenCode adapter code.

#### Scenario: Path isolation
- **WHEN** core or adapter code references workflow files
- **THEN** references go through the engine interface rather than direct `openspec/` paths

#### Scenario: Process isolation
- **WHEN** core, CLI, or adapter code is inspected for process execution
- **THEN** only the engine package contains the OpenSpec process invocation

### Requirement: Archive has one production route
The installed Goulart archive stage SHALL delegate through the workflow bridge to the engine and SHALL NOT require the upstream `openspec-archive-change` skill.

#### Scenario: Archive without upstream skill
- **WHEN** an initialized target contains only the Goulart runtime
- **THEN** the archive stage remains available through the engine-backed bridge
