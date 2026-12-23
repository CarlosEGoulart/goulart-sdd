import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["packages/*/test/**/*.test.ts"],
    passWithNoTests: false,
    restoreMocks: true,
    // The packed-CLI and release-smoke boundaries mutate and rebuild the
    // shared `packages/cli/dist` output through `npm pack` prepack. Running
    // test files in parallel allowed one file to remove that output while
    // another was packing/installing it, producing intermittent
    // `spawnSync goulart ENOENT` failures in CI. Keep file execution
    // sequential so every packed-artifact boundary observes a stable build.
    fileParallelism: false,
  },
});
