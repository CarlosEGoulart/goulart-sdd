## Purpose

Provides automated unit, architecture, package, registry, and temporary-repository E2E validation for installation and runtime behavior.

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
The test suite SHALL detect direct backend execution or backend imports in core, CLI, adapter source, or installed Goulart runtime instructions, including the five skills, commands, schema, and templates.

#### Scenario: Boundary violation detected
- **WHEN** the architecture test scans a fixture containing a direct `openspec` invocation outside the engine
- **THEN** the test fails with the violating file and line identified

#### Scenario: Clean boundary passes
- **WHEN** the architecture test scans the production source and installed runtime assets
- **THEN** no boundary violation is reported

#### Scenario: Internal workspaces are bundled
- **WHEN** the published manifest and bundle are inspected
- **THEN** the package does not require separately published internal workspace packages

### Requirement: The bridge remains callable after initialization exits
The E2E suite SHALL invoke the installed bridge from a new process after the one-shot initialization process has exited. Pre-publication evidence SHALL use a deterministic loopback npm registry and an isolated npm cache; post-publication evidence SHALL use the public registry.

#### Scenario: Persistent bridge process in local registry
- **WHEN** the E2E test completes initialization against the local test registry and starts a separate bridge process
- **THEN** the unchanged pinned locator resolves from that registry and returns a successful versioned response

#### Scenario: Persistent bridge process in public registry
- **WHEN** the public package has been published and a separate bridge process uses the default registry and a fresh cache
- **THEN** the unchanged pinned locator resolves from the public registry and returns a successful versioned response

### Requirement: Workflow bridge is exercised in an initialized repository
The E2E suite SHALL exercise context, store discovery, create, list, status, instructions, validation, lifecycle, and archive operations in an initialized temporary repository.

#### Scenario: Create and inspect a change
- **WHEN** the test invokes the workflow bridge to create, list, inspect, and validate a change
- **THEN** each operation returns a successful structured result and the Goulart schema is resolved

#### Scenario: Explicit scope is preserved
- **WHEN** the test invokes bridge operations with an explicit root and registered store
- **THEN** every operation uses that resolved scope without falling back to the current directory or default store

#### Scenario: Lifecycle decision
- **WHEN** the test invokes the lifecycle operation for an initialized change
- **THEN** the result identifies the current stage, unresolved gates, and allowed next Goulart actions

#### Scenario: Premature archive is blocked
- **WHEN** the test requests archive before a fresh permitting verification result
- **THEN** the bridge returns a stable `GATE_BLOCKED` error and the backend change is not archived

### Requirement: Archive delegation is tested
The E2E suite SHALL verify that the initialized runtime can archive through the workflow bridge without an upstream archive skill.

#### Scenario: Archive through engine
- **WHEN** the test archives a completed fixture through `goulart workflow archive`
- **THEN** the engine performs the single backend archive operation and the runtime contains no upstream archive-skill dependency

### Requirement: Backend preparation is tested against existing roots
The E2E suite SHALL prove that initialization in an existing OpenSpec root does not invoke backend cleanup or migration and preserves user-authored backend configuration.

#### Scenario: Existing backend root is preserved
- **WHEN** the test initializes a temp repo that already contains OpenSpec files and user configuration
- **THEN** existing unmanaged content remains and backend preparation reconciles only managed fields and assets

### Requirement: Package-tarball installation is tested
The test suite SHALL pack, install, and execute the CLI from the generated tarball in an isolated location.

#### Scenario: Packed CLI executes
- **WHEN** the isolated packed binary runs `--version` and `init --help`
- **THEN** both commands succeed using only packaged files

#### Scenario: Packed CLI resolves the backend dependency
- **WHEN** the isolated packed installation executes a backend-dependent command without a global OpenSpec executable
- **THEN** it resolves and executes the declared `@fission-ai/openspec@1.13.0` dependency

### Requirement: Registry publication is verified after release
The release process SHALL verify the public npm artifact after publication.

#### Scenario: Published package verified
- **WHEN** version `0.2.0` has been published
- **THEN** registry metadata and an isolated registry install expose the expected executable and runtime requirement

### Requirement: CI runs the complete validation suite
The repository SHALL provide a CI workflow that runs unit tests, architecture tests, E2E tests, package smoke tests, and OpenSpec validation on Node.js 20.19 or newer.

#### Scenario: CI validation workflow
- **WHEN** the repository's CI workflow runs on a pull request
- **THEN** the complete validation suite is executed and failures produce a non-zero check result

#### Scenario: CI scope is validation-only
- **WHEN** the CI workflow configuration is inspected
- **THEN** it does not configure branch protection, required checks, automatic merge, or other broader merge enforcement
