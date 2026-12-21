// Deterministic inspection of the published `goulart-sdd` tarball (task 8.2;
// TP-111, specs/runtime-packaging/spec.md "Published tarball contains the
// executable runtime" / "Tarball contents verified").
//
// Verifies the tarball against the single pack asset manifest
// (`scripts/pack-asset-manifest.mjs`):
//
// - the `npm pack --json` report describes exactly one package with the
//   frozen identity (name, version) and its file list matches the tarball;
// - every tarball entry lies within the explicit `files` allow-list (plus
//   the always-included package metadata files);
// - the bundled CLI entry point and every canonical runtime asset are
//   present (core-owned methodology payloads, backend schema/templates,
//   and the adapter-owned OpenCode asset manifest);
// - every packaged canonical asset is version-rendered: no unresolved
//   adapter-version token survives into the tarball, and every canonical
//   skill payload carries the version-pinned bridge locator for the
//   published package version (task 8.5 pinning correction; design.md
//   "Package and release contract" build-time embedding);
// - no workspace source, test, `node_modules`, or unpublished
//   `@goulart-sdd/*` workspace package content leaked into the tarball;
// - the packed manifest declares the pinned backend dependency
//   `@fission-ai/openspec@1.13.0` exactly, declares no separately published
//   internal workspace dependencies, and carries the explicit allow-list.
//
// The tarball itself is inspected directly (gzip magic + ustar entry table +
// embedded `package/package.json`), not only through the pack report.
//
// Usage:
//   node scripts/verify-pack.mjs                  # pack + verify (TP-111)
//   node scripts/verify-pack.mjs --tarball <f>    # verify an existing tarball
//
// Exit code 0 on success, 1 on any violation (reported deterministically).

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import {
  BACKEND_DEPENDENCY_NAME,
  BACKEND_DEPENDENCY_VERSION,
  PACK_ASSET_ROOT_PREFIX,
  PACK_ASSET_STAGES,
  PACK_BIN_COMMAND,
  PACK_BIN_ENTRY,
  PACK_FILES_ALLOW_LIST,
  PACK_NODE_ENGINE,
  PACK_PACKAGE_NAME,
  PACK_PACKAGE_VERSION,
  expectedPackAssetFiles,
} from "./pack-asset-manifest.mjs";
import { CANONICAL_ASSET_VERSION_TOKEN } from "./canonical-asset-rendering.mjs";

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

/** npm always includes these package metadata files regardless of `files`. */
function isAlwaysIncludedFile(packageRootPath) {
  return (
    packageRootPath === "package.json" ||
    /^readme(\.|$)/i.test(packageRootPath) ||
    /^licen[cs]e(\.|$)/i.test(packageRootPath) ||
    /^copying(\.|$)/i.test(packageRootPath)
  );
}

function isInsideAllowList(packageRootPath) {
  return PACK_FILES_ALLOW_LIST.some((entry) =>
    packageRootPath.startsWith(entry),
  );
}

function isZeroBlock(block) {
  for (const byte of block) {
    if (byte !== 0) {
      return false;
    }
  }
  return true;
}

function readHeaderString(block, start, length) {
  const slice = block.subarray(start, start + length);
  let end = 0;
  while (end < length && slice[end] !== 0) {
    end += 1;
  }
  return Buffer.from(slice.subarray(0, end)).toString("utf8");
}

/**
 * Minimal deterministic ustar entry table reader (no external dependency).
 * Returns regular file entries only; directory, pax, and other control
 * entries are skipped so the table matches the `npm pack --json` file list.
 */
function listTarFileEntries(tar) {
  const entries = [];
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (isZeroBlock(header)) {
      // End-of-archive marker: skip any trailing zero blocks and stop.
      offset += 512;
      while (
        offset + 512 <= tar.length &&
        isZeroBlock(tar.subarray(offset, offset + 512))
      ) {
        offset += 512;
      }
      break;
    }
    const name = readHeaderString(header, 0, 100);
    const prefix = readHeaderString(header, 345, 155);
    const sizeField = readHeaderString(header, 124, 12);
    const typeFlag = header[156] === 0 ? "0" : String.fromCharCode(header[156]);
    const size = Number.parseInt(sizeField === "" ? "0" : sizeField, 8);
    const dataOffset = offset + 512;
    if (typeFlag === "0" || typeFlag === "") {
      entries.push({
        path: prefix === "" ? name : `${prefix}/${name}`,
        size: Number.isNaN(size) ? 0 : size,
        dataOffset,
      });
    }
    offset = dataOffset + Math.ceil(size / 512) * 512;
  }
  return entries;
}

/** Reads and inspects one packed tarball; returns the collected violations. */
function inspectTarball(tarballPath, report) {
  const violations = [];
  const compressed = readFileSync(tarballPath);
  if (compressed[0] !== 0x1f || compressed[1] !== 0x8b) {
    violations.push("tarball is not a gzip archive");
    return { violations, fileCount: 0 };
  }

  const tar = gunzipSync(compressed);
  const entries = listTarFileEntries(tar);
  const fileEntries = entries.map((entry) => ({
    ...entry,
    packageRootPath: entry.path.startsWith("package/")
      ? entry.path.slice("package/".length)
      : entry.path,
  }));
  const paths = fileEntries.map((entry) => entry.packageRootPath).sort();

  // 1. Explicit allow-list enforcement.
  for (const packageRootPath of paths) {
    if (isAlwaysIncludedFile(packageRootPath)) {
      continue;
    }
    if (!isInsideAllowList(packageRootPath)) {
      violations.push(`file outside the explicit allow-list: ${packageRootPath}`);
    }
  }

  // 2. Runtime asset completeness and CLI entry point.
  for (const asset of expectedPackAssetFiles()) {
    if (!paths.includes(asset)) {
      violations.push(`missing runtime asset in tarball: ${asset}`);
    }
  }
  if (!paths.includes(PACK_BIN_ENTRY)) {
    violations.push(`missing bundled CLI entry point: ${PACK_BIN_ENTRY}`);
  }

  // 2b. Version-rendered canonical assets: the packaged payload carries the
  //     build-time embedded published version (design.md "Package and release
  //     contract"), so no unresolved adapter-version token may survive into
  //     the tarball, and every canonical skill payload must carry the
  //     version-pinned bridge locator for exactly this package version
  //     (task 8.5 pinning correction; specs/opencode-adapter "Installed
  //     skills use a persistent pinned bridge invocation").
  const pinnedLocator = `npx --yes ${PACK_PACKAGE_NAME}@${PACK_PACKAGE_VERSION} workflow`;
  for (const entry of fileEntries) {
    if (!entry.packageRootPath.startsWith(PACK_ASSET_ROOT_PREFIX)) {
      continue;
    }
    const content = tar
      .subarray(entry.dataOffset, entry.dataOffset + entry.size)
      .toString("utf8");
    if (content.includes(CANONICAL_ASSET_VERSION_TOKEN)) {
      violations.push(
        `packaged asset retains the unresolved adapter-version token: ` +
          entry.packageRootPath,
      );
    }
    for (const stage of PACK_ASSET_STAGES) {
      const skillPath = `${PACK_ASSET_ROOT_PREFIX}methodology/skills/goulart-${stage}/SKILL.md`;
      if (entry.packageRootPath === skillPath && !content.includes(pinnedLocator)) {
        violations.push(
          `packaged skill asset lacks the version-pinned bridge locator ` +
            `"${pinnedLocator}": ${skillPath}`,
        );
      }
    }
  }

  // 3. No workspace leakage and no separately published workspace packages.
  for (const packageRootPath of paths) {
    if (
      packageRootPath.includes("node_modules") ||
      packageRootPath.includes("@goulart-sdd/") ||
      /(^|\/)(src|test)(\/|$)/.test(packageRootPath)
    ) {
      violations.push(`workspace content leaked into tarball: ${packageRootPath}`);
    }
  }

  // 4. Packed manifest: frozen identity, pinned backend dependency, no
  //    unpublished workspace dependencies, explicit allow-list.
  const manifestEntry = fileEntries.find(
    (entry) => entry.packageRootPath === "package.json",
  );
  if (manifestEntry === undefined) {
    violations.push("tarball is missing package.json");
  } else {
    const manifest = JSON.parse(
      tar
        .subarray(manifestEntry.dataOffset, manifestEntry.dataOffset + manifestEntry.size)
        .toString("utf8"),
    );
    if (manifest.name !== PACK_PACKAGE_NAME) {
      violations.push(
        `package name is "${String(manifest.name)}", expected "${PACK_PACKAGE_NAME}"`,
      );
    }
    if (manifest.version !== PACK_PACKAGE_VERSION) {
      violations.push(
        `package version is "${String(manifest.version)}", expected "${PACK_PACKAGE_VERSION}"`,
      );
    }
    const bin = manifest.bin ?? {};
    if (bin[PACK_BIN_COMMAND] !== PACK_BIN_ENTRY) {
      violations.push(
        `binary "${PACK_BIN_COMMAND}" does not point at "${PACK_BIN_ENTRY}"`,
      );
    }
    const engines = manifest.engines ?? {};
    if (engines.node !== PACK_NODE_ENGINE) {
      violations.push(
        `engines.node is "${String(engines.node)}", expected "${PACK_NODE_ENGINE}"`,
      );
    }
    if (
      manifest.dependencies?.[BACKEND_DEPENDENCY_NAME] !==
      BACKEND_DEPENDENCY_VERSION
    ) {
      violations.push(
        `backend dependency ${BACKEND_DEPENDENCY_NAME}@${BACKEND_DEPENDENCY_VERSION} ` +
          "is not declared exactly in dependencies",
      );
    }
    const workspaceDependencies = [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
    ].filter((name) => name.startsWith("@goulart-sdd/"));
    if (workspaceDependencies.length > 0) {
      violations.push(
        `separately published internal workspace dependencies declared: ` +
          workspaceDependencies.join(", "),
      );
    }
    const filesField = manifest.files;
    const expectedAllowList = JSON.stringify([...PACK_FILES_ALLOW_LIST]);
    if (
      !Array.isArray(filesField) ||
      JSON.stringify(filesField) !== expectedAllowList
    ) {
      violations.push(
        "manifest files field does not match the explicit tarball allow-list",
      );
    }
  }

  // 5. Cross-check the `npm pack --json` report against the tarball itself
  //    (default mode only): the report must not claim files the archive does
  //    not carry, and vice versa.
  if (report !== undefined) {
    if (report.name !== PACK_PACKAGE_NAME || report.version !== PACK_PACKAGE_VERSION) {
      violations.push(
        `pack report identity "${String(report.name)}@${String(report.version)}" ` +
          `does not match "${PACK_PACKAGE_NAME}@${PACK_PACKAGE_VERSION}"`,
      );
    }
    const reportedPaths = report.files.map((file) => file.path).sort();
    if (JSON.stringify(reportedPaths) !== JSON.stringify(paths)) {
      violations.push(
        "npm pack --json report file list does not match the tarball entry table",
      );
    }
  }

  return { violations, fileCount: paths.length };
}

/** Packs the CLI workspace into `destination` and parses the JSON report. */
function packWorkspaceCli(destination) {
  const stdout = execFileSync(
    "npm",
    [
      "pack",
      "--workspace",
      PACK_PACKAGE_NAME,
      "--pack-destination",
      destination,
      "--json",
    ],
    {
      cwd: repositoryRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let reports;
  try {
    reports = JSON.parse(stdout);
  } catch {
    throw new Error("npm pack --json produced unparseable stdout");
  }
  if (!Array.isArray(reports) || reports.length !== 1) {
    throw new Error(
      `npm pack --json must report exactly one package (got ${String(reports?.length ?? "none")})`,
    );
  }
  return reports[0];
}

function reportSuccess(sourceDescription, fileCount) {
  const assetCount = expectedPackAssetFiles().length;
  console.log(
    `verify-pack: ${PACK_PACKAGE_NAME}@${PACK_PACKAGE_VERSION} tarball verified`,
  );
  console.log(`verify-pack:   source: ${sourceDescription}`);
  console.log(`verify-pack:   entry point: ${PACK_BIN_ENTRY} present`);
  console.log(
    `verify-pack:   runtime assets: ${String(assetCount)}/${String(assetCount)} present within the explicit allow-list`,
  );
  console.log(
    `verify-pack:   canonical assets: version token rendered; pinned bridge locator present`,
  );
  console.log(
    `verify-pack:   backend dependency: ${BACKEND_DEPENDENCY_NAME}@${BACKEND_DEPENDENCY_VERSION} declared exactly`,
  );
  console.log(
    "verify-pack:   workspace packages: none published separately; no source/test leakage",
  );
  console.log(`verify-pack:   tarball files: ${String(fileCount)}`);
}

function main() {
  const args = process.argv.slice(2);
  const tarballFlagIndex = args.indexOf("--tarball");

  try {
    if (tarballFlagIndex === -1) {
      // Default mode: pack the workspace CLI and verify (TP-111 evidence:
      // `npm pack --json && node scripts/verify-pack.mjs`).
      const workDir = mkdtempSync(join(tmpdir(), "goulart-verify-pack-"));
      try {
        const report = packWorkspaceCli(workDir);
        const sourceDescription =
          `npm pack --json report (${String(report.name)}@${String(report.version)}, 1 package) ` +
          `cross-checked against tarball ${report.filename}`;
        const { violations, fileCount } = inspectTarball(
          join(workDir, report.filename),
          report,
        );
        if (violations.length > 0) {
          reportViolations(sourceDescription, violations);
          return;
        }
        reportSuccess(sourceDescription, fileCount);
      } finally {
        rmSync(workDir, { recursive: true, force: true });
      }
      return;
    }

    const tarballPath = args[tarballFlagIndex + 1];
    if (tarballPath === undefined || tarballPath.startsWith("--")) {
      console.error("verify-pack: --tarball requires a tarball file path");
      process.exitCode = 1;
      return;
    }
    const resolvedTarball = resolve(tarballPath);
    const sourceDescription = `existing tarball ${resolvedTarball}`;
    const { violations, fileCount } = inspectTarball(
      resolvedTarball,
      undefined,
    );
    if (violations.length > 0) {
      reportViolations(sourceDescription, violations);
      return;
    }
    reportSuccess(sourceDescription, fileCount);
  } catch (error) {
    console.error(
      `verify-pack: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}

function reportViolations(sourceDescription, violations) {
  console.error(
    `verify-pack: ${PACK_PACKAGE_NAME}@${PACK_PACKAGE_VERSION} tarball FAILED`,
  );
  console.error(`verify-pack:   source: ${sourceDescription}`);
  for (const violation of violations) {
    console.error(`verify-pack:   VIOLATION: ${violation}`);
  }
  process.exitCode = 1;
}

main();
