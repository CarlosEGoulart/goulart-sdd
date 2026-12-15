## Purpose

Implements the `goulart init` command that interactively initializes Goulart SDD in a target repository.

## ADDED Requirements

### Requirement: init command scaffolds the complete Goulart runtime
The `goulart init` command SHALL install Goulart-owned configuration, the selected agent adapter, and the selected workflow engine's required backend assets into the current or specified repository.

#### Scenario: Initialize in current directory
- **WHEN** a user runs `goulart init` in a git repository
- **THEN** the command creates `.goulart/` configuration and installs the complete runtime for the selected coding agent

#### Scenario: Initialize in specified directory
- **WHEN** a user runs `goulart init --dir /path/to/repo`
- **THEN** the command initializes Goulart SDD in the specified directory

#### Scenario: Not a git repository
- **WHEN** a user runs `goulart init` outside a git repository
- **THEN** the command prints an error explaining that a git repository is required and exits with code 1

### Requirement: init is interactive by default
The `goulart init` command SHALL prompt the user for coding-agent selection when no agent flag is provided.

#### Scenario: Interactive selection
- **WHEN** a user runs `goulart init` without specifying an agent
- **THEN** the command presents a selection prompt listing supported coding agents

#### Scenario: Agent specified via flag
- **WHEN** a user runs `goulart init --agent opencode`
- **THEN** the command skips the selection prompt and installs the OpenCode adapter

### Requirement: init creates project configuration
The init command SHALL create a `.goulart/config.yaml` file containing the schema reference, selected agent, adapter version, and workflow engine identifier.

#### Scenario: Config file created
- **WHEN** `goulart init` completes successfully
- **THEN** `.goulart/config.yaml` exists and contains the schema, agent, adapter version, and workflow engine identifiers

#### Scenario: Config file preserved on re-init
- **WHEN** a user re-runs `goulart init` in an already-initialized repository
- **THEN** the command detects the existing configuration and prompts for confirmation before overwriting

### Requirement: init prepares the selected backend
The init command SHALL delegate backend preparation to the selected workflow engine and SHALL fail with an actionable error if the backend cannot be prepared.

#### Scenario: OpenSpec backend prepared
- **WHEN** `goulart init --agent opencode` completes successfully
- **THEN** the Goulart schema, templates, and backend configuration are present and the workflow bridge can resolve the backend

#### Scenario: Backend preparation preserves user context
- **WHEN** backend-owned configuration already contains user-authored context, rules, or other unmanaged configuration
- **THEN** backend preparation preserves those values while reconciling the required schema and assets

### Requirement: init installs a self-contained agent runtime
The OpenCode runtime installed by init SHALL contain all required Goulart commands and skills without requiring upstream `openspec-*` or `opsx-*` files.

#### Scenario: No upstream adapter dependency
- **WHEN** an initialized OpenCode target is inspected
- **THEN** the archive stage does not depend on an upstream archive skill and the normal workflow does not depend on upstream OpenSpec commands

### Requirement: init leaves the bridge callable after the process exits
The installed skill payloads SHALL contain a version-pinned invocation of the published Goulart package so that the workflow bridge remains callable after an ephemeral `npx goulart-sdd init` process exits. Pre-publication validation SHALL resolve the same unchanged locator through a deterministic local npm registry; post-publication validation SHALL resolve it through the public npm registry.

#### Scenario: Bridge after one-shot init against local registry
- **WHEN** a one-shot initialization process exits and a later process with the local test registry configured invokes the installed bridge command
- **THEN** the bridge resolves the pinned Goulart package from that registry and returns a successful versioned response

#### Scenario: Bridge after one-shot init against public registry
- **WHEN** the package has been published publicly and a later process with the default registry configuration invokes the installed bridge command
- **THEN** the bridge resolves the pinned Goulart package from the public registry and returns a successful versioned response
