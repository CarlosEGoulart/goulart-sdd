## Purpose

Defines the Goulart-owned project configuration and state layout, separate from agent-specific and backend-owned files.

## ADDED Requirements

### Requirement: Goulart configuration directory
Goulart SDD SHALL use `.goulart/` as its project-owned configuration directory.

#### Scenario: Directory created on init
- **WHEN** `goulart init` completes
- **THEN** `.goulart/` exists at the repository root

#### Scenario: Directory not created outside init
- **WHEN** any Goulart command other than `init` is run
- **THEN** no `.goulart/` directory is created if it does not already exist

### Requirement: Configuration file format
The `.goulart/config.yaml` file SHALL contain the schema reference, selected agent, adapter version, and workflow engine identifier.

#### Scenario: Valid config structure
- **WHEN** `.goulart/config.yaml` is read
- **THEN** it contains at minimum non-empty `schema`, `agent`, `adapterVersion`, and `workflowEngine` fields

### Requirement: Goulart configuration is authoritative
The core SHALL read agent and engine selection from `.goulart/config.yaml`. Backend-owned configuration SHALL NOT override those values.

#### Scenario: Backend config does not select the engine
- **WHEN** `.goulart/config.yaml` selects an engine and backend-owned configuration differs
- **THEN** the core uses the engine selected in `.goulart/config.yaml`

#### Scenario: Installed adapter resolves through Goulart
- **WHEN** an installed skill requests backend context
- **THEN** the workflow bridge reads Goulart-owned configuration rather than requiring the skill to read backend configuration directly

### Requirement: Backend-owned state remains separate
Backend-owned files SHALL be managed only by the selected workflow engine and SHALL remain distinct from both `.goulart/` and `.opencode/`.

#### Scenario: Backend preparation ownership
- **WHEN** backend files are created or reconciled
- **THEN** the operation is performed by the engine and no OpenCode adapter code contains a backend-specific path

### Requirement: Configuration is human-readable
The `.goulart/config.yaml` file SHALL be plain YAML that a developer can read and edit by hand.

#### Scenario: Hand-editable
- **WHEN** a developer edits `.goulart/config.yaml` manually
- **THEN** subsequent Goulart commands respect the edited values without corruption
