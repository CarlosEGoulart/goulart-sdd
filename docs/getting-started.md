# Getting Started with Goulart SDD

A practical guide to initializing Goulart SDD in your own repository and running the full lifecycle with your coding agent.

This guide targets any git repository other than the Goulart SDD repository itself: every step below runs against the published `goulart-sdd` package, never against workspace sources.

## What You Need

- **Node.js `>=20.19.0`** — the supported runtime baseline for the CLI.
- **A git repository** — `goulart init` validates that the target directory is one.
- **A supported coding agent** — OpenCode is the reference adapter and the only functional adapter in v0.2. The other listed agents (Claude Code, Codex, Cursor, generic) are experimental placeholders: `goulart init` rejects them instead of silently falling back to a default.
- **No separate OpenSpec installation** — the published package installs its pinned OpenSpec backend dependency (`@fission-ai/openspec` at exact version `1.13.0`) automatically as a runtime dependency. You never install, upgrade, or manage OpenSpec yourself.

## 1. Install and Initialize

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

### Agent Selection

Without `--agent`, the initializer presents the supported agents and asks which one you use. OpenCode is auto-detected when available; the experimental placeholders are presented but rejected because they have no installed adapter. Your selection is recorded in the authoritative configuration and is not silently defaulted.

### Safe and Idempotent

Initialization is safe to re-run:

- a clean re-init reconciles managed files byte-identically;
- modified managed files (Goulart config, adapter assets, backend assets) prompt for confirmation instead of being silently overwritten;
- user-authored backend `context`, `rules`, and `operations` are preserved;
- backend preparation reconciles assets directly and never runs destructive backend initialization against an existing root.

## 2. What Init Installs

```text
.goulart/
  config.yaml                     Goulart-owned: authoritative project state
.opencode/
  commands/goulart-*.md           OpenCode adapter-owned: lifecycle commands
  skills/goulart-*/               OpenCode adapter-owned: lifecycle skills
openspec/
  config.yaml                     Backend-owned: OpenSpec engine state
  schemas/goulart-sdd/            Backend-owned: Goulart schema and templates
  specs/                          Backend-owned: main specification store
  changes/                        Backend-owned: change artifacts and archive
```

Ownership boundaries:

- **`.goulart/config.yaml` is authoritative.** It records the `schema` (`goulart-sdd`), the selected `agent`, the `adapterVersion`, and the `workflowEngine` (`openspec`). It — not the backend configuration — selects the engine and the adapter.
- **The adapter runtime** installs the five `goulart-*` commands and skills your coding agent uses.
- **The `openspec/` tree is backend-owned state**, created and reconciled exclusively by the workflow engine. Treat it as an implementation detail of the v0.2 backend, not as a user-facing surface.

### Bridge and install behavior

The installed skills invoke backend operations through a version-pinned bridge: `npx --yes goulart-sdd@0.2.0 workflow ...`. This locator keeps working after the one-shot `npx` initializer exits — no global `goulart` binary and no global OpenSpec executable is required anywhere in the flow.

`goulart workflow` is a machine-oriented integration bridge: a versioned JSON contract used by the installed skills and future adapters. It is **not** the recommended human entry point. You work through the `goulart-*` commands in your coding agent; raw upstream OpenSpec commands are development escape hatches that may bypass Goulart gates and are never required for the normal workflow.

## 3. Run Your First Change

Open your coding agent in the initialized repository and start your first change:

```text
/goulart-plan my-first-change
```

### 1. Initial Planning

The initial planning phase creates or continues:

1. proposal
2. specs
3. design

Then it **MUST STOP**.

> **STOP #1 — PLAN REVIEW REQUIRED**
>
> After this stop, test-plan and tasks are NOT yet generated. Implementation must NOT begin. The next step is independent plan review.

### 2. Independent Plan Review

```text
/goulart-review plan my-first-change
```

Run this in a fresh or separate review context when possible. The review evaluates proposal, specs, and design for consistency, compliance, quality, feasibility, scope, and testability.

The reviewer emits one verdict:

| Verdict | Meaning |
|---|---|
| APPROVE | Plan is acceptable as-is. |
| APPROVE_WITH_CHANGES | Required changes must be applied. |
| REVISE | Normal progression is blocked. |

The reviewer verdict alone does NOT resume planning. A human disposition is required.

### 3. Human Disposition

The human must provide a decision after the review:

| Disposition | Effect |
|---|---|
| ACCEPTED | Permits downstream planning, provided the review is current and all required changes are applied. |
| REVISE | Human requests revision (Human Reason mandatory). Artifacts revised and re-reviewed. |
| OVERRIDDEN | Explicit exception with mandatory reason. Does not make a stale review fresh. |

APPROVE + current review + ACCEPTED → downstream planning may proceed.

Do not treat reviewer APPROVE as automatic human acceptance. The human decision is a separate, mandatory step.

### 4. Continue Planning with goulart-plan

```text
/goulart-plan my-first-change
```

**This is the same command.** It is state-aware. When the plan-review gate permits continuation, it creates or continues:

1. test-plan
2. tasks

Then it **MUST STOP**.

> **STOP #2 — PLANNING COMPLETE**
>
> Do NOT implement in the same `goulart-plan` invocation. Planning reports `goulart-apply` as the next Goulart-compliant step.

### 5. Implement One Task

```text
/goulart-apply my-first-change
```

Each invocation handles **one task**:

1. Selects the first eligible pending task
2. Loads relevant context
3. Implements: RED → GREEN → REFACTOR (where AUTOMATED behavioral testing is appropriate)
4. Marks only that task complete
5. Reports the result
6. Stops

Run `/goulart-apply my-first-change` again for the next task. When all tasks are complete, `goulart-apply` stops and directs you to `/goulart-review code my-first-change`.

## 4. After Implementation

```text
/goulart-review code my-first-change
```

Independent code review with findings, verdicts, and human triage where findings exist.

```text
/goulart-verify my-first-change
```

Final verification audit producing a DECISION: PASS, PASS_WITH_WARNINGS, or FAIL.

```text
/goulart-archive my-first-change
```

Archive eligibility check consuming the verify result.

Each stage has its own gates and STOP conditions. See [docs/methodology.md](methodology.md) for full review, verification, and archive semantics.

### Archive Is Engine-Backed

`/goulart-archive` delegates the archive operation to the workflow engine, which performs the OpenSpec archive and spec synchronization in a single engine-backed operation after the Goulart archive gate, task completion, and strict validation checks pass. The installed runtime does not depend on any upstream OpenSpec skill, and no raw upstream command is ever required to archive a change.

## Walkthrough Diagram

```text
/goulart-plan my-first-change
        |
        v
 proposal -> specs -> design
        |
        v
   STOP #1 --- PLAN REVIEW REQUIRED
        |
        v
/goulart-review plan my-first-change
        |
        v
 HUMAN DISPOSITION (ACCEPTED / REVISE / OVERRIDDEN)
        |
        v
/goulart-plan my-first-change  (same command, state-aware)
        |
        v
 test-plan -> tasks
        |
        v
   STOP #2 --- PLANNING COMPLETE
        |
        v
/goulart-apply my-first-change
        |
        v
 ONE TASK -> STOP  (repeat per invocation)
        |
        v
 when all tasks complete
        |
        v
/goulart-review code -> /goulart-verify -> /goulart-archive
```

## Removal and Uninstall

v0.2 intentionally ships **no automated uninstall command**. Removal is deferred: v0.2 cannot safely distinguish user-modified adapter, configuration, schema, template, and change artifacts, so automated deletion risks data loss. A future release will define provenance-aware removal and migration behavior.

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

## Common Mistakes

| Mistake | Why it is wrong |
|---|---|
| Installing or managing OpenSpec separately | The published package installs the pinned backend dependency automatically; a second installation is unnecessary and can drift. |
| Running `/goulart-plan` once and expecting implementation to start | The first invocation stops after design. Plan review and human disposition are required before continuing. |
| Skipping plan-review after the first STOP | Plan review is mandatory. Test-plan and tasks are not generated without a permitting review and human gate. |
| Treating reviewer APPROVE as human ACCEPTED | The reviewer verdict and human disposition are separate steps. APPROVE alone does not authorize continuation. |
| Inventing `/goulart-continue` or `/goulart-resume` | There is no such command. The same `goulart-plan` entry point is state-aware and is invoked again after the review/human gate. |
| Expecting the second `goulart-plan` call to implement code | Planning creates test-plan and tasks, then stops. Implementation uses `goulart-apply`. |
| Running one `goulart-apply` and expecting all tasks to finish | Each invocation handles one task. Run it again for the next task. |
| Using `goulart workflow` as your human workflow | It is the machine-oriented bridge for the installed skills, not the recommended human entry point. |
| Treating a different model alone as independent review | Cross-model review is optional. Different model does not equal independence. Separate context does. |

## Fresh Review Context

Independent review prefers:

1. Harness-supplied fresh or separate context (preferred)
2. User-managed separate clean session (fallback, still independent)
3. Degraded review only when the first two are unavailable

Cross-model review is optional. A different model alone does not establish independence. See [docs/methodology.md](methodology.md) for the full independent review and degraded-mode contract.

## Further Reading

- [README](../README.md) — product landing page, command reference, and architecture
- [docs/methodology.md](methodology.md) — canonical methodology reference
