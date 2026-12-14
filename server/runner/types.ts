import type { RunnerKind } from "../../shared/types.js";
import type { PackageFile, TaskPackage } from "../task/package.js";

export interface ExecResult {
  exitCode: number | null; // null when the command was killed
  output: string; // stdout and stderr together
  timedOut: boolean;
}

/** One live container (or cloud sandbox) for one attempt. */
export interface Sandbox {
  exec(command: string, opts: { timeoutSec: number; cwd?: string }): Promise<ExecResult>;
  /** Writes files under destDir, creating it. Paths are relative to destDir. */
  upload(files: PackageFile[], destDir: string): Promise<void>;
  readFile(path: string): Promise<string | null>;
  /** Tar of one path (the archive holds its basename), or null when the path does not exist. */
  exportTar(path: string): Promise<Buffer | null>;
  importTar(tar: Buffer, parentDir: string): Promise<void>;
  /** Present only where the network can be switched on after the agent has finished. */
  enableInternet?(): Promise<void>;
  destroy(): Promise<void>;
}

/** The built task environment. One per evaluation, shared by every attempt. */
export interface Environment {
  createSandbox(role: "agent" | "verifier", opts: { internet: boolean }): Promise<Sandbox>;
  dispose(): Promise<void>;
}

export interface Runner {
  kind: RunnerKind;
  build(pkg: TaskPackage, evaluationId: string, log: (line: string) => void, signal: AbortSignal): Promise<Environment>;
  /** A short sentence saying the runner works, or a thrown error saying why not. */
  selfTest(): Promise<string>;
}

export const OUTPUT_CAP = 2 * 1024 * 1024;
