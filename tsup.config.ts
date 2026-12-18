import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    cli: "packages/cli/src/index.ts",
  },
  outDir: "packages/cli/dist",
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
  onSuccess: "node -e \"console.log('CLI build complete')\"",
});
