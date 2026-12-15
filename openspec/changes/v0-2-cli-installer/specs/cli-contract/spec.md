## Purpose

Defines the public CLI interface for Goulart SDD — command names, flags, output format, error behavior, runtime compatibility, and the versioned adapter bridge used by installed Goulart skills.

## ADDED Requirements

### Requirement: Supported Node.js runtime
The CLI and published package SHALL support Node.js `>=20.19.0` and SHALL reject an unsupported runtime with an actionable error before performing initialization or workflow operations.

#### Scenario: Supported runtime
- **WHEN** the CLI starts on Node.js 20.19.0 or newer
- **THEN** command execution is allowed

#### Scenario: Unsupported runtime
- **WHEN** the CLI starts on a Node.js version older than 20.19.0
- **THEN** it prints the required Node.js range and exits with code 1

### Requirement: CLI package is installable via npm
The `goulart-sdd` npm package SHALL be installable via `npm install -g goulart-sdd` or `npx goulart-sdd`. The npm package name SHALL be `goulart-sdd`, the published version SHALL be `0.2.0`, and the CLI binary it provides SHALL be `goulart`.

#### Scenario: Global install
- **WHEN** a user installs the packed `goulart-sdd` tarball globally
- **THEN** the `goulart` command is available on PATH and `goulart --version` succeeds

#### Scenario: npx execution
- **WHEN** a user runs `npx goulart-sdd init --agent opencode` using the published package
- **THEN** the init command executes without a separate global Goulart or OpenSpec installation

### Requirement: CLI exposes the Goulart command surface
The CLI SHALL expose a `goulart` command with the public `init` subcommand and the machine-oriented `workflow` subcommand group.

#### Scenario: Help output
- **WHEN** a user runs `goulart --help`
- **THEN** the CLI prints `init` and `workflow`, with a brief description of each

#### Scenario: Version output
- **WHEN** a user runs `goulart --version`
- **THEN** the CLI prints the current package version

### Requirement: CLI reports errors clearly
The CLI SHALL print actionable error messages to stderr and exit with a non-zero code on failure.

#### Scenario: Unknown subcommand
- **WHEN** a user runs `goulart unknown-cmd`
- **THEN** the CLI prints an error listing available commands and exits with code 1

#### Scenario: Missing required input
- **WHEN** a required flag or argument is missing
- **THEN** the CLI prints a message explaining the missing input and exits with code 1

### Requirement: Workflow bridge exposes stable engine operations
The `goulart workflow` command group SHALL expose `prepare`, `context`, `stores`, `create`, `list`, `status`, `instructions`, `validate`, `lifecycle`, and `archive` operations. Each operation SHALL delegate to the core workflow service.

#### Scenario: Complete operation set
- **WHEN** `goulart workflow --help` is executed
- **THEN** it lists all ten supported operations

#### Scenario: Workflow status in JSON
- **WHEN** an installed adapter runs `goulart workflow status --change <name> --json`
- **THEN** the CLI prints the backend-neutral status document and exits with code 0

#### Scenario: Workflow context and stores
- **WHEN** an installed adapter runs `goulart workflow context --json` or `goulart workflow stores --json`
- **THEN** the CLI returns the resolved planning context or registered stores without exposing a backend-specific command

#### Scenario: Workflow scope selection
- **WHEN** an installed adapter runs a workflow operation with `--dir` and/or `--store`
- **THEN** the CLI resolves that root/store once and applies it to the selected backend operation without falling back to the process current directory or default store

#### Scenario: Workflow lifecycle decision
- **WHEN** an installed adapter runs `goulart workflow lifecycle --change <name> --json`
- **THEN** the CLI returns the current lifecycle stage, unresolved gates, and allowed next Goulart actions

#### Scenario: Workflow archive
- **WHEN** an installed adapter runs `goulart workflow archive --change <name> --json`
- **THEN** the CLI delegates archive through the configured engine and prints a structured result

#### Scenario: Unsupported workflow operation
- **WHEN** an adapter requests an operation outside the documented set
- **THEN** the CLI prints an error listing supported operations and exits with code 1

### Requirement: Workflow bridge uses a versioned data contract
Every workflow operation SHALL use a JSON envelope with `contractVersion`, `operation`, `ok`, and either `data` or a structured `error`. The operation data contracts SHALL be exported by the core package and SHALL remain independent of the selected backend.

#### Scenario: Successful response envelope
- **WHEN** a workflow operation succeeds
- **THEN** the response has `contractVersion: 1`, the requested `operation`, `ok: true`, and a typed `data` value

#### Scenario: Error response envelope
- **WHEN** a workflow operation fails
- **THEN** stderr contains `contractVersion: 1`, the requested `operation`, `ok: false`, and an error with a stable code and actionable message

#### Scenario: Backend substitution preserves contract
- **WHEN** a mock engine replaces OpenSpec
- **THEN** the bridge emits the same envelope and operation-specific data shape

#### Scenario: Operation payload shape is frozen
- **WHEN** contract version 1 is implemented
- **THEN** the core exports the documented required fields for context, stores, create, list, status, instructions, validation, lifecycle, and archive and golden fixtures preserve those shapes

### Requirement: Human workflow does not require raw backend commands
The documented human workflow SHALL use `goulart init` and installed `goulart-*` commands. Raw `opsx-*` commands SHALL NOT be required or recommended as the normal Goulart user interface.

#### Scenario: Documentation workflow commands
- **WHEN** the README command reference is inspected
- **THEN** the normal workflow uses Goulart commands and does not require `opsx-*` commands
