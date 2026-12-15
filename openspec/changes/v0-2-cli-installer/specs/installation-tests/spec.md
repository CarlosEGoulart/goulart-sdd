## Purpose

Provides automated unit, architecture, package, and temporary-repository E2E validation for installation and runtime behavior.

## ADDED Requirements

### Requirement: Init works in a temporary repository
The installation SHALL be testable by initializing Goulart in a temporary git repository.

#### Scenario: E2E init in temp repo
- **WHEN** the test creates a temporary git repository and runs `goulart init --agent opencode`
- **THEN** the repository contains the complete runtime manifest, including `.goulart/config.yaml`, OpenCode commands and skills, and backend assets

### Requirement: Init is idempotent in tests
Running init twice in the same temporary repository SHALL produce identical results.

#### Scenario: Idempotent re-init
- **WHEN** the test runs `goulart init --agent opencode` twice in the same temp repo
- **THEN** all managed files are byte-identical after the second run

### Requirement: Config structure is valid
The installed `.goulart/config.yaml` SHALL parse as valid YAML with required fields.

#### Scenario: Config validation
- **WHEN** init completes in a temp repo
- **THEN** `.goulart/config.yaml` contains `schema`, `agent`, `adapterVersion`, and `workflowEngine` fields with non-empty values

### Requirement: Adapter files match package source
Installed adapter files SHALL match the canonical packaged payloads for the current package version.

#### Scenario: File integrity
- **WHEN** init installs OpenCode adapter files
- **THEN** each installed file matches the corresponding canonical payload bundled in the package

### Requirement: Architecture boundaries are tested
The test suite SHALL detect direct backend execution or backend imports in core, CLI, adapter source, or installed Goulart skills.

#### Scenario: Boundary violation detected
- **WHEN** the architecture test scans a fixture containing a direct `openspec` invocation outside the engine
- **THEN** the test fails with the violating file and line identified

#### Scenario: Clean boundary passes
- **WHEN** the architecture test scans the production source and installed assets
- **THEN** no boundary violation is reported

### Requirement: Workflow bridge is exercised in an initialized repository
The E2E suite SHALL exercise backend-neutral workflow operations in an initialized temporary repository.

#### Scenario: Create and inspect a change
- **WHEN** the test invokes the workflow bridge to create, list, inspect, and validate a change
- **THEN** each operation returns a successful structured result and the Goulart schema is resolved

### Requirement: Archive delegation is tested
The E2E suite SHALL verify that the initialized runtime can archive through the workflow bridge without an upstream archive skill.

#### Scenario: Archive through engine
- **WHEN** the test archives a completed fixture through `goulart workflow archive`
- **THEN** the engine performs the backend archive and the runtime contains no upstream archive-skill dependency

### Requirement: Package-tarball installation is tested
The test suite SHALL pack, install, and execute the CLI from the generated tarball in an isolated location.

#### Scenario: Packed CLI executes
- **WHEN** the isolated packed binary runs `--version` and `init --help`
- **THEN** both commands succeed using only packaged files

### Requirement: CI runs the complete validation suite
The repository SHALL provide a CI workflow that runs unit tests, architecture tests, E2E tests, package smoke tests, and OpenSpec validation.

#### Scenario: CI validation workflow
- **WHEN** the repository's CI workflow runs on a pull request
- **THEN** the complete validation suite is executed and failures produce a non-zero check result
