## Purpose

Defines the complete installed runtime and npm-package contract for Goulart SDD v0.2.

## ADDED Requirements

### Requirement: Installed runtime contains the complete manifest
A successful `goulart init` SHALL install or reconcile Goulart-owned configuration, all OpenCode Goulart commands and skills, and all backend assets required by the selected workflow engine.

#### Scenario: Complete OpenCode manifest
- **WHEN** `goulart init --agent opencode` completes successfully
- **THEN** `.goulart/config.yaml`, five `.opencode/commands/goulart-*.md` files, five `.opencode/skills/goulart-*` directories, and the backend schema/templates are present

#### Scenario: No missing runtime dependency
- **WHEN** the initialized runtime is inspected against the manifest
- **THEN** no Goulart lifecycle stage depends on an absent upstream skill or command

### Requirement: Published tarball contains the executable runtime
The `goulart-sdd` npm tarball SHALL contain the bundled `goulart` executable, core-owned methodology payloads, OpenCode adapter assets, backend schema/templates, and the pinned backend dependency.

#### Scenario: Tarball contents verified
- **WHEN** `npm pack --dry-run` is executed
- **THEN** the output includes the CLI entry point, runtime assets, backend assets, and package metadata

#### Scenario: Packed binary executes
- **WHEN** the generated tarball is installed into an isolated prefix and its `goulart` binary is invoked
- **THEN** `--version` and `init --help` complete successfully without workspace source files

### Requirement: Published package identity is deterministic
The package SHALL publish with name `goulart-sdd`, binary `goulart`, an explicit version, and an explicit `files` allow-list.

#### Scenario: Package metadata
- **WHEN** the package manifest is inspected
- **THEN** it declares `name: goulart-sdd`, `bin.goulart`, `version`, and the complete `files` list

### Requirement: Runtime assets are versioned and reproducible
The installer SHALL record the adapter version and SHALL produce byte-identical managed assets for identical package versions.

#### Scenario: Reproducible clean install
- **WHEN** the same package version initializes two clean repositories
- **THEN** the managed Goulart and adapter files are byte-identical

### Requirement: Publication validation precedes release
The repository SHALL provide an automated release-smoke command that packs, installs, and exercises the published CLI boundary.

#### Scenario: Release smoke succeeds
- **WHEN** the release-smoke command runs
- **THEN** it validates the tarball contents and isolated binary execution before a publish is attempted

### Requirement: Internal workspaces are not separate release prerequisites
The published CLI SHALL bundle the internal core, adapter, and engine workspaces so users are not required to install unpublished workspace packages.

#### Scenario: Isolated install has no workspace resolution
- **WHEN** the packed CLI runs from an isolated installation
- **THEN** it resolves all internal modules and backend assets from the installed package
