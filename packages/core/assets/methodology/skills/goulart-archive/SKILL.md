---
name: goulart-archive
description: Use when executing the Goulart SDD archive stage, with verify-result freshness gating, decision routing (PASS/PASS_WITH_WARNINGS/FAIL), human warning disposition enforcement, explicit FAIL-override semantics, engine-backed bridge delegation, and raw escape hatch preserved but not represented as Goulart-compliant.
compatibility: Requires the version-pinned Goulart workflow bridge and a Goulart-compatible schema.
metadata:
  author: goulart-sdd
  version: "1.0"
---

# Goulart Archive

Final lifecycle entry point:

```text
resolve change → locate verify artifact → validate structural consistency
→ validate routing-critical metadata → assess freshness → route on DECISION

goulart-archive consumes an existing verify result. It NEVER performs
verification. If verification is needed, the human must run goulart-verify
in a separate invocation.

if PASS + FRESH: delegate archive through the Goulart workflow bridge
if PASS_WITH_WARNINGS + FRESH: require human warning dispositions → delegate
if FAIL + FRESH: block unless explicit human override with reason → delegate
if STALE / UNKNOWN / malformed / missing: STOP → instruct human to re-run
  goulart-verify separately
```

## Workflow bridge invocation

Every backend operation in this skill runs through the version-pinned Goulart
workflow bridge, never through the workflow backend directly:

```text
npx --yes goulart-sdd@__GOULART_ADAPTER_VERSION__ workflow <operation> [options]
```

- The package locator is pinned to the installed adapter version:
  `__GOULART_ADAPTER_VERSION__` is the single version placeholder, resolved
  only through Goulart's centralized adapter-version substitution. The bridge
  remains callable after the initialization process exits and does not depend
  on any temporary PATH entry from the init process; a globally installed
  `goulart` is neither required nor assumed.
- Local workspace development only: when the `GOULART_CLI` environment
  variable is set, run `"$GOULART_CLI" workflow <operation> [options]`
  instead. Never rely on `GOULART_CLI` outside local workspace development.
- Steps below abbreviate bridge operations as `goulart workflow <operation>`;
  expand every abbreviation through the pinned invocation above (or the
  `GOULART_CLI` development override) when executing.
- Scope is resolved by the bridge: the current directory or an explicit
  `--dir <path>`, with registered stores selected explicitly via
  `--store "<id>"`. The same resolved scope propagates to every operation.
- Every operation returns the versioned JSON envelope by default; `--json`
  is accepted for explicitness. Missing scope is reported as a structured
  `NO_SCOPE` error; premature mutating operations are rejected as
  `GATE_BLOCKED` without mutation.

## 1. Authorization and ownership

This is the ARCHIVE context. goulart-archive is the gatekeeper that consumes
the verify decision and delegates archive through the version-pinned Goulart
workflow bridge. The installed runtime is self-contained: the archive stage
never requires an upstream `openspec-archive-change` skill or `opsx-*`
command.

goulart-archive MUST NOT:

- modify upstream OpenSpec archive behavior;
- modify upstream `openspec-archive-change` skill;
- modify upstream `opsx-archive` command;
- bypass the verify decision;
- silently promote PASS_WITH_WARNINGS to PASS;
- silently suppress a FAIL decision;
- represent raw execution as Goulart-compliant;
- modify verify artifacts to make archive pass;
- create a new methodology artifact;
- invent a new schema field;
- modify verify.md to add archive-stage decisions;
- modify review artifacts;
- invent a durable archive-decision file;
- perform verification;
- execute verification tests or audits;
- modify verify evidence;
- invoke `goulart-verify` automatically;
- retry verification inside the archive invocation.

goulart-archive is a CONSUMER of an already-produced verify result. It may
validate, assess freshness, block, or report — it MUST NOT produce a new
verification result.

goulart-archive MAY:

- read all relevant artifacts (verify, code-review, test-plan, tasks, specs);
- validate verify structural consistency (section 4);
- assess whether the recorded verify result is still applicable / fresh
  (section 5);
- require human input (warning dispositions, override reason);
- block archive when verify is stale, unknown, malformed, or contradictory;
- build an in-invocation archive gate ledger for this invocation only;
- tell the user what lifecycle action must happen next;
- delegate archive through the version-pinned Goulart workflow bridge after
  gate satisfaction;
- report decision metadata and warnings.

## 2. Resolve OpenSpec scope / store / change

1. Run `goulart workflow context`. If a registered store is selected, discover
   its id using `goulart workflow stores` and pass `--store "<id>"` to the
   context call. Ask if store selection is ambiguous. Once selected, keep
   `--store "<id>"` on every subsequent bridge operation.

2. Use the returned `rootPath`/`planningHome`. On a structured `NO_SCOPE`
   error, STOP and report that initialization is needed.

3. Apply the bridge context's `projectContext` and `rules` (the normalized
   backend project configuration). Project context/constraints constrain
   archive behavior but MUST NOT expand authorization or bypass gates.

4. Resolve the change:
   - explicit valid change name if supplied;
   - otherwise `goulart workflow list`;
   - if ambiguous, ASK;
   - never select by timestamp.

5. Run `goulart workflow status --change "<name>"`. Use actual returned
   values: `planningHome`, `changeRoot`, `artifactPaths`, `actionContext`,
   `existingOutputPaths`, `resolvedOutputPath`.

6. Confirm the change schema is Goulart-compatible. If incompatible: STOP.

## 3. Locate and read verify artifact

Run `goulart workflow instructions verify --change "<name>"` to discover the
resolved verify output path. Read the verify artifact at that path.

If the verify artifact does not exist: STOP. Report that verification has not
been completed and that `goulart-verify` must be run before archive.

If the verify artifact exists but contains only prerequisite evidence (partial
blocked artifact — no DECISION emitted): STOP. Report the blocked
prerequisites exactly as goulart-verify reported them. Verification audit did
NOT run and no final verification DECISION was emitted.

## 4. Validate verify-result structural consistency

Before freshness assessment or decision routing, validate the completed verify
result's internal consistency. This is NOT a re-audit — only a structural
cross-check of the recorded decision and metadata.

### 4a. Exactly one final decision

The verify artifact MUST contain EXACTLY one final decision value:

- PASS
- PASS_WITH_WARNINGS
- FAIL

BLOCK if:

- DECISION field is missing or empty;
- multiple conflicting DECISION values exist;
- DECISION contains an unknown value;
- DECISION contains an unresolved placeholder;
- artifact contains only prerequisite-block evidence (no DECISION emitted).

### 4b. Routing-critical metadata — mandatory counts

Before any decision-specific consistency check, require these fields to exist
and be parseable in the verify artifact:

- Blocking Finding Count
- Warning Count

Both MUST be non-negative integers.

If either field is:

- missing;
- blank;
- placeholder (e.g. `___`, `TBD`, `N/A`);
- malformed;
- non-numeric;
- negative;

→ BLOCK as malformed verification evidence.

Do NOT guess a count from prose, infer a count from the number of table rows,
or synthesize a count from the Decision Summary. The counts must be explicitly
recorded numeric fields.

### 4c. Decision / count / warning consistency

Read and cross-check the routing-critical counts against the recorded findings
and warnings. The Findings / Warnings table must be reconciled with the
declared counts.

**PASS requires ALL:**

- Blocking Finding Count = 0
- Warning Count = 0
- zero BLOCKING rows in Findings / Warnings
- zero WARNING rows in Findings / Warnings

Otherwise: BLOCK. Do NOT reinterpret as another decision.

**PASS_WITH_WARNINGS requires ALL:**

- Blocking Finding Count = 0
- Warning Count >= 1
- zero BLOCKING rows in Findings / Warnings
- identifiable WARNING rows exist (stable IDs, e.g. W-001, W-002)
- every warning required by Warning Count can be mapped to a stable warning ID
- warning rows/count do not contradict each other

Additional PASS_WITH_WARNINGS contradiction rules:

- If Blocking Finding Count = 0 but a BLOCKING row exists: BLOCK as
  contradictory.
- If Warning Count = 2 but only one identifiable warning exists: BLOCK. Do NOT
  guess the missing warning.
- If warning rows exist beyond the declared count: BLOCK. Do NOT guess missing
  warnings.

**FAIL requires ALL:**

- Blocking Finding Count >= 1
- at least one identifiable BLOCKING finding exists in the recorded findings
- blocking rows/evidence and Blocking Finding Count are mutually consistent
- no contradiction claims zero blocking findings elsewhere in the final
  decision metadata

Additional FAIL contradiction rules:

- If Blocking Finding Count = 0 but a BLOCKING row exists: BLOCK as
  contradictory.
- If Blocking Finding Count = 2 but no identifiable blocking findings/evidence
  exist: BLOCK. Do NOT invent findings.
- If DECISION: FAIL but Decision Summary says "no blocking findings" or
  equivalent: BLOCK as contradictory.

Warnings MAY coexist with FAIL, but Warning Count must still reconcile with
recorded WARNING rows if warnings are present.

### 4d. Contradiction rule

Any material contradiction among:

- DECISION
- Blocking Finding Count
- Warning Count
- Findings / Warnings rows
- Decision Summary

results in:

STRUCTURAL CONSISTENCY = BLOCKED

Then:

- do NOT assess archive eligibility as permitted;
- do NOT invoke the archive bridge operation;
- report the exact contradiction;
- require corrected or re-run verification evidence.

Archive is a consumer of verify evidence. It must never repair that evidence
itself.

### 4e. Unknown or contradictory result

Unknown or contradictory decision result: no archive delegation. STOP and
report the inconsistency. Require correction of the verify artifact before
archive can proceed.

## 5. Assess verify-result freshness

The verify decision must represent the current reviewed state. Staleness
detection uses repository revision/diff information where available, falling
back to conservative semantic comparison when clean revision cannot represent
the reviewed working tree. Filesystem timestamps SHALL NOT be used as reliable
freshness evidence.

Record the verify artifact's reviewed revision and reviewed paths. Compare
against current repository state.

**Case A — revision matches, current state is identical to reviewed state:**

The reviewed revision accurately represents the reviewed state and current
relevant state matches it.

→ FRESH. Proceed to decision routing.

**Case B — changes after reviewed revision are demonstrably NON_MATERIAL:**

Relevant changes after the Reviewed Revision are demonstrably non-material to
the verified state.

→ FRESH only with explicit semantic rationale/evidence explaining why the
changes are non-material. Proceed to decision routing.

**Case C — material verification-relevant changes occurred:**

Material verification-relevant changes occurred after the reviewed revision.

→ STALE
→ BLOCK
→ instruct the human to run `goulart-verify` in a separate invocation before
  archive can proceed.
Do NOT proceed to decision routing. Do NOT perform verification.

**Case D — revision/diff cannot faithfully represent the reviewed state:**

Semantic fallback is required because the repository state cannot be
faithfully represented by revision/diff alone (e.g. worktree changes not
committed, uncommitted staged changes, or ambiguous branch state).

Perform conservative semantic comparison.

- If material change is demonstrated: → STALE → BLOCK.

- If absence of material change can be established with sufficient evidence:
  → FRESH → proceed to decision routing.

- If applicability CANNOT be established safely because evidence is
  incomplete, ambiguous, unavailable, or inconclusive:

  → freshness/applicability = UNKNOWN
  → BLOCK
  → no decision routing
  → no archive delegation
  → report the evidence gap
  → instruct the user to re-run `goulart-verify` or provide sufficient
    evidence.

Do NOT use filesystem timestamps.

Do NOT treat "no obvious difference found" as equivalent to "freshness
established". The absence of detected material change is not the same as
positive evidence of freshness when the comparison itself is inconclusive.

A FAIL human override MUST NOT waive verify-result staleness or unknown
applicability. Override is an exception to the archive gate, never to
freshness.

## 6. Decision routing — DECISION: PASS

When the verify artifact records DECISION: PASS:

- All audit checks passed, blocking findings = 0, warnings = 0.
- Verify structural consistency confirmed (section 4c PASS checks satisfied).
- Routing-critical counts validated (section 4b).
- Freshness is FRESH (section 5, Case A or B).
- Archive MAY proceed.
- Delegate archive through the Goulart workflow bridge (section 11).

## 7. Decision routing — DECISION: PASS_WITH_WARNINGS

When the verify artifact records DECISION: PASS_WITH_WARNINGS:

- All blocking checks passed, blocking findings = 0, warnings >= 1.
- Verify structural consistency confirmed (section 4c PASS_WITH_WARNINGS
  checks satisfied).
- Routing-critical counts validated (section 4b).
- Freshness is FRESH (section 5, Case A or B).
- Warnings MUST be surfaced to the human.
- Archive MAY proceed ONLY after the human explicitly accepts or defers each
  warning.
- PASS_WITH_WARNINGS SHALL NOT silently mean PASS.

**Step 7a — Surface warnings:**

List every warning from the verify artifact with its ID, area, description,
and evidence.

**Step 7b — Require human disposition:**

For each warning, require the human to choose one of:

- **ACCEPT** — acknowledge the warning and permit archive to proceed.
- **DEFER** — acknowledge the warning and permit archive to proceed with the
  warning flagged for later review.

Warnings without a human disposition block archive.

**Step 7c — Build in-invocation archive gate ledger:**

Build the warning disposition ledger from the human's explicit responses in
this invocation:

```text
Archive Gate Ledger — Warning Dispositions
Change: <name>
Verify Decision: PASS_WITH_WARNINGS

W-001 → <ACCEPT | DEFER>
W-002 → <ACCEPT | DEFER>
...
```

This ledger is evidence consumed by THIS archive invocation only.

goulart-archive MUST NOT:

- modify verify.md to record these dispositions;
- claim PASS_WITH_WARNINGS became PASS;
- create a durable archive-decision file;
- invent a new schema field;
- modify any other artifact.

If prior evidence is ambiguous, conflicting, agent-authored, or not clearly
human-owned: ASK the human. Do not assume prior agent output represents human
dispositions.

**Step 7d — Delegate:**

After all warnings have a recorded disposition in the in-invocation ledger:
delegate archive through the Goulart workflow bridge (section 11).

## 8. Decision routing — DECISION: FAIL

When the verify artifact records DECISION: FAIL:

- The verification audit actually ran and found blocking audit findings.
- Verify structural consistency confirmed (section 4c FAIL checks satisfied).
- Routing-critical counts validated (section 4b).
- Freshness is FRESH (section 5, Case A or B).
- Archive SHALL NOT proceed unless the human explicitly overrides with reason.

**Step 8a — Surface blocking findings:**

List every blocking finding from the verify artifact with its ID, area,
description, and evidence.

**Step 8b — Require explicit human override:**

The human MAY instruct archive to proceed despite FAIL. The override MUST
include:

- explicit override evidence (the human clearly stated the intent to override);
- exact condition(s) waived (reference specific finding IDs or descriptions);
- mandatory reason (the human explains why the override is justified).

Without all three elements: archive is BLOCKED. Do NOT infer override from
vague or partial input.

A FAIL human override MUST NOT waive verify-result staleness or unknown
applicability. If freshness is STALE or UNKNOWN: archive is BLOCKED regardless
of the override. Override covers the FAIL decision gate only, not freshness.

**Step 8c — Build in-invocation archive override ledger:**

Build the override ledger from the human's explicit response in this
invocation:

```text
Archive Gate Ledger — FAIL Override
Change: <name>
Decision being overridden: FAIL
Condition(s) waived: <finding IDs / descriptions>
Human authorization: explicit
Human reason: <actual reason>
```

This ledger is gate evidence for THIS invocation only.

goulart-archive MUST NOT:

- modify verify.md to record this override;
- rewrite FAIL to another decision;
- remove or suppress blocking findings from the verify artifact;
- create another artifact;
- invent human evidence.

**Step 8d — Delegate:**

After a valid override is recorded in the in-invocation ledger: delegate
archive through the Goulart workflow bridge (section 11).

## 9. Raw OpenSpec boundary

Raw backend execution (direct use of `/opsx-archive` or the upstream OpenSpec
archive command) is available as an escape hatch. Users MAY bypass
goulart-archive and archive a change directly using upstream commands.

The upstream raw commands are development-only escape hatches. They are not
part of the initialized target runtime, and the Goulart archive stage never
depends on them: the production route (section 11) runs entirely through the
version-pinned Goulart workflow bridge.

Raw execution:

- MAY bypass Goulart execution gates (verify decision, warning dispositions,
  override requirements).
- SHALL NOT be represented as satisfying all Goulart SDD process guarantees.
- SHALL NOT be labeled Goulart-compliant.

goulart-archive MUST NOT disable, modify, or remove the raw escape hatch.

When the user explicitly requests raw archive: inform them that raw execution
does not satisfy Goulart compliance guarantees and proceed if they confirm.

## 10. Decision preservation

The verify decision is permanent. goulart-archive MUST NOT:

- retroactively change PASS → PASS_WITH_WARNINGS or FAIL;
- retroactively change PASS_WITH_WARNINGS → PASS;
- retroactively change FAIL → PASS or PASS_WITH_WARNINGS;
- remove or suppress findings from the verify artifact;
- remove or suppress warnings from the verify artifact.

Human override is an exception to the archive gate — not a modification of the
verify decision itself.

## 11. Delegate archive through the Goulart workflow bridge

The installed Goulart runtime is self-contained: the archive stage has
exactly one production route and does not require an upstream
`openspec-archive-change` skill or `opsx-*` command. Do NOT check for, wait
for, or require any upstream archive skill.

After the verify gate is satisfied (PASS, PASS_WITH_WARNINGS with all
dispositions recorded in the in-invocation ledger, or FAIL with a valid
override recorded in the in-invocation ledger), delegate the archive through
the version-pinned Goulart workflow bridge:

```text
goulart workflow archive --change "<name>" [--store "<id>"]
```

- Pass the same resolved change name and, when a store was selected, the same
  `--store "<id>"` used by the preceding operations; the bridge resolves the
  scope once and propagates it to the operation.
- The bridge delegates through `WorkflowService` to
  `OpenSpecEngine.archiveChange` — the single engine-backed production
  archive route.

The engine performs the archive in two phases:

1. **Archive preflight (read-only).** The engine enforces the Goulart archive
   gate, complete tasks, and a successful strict change validation before the
   backend operation runs. A blocked preflight reports the exact blocking
   condition and the archive operation does NOT execute. Report the block and
   the required correction; do NOT retry or bypass it inside this invocation.
2. **One backend archive operation.** The engine executes the single OpenSpec
   archive operation, which performs the main-spec synchronization
   internally. There is no separate sync command, and you must NOT invoke or
   expect one.

The engine returns a structured archive result: the change name, the archived
path (when reported), the spec-sync outcome with available totals, the
completion state, and any warnings. Report these actual values; do NOT
fabricate a synchronized-file list.

goulart-archive MUST NOT:

- manually reproduce the archive workflow;
- move the change manually;
- recreate spec sync logic;
- invoke equivalent filesystem operations as a fallback;
- invoke a separate spec-sync command;
- modify `opsx-archive`.

## 12. Reporting

On successful archive delegation:

```text
Archive delegated through the Goulart workflow bridge.

Change: <name>
Verify Decision: <PASS | PASS_WITH_WARNINGS | FAIL>
Override Recorded: <yes with reason | no>
Warnings Dispositions: <ACCEPT/DEFER per warning | N/A>
The engine-backed archive runs the preflight, spec sync, and archive move,
then returns the structured archive result.
```

On archive blocked:

```text
Archive blocked.

Change: <name>
Verify Decision: <PASS_WITH_WARNINGS | FAIL>
Blocking Condition: <exact description>
Next Action: <required human action>
```

Do NOT report archive as complete until the bridge archive operation confirms
success.

## 13. Idempotency / existing archive

If the change has already been archived (directory moved to archive):

- Report that the change is already archived.
- Do NOT attempt to re-archive.
- Do NOT move files back and re-archive.

**Verify result applicability:**

If verify result is FRESH:
→ consume the existing decision normally. Proceed to decision routing.

If verify result is STALE:
→ STOP.
→ do NOT perform verification.
→ do NOT invoke `goulart-verify` automatically.
→ instruct the human to run `goulart-verify` in a separate invocation or
  context.
→ archive may be retried only after a new completed verify result exists.

If verify applicability is UNKNOWN / UNESTABLISHED:
→ STOP.
→ do NOT perform verification.
→ instruct the human to provide sufficient evidence or run `goulart-verify`
  separately.

If verify is missing, malformed, contradictory, or prerequisite-blocked:
→ STOP.
→ do NOT attempt to repair or regenerate it.
→ identify the required separate lifecycle action (e.g. run `goulart-verify`,
  complete blocked prerequisites, correct malformed evidence).

goulart-archive MUST NOT produce a new verification result under any
circumstance. Verification is a separate lifecycle stage owned by
`goulart-verify`.

## 14. Failure / stop reporting

On any STOP condition: report the COMPLETE gate state — not merely the first
encountered failure:

- change;
- store/planning home;
- verify artifact path (if exists);
- verify decision (if exists);
- verify reviewed revision/paths;
- structural consistency assessment;
- routing-critical count validation;
- freshness assessment (including whether freshness is UNKNOWN);
- blocking condition (stale verify, unknown freshness, missing verify,
  malformed/inconsistent verify, blocked prerequisites, missing warning
  dispositions, missing override, archive preflight block);
- exact next human actions.

Do not phrase archive blocking as an upstream failure: the Goulart archive
route has no upstream dependency. A preflight block is reported as the engine
preflight condition it is.

## 15. Success reporting

On completed archive (the bridge archive operation confirms success):

- change;
- schema used;
- archive location;
- verify decision consumed;
- override recorded (if any);
- warning dispositions (if any);
- spec sync status and available totals (from the bridge archive result).
