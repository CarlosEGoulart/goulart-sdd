## Purpose

Defines the public CLI interface for Goulart SDD — command names, flags, output format, error behavior, and the stable adapter bridge used by installed Goulart skills.

## ADDED Requirements

### Requirement: CLI package is installable via npm
The `goulart-sdd` npm package SHALL be installable via `npm install -g goulart-sdd` or `npx goulart-sdd`. The npm package name SHALL be `goulart-sdd`, and the CLI binary it provides SHALL be `goulart`.

#### Scenario: Global install
- **WHEN** a user installs the packed `goulart-sdd` tarball globally
- **THEN** the `goulart` command is available on PATH and `goulart --version` succeeds

#### Scenario: npx execution
- **WHEN** a user runs `npx goulart-sdd init --agent opencode` using the packed tarball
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
The `goulart workflow` command group SHALL expose `prepare`, `create`, `list`, `status`, `instructions`, `validate`, and `archive` operations. Each operation SHALL delegate to the core workflow service and SHALL support deterministic JSON output for adapter consumption.

#### Scenario: Workflow status in JSON
- **WHEN** an installed adapter runs `goulart workflow status --change <name> --json`
- **THEN** the CLI prints the backend-neutral status document and exits with code 0

#### Scenario: Workflow archive
- **WHEN** an installed adapter runs `goulart workflow archive --change <name> --json`
- **THEN** the CLI delegates archive through the configured engine and prints a JSON result

#### Scenario: Unsupported workflow operation
- **WHEN** an adapter requests an operation outside the documented set
- **THEN** the CLI prints an error listing supported operations and exits with code 1

### Requirement: Human workflow does not require raw backend commands
The documented human workflow SHALL use `goulart init` and installed `goulart-*` commands. Raw `opsx-*` commands SHALL NOT be required or recommended as the normal Goulart user interface.

#### Scenario: Documentation workflow commands
- **WHEN** the README command reference is inspected
- **THEN** the normal workflow uses Goulart commands and does not require `opsx-*` commands
