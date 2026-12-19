## Purpose

Installs OpenCode-specific adapter files and exposes the core-owned Goulart lifecycle without bypassing the workflow-engine boundary.

## ADDED Requirements

### Requirement: OpenCode adapter files are installed
The OpenCode adapter installer SHALL copy all required Goulart commands and skills into `.opencode/`.

#### Scenario: Commands installed
- **WHEN** the user selects OpenCode during init
- **THEN** `.opencode/commands/` contains `goulart-plan.md`, `goulart-review.md`, `goulart-apply.md`, `goulart-verify.md`, and `goulart-archive.md`

#### Scenario: Skills installed
- **WHEN** the user selects OpenCode during init
- **THEN** `.opencode/skills/` contains the five `goulart-*` skill directories and each contains `SKILL.md`

### Requirement: Adapter assets preserve core ownership
The OpenCode adapter SHALL install core-owned lifecycle and artifact-contract payloads and SHALL NOT define a divergent adapter-specific methodology.

#### Scenario: Core payload installed
- **WHEN** the installed OpenCode skills are compared with the canonical packaged payloads
- **THEN** their methodology content is identical and the adapter only supplies OpenCode-specific paths or wrappers

### Requirement: Installed skills do not invoke the backend directly
Installed Goulart skills SHALL invoke backend operations only through the versioned Goulart package bridge and SHALL NOT contain executable `openspec ...` invocations.

#### Scenario: No raw OpenSpec invocation
- **WHEN** all installed Goulart skill, command, schema, and template instruction files are scanned
- **THEN** no file contains a direct `openspec` command invocation

### Requirement: Installed skills use a persistent pinned bridge invocation
Installed Goulart skills SHALL invoke `goulart-sdd@<adapter-version>` through a non-interactive package runner so that the bridge remains available without a global installation.

#### Scenario: Pinned package invocation
- **WHEN** an installed skill payload is inspected
- **THEN** its backend operations use the adapter version's pinned Goulart package and do not depend on a temporary PATH entry from the init process

### Requirement: Adapter runtime is self-contained
The installed OpenCode runtime SHALL NOT require upstream `openspec-*` skills or `opsx-*` commands for any Goulart lifecycle stage.

#### Scenario: Archive dependency absent
- **WHEN** the installed runtime contains only Goulart commands and skills
- **THEN** the archive stage delegates through the Goulart workflow bridge and remains available

### Requirement: Adapter files are versioned
The installer SHALL record the installed adapter version in `.goulart/config.yaml`.

#### Scenario: Version recorded
- **WHEN** OpenCode adapter files are installed
- **THEN** `.goulart/config.yaml` contains an `adapterVersion` field matching the package version

### Requirement: Existing adapter files are handled safely
The installer SHALL NOT silently overwrite user-modified adapter files.

#### Scenario: Modified file detected
- **WHEN** an adapter file already exists and differs from the package version
- **THEN** the installer prompts the user to choose between overwriting, keeping the existing file, or skipping

### Requirement: OpenCode native locations remain the v0.2 target
The v0.2 OpenCode adapter SHALL install commands under `.opencode/commands` and skills under `.opencode/skills`.

#### Scenario: OpenCode discovery paths
- **WHEN** the initialized target is opened by OpenCode
- **THEN** the installed commands and skills are discoverable from the documented OpenCode V2 project locations
