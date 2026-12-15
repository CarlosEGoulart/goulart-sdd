## Context

Goulart SDD v0.1 is a repository-hosted reference implementation. All methodology files (schema, commands, and skills) live in `.opencode/` and `openspec/` within the bootstrap repository. There is no CLI, no npm package, and no way for a developer to install Goulart in another project without manually copying files.

The v0.1 adapter audit found that copying only `.opencode/commands/goulart-*.md` and `.opencode/skills/goulart-*/` is not a complete runtime. The current archive skill requires the upstream `openspec-archive-change` skill, all five Goulart skills invoke `openspec` directly, the skills read `openspec/config.yaml` rather than a Goulart-owned config, and a target repository would not receive the Goulart schema or templates. The v0.2 design must close those gaps while keeping OpenSpec replaceable.

## Goals / Non-Goals

**Goals:**
- Deliver a `goulart` CLI published to npm with an `init` command.
- Install a complete and deterministic OpenCode runtime into the target repository.
- Separate Goulart-owned state (`.goulart/`) from agent-specific files (`.opencode/`) and backend-owned state (`openspec/`).
- Keep lifecycle policy and artifact contracts in `packages/core`.
- Route every backend operation from core, CLI, and installed agent adapters through `WorkflowEngine`.
- Implement `OpenSpecEngine` as the v0.2 backend, including backend preparation and archive delegation.
- Ensure re-initialization is safe and idempotent.
- Provide automated unit, architecture, package, and temporary-repository E2E tests.
- Provide a CI workflow that runs the complete validation suite.

**Non-Goals:**
- Remove OpenSpec or replace it with a native engine in v0.2.
- Implement Claude Code, Codex, Cursor, or Generic adapters.
- Publish the internal workspace packages separately from the `goulart-sdd` CLI package.
- Provide a full package-manager adapter system.
- Build a GUI or web-based configuration interface.
- Migrate existing v0.1 bootstrap users automatically.
- Replace `.opencode` with `.agents` in this change. `.agents/skills` remains a possible future portable-skills destination; OpenCode commands remain `.opencode/commands`.

## Decisions

### Package structure: npm workspaces with one published package

**Decision:** Use an npm-workspace monorepo with `packages/cli`, `packages/core`, `packages/opencode-adapter`, and `packages/openspec-engine`. Only `packages/cli` is published as `goulart-sdd`; its build bundles the internal workspaces and runtime assets into the npm tarball.

**Rationale:** Separates CLI parsing, lifecycle policy, agent-specific installation, and backend execution. Bundling avoids requiring four coordinated npm publications for the first release while preserving module boundaries in source and tests.

**Alternatives considered:**
- Single source package: Rejected because it would make the engine boundary difficult to test and enforce.
- Publish every workspace: Deferred because coordinated versions add release overhead without user value in v0.2.
- Separate repositories: Rejected because cross-package changes and release coordination are disproportionate for this scope.

### CLI framework: commander.js

**Decision:** Use `commander.js` for CLI argument parsing and `prompts` for interactive selection.

**Rationale:** Both are lightweight and established. Commander provides predictable subcommands and testable argument parsing; `prompts` provides the required interactive selection without native dependencies.

**Alternatives considered:**
- yargs: More configuration than needed for v0.2.
- oclif: Excessive framework overhead for one public command and one adapter bridge.
- Custom parser: More error-prone than Commander for subcommands and flags.

### Configuration ownership: `.goulart/config.yaml` is authoritative

**Decision:** `.goulart/config.yaml` is the Goulart-owned source of truth for `schema`, `agent`, `adapterVersion`, and `workflowEngine`. `openspec/config.yaml` is backend-owned metadata generated or reconciled by `OpenSpecEngine`; it is not read by the adapter to choose an agent or engine.

**Rationale:** This keeps product state independent from the selected backend and agent while still allowing OpenSpec to operate as the v0.2 planning backend.

**Alternatives considered:**
- Root `goulart.yaml`: Mixes product state with repository configuration.
- Reuse `openspec/config.yaml`: Couples Goulart configuration to one backend.
- Store engine configuration in `.opencode/`: Makes core behavior agent-dependent.

### Core ownership and workflow service

**Decision:** `packages/core` owns lifecycle policy, artifact contracts, configuration, and a `WorkflowService`. The adapter package installs core-owned methodology payloads; it does not reimplement gates in adapter-specific code. `WorkflowService` is the only public core entry point used by the CLI.

**Rationale:** The issue requires methodology ownership to remain in core and forbids adapters from implementing divergent policy. A service layer also gives CLI and adapters one stable call surface.

### WorkflowEngine abstraction: backend primitives

**Decision:** Implement `WorkflowEngine` as a strategy interface for backend primitives. `WorkflowService` sequences those primitives according to Goulart lifecycle policy.

```typescript
interface WorkflowEngine {
  prepareBackend(root: string): Promise<BackendPreparation>;
  createChange(name: string, schemaName: string): Promise<ChangeHandle>;
  listChanges(): Promise<ChangeSummary[]>;
  getStatus(changeName: string): Promise<ChangeStatus>;
  getInstructions(changeName: string, artifactId: string): Promise<ArtifactInstructions>;
  validateArtifact(changeName: string, artifactId: string): Promise<ValidationResult>;
  archiveChange(changeName: string): Promise<void>;
}
```

- `prepareBackend`: creates or reconciles backend-owned configuration and installs the Goulart schema/templates required by the selected backend.
- `createChange`: scaffolds a change from a schema.
- `listChanges`: returns changes with structural status.
- `getStatus`: returns the artifact dependency graph and completion state.
- `getInstructions`: returns enriched artifact instructions.
- `validateArtifact`: validates artifact structure and dependency state.
- `archiveChange`: archives a completed change and syncs delta specs.

**Alternatives considered:**
- Methodology-stage methods on the engine: Rejected because backend contracts must remain replaceable and must not own Goulart policy.
- Direct OpenSpec imports in core: Rejected because it defeats the engine boundary.
- Plugin system: Deferred until a second backend exists.

### Stable adapter bridge: `goulart workflow`

**Decision:** Expose a documented, machine-oriented `goulart workflow` command group. It maps one-to-one to `WorkflowService` operations and emits JSON for installed skills and future adapters.

Supported operations are `prepare`, `create`, `list`, `status`, `instructions`, `validate`, and `archive`. This bridge is an integration contract, not the recommended human workflow. Normal users continue to invoke the installed `goulart-*` commands.

**Rationale:** The v0.1 skills need context, change creation, status, instructions, validation, and archive. Without a stable bridge they would call `openspec` directly and violate the architectural boundary. Keeping backend primitives behind one documented command avoids duplicating OpenSpec-specific process logic in every skill.

### OpenCode adapter boundary

**Decision:** Install five thin commands at `.opencode/commands/goulart-*.md` and five core-owned skill payloads at `.opencode/skills/goulart-*/`. Installed skills invoke backend operations only through `goulart workflow`; they do not contain executable `openspec ...` invocations. The installer does not require upstream `openspec-*` or `opsx-*` files.

**Rationale:** This makes the installed runtime self-contained and prevents the OpenCode adapter from bypassing the engine. `.opencode` remains the native OpenCode command location; `.agents/skills` may be added later as a separate portable-skills adapter.

### Runtime manifest

**Decision:** `goulart init` installs and reconciles the complete manifest:

- Goulart state: `.goulart/config.yaml`.
- OpenCode adapter: `.opencode/commands/goulart-{plan,review,apply,verify,archive}.md` and `.opencode/skills/goulart-{plan,review,apply,verify,archive}/SKILL.md`.
- Backend-owned state managed by `OpenSpecEngine`: `openspec/config.yaml`, `openspec/schemas/goulart-sdd/schema.yaml`, and `openspec/schemas/goulart-sdd/templates/`.

**Rationale:** Backend paths remain visible as implementation details of the v0.2 backend but are created and reconciled exclusively by the engine. Adapter code does not import or hard-code them.

### Archive delegation

**Decision:** `goulart-archive` delegates to `goulart workflow archive`; `OpenSpecEngine` performs the OpenSpec archive and spec-sync operation. The installed runtime does not depend on the upstream `openspec-archive-change` skill. Upstream raw commands remain development-only escape hatches and are not part of the initialized target runtime.

**Rationale:** This removes the v0.1 missing-skill dependency and gives archive exactly one production route through the engine.

### OpenSpec backend dependency and version

**Decision:** Pin `@fission-ai/openspec` to `1.13.0` as a runtime dependency of the published CLI package. `OpenSpecEngine` resolves and invokes the package binary directly. A clear diagnostic is produced when the dependency cannot be resolved or the required version is unavailable.

**Rationale:** The repository's schema and instructions were authored against OpenSpec 1.13.0. Pinning avoids silently changing artifact graphs or CLI semantics. Bundling the dependency also makes `npx goulart-sdd init` work without a separate global OpenSpec installation.

### Package and release contract

**Decision:** `packages/cli` publishes package name `goulart-sdd`, binary `goulart`, and a tarball containing the bundled CLI, canonical methodology assets, OpenCode adapter assets, and backend schema/templates. `npm pack` and installation of the resulting tarball are mandatory release smoke tests.

**Rationale:** A published binary that omits runtime assets would reproduce the v0.1 manual-copy problem. Tarball-level validation is the only reliable proof that the complete runtime is publishable.

### Testing strategy: layered automated validation

**Decision:** Use unit tests for config, installer, policy, and engine behavior; architecture tests for source and installed-prompt boundaries; temporary-repository E2E tests for initialization and workflow-bridge operations; and npm-tarball smoke tests for global and `npx`-equivalent execution. A GitHub Actions workflow runs the complete suite.

**Rationale:** File-existence tests alone missed the v0.1 archive dependency and direct backend calls. The revised suite validates the packaged runtime and its boundaries.

## Risks / Trade-offs

[Risk] The installed runtime contains backend-owned `openspec/` paths, which may appear to weaken the public/backend separation.

Mitigation: The CLI and adapter never expose raw backend commands; backend files are documented as implementation details and are reconciled only by `OpenSpecEngine`.

[Risk] The methodology skills are prompts and cannot provide the same deterministic enforcement as compiled policy.

Mitigation: Core owns lifecycle and artifact contracts, adapter tests prohibit divergent policy, and the workflow bridge centralizes backend execution.

[Risk] Pinning OpenSpec 1.13.0 delays upstream compatibility fixes.

Mitigation: The engine boundary provides a controlled upgrade point and the dependency version is explicit in diagnostics and documentation.

[Risk] Bundling internal workspaces complicates source maps and package debugging.

Mitigation: The bundle retains source maps and the tarball smoke test verifies the published entry point independently of the workspace layout.

[Risk] Re-init safety depends on accurate file fingerprinting.

Mitigation: Use content hashing rather than timestamps and test explicit conflict behavior.

[Risk] Full model-driven lifecycle execution is not deterministic in CI.

Mitigation: Automated E2E covers installation, packaged CLI behavior, backend bridge operations, and prompt boundaries; model-driven lifecycle remains covered by Goulart dogfooding and human evaluation.

## Open Questions

(none — all build-changing questions are resolved in the Decisions section above)
