# Canonical Goulart methodology assets (core-owned)

This directory is the canonical source of the Goulart methodology payloads
shipped by the `goulart-sdd` package:

- `methodology/commands/` — the five `goulart-*` commands
  (`goulart-plan`, `goulart-review`, `goulart-apply`, `goulart-verify`,
  `goulart-archive`).
- `methodology/skills/` — the five `goulart-*` skill directories, each
  containing `SKILL.md`.
- `openspec/schemas/goulart-sdd/` — the Goulart OpenSpec schema
  (`schema.yaml`) and its eight artifact templates.

Ownership and copy rules:

- Core owns these bytes. The OpenCode adapter and the CLI install/copy them;
  they never define a divergent methodology payload of their own.
- Logical asset paths are the paths relative to this directory
  (e.g. `methodology/commands/goulart-plan.md`).
- The repository mirrors under `.opencode/` and `openspec/schemas/` are v0.1
  bootstrap reference copies, not the canonical source.
- The module
  `packages/core/src/methodology/generated-canonical-methodology-assets.ts`
  is generated from this tree by a deterministic generator. After editing any
  payload, run:

      node packages/core/scripts/generate-methodology-assets.mjs

- The generator accepts only the fixed payload whitelist (five commands, five
  skills, the schema, the eight templates, and this README). Unmanaged files
  in this tree fail generation and drift checks.
- Payload bytes are copied verbatim. Semantic rewrites of installed
  instructions are separate, explicitly scoped changes; this tree records the
  canonical bytes as they exist.