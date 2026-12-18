import { execFileSync } from "node:child_process";
import { delimiter } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createIsolatedWorkRoot,
  ensureCliBuildOutput,
  globalPrefixBinDir,
  installTarballIntoIsolatedPrefix,
  packCliTarball,
  packedTarballPath,
  removeIsolatedWorkRoot,
  repositoryFreePath,
} from "./helpers/pack-harness.js";
import {
  EXPECTED_MANAGED_FILES,
  initializeCleanRepository,
  snapshotManagedAssets,
} from "./helpers/e2e-harness.js";

// TP-114 (specs/runtime-packaging/spec.md, "Runtime assets are versioned and
// reproducible" / "Reproducible clean install"): the same package version
// initializing two clean repositories SHALL produce byte-identical managed
// Goulart, adapter, and backend assets. The installer records the adapter
// version and generates every managed asset deterministically — no
// nondeterministic content, and stable ordering/generation for every managed
// payload.

describe("CLI temporary-repository E2E", () => {
  it("cleanInstallsAreReproducible", async () => {
    const workRoot = await createIsolatedWorkRoot();
    try {
      const report = packCliTarball(workRoot);
      const prefix = installTarballIntoIsolatedPrefix(
        workRoot,
        packedTarballPath(workRoot, report),
      );

      // Isolated execution: only the installed `goulart` plus a
      // repository-free PATH, so both repositories are initialized by the
      // exact same package version from the tarball.
      const env = {
        ...process.env,
        PATH: `${globalPrefixBinDir(prefix)}${delimiter}${repositoryFreePath()}`,
      };

      const repoA = initializeCleanRepository(workRoot, "repo-a", env);
      const repoB = initializeCleanRepository(workRoot, "repo-b", env);

      const snapshotA = snapshotManagedAssets(repoA);
      const snapshotB = snapshotManagedAssets(repoB);

      // No vacuous pass: both clean installs must carry the complete frozen
      // managed-asset set before byte identity is meaningful.
      expect(
        [...snapshotA.keys()].sort(),
        "repo A must contain the complete managed-asset set",
      ).toEqual(EXPECTED_MANAGED_FILES);
      expect(
        [...snapshotB.keys()].sort(),
        "repo B must contain the complete managed-asset set",
      ).toEqual(EXPECTED_MANAGED_FILES);

      // Reproducible clean install: the managed Goulart, adapter, and backend
      // assets are byte-identical between the two clean repositories.
      const differingFiles = [...snapshotA.entries()]
        .filter(
          ([relativePath, digest]) => snapshotB.get(relativePath) !== digest,
        )
        .map(([relativePath]) => relativePath);
      expect(
        differingFiles,
        "managed assets of two clean installs of the same version must be byte-identical",
      ).toEqual([]);
    } finally {
      ensureCliBuildOutput();
      await removeIsolatedWorkRoot(workRoot);
    }
    // Pack, isolated global install of the tarball (runtime dependency tree),
    // and two clean-repository initializations form one integration boundary.
  }, 300_000);
});