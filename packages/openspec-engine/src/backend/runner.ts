import { spawn } from "node:child_process";
import {
  resolveBackendDependency,
  type ResolveBackendDependencyOptions,
  type ResolvedBackendDependency,
} from "./dependency.js";

/**
 * Deterministic backend process execution (Task 5.2; TP-081, TP-082).
 *
 * The resolved pinned OpenSpec dependency is executed with the current Node
 * executable (`process.execPath`), an argument array, no shell, and the
 * resolved scope root as the working directory. The runner never relies on a
 * global `openspec` executable or a `node_modules/.bin` PATH entry: the
 * command is always the absolute `process.execPath` and the first argument is
 * always the absolute path of the installed package binary located by the
 * Task 5.1 resolver.
 *
 * A non-zero exit code is a normal execution result (callers decide policy);
 * only failures to start or communicate with the process are structured
 * transport errors.
 */

/** Stable code for backend process transport failures. */
export const BACKEND_TRANSPORT_ERROR_CODE = "BACKEND_TRANSPORT_ERROR";

/** Machine-readable branches of a backend transport failure. */
export type BackendTransportErrorReason = "spawn-failed";

/** Actionable structured details for a backend transport failure. */
export interface BackendTransportErrorDetails {
  readonly reason: BackendTransportErrorReason;
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly cause?: unknown;
}

/** Structured, actionable backend process transport error. */
export class BackendTransportError extends Error {
  /** Stable machine-readable error code. */
  readonly code = BACKEND_TRANSPORT_ERROR_CODE;

  /** Actionable context identifying the invocation and failure branch. */
  readonly details: BackendTransportErrorDetails;

  constructor(message: string, details: BackendTransportErrorDetails) {
    super(message);
    this.name = "BackendTransportError";
    this.code = BACKEND_TRANSPORT_ERROR_CODE;
    this.details = details;
  }
}

/** Minimal chunked output source consumed by the runner. */
export interface BackendOutputChunkSource {
  on(event: "data", listener: (chunk: Uint8Array | string) => void): unknown;
}

/** Minimal child-process surface consumed by the runner. */
export interface BackendChildProcess {
  readonly stdout: BackendOutputChunkSource | null;
  readonly stderr: BackendOutputChunkSource | null;
  on(
    event: "error",
    listener: (error: Error) => void,
  ): unknown;
  on(
    event: "close",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown;
}

/** Spawn options constructed centrally by the runner. */
export interface BackendSpawnOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly shell: false;
  readonly stdio: ["ignore", "pipe", "pipe"];
}

/**
 * Injectable process boundary isolating the runner from real spawning so
 * tests can assert the exact launch contract without executing anything.
 */
export interface BackendRunPorts {
  spawn(
    command: string,
    args: readonly string[],
    options: BackendSpawnOptions,
  ): BackendChildProcess;
}

/** Outcome of one backend process execution. */
export interface BackendRunResult {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  /** Always the current Node executable (`process.execPath`). */
  readonly command: string;
  /** Full child argument array: [resolved backend binary, ...args]. */
  readonly args: readonly string[];
  /** Working directory used for the child process: the resolved scope root. */
  readonly cwd: string;
}

/**
 * Outcome of one backend execution with stdout parsed as JSON when possible.
 * A non-zero exit code with parseable JSON remains a normal result; invalid
 * JSON is reported through {@link BackendJsonRunResult.jsonParseError} rather
 * than a transport error.
 */
export interface BackendJsonRunResult<T = unknown> extends BackendRunResult {
  readonly json: T | null;
  readonly jsonParseError: string | null;
}

/** Options for {@link runBackend}. */
export interface RunBackendOptions {
  /** Backend CLI arguments, always passed as an array (never a shell string). */
  readonly args: readonly string[];
  /** Resolved scope root used as the child process working directory. */
  readonly cwd: string;
  /** Child process environment; defaults to the current process environment. */
  readonly env?: NodeJS.ProcessEnv;
  /** Pre-resolved backend dependency; resolved by the pinned resolver when absent. */
  readonly backend?: ResolvedBackendDependency;
  /** Options forwarded to the backend dependency resolver. */
  readonly backendOptions?: ResolveBackendDependencyOptions;
  /** Injected ports; unspecified ports fall back to real spawning. */
  readonly ports?: Partial<BackendRunPorts>;
}

function createDefaultBackendRunPorts(): BackendRunPorts {
  return {
    spawn(command, args, options) {
      return spawn(command, args, {
        cwd: options.cwd,
        env: options.env,
        shell: options.shell,
        stdio: options.stdio,
      });
    },
  };
}

/**
 * The centrally constructed deterministic backend invocation. Command,
 * argument array, cwd, env, and spawn options are built in exactly one place
 * so every backend execution shares the same launch contract: `process.execPath`
 * plus the resolved binary as the first argument, `shell: false`, ignored
 * stdin, piped stdout/stderr, and the resolved scope root as cwd.
 */
interface BackendInvocation {
  readonly command: string;
  readonly args: readonly string[];
  readonly spawnOptions: BackendSpawnOptions;
}

function buildBackendInvocation(
  backend: ResolvedBackendDependency,
  options: RunBackendOptions,
): BackendInvocation {
  return {
    command: process.execPath,
    args: [backend.binaryPath, ...options.args],
    spawnOptions: {
      cwd: options.cwd,
      env: options.env ?? process.env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    },
  };
}

function describeCause(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function collectOutput(
  source: BackendOutputChunkSource | null,
  chunks: Uint8Array[],
): void {
  if (source === null) {
    return;
  }
  source.on("data", (chunk) => {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
  });
}

function transportErrorMessage(invocation: {
  command: string;
  cwd: string;
}): string {
  return `The OpenSpec backend process could not be executed (command=${invocation.command}, cwd=${invocation.cwd}). The engine executes the pinned dependency directly with process.execPath and never falls back to a global openspec executable; verify the installed backend package is intact and that the scope root exists.`;
}

/**
 * Execute the resolved backend deterministically and capture its output.
 *
 * The resolved pinned dependency (Task 5.1 resolver) is launched with
 * `process.execPath`, an argument array, `shell: false`, and the resolved
 * scope root as cwd. stdout/stderr are captured in full and the exit code is
 * returned as a result; only process start/communication failures reject with
 * a structured {@link BackendTransportError}.
 *
 * @throws {BackendTransportError} when the process cannot be started or fails
 *   before producing a close event.
 * @throws {BackendDependencyError} when no verified backend dependency is
 *   supplied and the pinned resolver rejects the installed package.
 */
export function runBackend(
  options: RunBackendOptions,
): Promise<BackendRunResult> {
  const backend =
    options.backend ?? resolveBackendDependency(options.backendOptions);
  const ports: BackendRunPorts = {
    ...createDefaultBackendRunPorts(),
    ...options.ports,
  };
  const invocation = buildBackendInvocation(backend, options);
  const { command, args } = invocation;
  const { cwd } = invocation.spawnOptions;

  return new Promise<BackendRunResult>((resolve, reject) => {
    let settled = false;
    const stdoutChunks: Uint8Array[] = [];
    const stderrChunks: Uint8Array[] = [];

    let child: BackendChildProcess;
    try {
      child = ports.spawn(command, args, invocation.spawnOptions);
    } catch (cause) {
      reject(
        new BackendTransportError(
          transportErrorMessage({ command, cwd }),
          {
            reason: "spawn-failed",
            command,
            args,
            cwd,
            cause,
          },
        ),
      );
      return;
    }

    collectOutput(child.stdout, stdoutChunks);
    collectOutput(child.stderr, stderrChunks);

    child.on("close", (code, signal) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve({
        exitCode: code,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        command,
        args,
        cwd,
      });
    });

    child.on("error", (error) => {
      if (settled) {
        return;
      }
      settled = true;
      reject(
        new BackendTransportError(
          transportErrorMessage({ command, cwd }),
          {
            reason: "spawn-failed",
            command,
            args,
            cwd,
            cause: error,
          },
        ),
      );
    });
  });
}

/**
 * Execute the resolved backend and parse stdout as JSON when possible.
 *
 * Parsing never turns a non-zero exit code into a transport failure: a valid
 * JSON report on a non-zero exit remains a parsed result. Unparseable stdout
 * is reported through {@link BackendJsonRunResult.jsonParseError} while the
 * raw output stays available.
 */
export async function runBackendJson<T = unknown>(
  options: RunBackendOptions,
): Promise<BackendJsonRunResult<T>> {
  const result = await runBackend(options);
  try {
    const parsed: unknown = JSON.parse(result.stdout);
    return { ...result, json: parsed as T, jsonParseError: null };
  } catch (cause) {
    return { ...result, json: null, jsonParseError: describeCause(cause) };
  }
}