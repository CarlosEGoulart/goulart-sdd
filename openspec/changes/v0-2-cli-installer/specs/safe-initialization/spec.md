## Purpose

Ensures initialization is safe and idempotent — re-running must not silently destroy user changes.

## ADDED Requirements

### Requirement: Re-init detects existing installation
The initializer SHALL detect an existing Goulart installation and inform the user.

#### Scenario: Already initialized
- **WHEN** a user runs `goulart init` in an already-initialized repository
- **THEN** the command prints that Goulart is already installed and asks whether to re-initialize

### Requirement: User changes are preserved
The initializer SHALL NOT silently overwrite files that the user has modified.

#### Scenario: Modified config preserved
- **WHEN** `.goulart/config.yaml` has been manually edited
- **THEN** re-init prompts the user before overwriting and shows the diff

#### Scenario: Modified adapter files preserved
- **WHEN** an adapter command or skill file has been modified
- **THEN** re-init prompts the user for that file specifically

#### Scenario: Modified backend assets preserved
- **WHEN** a managed backend schema or template file has been modified
- **THEN** re-init prompts the user for that file specifically and does not silently overwrite it

#### Scenario: User backend context preserved
- **WHEN** backend-owned configuration contains user-authored context, rules, or other unmanaged configuration
- **THEN** re-init preserves those values while reconciling only the fields required by the current backend version

### Requirement: Init is idempotent for unmodified state
The initializer SHALL produce identical output when run twice without user changes in between.

#### Scenario: Clean re-init
- **WHEN** a user runs `goulart init` twice without modifying any files
- **THEN** the second run completes without prompts and the repository state is byte-identical

### Requirement: Modified files are detected by content
The initializer SHALL determine whether managed files were modified by comparing content hashes rather than filesystem timestamps.

#### Scenario: Timestamp-only change
- **WHEN** a managed file's timestamp changes but its content does not
- **THEN** the initializer treats the file as unmodified

### Requirement: Config schema evolution is acknowledged
The v0.2 initializer SHALL NOT implement automatic migration for `.goulart/config.yaml`. If the config schema changes in a future package version, an incompatible config file SHALL cause re-init to prompt the user.

#### Scenario: Incompatible config triggers re-init prompt
- **WHEN** `.goulart/config.yaml` is missing fields required by the current package version
- **THEN** re-init detects the incompatibility and prompts the user before overwriting
