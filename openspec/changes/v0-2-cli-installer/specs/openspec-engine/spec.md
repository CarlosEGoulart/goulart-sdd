## Purpose

Implements the OpenSpec backend behind the WorkflowEngine interface for v0.2.

## ADDED Requirements

### Requirement: OpenSpecEngine implements WorkflowEngine
An `OpenSpecEngine` class or module SHALL implement the `WorkflowEngine` interface.

#### Scenario: Engine instantiation
- **WHEN** the system resolves the workflow engine from config
- **THEN** it creates an `OpenSpecEngine` instance when the config specifies `openspec`

### Requirement: OpenSpec dependency is pinned and installed by npm
The published CLI SHALL declare `@fission-ai/openspec` at exact version `1.13.0` as a runtime dependency, and the engine SHALL resolve that installed backend dependency. The dependency SHALL NOT be copied or vendored into the `goulart-sdd` tarball.

#### Scenario: Backend dependency available
- **WHEN** the packaged CLI prepares or queries the OpenSpec backend
- **THEN** it invokes the installed OpenSpec 1.13.0 dependency without requiring a separate global installation

#### Scenario: Backend dependency cannot be resolved
- **WHEN** the required OpenSpec package is unavailable
- **THEN** the engine returns a clear error identifying the required backend dependency and version

#### Scenario: Backend dependency version mismatch
- **WHEN** the resolved OpenSpec package version is not `1.13.0`
- **THEN** the engine refuses to execute it and reports the expected and actual versions

### Requirement: OpenSpecEngine prepares backend-owned assets
The engine SHALL create or reconcile the backend configuration and SHALL install the Goulart schema and templates required by the selected backend. It SHALL use direct reconciliation and SHALL NOT run `openspec init` against an existing root.

#### Scenario: Backend prepared
- **WHEN** `prepareBackend` completes successfully
- **THEN** backend configuration exists, the Goulart schema is resolvable, its templates are available, and `openspec schema validate goulart-sdd --json` succeeds

#### Scenario: Backend preparation is idempotent
- **WHEN** backend preparation runs twice without user changes
- **THEN** the resulting backend-owned files are byte-identical

#### Scenario: User backend context preserved
- **WHEN** backend-owned configuration contains user-authored context or rules
- **THEN** preparation preserves those values while reconciling the schema selection and required assets

#### Scenario: User backend operations preserved
- **WHEN** backend-owned configuration contains user-authored operations or other unmanaged keys
- **THEN** preparation preserves those values

#### Scenario: Existing legacy content is not removed
- **WHEN** backend preparation runs in a root that already contains OpenSpec files
- **THEN** it does not execute backend initialization cleanup or migration and does not remove existing content

### Requirement: OpenSpecEngine delegates backend operations
The `OpenSpecEngine` SHALL delegate scope resolution, context, store discovery, create, list, status, instructions, validation, and archive operations to the OpenSpec CLI. Every delegated command SHALL execute with the resolved scope root as its working directory and SHALL preserve the resolved store id when present.

#### Scenario: Scope resolution delegation
- **WHEN** scope resolution is invoked with a requested directory or store
- **THEN** `OpenSpecEngine` executes the corresponding OpenSpec context/store discovery command and returns the authoritative root and optional store id

#### Scenario: Context delegation
- **WHEN** a context or store-discovery operation is invoked
- **THEN** `OpenSpecEngine` executes the corresponding OpenSpec command in the resolved scope and normalizes the result into the core context/store contracts without inventing unavailable fields

#### Scenario: Change creation delegation
- **WHEN** a change creation operation is invoked
- **THEN** `OpenSpecEngine` executes the corresponding OpenSpec command in the resolved scope and returns its result

#### Scenario: Instructions delegation
- **WHEN** an instructions operation is invoked
- **THEN** `OpenSpecEngine` returns the enriched instruction, template, context, rules, and dependency information required by the skills in the core-defined normalized shape

#### Scenario: Archive delegation
- **WHEN** an archive operation is invoked after preflight succeeds
- **THEN** `OpenSpecEngine` executes the single OpenSpec archive operation in the resolved scope and returns the core archive result shape including available spec-sync totals

### Requirement: OpenSpec is executed deterministically
The engine SHALL execute the installed OpenSpec package entrypoint with the current Node executable, an argument array, no shell, and the resolved scope root as its working directory. It SHALL NOT require a global executable or `node_modules/.bin` PATH entry.

#### Scenario: Global OpenSpec is absent
- **WHEN** no global `openspec` executable is available on PATH
- **THEN** the engine still resolves and executes the installed package dependency

#### Scenario: Process arguments are safe
- **WHEN** the engine starts an OpenSpec command
- **THEN** it passes arguments as an array without shell interpolation and uses the resolved root as the child process working directory

### Requirement: Artifact validation is an explicit composition
OpenSpec 1.13.0 SHALL NOT be represented as providing artifact-specific validation for proposal, design, review, or task Markdown. `validateArtifact` SHALL combine backend status readiness for the requested artifact with strict change/delta-spec validation and SHALL expose those outcomes separately.

#### Scenario: Artifact is ready and delta specs are valid
- **WHEN** the requested artifact exists with satisfied dependencies and strict change validation succeeds
- **THEN** the result reports `artifactReady: true` and `deltaSpecsValid: true`

#### Scenario: Artifact is not ready
- **WHEN** the requested artifact is missing or has an unsatisfied dependency
- **THEN** the result reports `artifactReady: false` and identifies the readiness issue

#### Scenario: Delta specs are invalid
- **WHEN** strict change validation reports invalid delta specs
- **THEN** the result reports `deltaSpecsValid: false` and includes the validation issues

#### Scenario: Invalid validation JSON is not a transport failure
- **WHEN** the validation command exits non-zero but returns a valid JSON validation report
- **THEN** the engine parses that report as a validation result rather than a process-transport error

### Requirement: OpenSpec-specific paths are isolated
OpenSpec-specific file paths, formats, and process execution SHALL NOT leak into core, CLI, or OpenCode adapter code.

#### Scenario: Path isolation
- **WHEN** core or adapter code references workflow files
- **THEN** references go through the engine interface rather than direct `openspec/` paths

#### Scenario: Process isolation
- **WHEN** core, CLI, or adapter code is inspected for process execution
- **THEN** only the engine package contains the OpenSpec process invocation

### Requirement: Archive has one production route
The installed Goulart archive stage SHALL delegate through the workflow bridge to the engine and SHALL NOT require the upstream `openspec-archive-change` skill. The engine SHALL NOT execute a separate spec-sync command because OpenSpec archive performs synchronization internally.

#### Scenario: Archive without upstream skill
- **WHEN** an initialized target contains only the Goulart runtime
- **THEN** the archive stage remains available through the engine-backed bridge

#### Scenario: Archive preflight blocks incomplete work
- **WHEN** tasks are incomplete or strict change validation fails
- **THEN** the engine does not execute the archive operation and reports the blocking preflight condition

#### Scenario: No separate sync operation
- **WHEN** archive completes
- **THEN** the engine reports the archive output and available sync totals without invoking a nonexistent separate sync command
