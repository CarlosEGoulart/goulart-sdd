# Test Plan

## Coverage Ledger

| ID | Spec Path | Requirement | Scenario | Validation Type | Test File/Command | Test Name | Status |
|---|---|---|---|---|---|---|---|
| TP-001 | specs/cli-contract/spec.md | Supported Node.js runtime | Supported runtime | AUTOMATED | packages/cli/test/runtime.test.ts | supportsSupportedNodeRuntime | NOT_STARTED |
| TP-002 | specs/cli-contract/spec.md | Supported Node.js runtime | Unsupported runtime | AUTOMATED | packages/cli/test/runtime.test.ts | rejectsUnsupportedNodeRuntime | NOT_STARTED |
| TP-003 | specs/cli-contract/spec.md | CLI package is installable via npm | Global install | AUTOMATED | packages/cli/test/pack.test.ts | packedGlobalInstallExposesCommand | NOT_STARTED |
| TP-004 | specs/cli-contract/spec.md | CLI package is installable via npm | npx execution | AUTOMATED | packages/cli/test/pack.test.ts | packedNpxExecutesInit | NOT_STARTED |
| TP-005 | specs/cli-contract/spec.md | CLI exposes the Goulart command surface | Help output | AUTOMATED | packages/cli/test/runtime.test.ts | helpShowsInitAndWorkflow | NOT_STARTED |
| TP-006 | specs/cli-contract/spec.md | CLI exposes the Goulart command surface | Version output | AUTOMATED | packages/cli/test/runtime.test.ts | versionPrintsPackageVersion | NOT_STARTED |
| TP-007 | specs/cli-contract/spec.md | CLI reports errors clearly | Unknown subcommand | AUTOMATED | packages/cli/test/runtime.test.ts | unknownCommandExitsWithActionableError | NOT_STARTED |
| TP-008 | specs/cli-contract/spec.md | CLI reports errors clearly | Missing required input | AUTOMATED | packages/cli/test/runtime.test.ts | missingInputExitsWithActionableError | NOT_STARTED |
| TP-009 | specs/cli-contract/spec.md | Workflow bridge exposes stable engine operations | Complete operation set | AUTOMATED | packages/cli/test/workflow-bridge.test.ts | listsAllWorkflowOperations | NOT_STARTED |
| TP-010 | specs/cli-contract/spec.md | Workflow bridge exposes stable engine operations | Workflow status in JSON | AUTOMATED | packages/cli/test/workflow-bridge.test.ts | returnsWorkflowStatusJson | NOT_STARTED |
| TP-011 | specs/cli-contract/spec.md | Workflow bridge exposes stable engine operations | Workflow context and stores | AUTOMATED | packages/cli/test/workflow-bridge.test.ts | returnsContextAndStoresJson | NOT_STARTED |
| TP-012 | specs/cli-contract/spec.md | Workflow bridge exposes stable engine operations | Workflow scope selection | AUTOMATED | packages/cli/test/workflow-bridge.test.ts | resolvesAndPropagatesExplicitScope | NOT_STARTED |
| TP-013 | specs/cli-contract/spec.md | Workflow bridge exposes stable engine operations | Workflow lifecycle decision | AUTOMATED | packages/cli/test/workflow-bridge.test.ts | returnsLifecycleDecisionJson | NOT_STARTED |
| TP-014 | specs/cli-contract/spec.md | Workflow bridge exposes stable engine operations | Workflow archive | AUTOMATED | packages/cli/test/workflow-bridge.test.ts | returnsArchiveResultJson | NOT_STARTED |
| TP-015 | specs/cli-contract/spec.md | Workflow bridge exposes stable engine operations | Unsupported workflow operation | AUTOMATED | packages/cli/test/workflow-bridge.test.ts | rejectsUnsupportedWorkflowOperation | NOT_STARTED |
| TP-016 | specs/cli-contract/spec.md | Workflow bridge uses a versioned data contract | Successful response envelope | AUTOMATED | packages/core/test/contracts.test.ts | successUsesVersionedEnvelope | NOT_STARTED |
| TP-017 | specs/cli-contract/spec.md | Workflow bridge uses a versioned data contract | Error response envelope | AUTOMATED | packages/core/test/contracts.test.ts | errorUsesVersionedEnvelope | NOT_STARTED |
| TP-018 | specs/cli-contract/spec.md | Workflow bridge uses a versioned data contract | Backend substitution preserves contract | AUTOMATED | packages/cli/test/workflow-bridge.test.ts | mockEnginePreservesContract | NOT_STARTED |
| TP-019 | specs/cli-contract/spec.md | Workflow bridge uses a versioned data contract | Operation payload shape is frozen | AUTOMATED | packages/core/test/contracts.test.ts | goldenFixturesFreezeOperationPayloads | NOT_STARTED |
| TP-020 | specs/cli-contract/spec.md | Human workflow does not require raw backend commands | Documentation workflow commands | MECHANICAL | node scripts/check-readme-headings.mjs | workflowDoesNotRequireRawOpsxCommands | NOT_STARTED |
| TP-021 | specs/coding-agent-selection/spec.md | Agent selection presents supported options | Supported agents listed | AUTOMATED | packages/cli/test/init.test.ts | listsOpenCodeAndExperimentalPlaceholders | NOT_STARTED |
| TP-022 | specs/coding-agent-selection/spec.md | Agent selection presents supported options | Unimplemented agent selected | AUTOMATED | packages/cli/test/init.test.ts | rejectsUnimplementedAgent | NOT_STARTED |
| TP-023 | specs/coding-agent-selection/spec.md | Auto-detect existing agent configuration | OpenCode detected | AUTOMATED | packages/cli/test/init.test.ts | detectsOpencodeAsDefault | NOT_STARTED |
| TP-024 | specs/coding-agent-selection/spec.md | Auto-detect existing agent configuration | No agent detected | AUTOMATED | packages/cli/test/init.test.ts | showsFullListWithoutDefault | NOT_STARTED |
| TP-025 | specs/coding-agent-selection/spec.md | Selected agent is recorded | Agent persisted | AUTOMATED | packages/cli/test/init.test.ts | persistsSelectedAgent | NOT_STARTED |
| TP-026 | specs/goulart-init/spec.md | init command scaffolds the complete Goulart runtime | Initialize in current directory | AUTOMATED | packages/cli/test/init.test.ts | initializesCurrentDirectory | NOT_STARTED |
| TP-027 | specs/goulart-init/spec.md | init command scaffolds the complete Goulart runtime | Initialize in specified directory | AUTOMATED | packages/cli/test/init.test.ts | initializesSpecifiedDirectory | NOT_STARTED |
| TP-028 | specs/goulart-init/spec.md | init command scaffolds the complete Goulart runtime | Not a git repository | AUTOMATED | packages/cli/test/init.test.ts | rejectsNonGitDirectory | NOT_STARTED |
| TP-029 | specs/goulart-init/spec.md | init is interactive by default | Interactive selection | AUTOMATED | packages/cli/test/init.test.ts | presentsInteractiveAgentSelection | NOT_STARTED |
| TP-030 | specs/goulart-init/spec.md | init is interactive by default | Agent specified via flag | AUTOMATED | packages/cli/test/init.test.ts | agentFlagSkipsPrompt | NOT_STARTED |
| TP-031 | specs/goulart-init/spec.md | init creates project configuration | Config file created | AUTOMATED | packages/cli/test/init.test.ts | createsAuthoritativeConfig | NOT_STARTED |
| TP-032 | specs/goulart-init/spec.md | init creates project configuration | Config file preserved on re-init | AUTOMATED | packages/cli/test/init.test.ts | reinitPreservesConfigUntilConfirmed | NOT_STARTED |
| TP-033 | specs/goulart-init/spec.md | init prepares the selected backend | OpenSpec backend prepared | AUTOMATED | packages/openspec-engine/test/engine.test.ts | preparesBackendAssets | NOT_STARTED |
| TP-034 | specs/goulart-init/spec.md | init prepares the selected backend | Backend preparation preserves user context | AUTOMATED | packages/openspec-engine/test/engine.test.ts | preservesUserBackendConfiguration | NOT_STARTED |
| TP-035 | specs/goulart-init/spec.md | init installs a self-contained agent runtime | No upstream adapter dependency | AUTOMATED | packages/opencode-adapter/test/install.test.ts | runtimeHasNoUpstreamDependency | NOT_STARTED |
| TP-036 | specs/goulart-init/spec.md | init leaves the bridge callable after the process exits | Bridge after one-shot init against local registry | AUTOMATED | packages/cli/test/e2e.test.ts | bridgeWorksAfterInitializerExitsInLocalRegistry | NOT_STARTED |
| TP-037 | specs/goulart-init/spec.md | init leaves the bridge callable after the process exits | Bridge after one-shot init against public registry | AUTOMATED | packages/cli/test/e2e.test.ts | bridgeWorksAfterInitializerExitsInPublicRegistry | NOT_STARTED |
| TP-038 | specs/installation-tests/spec.md | Init works in a temporary repository | E2E init in temp repo | AUTOMATED | packages/cli/test/e2e.test.ts | initializesCompleteRuntimeInTempRepo | NOT_STARTED |
| TP-039 | specs/installation-tests/spec.md | Init is idempotent in tests | Idempotent re-init | AUTOMATED | packages/cli/test/e2e.test.ts | reinitProducesIdenticalState | NOT_STARTED |
| TP-040 | specs/installation-tests/spec.md | Config structure is valid | Config validation | AUTOMATED | packages/cli/test/e2e.test.ts | installedConfigHasRequiredFields | NOT_STARTED |
| TP-041 | specs/installation-tests/spec.md | Adapter files match package source | File integrity | AUTOMATED | packages/cli/test/e2e.test.ts | installedAssetsMatchCanonicalPayloads | NOT_STARTED |
| TP-042 | specs/installation-tests/spec.md | Architecture boundaries are tested | Boundary violation detected | AUTOMATED | packages/core/test/architecture.test.ts | detectsDirectBackendInvocation | NOT_STARTED |
| TP-043 | specs/installation-tests/spec.md | Architecture boundaries are tested | Clean boundary passes | AUTOMATED | packages/core/test/architecture.test.ts | productionSourcesPassArchitectureBoundary | NOT_STARTED |
| TP-044 | specs/installation-tests/spec.md | Architecture boundaries are tested | Internal workspaces are bundled | AUTOMATED | packages/cli/test/pack.test.ts | isolatedInstallResolvesNoWorkspacePackages | NOT_STARTED |
| TP-045 | specs/installation-tests/spec.md | The bridge remains callable after initialization exits | Persistent bridge process in local registry | AUTOMATED | packages/cli/test/e2e.test.ts | separateProcessInvokesPersistentLocalRegistryBridge | NOT_STARTED |
| TP-046 | specs/installation-tests/spec.md | The bridge remains callable after initialization exits | Persistent bridge process in public registry | AUTOMATED | packages/cli/test/e2e.test.ts | separateProcessInvokesPersistentPublicRegistryBridge | NOT_STARTED |
| TP-047 | specs/installation-tests/spec.md | Workflow bridge is exercised in an initialized repository | Create and inspect a change | AUTOMATED | packages/cli/test/e2e.test.ts | bridgeExercisesChangeOperations | NOT_STARTED |
| TP-048 | specs/installation-tests/spec.md | Workflow bridge is exercised in an initialized repository | Explicit scope is preserved | AUTOMATED | packages/cli/test/e2e.test.ts | bridgePreservesExplicitScope | NOT_STARTED |
| TP-049 | specs/installation-tests/spec.md | Workflow bridge is exercised in an initialized repository | Lifecycle decision | AUTOMATED | packages/cli/test/e2e.test.ts | bridgeReturnsLifecycleDecision | NOT_STARTED |
| TP-050 | specs/installation-tests/spec.md | Workflow bridge is exercised in an initialized repository | Premature archive is blocked | AUTOMATED | packages/cli/test/e2e.test.ts | bridgeBlocksPrematureArchive | NOT_STARTED |
| TP-051 | specs/installation-tests/spec.md | Archive delegation is tested | Archive through engine | AUTOMATED | packages/cli/test/e2e.test.ts | bridgeArchivesWithoutUpstreamSkill | NOT_STARTED |
| TP-052 | specs/installation-tests/spec.md | Backend preparation is tested against existing roots | Existing backend root is preserved | AUTOMATED | packages/cli/test/e2e.test.ts | preservesExistingBackendRoot | NOT_STARTED |
| TP-053 | specs/installation-tests/spec.md | Package-tarball installation is tested | Packed CLI executes | AUTOMATED | packages/cli/test/pack.test.ts | isolatedPackedCliExecutes | NOT_STARTED |
| TP-054 | specs/installation-tests/spec.md | Package-tarball installation is tested | Packed CLI resolves the backend dependency | AUTOMATED | packages/cli/test/pack.test.ts | packedCliResolvesInstalledBackendDependency | NOT_STARTED |
| TP-055 | specs/installation-tests/spec.md | Registry publication is verified after release | Published package verified | AUTOMATED | scripts/verify-registry-release.mjs | verifiesPublishedRegistryPackage | NOT_STARTED |
| TP-056 | specs/installation-tests/spec.md | CI runs the complete validation suite | CI validation workflow | MECHANICAL | node scripts/validate-ci.mjs | ciRunsCompleteValidationSuite | NOT_STARTED |
| TP-057 | specs/installation-tests/spec.md | CI runs the complete validation suite | CI scope is validation-only | MECHANICAL | node scripts/validate-ci.mjs | ciDoesNotConfigureMergeEnforcement | NOT_STARTED |
| TP-058 | specs/opencode-adapter/spec.md | OpenCode adapter files are installed | Commands installed | AUTOMATED | packages/opencode-adapter/test/install.test.ts | installsAllGoulartCommands | NOT_STARTED |
| TP-059 | specs/opencode-adapter/spec.md | OpenCode adapter files are installed | Skills installed | AUTOMATED | packages/opencode-adapter/test/install.test.ts | installsAllGoulartSkills | NOT_STARTED |
| TP-060 | specs/opencode-adapter/spec.md | Adapter assets preserve core ownership | Core payload installed | AUTOMATED | packages/opencode-adapter/test/install.test.ts | installsCanonicalCorePayloads | NOT_STARTED |
| TP-061 | specs/opencode-adapter/spec.md | Installed skills do not invoke the backend directly | No raw OpenSpec invocation | AUTOMATED | packages/opencode-adapter/test/install.test.ts | installedRuntimeHasNoRawBackendCalls | NOT_STARTED |
| TP-062 | specs/opencode-adapter/spec.md | Installed skills use a persistent pinned bridge invocation | Pinned package invocation | AUTOMATED | packages/opencode-adapter/test/install.test.ts | installedSkillsUsePinnedGoulartPackage | NOT_STARTED |
| TP-063 | specs/opencode-adapter/spec.md | Adapter runtime is self-contained | Archive dependency absent | AUTOMATED | packages/opencode-adapter/test/install.test.ts | archiveDoesNotRequireUpstreamSkill | NOT_STARTED |
| TP-064 | specs/opencode-adapter/spec.md | Adapter files are versioned | Version recorded | AUTOMATED | packages/opencode-adapter/test/install.test.ts | recordsAdapterVersion | NOT_STARTED |
| TP-065 | specs/opencode-adapter/spec.md | Existing adapter files are handled safely | Modified file detected | AUTOMATED | packages/opencode-adapter/test/install.test.ts | promptsBeforeOverwritingModifiedFile | NOT_STARTED |
| TP-066 | specs/opencode-adapter/spec.md | OpenCode native locations remain the v0.2 target | OpenCode discovery paths | AUTOMATED | packages/opencode-adapter/test/install.test.ts | usesOpencodeNativePaths | NOT_STARTED |
| TP-067 | specs/openspec-engine/spec.md | OpenSpecEngine implements WorkflowEngine | Engine instantiation | AUTOMATED | packages/openspec-engine/test/engine.test.ts | instantiatesFromConfig | NOT_STARTED |
| TP-068 | specs/openspec-engine/spec.md | OpenSpec dependency is pinned and installed by npm | Backend dependency available | AUTOMATED | packages/openspec-engine/test/engine.test.ts | resolvesPinnedBackendDependency | NOT_STARTED |
| TP-069 | specs/openspec-engine/spec.md | OpenSpec dependency is pinned and installed by npm | Backend dependency cannot be resolved | AUTOMATED | packages/openspec-engine/test/engine.test.ts | reportsMissingBackendDependency | NOT_STARTED |
| TP-070 | specs/openspec-engine/spec.md | OpenSpec dependency is pinned and installed by npm | Backend dependency version mismatch | AUTOMATED | packages/openspec-engine/test/engine.test.ts | reportsBackendVersionMismatch | NOT_STARTED |
| TP-071 | specs/openspec-engine/spec.md | OpenSpecEngine prepares backend-owned assets | Backend prepared | AUTOMATED | packages/openspec-engine/test/engine.test.ts | preparesBackendAssets | NOT_STARTED |
| TP-072 | specs/openspec-engine/spec.md | OpenSpecEngine prepares backend-owned assets | Backend preparation is idempotent | AUTOMATED | packages/openspec-engine/test/engine.test.ts | backendPreparationIsIdempotent | NOT_STARTED |
| TP-073 | specs/openspec-engine/spec.md | OpenSpecEngine prepares backend-owned assets | User backend context preserved | AUTOMATED | packages/openspec-engine/test/engine.test.ts | preservesUserBackendContext | NOT_STARTED |
| TP-074 | specs/openspec-engine/spec.md | OpenSpecEngine prepares backend-owned assets | User backend operations preserved | AUTOMATED | packages/openspec-engine/test/engine.test.ts | preservesUserBackendOperations | NOT_STARTED |
| TP-075 | specs/openspec-engine/spec.md | OpenSpecEngine prepares backend-owned assets | Existing legacy content is not removed | AUTOMATED | packages/openspec-engine/test/engine.test.ts | doesNotRemoveExistingBackendContent | NOT_STARTED |
| TP-076 | specs/openspec-engine/spec.md | OpenSpecEngine delegates backend operations | Scope resolution delegation | AUTOMATED | packages/openspec-engine/test/engine.test.ts | delegatesScopeResolution | NOT_STARTED |
| TP-077 | specs/openspec-engine/spec.md | OpenSpecEngine delegates backend operations | Context delegation | AUTOMATED | packages/openspec-engine/test/engine.test.ts | delegatesContextAndStoreOperations | NOT_STARTED |
| TP-078 | specs/openspec-engine/spec.md | OpenSpecEngine delegates backend operations | Change creation delegation | AUTOMATED | packages/openspec-engine/test/engine.test.ts | delegatesChangeCreation | NOT_STARTED |
| TP-079 | specs/openspec-engine/spec.md | OpenSpecEngine delegates backend operations | Instructions delegation | AUTOMATED | packages/openspec-engine/test/engine.test.ts | delegatesInstructions | NOT_STARTED |
| TP-080 | specs/openspec-engine/spec.md | OpenSpecEngine delegates backend operations | Archive delegation | AUTOMATED | packages/openspec-engine/test/engine.test.ts | delegatesArchiveAndReturnsResult | NOT_STARTED |
| TP-081 | specs/openspec-engine/spec.md | OpenSpec is executed deterministically | Global OpenSpec is absent | AUTOMATED | packages/openspec-engine/test/engine.test.ts | runsWithoutGlobalOpenSpecExecutable | NOT_STARTED |
| TP-082 | specs/openspec-engine/spec.md | OpenSpec is executed deterministically | Process arguments are safe | AUTOMATED | packages/openspec-engine/test/engine.test.ts | executesBackendWithoutShell | NOT_STARTED |
| TP-083 | specs/openspec-engine/spec.md | Artifact validation is an explicit composition | Artifact is ready and delta specs are valid | AUTOMATED | packages/openspec-engine/test/engine.test.ts | reportsReadyArtifactAndValidDeltaSpecs | NOT_STARTED |
| TP-084 | specs/openspec-engine/spec.md | Artifact validation is an explicit composition | Artifact is not ready | AUTOMATED | packages/openspec-engine/test/engine.test.ts | reportsArtifactNotReady | NOT_STARTED |
| TP-085 | specs/openspec-engine/spec.md | Artifact validation is an explicit composition | Delta specs are invalid | AUTOMATED | packages/openspec-engine/test/engine.test.ts | reportsInvalidDeltaSpecs | NOT_STARTED |
| TP-086 | specs/openspec-engine/spec.md | Artifact validation is an explicit composition | Invalid validation JSON is not a transport failure | AUTOMATED | packages/openspec-engine/test/engine.test.ts | parsesNonZeroValidationReport | NOT_STARTED |
| TP-087 | specs/openspec-engine/spec.md | OpenSpec-specific paths are isolated | Path isolation | AUTOMATED | packages/openspec-engine/test/isolation.test.ts | keepsBackendPathsInsideEngine | NOT_STARTED |
| TP-088 | specs/openspec-engine/spec.md | OpenSpec-specific paths are isolated | Process isolation | AUTOMATED | packages/openspec-engine/test/isolation.test.ts | keepsBackendProcessInsideEngine | NOT_STARTED |
| TP-089 | specs/openspec-engine/spec.md | Archive has one production route | Archive without upstream skill | AUTOMATED | packages/cli/test/e2e.test.ts | bridgeArchivesWithoutUpstreamSkill | NOT_STARTED |
| TP-090 | specs/openspec-engine/spec.md | Archive has one production route | Archive preflight blocks incomplete work | MECHANICAL | npm run test:pack | releaseSmokeValidatesPackedRuntime | NOT_STARTED |
| TP-091 | specs/openspec-engine/spec.md | Archive has one production route | No separate sync operation | AUTOMATED | packages/openspec-engine/test/engine.test.ts | usesSingleArchiveOperation | NOT_STARTED |
| TP-092 | specs/product-documentation/spec.md | README serves as product landing page | README sections present | MECHANICAL | node scripts/check-readme-headings.mjs | checksRequiredReadmeSections | NOT_STARTED |
| TP-093 | specs/product-documentation/spec.md | README serves as product landing page | Workflow diagram | SEMANTIC | README.md | workflowDiagramReadabilityReview | NOT_STARTED |
| TP-094 | specs/product-documentation/spec.md | README serves as product landing page | Quick start works | SEMANTIC | README.md | quickStartTimeToValueEvaluation | NOT_STARTED |
| TP-095 | specs/product-documentation/spec.md | Getting Started works for external repositories | External repo initialization | AUTOMATED | packages/cli/test/e2e.test.ts | gettingStartedWorksInFreshRepo | NOT_STARTED |
| TP-096 | specs/product-documentation/spec.md | Documentation reflects actual implementation | Commands match implementation | AUTOMATED | packages/cli/test/docs.test.ts | documentedCommandsExist | NOT_STARTED |
| TP-097 | specs/product-documentation/spec.md | Documentation explains the runtime and backend boundary | Generated layout documented | MECHANICAL | node scripts/check-readme-headings.mjs | generatedLayoutIsDocumented | NOT_STARTED |
| TP-098 | specs/product-documentation/spec.md | Documentation explains the runtime and backend boundary | Backend relationship documented | MECHANICAL | node scripts/check-readme-headings.mjs | backendRelationshipIsDocumented | NOT_STARTED |
| TP-099 | specs/product-documentation/spec.md | Documentation states the adapter-bridge role | Bridge role clear | MECHANICAL | node scripts/check-readme-headings.mjs | bridgeRoleIsDocumented | NOT_STARTED |
| TP-100 | specs/product-documentation/spec.md | Documentation states runtime prerequisites | Prerequisite documented | MECHANICAL | node scripts/check-readme-headings.mjs | nodePrerequisiteIsDocumented | NOT_STARTED |
| TP-101 | specs/product-documentation/spec.md | Uninstall/removal deferral is documented | Removal guidance present | MECHANICAL | node scripts/check-readme-headings.mjs | uninstallDeferralIsDocumented | NOT_STARTED |
| TP-102 | specs/project-state/spec.md | Goulart configuration directory | Directory created on init | AUTOMATED | packages/cli/test/project-state.test.ts | initCreatesGoulartDirectory | NOT_STARTED |
| TP-103 | specs/project-state/spec.md | Goulart configuration directory | Directory not created outside init | AUTOMATED | packages/cli/test/project-state.test.ts | nonInitDoesNotCreateGoulartDirectory | NOT_STARTED |
| TP-104 | specs/project-state/spec.md | Configuration file format | Valid config structure | AUTOMATED | packages/cli/test/project-state.test.ts | configContainsRequiredFields | NOT_STARTED |
| TP-105 | specs/project-state/spec.md | Goulart configuration is authoritative | Backend config does not select the engine | AUTOMATED | packages/cli/test/project-state.test.ts | goulartConfigOverridesBackendConfig | NOT_STARTED |
| TP-106 | specs/project-state/spec.md | Goulart configuration is authoritative | Installed adapter resolves through Goulart | AUTOMATED | packages/cli/test/project-state.test.ts | adapterResolvesBackendThroughGoulart | NOT_STARTED |
| TP-107 | specs/project-state/spec.md | Backend-owned state remains separate | Backend preparation ownership | AUTOMATED | packages/cli/test/project-state.test.ts | backendPreparationIsOwnedByEngine | NOT_STARTED |
| TP-108 | specs/project-state/spec.md | Configuration is human-readable | Hand-editable | SEMANTIC | .goulart/config.yaml | handEditableConfigEvaluation | NOT_STARTED |
| TP-109 | specs/runtime-packaging/spec.md | Installed runtime contains the complete manifest | Complete OpenCode manifest | AUTOMATED | packages/cli/test/e2e.test.ts | initializesCompleteRuntimeInTempRepo | NOT_STARTED |
| TP-110 | specs/runtime-packaging/spec.md | Installed runtime contains the complete manifest | No missing runtime dependency | AUTOMATED | packages/cli/test/e2e.test.ts | runtimeHasNoMissingDependency | NOT_STARTED |
| TP-111 | specs/runtime-packaging/spec.md | Published tarball contains the executable runtime | Tarball contents verified | MECHANICAL | npm pack --json && node scripts/verify-pack.mjs | tarballContainsRuntimeAssetsAndDependency | NOT_STARTED |
| TP-112 | specs/runtime-packaging/spec.md | Published tarball contains the executable runtime | Packed binary executes | AUTOMATED | packages/cli/test/pack.test.ts | isolatedPackedCliExecutes | NOT_STARTED |
| TP-113 | specs/runtime-packaging/spec.md | Published package identity is deterministic | Package metadata | AUTOMATED | packages/cli/test/pack.test.ts | packageMetadataIsDeterministic | NOT_STARTED |
| TP-114 | specs/runtime-packaging/spec.md | Runtime assets are versioned and reproducible | Reproducible clean install | AUTOMATED | packages/cli/test/e2e.test.ts | cleanInstallsAreReproducible | NOT_STARTED |
| TP-115 | specs/runtime-packaging/spec.md | The bridge remains available after one-shot initialization | Persistent bridge availability in local registry | AUTOMATED | packages/cli/test/e2e.test.ts | bridgeWorksAfterInitializerExitsInLocalRegistry | NOT_STARTED |
| TP-116 | specs/runtime-packaging/spec.md | The bridge remains available after one-shot initialization | Persistent bridge availability in public registry | AUTOMATED | packages/cli/test/e2e.test.ts | bridgeWorksAfterInitializerExitsInPublicRegistry | NOT_STARTED |
| TP-117 | specs/runtime-packaging/spec.md | Publication validation precedes release | Release smoke succeeds | MECHANICAL | npm run test:pack | releaseSmokeValidatesPackedRuntime | NOT_STARTED |
| TP-118 | specs/runtime-packaging/spec.md | The package is published and registry-verified | Registry publication succeeds | AUTOMATED | scripts/verify-registry-release.mjs | verifiesPublishedRegistryPackage | NOT_STARTED |
| TP-119 | specs/runtime-packaging/spec.md | The package is published and registry-verified | Registry verification installs the package | AUTOMATED | scripts/verify-registry-release.mjs | installsPublishedRegistryPackage | NOT_STARTED |
| TP-120 | specs/runtime-packaging/spec.md | Release order is canonical | Canonical release sequence | AUTOMATED | packages/cli/test/release.test.ts | enforcesCanonicalReleaseSequence | NOT_STARTED |
| TP-121 | specs/runtime-packaging/spec.md | Release order is canonical | Publication failure blocks progression | AUTOMATED | packages/cli/test/release.test.ts | blocksProgressionWhenPublicationFails | NOT_STARTED |
| TP-122 | specs/runtime-packaging/spec.md | Internal workspaces are not separate release prerequisites | Isolated install has no workspace resolution | AUTOMATED | packages/cli/test/pack.test.ts | isolatedInstallResolvesNoWorkspacePackages | NOT_STARTED |
| TP-123 | specs/safe-initialization/spec.md | Re-init detects existing installation | Already initialized | AUTOMATED | packages/core/test/safe-init.test.ts | detectsExistingInstallation | NOT_STARTED |
| TP-124 | specs/safe-initialization/spec.md | User changes are preserved | Modified config preserved | AUTOMATED | packages/core/test/safe-init.test.ts | preservesModifiedConfigUntilConfirmed | NOT_STARTED |
| TP-125 | specs/safe-initialization/spec.md | User changes are preserved | Modified adapter files preserved | AUTOMATED | packages/core/test/safe-init.test.ts | preservesModifiedAdapterFileUntilConfirmed | NOT_STARTED |
| TP-126 | specs/safe-initialization/spec.md | User changes are preserved | Modified backend assets preserved | AUTOMATED | packages/core/test/safe-init.test.ts | preservesModifiedBackendAssetUntilConfirmed | NOT_STARTED |
| TP-127 | specs/safe-initialization/spec.md | User changes are preserved | User backend context preserved | AUTOMATED | packages/core/test/safe-init.test.ts | preservesUserBackendConfiguration | NOT_STARTED |
| TP-128 | specs/safe-initialization/spec.md | Init is idempotent for unmodified state | Clean re-init | AUTOMATED | packages/core/test/safe-init.test.ts | cleanReinitIsByteIdentical | NOT_STARTED |
| TP-129 | specs/safe-initialization/spec.md | Modified files are detected by content | Timestamp-only change | AUTOMATED | packages/core/test/safe-init.test.ts | usesContentHashesNotTimestamps | NOT_STARTED |
| TP-130 | specs/safe-initialization/spec.md | Config schema evolution is acknowledged | Incompatible config triggers re-init prompt | AUTOMATED | packages/core/test/safe-init.test.ts | incompatibleConfigTriggersPrompt | NOT_STARTED |
| TP-131 | specs/workflow-engine/spec.md | WorkflowEngine interface exists | Interface defined | AUTOMATED | packages/core/test/workflow-engine.test.ts | interfaceExportsAllMethods | NOT_STARTED |
| TP-132 | specs/workflow-engine/spec.md | Root and store scope are resolved once and propagated | Explicit root is propagated | AUTOMATED | packages/core/test/workflow-engine.test.ts | propagatesExplicitRoot | NOT_STARTED |
| TP-133 | specs/workflow-engine/spec.md | Root and store scope are resolved once and propagated | Explicit store is propagated | AUTOMATED | packages/core/test/workflow-engine.test.ts | propagatesExplicitStore | NOT_STARTED |
| TP-134 | specs/workflow-engine/spec.md | Root and store scope are resolved once and propagated | Missing root is reported | AUTOMATED | packages/core/test/workflow-engine.test.ts | reportsMissingScope | NOT_STARTED |
| TP-135 | specs/workflow-engine/spec.md | Core workflow service owns lifecycle sequencing | Engine delegation | AUTOMATED | packages/core/test/workflow-engine.test.ts | delegatesOperationsToConfiguredEngine | NOT_STARTED |
| TP-136 | specs/workflow-engine/spec.md | Core workflow service owns lifecycle sequencing | Backend primitive terminology | AUTOMATED | packages/core/test/workflow-engine.test.ts | engineContractUsesBackendPrimitiveTerms | NOT_STARTED |
| TP-137 | specs/workflow-engine/spec.md | Lifecycle stages and transitions are explicit | Planning stage | AUTOMATED | packages/core/test/lifecycle.test.ts | reportsPlanningStage | NOT_STARTED |
| TP-138 | specs/workflow-engine/spec.md | Lifecycle stages and transitions are explicit | Plan-review stage | AUTOMATED | packages/core/test/lifecycle.test.ts | reportsPlanReviewStage | NOT_STARTED |
| TP-139 | specs/workflow-engine/spec.md | Lifecycle stages and transitions are explicit | Planning-complete decision | AUTOMATED | packages/core/test/lifecycle.test.ts | reportsPlanningCompleteStage | NOT_STARTED |
| TP-140 | specs/workflow-engine/spec.md | Lifecycle stages and transitions are explicit | Implementation stage | AUTOMATED | packages/core/test/lifecycle.test.ts | reportsImplementationStage | NOT_STARTED |
| TP-141 | specs/workflow-engine/spec.md | Lifecycle stages and transitions are explicit | Code-review stage | AUTOMATED | packages/core/test/lifecycle.test.ts | reportsCodeReviewStage | NOT_STARTED |
| TP-142 | specs/workflow-engine/spec.md | Lifecycle stages and transitions are explicit | Verification stage | AUTOMATED | packages/core/test/lifecycle.test.ts | reportsVerificationStage | NOT_STARTED |
| TP-143 | specs/workflow-engine/spec.md | Lifecycle stages and transitions are explicit | Archive-ready decision | AUTOMATED | packages/core/test/lifecycle.test.ts | reportsArchiveReadyStage | NOT_STARTED |
| TP-144 | specs/workflow-engine/spec.md | Lifecycle stages and transitions are explicit | Archived stage | AUTOMATED | packages/core/test/lifecycle.test.ts | reportsArchivedStage | NOT_STARTED |
| TP-145 | specs/workflow-engine/spec.md | Mutating operations enforce lifecycle gates | Premature create is rejected | AUTOMATED | packages/core/test/lifecycle.test.ts | rejectsPrematureCreate | NOT_STARTED |
| TP-146 | specs/workflow-engine/spec.md | Mutating operations enforce lifecycle gates | Premature archive is rejected | AUTOMATED | packages/core/test/lifecycle.test.ts | rejectsPrematureArchive | NOT_STARTED |
| TP-147 | specs/workflow-engine/spec.md | Mutating operations enforce lifecycle gates | Blocked operation reports unresolved gates | AUTOMATED | packages/core/test/lifecycle.test.ts | reportsUnresolvedGates | NOT_STARTED |
| TP-148 | specs/workflow-engine/spec.md | Lifecycle evidence is recognized deterministically | Plan-review evidence recognized | AUTOMATED | packages/core/test/lifecycle.test.ts | recognizesPlanReviewEvidence | NOT_STARTED |
| TP-149 | specs/workflow-engine/spec.md | Lifecycle evidence is recognized deterministically | Code-review evidence recognized | AUTOMATED | packages/core/test/lifecycle.test.ts | recognizesCodeReviewEvidence | NOT_STARTED |
| TP-150 | specs/workflow-engine/spec.md | Lifecycle evidence is recognized deterministically | Verify evidence recognized | AUTOMATED | packages/core/test/lifecycle.test.ts | recognizesVerifyEvidence | NOT_STARTED |
| TP-151 | specs/workflow-engine/spec.md | Lifecycle evidence is recognized deterministically | Malformed evidence is unresolved | AUTOMATED | packages/core/test/lifecycle.test.ts | treatsMalformedEvidenceAsUnresolved | NOT_STARTED |
| TP-152 | specs/workflow-engine/spec.md | Lifecycle evidence is recognized deterministically | Revision freshness is evidence-based | AUTOMATED | packages/core/test/lifecycle.test.ts | usesRevisionEvidenceForFreshness | NOT_STARTED |
| TP-153 | specs/workflow-engine/spec.md | STOP is not an automatic transition | Decision does not mutate artifacts | AUTOMATED | packages/core/test/lifecycle.test.ts | decisionDoesNotMutateArtifacts | NOT_STARTED |
| TP-154 | specs/workflow-engine/spec.md | Core does not call a backend directly | No direct OpenSpec calls in source | AUTOMATED | packages/core/test/architecture.test.ts | productionSourcesPassArchitectureBoundary | NOT_STARTED |
| TP-155 | specs/workflow-engine/spec.md | Core does not call a backend directly | No direct OpenSpec calls in installed assets | AUTOMATED | packages/opencode-adapter/test/install.test.ts | installedRuntimeHasNoRawBackendCalls | NOT_STARTED |
| TP-156 | specs/workflow-engine/spec.md | Engine is configurable | Engine field present | AUTOMATED | packages/core/test/config.test.ts | readsEngineFieldFromConfig | NOT_STARTED |
| TP-157 | specs/workflow-engine/spec.md | Engine is configurable | Default engine | AUTOMATED | packages/core/test/config.test.ts | defaultsMissingEngineToOpenspec | NOT_STARTED |
| TP-158 | specs/workflow-engine/spec.md | Adapter bridge is backend-neutral | Bridge delegates through core | AUTOMATED | packages/cli/test/workflow-bridge.test.ts | delegatesThroughCoreService | NOT_STARTED |
| TP-159 | specs/workflow-engine/spec.md | Operation contracts are versioned and backend-neutral | Context data contract | AUTOMATED | packages/core/test/contracts.test.ts | contextUsesStableDataContract | NOT_STARTED |
| TP-160 | specs/workflow-engine/spec.md | Operation contracts are versioned and backend-neutral | Archive data contract | AUTOMATED | packages/core/test/contracts.test.ts | archiveUsesStableDataContract | NOT_STARTED |
| TP-161 | specs/workflow-engine/spec.md | Operation contracts are versioned and backend-neutral | Lifecycle data contract | AUTOMATED | packages/core/test/contracts.test.ts | lifecycleUsesStableDataContract | NOT_STARTED |
| TP-162 | specs/workflow-engine/spec.md | Operation contracts are versioned and backend-neutral | Golden fixtures preserve the contract | AUTOMATED | packages/core/test/contracts.test.ts | goldenFixturesFreezeOperationPayloads | NOT_STARTED |
| TP-163 | specs/workflow-engine/spec.md | A different backend remains viable | A different backend remains viable | AUTOMATED | packages/cli/test/workflow-bridge.test.ts | mockEnginePreservesContract | NOT_STARTED |

### Validation Types

- **AUTOMATED**: Scenario verified by an automated test (unit, integration, E2E). Record test file path and test function/method name.
- **MECHANICAL**: Scenario verified by a deterministic command or tool (lint, typecheck, build, schema validation, static checks). Record the command or mechanical check.
- **SEMANTIC**: Scenario cannot reasonably be validated automatically or mechanically. Record why automation is unsuitable, who or what performs the evaluation, and sufficient evaluation description for later verification.

## Scenario Mapping Rules

- Every `#### Scenario:` from every spec file appears exactly once in this ledger by Spec Path + Requirement + Scenario identity.
- Validation statuses are tracking evidence only and do not prove historical TDD chronology.
- Unmapped Scenarios must equal 0 before downstream task generation.

## Semantic Entry Detail

| ID | Semantic Rationale | Semantic Evaluator | Evaluation Description |
|---|---|---|---|
| TP-093 | Diagram correctness and readability require human interpretation of the rendered Markdown lifecycle. | Human reviewer | Review README workflow diagram and confirm it accurately and readably presents plan → review → apply → verify → archive. |
| TP-094 | Time-to-value and comprehension depend on a human following the documented flow in a fresh repository. | Human evaluator | Follow README Quick Start in a fresh git repository, measure time to successful initialization, and confirm it is within five minutes. |
| TP-108 | Human ergonomics and preservation of manual edits cannot be fully judged by a deterministic assertion. | Human reviewer | Open .goulart/config.yaml, confirm the YAML is readable and documented, edit a value, and confirm subsequent commands respect it. |

## Coverage Summary

Total Scenarios: 163
Mapped Scenarios: 163
Unmapped Scenarios: 0

## Coverage Integrity

| Entry | Change | Coverage Impact | Spec Amendment | Rationale |
|---|---|---|---|---|
| TP-001–TP-163 | Replaced the stale 49-entry ledger after the material v0.2 runtime-plan corrections | None — all 163 current scenarios are mapped | `1d32bf7`, `99ce27b`, `88f99b0`, `dd92fe5` | The prior ledger covered a superseded plan and omitted current scenario identities while retaining stale identities. The regenerated ledger reflects the final current contract, including scoped lifecycle enforcement and local/public registry release evidence. |
