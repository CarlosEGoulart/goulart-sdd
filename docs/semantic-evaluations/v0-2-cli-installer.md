# Semantic Evaluations — v0.2 CLI Installer

This file records actual human/evaluator evaluations required by SEMANTIC test-plan entries. Planning artifacts remain read-only; these records are implementation evidence and are not fabricated or inferred from reviewer verdicts.

## TP-093 — README workflow diagram

- **Task:** 9.4
- **Evaluated artifact:** `README.md`, section `Workflow` (lines 83-121 at evaluation time)
- **Evaluated revision:** `80b1eaac232ad179df9fe6461ede84ec1e86db01`
- **README SHA-256:** `114f96fe790250c759c787a811d0162f343814e19d4609d1920889fcdf955ebc`
- **Evaluator:** Carlos Eduardo Goulart (project human)
- **Evaluation date:** 2026-12-22
- **Question:** Does the README Workflow diagram accurately and readably present the lifecycle plan → review → apply → verify → archive, including the independent plan review and planning complete STOP boundaries?
- **Recorded answer:** PASS — precise and legible. The diagram correctly presents the lifecycle, STOP boundaries, and `goulart-*` command sequence.
- **Conclusion:** The semantic evaluation required by TP-093 was performed and passed. This record does not alter the plan-review state or imply any other review freshness.

## TP-094 — README Quick Start time to value

- **Task:** 9.5
- **Evaluated artifact:** `README.md`, section `Quick Start` (lines 22-45 at evaluation time)
- **Evaluated revision:** `ac898fe6fc66dffdfaee18694bacf316e1896dfa`
- **README SHA-256:** `114f96fe790250c759c787a811d0162f343814e19d4609d1920889fcdf955ebc`
- **Evaluator:** Carlos Eduardo Goulart (project human)
- **Evaluation date:** 2026-12-22
- **Question:** Does the README Quick Start allow successfully initializing Goulart SDD in a fresh git repository within five minutes?
- **Primary fresh-repository evidence:** the evaluator packed the local CLI with `npm pack --workspace goulart-sdd`, created a fresh temporary git repository, and ran `npx --yes ./goulart-sdd-0.2.0.tgz init --agent opencode --dir "$repo"`. Initialization completed successfully and wrote `.goulart/config.yaml`, 10 adapter files, and 10 managed backend files.
- **Measured time:** `real 0m6.022s` (well within the five-minute target).
- **Additional interactive evidence:** the evaluator also ran `npx goulart-sdd init` in the bootstrap repository. It detected `.opencode/`, presented the supported-agent catalog, accepted the OpenCode default, and completed idempotently with `0 file(s) written, 10 already canonical`. This invocation used the locally resolvable workspace package in the bootstrap repository; it is not evidence of public registry availability before release.
- **Limitation recorded honestly:** `goulart-sdd@0.2.0` is not yet published to the public npm registry. The exact public command in the README Quick Start remains subject to post-publication registry verification; the fresh-repository success evidence above used the exact local packed CLI boundary available pre-release.
- **Recorded answer:** PASS — the documented Quick Start flow initialized a fresh repository successfully in about six seconds, within five minutes.
- **Conclusion:** The semantic evaluation required by TP-094 was performed and passed, with the pre-publication limitation recorded above.
