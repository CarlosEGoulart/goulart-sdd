## Why

Goulart SDD v0.1 established the methodology on top of OpenSpec and validated the lifecycle through dogfooding, but it lives only as a repository-hosted reference implementation. Developers cannot install it with a single command, must manually copy files, and cannot use it outside the bootstrap repository. v0.2 transforms Goulart SDD into an installable developer tool with a clean CLI, agent-adaptive installation, a complete runtime manifest, and a workflow-engine boundary that keeps OpenSpec as a replaceable backend.

The v0.1 adapter audit exposed a release-critical gap: copying only the five Goulart commands and skills is insufficient because the current archive skill depends on an upstream OpenSpec skill, while the installed skills themselves invoke OpenSpec directly. v0.2 therefore defines the complete installed runtime and routes all backend access through the Goulart CLI/core/engine boundary.

## What Changes

- Introduce a `goulart-sdd` npm package exposing the `goulart` binary with an `init` command and a Node.js `>=20.19.0` runtime requirement.
- Add interactive coding-agent selection during initialization.
- Install a complete, deterministic OpenCode runtime: Goulart configuration, five Goulart commands, five Goulart skills, and the backend assets required by the selected workflow engine.
- Define a Goulart-owned project configuration and state layout separate from agent-specific files.
- Make initialization safe and idempotent — re-running must not silently overwrite user changes.
- Introduce a `WorkflowEngine` abstraction and a core workflow service so core, CLI, and installed agent adapters never invoke `openspec` directly.
- Define a verifiable core lifecycle state model that preserves planning, review, implementation, verification, and archive STOP/gate semantics.
- Implement `OpenSpecEngine` as the v0.2 workflow backend behind the engine boundary, including non-destructive backend preparation, context/store resolution, schema/template installation, composed artifact/delta validation, deterministic dependency execution, and archive delegation.
- Route installed Goulart skills through a versioned `goulart workflow` adapter bridge instead of raw `openspec` commands; do not require upstream `openspec-*` or `opsx-*` files in an initialized target repository.
- Keep the bridge callable after an ephemeral `npx goulart-sdd init` process exits by using a persistent version-pinned package invocation in installed skills, validated against a deterministic local npm registry before publication and the public registry after publication.
- Define the complete runtime manifest and package tarball contract, including the `goulart` binary, adapter assets, backend assets, and the declared pinned backend dependency.
- Add automated installation tests, including temporary-repository E2E paths, persistent bridge checks, package-tarball smoke tests, architecture-boundary checks, and CI validation.
- Rewrite the root README into a usable product entry point with installation, quick start, architecture, roadmap, and the explicitly deferred uninstall/removal behavior.
- Update Getting Started so a new user can initialize Goulart in another repository.
- Publish and registry-verify `goulart-sdd@0.2.0` after the independent code review and complete local release-smoke suite permit progression, then include the public registry artifact in final verification before archive.

## Capabilities

### New Capabilities

- `cli-contract`: Public CLI interface definition — command names, flags, output format, error behavior, Node compatibility, and the versioned adapter bridge used by installed Goulart skills.
- `goulart-init`: The `goulart init` command — interactive initialization flow, target repository detection, complete file installation, and persistent bridge setup.
- `coding-agent-selection`: Interactive coding-agent selection and auto-detection during initialization.
- `opencode-adapter`: OpenCode adapter installation — commands, core-owned skills, version-pinned bridge invocation, and configuration placement for the target repository.
- `project-state`: Goulart-owned project configuration and state layout — `.goulart/` structure, schema references, and configuration format.
- `safe-initialization`: Idempotent initialization — re-run behavior, user-change detection, conflict resolution, and overwrite protection.
- `workflow-engine`: `WorkflowEngine` abstraction, core workflow service, versioned data contract, explicit root/store scope binding, and verifiable lifecycle state model separating lifecycle policy from workflow-backend execution.
- `openspec-engine`: `OpenSpecEngine` backend — implementation of `WorkflowEngine` that delegates context, stores, scoped changes, instructions, validation, lifecycle inputs, and archive to the pinned OpenSpec dependency.
- `runtime-packaging`: Complete installed-runtime and npm-package contract, including adapter assets, backend assets, archive delegation, Node compatibility, local-registry release smoke tests, public registry publication, and the canonical release order.
- `installation-tests`: Automated installation tests — temporary-repository E2E paths, deterministic local-registry persistent bridge checks, public-registry verification, architecture boundaries, package integrity, and initialization behavior validation.
- `product-documentation`: README rewrite and Getting Started updates — installation, quick start, workflow diagram, architecture, Node compatibility, deferred uninstall behavior, and agent support documentation.

### Modified Capabilities

(none — this is the first spec-bearing change; all capabilities are new)

## Impact

- New root npm workspace manifest and lockfile with a Node.js `>=20.19.0` baseline.
- New `packages/cli/` package containing the published `goulart` binary, CLI contract, workflow bridge, and release metadata.
- New `packages/core/` package for configuration, lifecycle policy/state model, workflow service, versioned data contracts, and canonical methodology payload ownership.
- New `packages/opencode-adapter/` package for OpenCode-specific commands/assets and installation.
- New `packages/openspec-engine/` package for backend preparation, context/store resolution, schema/template assets, process execution, validation, lifecycle inputs, and archive delegation.
- npm package publishing: `goulart-sdd@0.2.0` becomes an installable package containing the complete runtime and declaring the pinned OpenSpec dependency.
- Root README and Getting Started are updated to describe the released CLI, Node requirement, bridge invocation, and deferred uninstall/removal behavior.
- Existing repository-local OpenSpec schema, templates, commands, and skills remain available as development/reference assets; installed targets receive backend assets through the engine.
- OpenSpec remains an installed dependency but is isolated behind the engine boundary and is not vendored.
