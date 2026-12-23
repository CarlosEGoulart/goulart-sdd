<!--
  Intentional installed-instruction boundary violation fixture (TP-042).

  This instruction payload contains a direct backend CLI invocation that no
  installed Goulart command, skill, schema, or template may contain: backend
  operations MUST be invoked only through the version-pinned Goulart package
  bridge (opencode-adapter spec "Installed skills do not invoke the backend
  directly"; installation-tests spec "Architecture boundaries are tested").
  The architecture boundary test scans this file to prove the centralized
  instruction scanner reports the violating file and line. It is never
  installed, imported, or executed by production code.
-->

## Steps

1. Run the backend directly with `openspec validate --strict`.