## Purpose

Provides clear product documentation — README rewrite and Getting Started guide for real-world installation and use.

## ADDED Requirements

### Requirement: README serves as product landing page
The root README.md SHALL function as the project's primary entry point with installation, usage, and architecture documentation.

#### Scenario: README sections present
- **WHEN** a developer opens the README
- **THEN** it contains: overview, quick start, installation, workflow, command reference, core principles, supported agents, generated project layout, architecture, OpenSpec relationship, and roadmap sections

#### Scenario: Workflow diagram
- **WHEN** a developer reaches the workflow section
- **THEN** it presents the Goulart lifecycle (plan → review → apply → verify → archive) in a readable format (ASCII diagram or Mermaid, chosen at implementation time)

#### Scenario: Quick start works
- **WHEN** a developer follows the Quick Start section
- **THEN** they can initialize Goulart SDD in a new repository within 5 minutes

### Requirement: Getting Started works for external repositories
The Getting Started guide SHALL allow a user to initialize Goulart in a repository other than `goulart-sdd`.

#### Scenario: External repo initialization
- **WHEN** a user follows Getting Started in a fresh git repository
- **THEN** they successfully initialize Goulart SDD without referencing the bootstrap repository

### Requirement: Documentation reflects actual implementation
All documentation commands and examples SHALL reflect the actual implemented CLI behavior.

#### Scenario: Commands match implementation
- **WHEN** a user runs a command documented in README
- **THEN** the command exists and produces the documented output

### Requirement: Documentation explains the runtime and backend boundary
The README SHALL describe the complete generated project layout, the ownership of `.goulart/`, `.opencode/`, and backend-owned files, and the workflow-engine boundary.

#### Scenario: Generated layout documented
- **WHEN** a developer inspects the generated project layout section
- **THEN** each installed file group is identified by owner and purpose

#### Scenario: Backend relationship documented
- **WHEN** a developer inspects the OpenSpec relationship section
- **THEN** it explains that OpenSpec is the v0.2 backend, that normal use does not require raw `opsx-*` commands, and that a future engine can replace it

### Requirement: Documentation states the adapter-bridge role
The documentation SHALL identify `goulart workflow` as a machine-oriented integration bridge rather than the recommended human lifecycle entry point.

#### Scenario: Bridge role clear
- **WHEN** a developer reads the command reference
- **THEN** `goulart workflow` is documented as an adapter/integration contract while `goulart-*` commands are presented as the normal workflow

### Requirement: Documentation states runtime prerequisites
The README and Getting Started SHALL state the supported Node.js range and explain that the published package installs the pinned OpenSpec backend dependency.

#### Scenario: Prerequisite documented
- **WHEN** a developer reaches installation or setup instructions
- **THEN** Node.js `>=20.19.0` and the backend dependency behavior are stated before the install command

### Requirement: Uninstall/removal deferral is documented
The README and Getting Started SHALL explicitly state that v0.2 has no automated uninstall command, identify the files v0.2 owns, describe safe manual removal, and give the rationale for deferral.

#### Scenario: Removal guidance present
- **WHEN** a developer looks for removal or uninstall guidance
- **THEN** the documentation explains the v0.2 deferral, lists the owned paths, and warns against deleting user-modified artifacts without review
