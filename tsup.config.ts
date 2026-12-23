import { defineConfig } from "tsup";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// Anchor every path to this configuration file's own directory so the build
// resolves identically from the repository root (`tsup`) and from the CLI
// package directory (`npm run build -w goulart-sdd`, `prepack`).
const configDirectory = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  entry: {
    cli: resolve(configDirectory, "packages/cli/src/index.ts"),
  },
  outDir: resolve(configDirectory, "packages/cli/dist"),
  format: ["esm"],
  target: "node20.19",
  platform: "node",
  bundle: true,
  splitting: false,
  sourcemap: true,
  clean: true,
  noExternal: [/^@goulart-sdd\//],
  external: ["@fission-ai/openspec", "commander", "prompts", "yaml"],
  banner: {
    js: "#!/usr/bin/env node",
  },
  // The completion marker goes to stderr so `npm pack --json` stdout stays
  // pure JSON when `prepack` runs this build.
  onSuccess: "node -e \"console.error('CLI build complete')\"",
});
