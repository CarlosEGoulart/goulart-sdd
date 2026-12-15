## Why

Goulart SDD v0.1 established the methodology on top of OpenSpec and validated the lifecycle through dogfooding, but it lives only as a repository-hosted reference implementation. Developers cannot install it with a single command, must manually copy files, and cannot use it outside the bootstrap repository. v0.2 transforms Goulart SDD into an installable developer tool with a clean CLI, agent-adaptive installation, a complete runtime manifest, and a workflow-engine boundary that keeps OpenSpec as a replaceable backend.

The v0.1 adapter audit exposed a release-critical gap: copying only the five Goulart commands and skills is insufficient because the current archive skill depends on an upstream OpenSpec skill, while the installed skills themselves invoke OpenSpec directly. v0.2 therefore defines the complete installed runtime and routes all backend access through the Goulart CLI/core/engine boundary.

## What Changes

- Introduce a `goulart-sdd` npm package exposing the `goulart` binary with an `init` command.
- Add interactive coding-agent selection during initialization.
- Install a complete, deterministic OpenCode runtime: Goulart configuration, five Goulart commands, five Goulart skills, and the backend assets required by the selected workflow engine.
- Define a Goulart-owned project configuration and state layout separate from agent-specific files.
- Make initialization safe and idempotent — re-running must not silently overwrite user changes.
- Introduce a `WorkflowEngine` abstraction and a core workflow service so core, CLI, and installed agent adapters never invoke `openspec` directly.
- Implement `OpenSpecEngine` as the v0.2 workflow backend behind the engine boundary, including backend preparation, schema/template installation, validation, and archive delegation.
- Route installed Goulart skills through the documented `goulart workflow` adapter bridge instead of raw `openspec` commands; do not require upstream `openspec-*` or `opsx-*` files in an initialized target repository.
- Define the complete runtime manifest and package tarball contract, including the `goulart` binary, adapter assets, backend assets, and pinned backend dependency.
- Add automated installation tests, including temporary-repository E2E paths, package-tarball smoke tests, architecture-boundary checks, and CI validation.
- Rewrite the root README into a usable product entry point with installation, quick start, architecture, and roadmap.
- Update Getting Started so a new user can initialize Goulart in another repository.

## Capabilities

### New Capabilities

- `cli-contract`: Public CLI interface definition — command names, flags, output format, error behavior, and the stable adapter bridge used by installed Goulart skills.
- `goulart-init`: The `goulart init` command — interactive initialization flow, target repository detection, and complete file installation.
- `coding-agent-selection`: Interactive coding-agent selection and auto-detection during initialization.
- `opencode-adapter`: OpenCode adapter installation — commands, skills, and configuration placement for the target repository.
- `project-state`: Goulart-owned project configuration and state layout — `.goulart/` structure, schema references, and configuration format.
- `safe-initialization`: Idempotent initialization — re-run behavior, user-change detection, conflict resolution, and overwrite protection.
- `workflow-engine`: `WorkflowEngine` abstraction and core workflow service separating lifecycle policy from workflow-backend execution.
- `openspec-engine`: `OpenSpecEngine` backend — implementation of `WorkflowEngine` that delegates to OpenSpec for v0.2 and owns all backend-specific preparation.
- `runtime-packaging`: Complete installed-runtime and npm-package contract, including adapter assets, backend assets, archive delegation, and release smoke tests.
- `installation-tests`: Automated installation tests — temporary-repository E2E paths, architecture boundaries, package integrity, and initialization behavior validation.
- `product-documentation`: README rewrite and Getting Started updates — installation, quick start, workflow diagram, architecture, and agent support documentation.

### Modified Capabilities

(none — this is the first spec-bearing change; all capabilities are new)

## Impact

- New root npm workspace manifest and lockfile.
- New `packages/cli/` package containing the published `goulart` binary and CLI contract.
- New `packages/core/` package for configuration, lifecycle policy, workflow service, and artifact-contract ownership.
- New `packages/opencode-adapter/` package for OpenCode-specific assets and installation.
- New `packages/openspec-engine/` package for backend preparation, schema/template assets, process execution, validation, and archive delegation.
- npm package publishing: `goulart-sdd` becomes an installable package containing the complete runtime.
- Root README and Getting Started are updated to describe the released CLI rather than planned behavior.
- Existing repository-local OpenSpec schema, templates, commands, and skills remain available as development/reference assets; installed targets receive backend assets through the engine.
- OpenSpec remains a dependency but is isolated behind the engine boundary.
