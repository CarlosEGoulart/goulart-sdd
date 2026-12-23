# Goulart SDD

An opinionated Spec-Driven Development workflow for AI coding agents: explicit planning gates, independent review, human decisions, TDD, focused implementation tasks, and final verification — built on top of the OpenSpec engine.

> **Project status**
>
> v0.1 (methodology bootstrap) is complete. This repository is developing v0.2: the installable `goulart` CLI, agent adapters, and the workflow-engine boundary. The `goulart-sdd` package is published with the v0.2 release; until then, treat this repository as the reference implementation.

## Overview

AI coding agents implement software quickly, but speed alone does not guarantee:

- stable requirements before implementation;
- independent review of plans and code;
- explicit human approval at important decision points;
- test-first implementation where automation is appropriate;
- small, reviewable implementation units;
- reliable final verification before completion.

Goulart SDD turns those practices into an explicit, enforced development lifecycle. It adds planning STOPs, independent review gates, recorded human dispositions, TDD policy, one-task-per-invocation implementation, and verification/archive gates on top of a workflow backend — while keeping the public workflow independent of any specific backend.

## Quick Start

Requires Node.js `>= 20.19.0`.

Initialize Goulart SDD in an existing git repository:

```bash
npx goulart-sdd init
```

The initializer:

1. asks which coding agent you use (OpenCode is the reference adapter);
2. writes the authoritative `.goulart/config.yaml` project state;
3. installs the `goulart-*` commands and skills for your agent;
4. prepares the OpenSpec backend state without touching your existing content.

Then open your coding agent in the repository and start your first change:

```text
/goulart-plan my-first-change
```

Follow the lifecycle from there: planning stops for an independent plan review and your recorded disposition before any implementation begins.

## Installation

Prerequisites:

- Node.js `>= 20.19.0`.
- A git repository (initialization validates that the target is one).
- A supported coding agent (see [Supported coding agents](#supported-coding-agents)).

The published `goulart-sdd` package installs its pinned OpenSpec backend dependency (`@fission-ai/openspec` at exact version `1.13.0`) automatically as a runtime dependency. You do not install or manage OpenSpec separately.

One-shot initialization (recommended):

```bash
npx goulart-sdd init
```

Or install the CLI globally and initialize explicitly:

```bash
npm install -g goulart-sdd
goulart init
```

Useful `init` options:

| Option | Purpose |
|---|---|
| `--dir <path>` | Initialize the git repository at this directory instead of the current one. |
| `--agent <id>` | Initialize with this coding agent and skip the selection prompt (for example `--agent opencode`). |

Initialization is safe and idempotent:

- re-running `init` reconciles managed files byte-identically;
- modified managed files (config, adapter assets, backend assets) prompt for confirmation instead of being silently overwritten;
- user-authored backend `context`, `rules`, and `operations` are preserved.

## Workflow

The Goulart lifecycle is: plan → review → apply → verify → archive.

```text
/goulart-plan
      |
      v
proposal -> specs -> design
      |
      v
STOP #1: independent plan review + human disposition
      |
      v
/goulart-review plan
      |
      v
/goulart-plan
      |
      v
test-plan -> tasks
      |
      v
STOP #2: planning complete
      |
      v
/goulart-apply        one focused task per invocation
      |               RED -> GREEN -> REFACTOR
      v
/goulart-review code
      |
      v
/goulart-verify
      |
      v
/goulart-archive
```

The lifecycle is intentionally not a single uninterrupted agent session. STOP boundaries separate planning, independent review, implementation, and verification responsibilities, and human decisions are recorded explicitly in the change artifacts.

## Command reference

The normal human workflow uses the commands installed into your coding agent:

| Command | Purpose |
|---|---|
| `/goulart-plan <change>` | Creates or continues planning. Initial planning stops after proposal/specs/design; later planning creates test-plan/tasks after the review and human gate permit progression. |
| `/goulart-review plan <change>` | Performs plan review in a fresh or separate review context when possible. |
| `/goulart-apply <change>` | Implements one eligible focused task per invocation and then stops. |
| `/goulart-review code <change>` | Reviews the completed implementation against the approved plan and test evidence. |
| `/goulart-verify <change>` | Performs final prerequisite checks and the verification audit. |
| `/goulart-archive <change>` | Checks archive eligibility from the completed verification result and delegates archive mechanics when permitted. |

The CLI itself exposes:

| Command | Purpose |
|---|---|
| `goulart init` | Initializes the Goulart SDD runtime in a project. |
| `goulart workflow <operation>` | Executes machine-oriented Goulart workflow operations. |

`goulart workflow` is a machine-oriented integration bridge: a versioned JSON contract used by the installed skills and future adapters — it is not the recommended human entry point. Its operations are `prepare`, `context`, `stores`, `create`, `list`, `status`, `instructions`, `validate`, `lifecycle`, and `archive`. Human users do not need it: the `goulart-*` commands above are the normal workflow.

## Core principles

Goulart SDD is built around these rules:

- **Spec before implementation** — implementation follows explicit planning artifacts.
- **Human-in-the-loop** — reviewer verdicts do not silently become human decisions.
- **Independent review** — review prefers a fresh or separate context from author/implementer work.
- **One focused task per apply invocation** — implementation context is intentionally bounded.
- **TDD where appropriate** — automated behavioral work follows RED -> GREEN -> REFACTOR.
- **No fake tests** — mechanical and semantic validation remain mechanical/semantic when that is the correct validation type.
- **STOP on spec drift** — implementation must not silently rewrite requirements to make code pass.
- **Bounded review loops** — repeated review/revision does not continue indefinitely without escalation.
- **Evidence over claims** — test status, review freshness, human decisions, and verification results must not be fabricated.
- **Verify before archive** — archive consumes verification; it does not replace verification.

## Supported coding agents

| Coding agent | Status |
|---|---|
| OpenCode | Reference adapter — functional |
| Claude Code | Experimental placeholder |
| Codex | Experimental placeholder |
| Cursor | Experimental placeholder |
| Generic adapter | Experimental placeholder |

OpenCode is the first reference adapter; the methodology is intended to remain agent-agnostic. `goulart init` rejects agents without an installed adapter instead of silently falling back to a default.

## Generated project layout

`goulart init` creates and reconciles the following layout:

```text
.goulart/
  config.yaml                     Goulart-owned: authoritative project state
                                  (schema, agent, adapterVersion, workflowEngine)
.opencode/
  commands/goulart-*.md           OpenCode adapter-owned: thin lifecycle commands
  skills/goulart-*/               OpenCode adapter-owned: canonical lifecycle skills
openspec/
  config.yaml                     Backend-owned: OpenSpec engine state; Goulart
                                  preserves user-authored context and rules
  schemas/goulart-sdd/            Backend-owned: Goulart schema and templates,
                                  reconciled only by the engine
  specs/                          Backend-owned: main specification store
  changes/                        Backend-owned: change artifacts and archive
```

Ownership boundaries:

- **Goulart core** owns `.goulart/` — the authoritative configuration and project state.
- **The coding-agent adapter** owns its agent-native paths under `.opencode/` — the installed `goulart-*` commands and skills. Future adapters own their own agent-specific paths.
- **The workflow engine** exclusively creates and reconciles the backend-owned `openspec/` paths. They are implementation details of the v0.2 backend; the CLI and adapters never expose raw backend operations against them.

## Architecture

```text
goulart (published CLI)
  |
  +-- core               lifecycle policy, artifact contracts, configuration,
  |                      safe initialization, workflow service
  |
  +-- opencode-adapter   installs the goulart-* commands and skills
  |
  +-- openspec-engine    resolves and executes the pinned OpenSpec backend
```

- The CLI composes the `goulart` command surface and the machine-oriented `goulart workflow` bridge.
- Core owns lifecycle sequencing, gates, and contracts, and delegates backend operations to the configured `WorkflowEngine` implementation.
- Only the engine package resolves and spawns the OpenSpec backend dependency; core, CLI, and adapter code never import or invoke OpenSpec internals.
- This boundary keeps the public workflow backend-neutral: a future engine can replace OpenSpec without rewriting the CLI, the adapters, or the methodology assets.

## Relationship with OpenSpec

- OpenSpec is the v0.2 workflow backend. The published package pins `@fission-ai/openspec@1.13.0` as a runtime dependency, and the engine resolves and executes that exact installed version.
- OpenSpec provides change storage, the schema/artifact graph, validation, and archive mechanics. Goulart SDD owns the methodology, lifecycle gates, and adapter entry points layered on top of it.
- Normal use does not require raw upstream OpenSpec commands: the workflow runs through `goulart init` and the installed `goulart-*` commands. Raw upstream commands and skills remain development escape hatches that may bypass Goulart gates; they are not part of the normal workflow and are never required for it.
- The engine boundary is designed so a future engine can replace OpenSpec without changing the public Goulart workflow. Removing OpenSpec is intentionally not a v0.2 goal.

## Uninstall and removal

v0.2 intentionally ships no automated uninstall command. Removal is deferred: v0.2 cannot safely distinguish user-modified adapter, configuration, schema, template, and change artifacts, so automated deletion risks data loss. A future release will define provenance-aware removal and migration behavior.

If you need to remove the v0.2 runtime manually, the installed paths are:

```text
.goulart/                              Goulart core state
.opencode/commands/goulart-*.md        OpenCode adapter commands
.opencode/skills/goulart-*/            OpenCode adapter skills
openspec/                              backend state and change artifacts
```

Removal guidance:

- Review `openspec/changes/` before removal: it may contain in-progress change artifacts that are yours.
- Do not delete files you have modified without reviewing them; user-authored backend `context`/`rules` and any custom content live alongside the managed assets.
- Removing the globally installed CLI (`npm uninstall -g goulart-sdd`, if you installed it) is independent of the project files above.

## Roadmap

| Version | Focus |
|---|---|
| v0.1 | Methodology bootstrap, strict lifecycle, OpenCode reference adapter, dogfooding |
| v0.2 | CLI installer, agent selection, adapter separation, workflow-engine abstraction, installation E2E, product documentation |
| v0.3 | Evaluate native workflow-engine capabilities and reduce OpenSpec dependence where justified |
| v1.0 | Stable installable workflow with a documented public contract |

Removing OpenSpec is intentionally **not** a v0.2 requirement. The first goal is to isolate it behind a clean boundary and validate the installer/adapters in real use.

## Documentation

- [Methodology](docs/methodology.md) — canonical lifecycle, roles, gates, review, verification, and archive semantics.
- [Getting Started](docs/getting-started.md) — walkthrough for initializing Goulart in your own repository.
- [Goulart SDD schema](openspec/schemas/goulart-sdd/) — the OpenSpec-backed artifact contracts.
- [v0.2 tracking issue](https://github.com/CarlosEGoulart/goulart-sdd/issues/56) — installer and decoupling work.