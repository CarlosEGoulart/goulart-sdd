## Context

Goulart SDD v0.1 is a repository-hosted reference implementation. All methodology files (schema, commands, and skills) live in `.opencode/` and `openspec/` within the bootstrap repository. There is no CLI, no npm package, and no way for a developer to install Goulart in another project without manually copying files.

The v0.1 adapter audit found that copying only `.opencode/commands/goulart-*.md` and `.opencode/skills/goulart-*/` is not a complete runtime. The current archive skill requires the upstream `openspec-archive-change` skill, all five Goulart skills invoke `openspec` directly, the skills read `openspec/config.yaml` rather than a Goulart-owned config, and a target repository would not receive the Goulart schema or templates. A second independent audit of the corrected v0.2 plan found additional gaps: an ephemeral `npx` process would not leave the bridge callable, the proposed bridge omitted context/store operations required by the existing skills, lifecycle sequencing remained non-verifiable, the JSON contract was not versioned, Node compatibility was absent, and uninstall/publication behavior was incomplete.

The v0.2 design must close those gaps while keeping OpenSpec replaceable.

## Goals / Non-Goals

**Goals:**
- Deliver a `goulart` CLI published to npm with an `init` command.
- Install a complete and deterministic OpenCode runtime into the target repository.
- Leave a persistent, backend-neutral bridge callable after an ephemeral `npx goulart-sdd init` process exits.
- Separate Goulart-owned state (`.goulart/`) from agent-specific files (`.opencode/`) and backend-owned state (`openspec/`).
- Keep lifecycle policy, artifact contracts, and a verifiable stage model in `packages/core`.
- Route every backend operation from core, CLI, and installed agent adapters through `WorkflowEngine`.
- Implement `OpenSpecEngine` as the v0.2 backend, including backend preparation and archive delegation.
- Preserve the existing context, store, path, gate, STOP, review, verification, and archive semantics.
- Ensure re-initialization is safe and idempotent.
- Provide automated unit, architecture, package, and temporary-repository E2E tests.
- Provide a CI workflow that runs the complete validation suite.
- Publish `goulart-sdd@0.2.0` to npm after the independent code review and complete local release-smoke suite permit progression, then include the public registry artifact in final verification before archive.

**Non-Goals:**
- Remove OpenSpec or replace it with a native engine in v0.2.
- Implement Claude Code, Codex, Cursor, or Generic adapters.
- Publish the internal workspace packages separately from the `goulart-sdd` CLI package.
- Provide a full package-manager adapter system.
- Build a GUI or web-based configuration interface.
- Migrate existing v0.1 bootstrap users automatically.
- Replace `.opencode` with `.agents` in this change. `.agents/skills` remains a possible future portable-skills destination; OpenCode commands remain `.opencode/commands`.
- Provide an automated `goulart uninstall` command in v0.2. Removal is explicitly deferred and documented because deleting user-modified adapter, configuration, and backend files safely requires a separate migration/removal design.
- Enforce branch protection, required checks, or broader CI merge policy. v0.2 adds validation CI only; broader enforcement remains deferred.

## Decisions

### Package structure: npm workspaces with one published package

**Decision:** Use an npm-workspace monorepo with `packages/cli`, `packages/core`, `packages/opencode-adapter`, and `packages/openspec-engine`. Only `packages/cli` is published as `goulart-sdd`; its build bundles the internal workspaces and runtime assets into the npm tarball.

**Rationale:** Separates CLI parsing, lifecycle policy, agent-specific installation, and backend execution. Bundling avoids requiring four coordinated npm publications for the first release while preserving module boundaries in source and tests.

**Alternatives considered:**
- Single source package: Rejected because it would make the engine boundary difficult to test and enforce.
- Publish every workspace: Deferred because coordinated versions add release overhead without user value in v0.2.
- Separate repositories: Rejected because cross-package changes and release coordination are disproportionate for this scope.

### Runtime and toolchain baseline

**Decision:** Require Node.js `>=20.19.0`, matching the pinned OpenSpec backend. The published package SHALL declare the same `engines.node` range, and the CLI SHALL emit an actionable compatibility error before initialization when the running Node version is unsupported.

**Rationale:** npm cannot prevent installation on an incompatible runtime, so the package and CLI must both communicate the requirement.

### CLI framework: commander.js

**Decision:** Use `commander.js` for CLI argument parsing and `prompts` for interactive selection.

**Rationale:** Both are lightweight and established. Commander provides predictable subcommands and testable argument parsing; `prompts` provides the required interactive selection without native dependencies.

**Alternatives considered:**
- yargs: More configuration than needed for v0.2.
- oclif: Excessive framework overhead for one public command and one adapter bridge.
- Custom parser: More error-prone than Commander for subcommands and flags.

### TypeScript toolchain and test runtime

**Decision:** Implement the workspace packages in TypeScript. Use `tsup` to bundle the published CLI and its internal workspaces, `vitest` for unit/integration/E2E tests, `yaml` for configuration parsing, and a committed npm lockfile for deterministic dependency resolution. Internal packages remain separate source workspaces but are bundled into the published `packages/cli` artifact; they are not separate npm releases.

**Rationale:** TypeScript makes the versioned bridge and lifecycle contracts explicit, `tsup` supports a single-file or small-file published bundle without a runtime loader, and Vitest provides a consistent test runner across all workspaces. The lockfile makes CI and package-smoke resolution reproducible.

### Configuration ownership: `.goulart/config.yaml` is authoritative

**Decision:** `.goulart/config.yaml` is the Goulart-owned source of truth for `schema`, `agent`, `adapterVersion`, and `workflowEngine`. `openspec/config.yaml` is backend-owned metadata generated or reconciled by `OpenSpecEngine`; it is not read by the adapter to choose an agent or engine.

**Rationale:** This keeps product state independent from the selected backend and agent while still allowing OpenSpec to operate as the v0.2 planning backend.

**Alternatives considered:**
- Root `goulart.yaml`: Mixes product state with repository configuration.
- Reuse `openspec/config.yaml`: Couples Goulart configuration to one backend.
- Store engine configuration in `.opencode/`: Makes core behavior agent-dependent.

### Core ownership and lifecycle state model

**Decision:** `packages/core` owns lifecycle policy, artifact contracts, configuration, canonical methodology payloads, and a `WorkflowService`. The adapter package installs core-owned payloads; it does not reimplement gates in adapter-specific code. `WorkflowService` is the only public core entry point used by the CLI.

The core SHALL expose a versioned lifecycle model with these stages:

```text
planning
→ plan-review
→ planning-complete
→ implementation
→ code-review
→ verification
→ archive-ready
→ archived
```

The stage resolver uses this precedence and transition contract:

| Stage | Entry evidence | Allowed next Goulart action | Mutating bridge operations |
|---|---|---|---|
| `planning` | Any required planning artifact (proposal, specs, design, test-plan, or tasks) is incomplete, or no change exists | plan | `prepare`, `create` |
| `plan-review` | Proposal/specs/design are complete, but the plan-review gate does not permit progression | review | none |
| `planning-complete` | The plan-review gate permits progression and the test-plan/tasks artifacts are complete, but no task is checked | apply | none |
| `implementation` | At least one task is checked and at least one remains pending | apply | none |
| `code-review` | Every task is checked, but code review does not permit verification | review | none |
| `verification` | Code review permits verification, but verify has not produced a fresh permitting result | verify | none |
| `archive-ready` | Verify records `PASS` and a fresh result, but archive has not completed | archive | `archive` |
| `archived` | The engine returned a successful archive result | none | none |

`WorkflowService.assertAllowed(action, decision)` is the single gate check used before a mutating operation. `create` is rejected outside `planning`; `archive` is rejected outside `archive-ready`; `prepare` remains an idempotent setup operation outside the change lifecycle. A rejected operation returns a stable `GATE_BLOCKED` error and performs no backend mutation.

For each change, the core evaluates the resolved artifact graph and recorded review/verification evidence to produce a `LifecycleDecision` containing the current stage, unresolved gates, and allowed next Goulart actions. Evidence is read through deterministic core-owned extractors for the canonical `tasks.md`, `plan-review.md`, `code-review.md`, and `verify.md` markers: task checkbox state, review verdict and human disposition, override fields, code-review verdict/triage/blocking conditions, and verify decision/counts/freshness. Revision freshness is evaluated with an injected Git revision provider and semantic fallback; filesystem timestamps are never evidence. Missing, ambiguous, or malformed evidence is an unresolved gate, never inferred acceptance.

The decision is derived from artifact state; it does not infer human acceptance. STOP boundaries remain explicit: the core reports the next permitted action but never advances a stage by itself, and a caller cannot bypass a gate through a mutating bridge operation.

**Rationale:** The issue requires methodology ownership to remain in core and forbids adapters from implementing divergent policy. A deterministic state model plus operation preconditions preserves the STOP and gate semantics that prompt text alone cannot enforce mechanically.

### WorkflowEngine abstraction: backend primitives

**Decision:** Implement `WorkflowEngine` as a strategy interface for backend primitives. `WorkflowService` sequences those primitives according to Goulart lifecycle policy.

```typescript
interface WorkflowScope {
  rootPath: string;
  storeId?: string;
}

interface WorkflowEngine {
  resolveScope(input: { root?: string; storeId?: string }): Promise<WorkflowScope>;
  prepareBackend(scope: WorkflowScope): Promise<BackendPreparation>;
  getContext(scope: WorkflowScope): Promise<WorkflowContext>;
  listStores(scope: WorkflowScope): Promise<StoreSummary[]>;
  createChange(scope: WorkflowScope, name: string, schemaName: string): Promise<ChangeHandle>;
  listChanges(scope: WorkflowScope): Promise<ChangeSummary[]>;
  getStatus(scope: WorkflowScope, changeName: string): Promise<ChangeStatus>;
  getInstructions(scope: WorkflowScope, changeName: string, artifactId: string): Promise<ArtifactInstructions>;
  validateArtifact(scope: WorkflowScope, changeName: string, artifactId: string): Promise<ValidationResult>;
  archiveChange(scope: WorkflowScope, changeName: string): Promise<ArchiveResult>;
}
```

- `resolveScope`: discovers the authoritative planning root from the requested directory/current directory and validates the requested registered store; the returned scope is reused for every subsequent operation.
- `prepareBackend`: creates or reconciles backend-owned configuration and installs the Goulart schema/templates required by the selected backend.
- `getContext`: returns the resolved planning root, project context/rules, store selection, and planning-home information required by existing skills.
- `listStores`: returns registered backend stores so store selection can remain explicit.
- `createChange`: scaffolds a change from a schema in the resolved scope.
- `listChanges`: returns changes with structural status in the resolved scope.
- `getStatus`: returns the artifact dependency graph and completion state, including resolved output paths and action context.
- `getInstructions`: returns enriched artifact instructions, template, context, rules, and dependency information.
- `validateArtifact`: composes artifact readiness from the backend status graph with strict change/delta-spec validation. The backend has no artifact-specific validator for proposal/design/review Markdown, so the result does not claim backend validation of artifact prose.
- `archiveChange`: archives a completed change in the resolved scope, syncs delta specs, and returns a structured archive result.

Every operation receives the same resolved scope. The engine MUST NOT silently fall back to the process current directory or default store when the scope contains an explicit root or store.

**Alternatives considered:**
- Methodology-stage methods on the engine: Rejected because backend contracts must remain replaceable and must not own Goulart policy.
- Direct OpenSpec imports in core: Rejected because it defeats the engine boundary.
- Plugin system: Deferred until a second backend exists.

### Stable adapter bridge: versioned `goulart workflow` contract

**Decision:** Expose a documented, machine-oriented `goulart workflow` command group. It maps one-to-one to `WorkflowService` operations and emits a versioned JSON envelope for installed skills and future adapters.

Supported operations are `prepare`, `context`, `stores`, `create`, `list`, `status`, `instructions`, `validate`, `lifecycle`, and `archive`. This bridge is an integration contract, not the recommended human workflow. Normal users continue to invoke the installed `goulart-*` commands.

Every operation uses this envelope:

```typescript
interface WorkflowEnvelope<T> {
  contractVersion: 1;
  operation: string;
  ok: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
}
```

Successful adapter operations exit 0 and return `ok: true`. Failures write the same envelope with `ok: false` to stderr and exit non-zero. Root discovery uses the current directory or an explicit `--dir`; registered stores are selected explicitly with `--store`. The bridge resolves that scope once and passes the same `WorkflowScope` to every operation, including create, list, status, instructions, validation, lifecycle, and archive.

Contract version 1 freezes these required payload fields:

```typescript
interface BackendPreparation {
  rootPath: string;
  schemaName: string;
  managedFiles: string[];
  contextPreserved: boolean;
}

interface WorkflowContext {
  rootPath: string;
  storeId?: string;
  planningHome: { kind: string; root: string; changesDir: string };
  projectContext: string;
  rules: Record<string, unknown>;
  backend: { name: string; version: string };
}

interface StoreSummary {
  id: string;
  root: string;
  metadataPath?: string;
}

interface ChangeHandle {
  name: string;
  changeRoot: string;
  schemaName: string;
}

interface ChangeSummary {
  name: string;
  status: 'no-tasks' | 'in-progress' | 'complete';
  completedTasks: number;
  totalTasks: number;
  lastModified?: string;
}

interface ChangeStatus {
  name: string;
  schemaName: string;
  planningHome: { kind: string; root: string; changesDir: string };
  changeRoot: string;
  artifactPaths: Record<string, {
    outputPath: string;
    resolvedOutputPath: string;
    existingOutputPaths: string[];
  }>;
  artifactStatuses: Record<string, 'missing' | 'ready' | 'done' | 'blocked'>;
  actionContext: {
    mode: string;
    sourceOfTruth: string;
    planningArtifacts: string[];
    linkedContext: unknown[];
    allowedEditRoots: string[];
    requiresAffectedAreaSelection: boolean;
    constraints: string[];
  };
  isPlanningComplete: boolean;
}

interface ArtifactInstructions {
  artifactId: string;
  instruction: string;
  template: string;
  context: string;
  rules: { project: Record<string, unknown>; artifact: string[] };
  dependencies: Record<string, { done: boolean; path: string; description: string }>;
  skipped?: boolean;
  warnings: string[];
}

interface ValidationResult {
  changeName: string;
  artifactId: string;
  artifactReady: boolean;
  deltaSpecsValid: boolean;
  issues: Array<{ code: string; message: string; path?: string }>;
}

interface ArchiveResult {
  changeName: string;
  archivedPath?: string;
  specSync: {
    updated: boolean;
    totals?: { added: number; modified: number; removed: number; renamed: number };
  };
  completed: boolean;
  warnings: string[];
}

interface LifecycleDecision {
  changeName: string;
  stage: 'planning' | 'plan-review' | 'planning-complete' | 'implementation' | 'code-review' | 'verification' | 'archive-ready' | 'archived';
  allowedActions: string[];
  unresolvedGates: Array<{ id: string; message: string; evidencePath?: string }>;
  evidence: Record<string, unknown>;
}
```

The operation data contracts SHALL be exported from `packages/core`, represented by versioned TypeScript types, and covered by golden JSON fixture tests. Core owns the contract; engines normalize backend-specific output into it and SHALL NOT invent unavailable backend fields. OpenSpec store output, for example, exposes only `id`, `root`, and optional `metadata_path`; the public store contract mirrors those facts. The bridge's `--json` flag is accepted for explicit adapter use, and JSON envelope output is the default for every workflow operation.

**Rationale:** The v0.1 skills need context, store discovery, change creation, status, instructions, validation, lifecycle decisions, and archive. Without a stable bridge they would call `openspec` directly and violate the architectural boundary. A versioned envelope plus frozen payload fields lets a future backend preserve the adapter contract.

### Persistent bridge invocation after `npx init`

**Decision:** Installed skills SHALL invoke the versioned package through a persistent, pinned npx launcher: `npx --yes goulart-sdd@<adapter-version> workflow ...`. The exact package version is embedded in the packaged skill payload at build time. A globally installed `goulart` remains usable manually, but is not required for the initialized target.

The canonical skill payload SHALL contain the pinned default invocation and an optional `GOULART_CLI` environment override for local workspace development. The installed and repository-local payloads remain byte-identical: the default resolves the published pinned package, while local development may set `GOULART_CLI` to the workspace binary without maintaining a divergent skill copy.

Pre-publication validation uses a deterministic local npm registry. The development dependency `verdaccio` starts on a loopback-only port with an isolated storage directory and npmjs uplink. The release-smoke workflow publishes `goulart-sdd@0.2.0` to that registry, then starts a separate process with `npm_config_registry` pointing to the local registry and an isolated npm cache. The installed payload's unchanged `npx --yes goulart-sdd@0.2.0 workflow ...` locator must resolve there after the one-shot initializer exits. This proves the payload, locator, package contents, and cross-process persistence without requiring the public package to exist.

After public publication, the same cross-process check runs against `registry.npmjs.org` with the default registry configuration and a fresh cache. The local-registry test is pre-publication evidence; the public-registry test is post-publication evidence. Neither test substitutes for the other.

**Rationale:** An ephemeral npx process does not leave a binary on PATH. Re-invoking the published package by exact version provides a persistent, cross-platform adapter contract without vendoring the package or OpenSpec into the target. A local registry resolves the circular dependency between "the full suite must pass before publication" and "the installed payload must resolve its public locator"; the public registry remains the final release proof.

### OpenCode adapter boundary

**Decision:** Install five thin commands at `.opencode/commands/goulart-*.md` and five core-owned skill payloads at `.opencode/skills/goulart-*/`. Installed skills and the installed Goulart schema/template instructions invoke backend operations only through the versioned Goulart package; they do not contain executable `openspec ...` invocations. The installer does not require upstream `openspec-*` or `opsx-*` files. The existing `openspec list --specs` and `openspec show` instructions SHALL be rewritten to use resolved scope information and direct filesystem inspection of relevant spec files rather than raw backend commands.

**Rationale:** This makes the installed runtime self-contained and prevents the OpenCode adapter from bypassing the engine. `.opencode` remains the native OpenCode command location; `.agents/skills` may be added later as a separate portable-skills adapter.

### Runtime manifest

**Decision:** `goulart init` installs and reconciles the complete manifest:

- Goulart state: `.goulart/config.yaml`.
- OpenCode adapter: `.opencode/commands/goulart-{plan,review,apply,verify,archive}.md` and `.opencode/skills/goulart-{plan,review,apply,verify,archive}/SKILL.md`.
- Backend-owned state managed by `OpenSpecEngine`: `openspec/config.yaml`, `openspec/schemas/goulart-sdd/schema.yaml`, and `openspec/schemas/goulart-sdd/templates/`.

Backend preparation SHALL preserve user-authored backend context and rules while reconciling the schema selection and required schema/template assets. Modified managed backend files SHALL follow the same conflict policy as adapter files.

**Rationale:** Backend paths remain visible as implementation details of the v0.2 backend but are created and reconciled exclusively by the engine. Adapter code does not import or hard-code them.

### Archive delegation

**Decision:** `goulart-archive` delegates to `goulart workflow archive`; `OpenSpecEngine` performs the OpenSpec archive and spec-sync operation and returns an `ArchiveResult`. The installed runtime does not depend on the upstream `openspec-archive-change` skill. Upstream raw commands remain development-only escape hatches and are not part of the initialized target runtime.

**Rationale:** This removes the v0.1 missing-skill dependency and gives archive exactly one production route through the engine.

### OpenSpec backend dependency and version

**Decision:** Declare `@fission-ai/openspec` at exact version `1.13.0` as a runtime dependency of the published CLI package. `OpenSpecEngine` resolves and invokes the installed dependency binary directly. The dependency is installed by npm at installation time and is not copied or vendored into the `goulart-sdd` tarball. A clear diagnostic is produced when the dependency cannot be resolved or the required version is unavailable.

**Rationale:** The repository's schema and instructions were authored against OpenSpec 1.13.0. Pinning avoids silently changing artifact graphs or CLI semantics. Declaring rather than vendoring the dependency respects the project's prohibition on forking or vendoring OpenSpec.

### OpenSpec process execution and backend preparation

**Decision:** `OpenSpecEngine` SHALL resolve the installed `@fission-ai/openspec` package from the runtime module graph, verify version `1.13.0`, locate its declared `bin/openspec.js`, and execute it with `process.execPath`, an argument array, no shell, and `cwd` equal to the resolved scope root. The engine SHALL NOT require a global `openspec` executable or depend on `node_modules/.bin`. Commands that support a store SHALL receive the resolved `--store` id.

Backend preparation SHALL use direct reconciliation rather than `openspec init` against an existing root: create/reconcile `openspec/config.yaml`, `openspec/specs/`, `openspec/changes/archive/`, the Goulart schema, and its templates while preserving user-authored `context`, `rules`, and `operations`. It then verifies the schema with `openspec schema validate goulart-sdd --json`. This avoids OpenSpec init's legacy cleanup/migration side effects.

`validateArtifact` SHALL compose the backend status graph (artifact existence and dependency readiness) with strict change/delta-spec validation. The public result explicitly distinguishes `artifactReady` from `deltaSpecsValid`; it does not claim artifact-specific backend validation of proposal, design, review, or task prose.

Archive SHALL use the single `openspec archive <change> --yes --json` operation because OpenSpec performs spec synchronization internally. Before passing `--yes`, the core SHALL enforce the Goulart archive gate, complete tasks, and a successful strict change validation. A validation command that exits non-zero while returning a valid JSON report is a validation result, not a transport failure.

**Rationale:** Direct execution is deterministic across platforms and avoids PATH/global-version drift. Direct reconciliation avoids destructive backend initialization, and explicit normalization keeps the public contract honest about what OpenSpec 1.13.0 can validate.

### Package and release contract

**Decision:** `packages/cli` publishes package name `goulart-sdd`, version `0.2.0`, binary `goulart`, and a tarball containing the bundled CLI, canonical methodology assets, OpenCode adapter assets, and backend schema/templates. Its manifest declares the pinned OpenSpec dependency. The package allow-list contains only `dist/`, `assets/methodology/commands/`, `assets/methodology/skills/`, `assets/opencode/`, and `assets/openspec/schemas/goulart-sdd/`; workspace source and test files are excluded. `npm pack`, installation of the resulting tarball, and isolated binary execution are mandatory release-smoke tests.

The canonical release order is:

1. Every implementation task is complete and the independent code review permits progression.
2. The full local automated suite, architecture checks, OpenSpec validation, pack/install smoke, and deterministic local-registry pinned-bridge E2E pass.
3. `goulart-sdd@0.2.0` is published to the public npm registry with `npm publish --access public`.
4. Public registry metadata and an isolated public-registry install are verified, including the cross-process pinned bridge.
5. Final Goulart verification audits the published artifact and all test-plan evidence.
6. Archive proceeds only from a fresh `PASS` verification result.

Publication failure SHALL be reported without claiming release success. Public publication and public-registry validation are release operations after code review, not implementation-task checkboxes that must predate code review; their evidence is produced before final verification. If final verification finds a defect in the already-published artifact, archive remains blocked and the corrective release uses a new version; npm versions are not silently reused or overwritten.

**Rationale:** A published binary that omits runtime assets would reproduce the v0.1 manual-copy problem. Tarball-level and local-registry validation are the strongest pre-publication proofs; public-registry verification proves the user-facing acceptance path; final verification includes that public artifact before archive.

### Uninstall/removal deferral

**Decision:** v0.2 SHALL NOT implement an automated uninstall command. README and Getting Started SHALL document the files v0.2 owns, the manual removal steps, and the rationale: v0.2 cannot safely distinguish user-modified adapter, configuration, schema, template, and change artifacts, so automated deletion risks data loss. A future removal change SHALL define provenance-aware deletion and migration behavior.

**Rationale:** The issue explicitly permits documented deferral and this is safer than a destructive best-effort command.

### Testing strategy: layered automated validation

**Decision:** Use unit tests for config, installer, policy, lifecycle evaluation, and engine behavior; architecture tests for source and installed-prompt boundaries; temporary-repository E2E tests for initialization, persistent bridge invocation, and workflow-bridge operations; and npm-tarball smoke tests for isolated execution. A GitHub Actions workflow runs the complete suite on Node.js 20.19 or newer.

The CI workflow is validation-only in v0.2. It does not configure branch protection, required checks, automatic merge, or broader enforcement.

**Rationale:** File-existence tests alone missed the v0.1 archive dependency and direct backend calls. The revised suite validates the packaged runtime and its boundaries.

## Risks / Trade-offs

[Risk] The installed runtime contains backend-owned `openspec/` paths, which may appear to weaken the public/backend separation.

Mitigation: The CLI and adapter never expose raw backend commands; backend files are documented as implementation details and are reconciled only by `OpenSpecEngine`.

[Risk] The methodology skills are prompts and cannot provide the same deterministic enforcement as compiled policy.

Mitigation: Core owns lifecycle and artifact contracts and exposes a deterministic lifecycle decision; adapter tests prohibit divergent policy, and the workflow bridge centralizes backend execution.

[Risk] Pinning OpenSpec 1.13.0 delays upstream compatibility fixes.

Mitigation: The engine boundary provides a controlled upgrade point and the dependency version is explicit in diagnostics and documentation.

[Risk] Re-invoking a pinned package through npx may require network access on an uncached machine.

Mitigation: The package is cached by npm after first use; users may install the same pinned package globally for offline or lower-latency operation. The bridge contract remains identical.

[Risk] Bundling internal workspaces complicates source maps and package debugging.

Mitigation: The bundle retains source maps and the tarball smoke test verifies the published entry point independently of the workspace layout.

[Risk] Re-init safety depends on accurate file fingerprinting.

Mitigation: Use content hashing rather than timestamps and test explicit conflict behavior.

[Risk] OpenSpec 1.13.0 has no artifact-specific validator for proposal/design/review Markdown and its archive output does not list synchronized files.

Mitigation: Define `validateArtifact` as an explicit composition of status readiness plus strict change/delta-spec validation, expose `artifactReady` and `deltaSpecsValid` separately, and expose archive sync totals without fabricating a file list.

[Risk] Running `openspec init` against an existing target may clean or migrate legacy files.

Mitigation: Reconcile backend-owned files directly, preserve user-authored configuration, and use `openspec schema validate` as the deterministic preparation check.

[Risk] Full model-driven lifecycle execution is not deterministic in CI.

Mitigation: Automated E2E covers installation, packaged CLI behavior, backend bridge operations, lifecycle decisions, and prompt boundaries; model-driven lifecycle remains covered by Goulart dogfooding and human evaluation.

[Risk] Publishing to npm is irreversible for a given version, and the canonical order publishes before final verification so the public artifact can be audited.

Mitigation: Require code review, the full local suite, pack/install smoke, and the deterministic local-registry pinned-bridge E2E before public publication. If final verification finds a defect, do not archive and publish the corrective change under a new version; never overwrite or silently reuse `0.2.0`.

## Open Questions

(none — all build-changing questions are resolved in the Decisions section above)
