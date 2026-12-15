import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { PackageFile, TaskPackage } from "../task/package.js";
import { filesUnder } from "../task/package.js";
import { OUTPUT_CAP, type Environment, type ExecResult, type Runner, type Sandbox } from "./types.js";

interface DockerOpts {
  timeoutSec: number;
  input?: Buffer;
  binary?: boolean;
  signal?: AbortSignal;
  onLine?: (line: string) => void;
}
interface DockerResult extends ExecResult {
  raw: Buffer;
}

/** Runs the docker CLI. Arguments are passed as an array, never through a shell. */
function docker(args: string[], opts: DockerOpts): Promise<DockerResult> {
  return new Promise((resolve) => {
    const child = spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let size = 0;
    let timedOut = false;
    const take = (chunk: Buffer) => {
      if (opts.onLine) chunk.toString("utf8").split("\n").filter(Boolean).forEach(opts.onLine);
      if (size < (opts.binary ? 4 * 1024 ** 3 : OUTPUT_CAP)) chunks.push(chunk);
      size += chunk.length;
    };
    child.stdout.on("data", take);
    child.stderr.on("data", (c: Buffer) => (opts.binary ? undefined : take(c)));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, opts.timeoutSec * 1000);
    const onAbort = () => child.kill("SIGKILL");
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ exitCode: 127, output: `docker could not be started: ${err.message}`, timedOut: false, raw: Buffer.alloc(0) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      const raw = Buffer.concat(chunks);
      resolve({ exitCode: timedOut ? null : code, output: opts.binary ? "" : raw.toString("utf8"), timedOut, raw });
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(opts.input);
  });
}

async function writeTree(dir: string, files: PackageFile[]): Promise<void> {
  for (const file of files) {
    const target = path.join(dir, file.path);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, file.data, { mode: file.mode });
  }
}

class DockerSandbox implements Sandbox {
  private shell = "bash";
  private hasTimeout = true;
  constructor(private name: string) {}

  async probe(): Promise<void> {
    const r = await docker(["exec", this.name, "sh", "-c", "command -v bash; command -v timeout; true"], { timeoutSec: 30 });
    this.shell = /bash/.test(r.output) ? "bash" : "sh";
    this.hasTimeout = /timeout/.test(r.output);
  }

  async exec(command: string, opts: { timeoutSec: number; cwd?: string }): Promise<ExecResult> {
    const sec = Math.max(1, Math.ceil(opts.timeoutSec));
    // Not a login shell: `bash -l` re-reads /etc/profile, which resets PATH and hides tools the
    // Dockerfile put there (conda, FreeCAD).
    const inner = [this.shell, "-c", command];
    // `timeout` inside the container stops the process itself; the outer timer is the backstop.
    const wrapped = this.hasTimeout ? ["timeout", "-k", "5", String(sec), ...inner] : inner;
    const args = ["exec", ...(opts.cwd ? ["-w", opts.cwd] : []), this.name, ...wrapped];
    const r = await docker(args, { timeoutSec: sec + 15 });
    const timedOut = r.timedOut || (this.hasTimeout && (r.exitCode === 124 || r.exitCode === 137));
    return { exitCode: timedOut ? null : r.exitCode, output: r.output, timedOut };
  }

  async upload(files: PackageFile[], destDir: string): Promise<void> {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "chenai-up-"));
    try {
      await writeTree(tmp, files);
      await docker(["exec", this.name, "mkdir", "-p", destDir], { timeoutSec: 30 });
      const r = await docker(["cp", `${tmp}/.`, `${this.name}:${destDir}`], { timeoutSec: 300 });
      if (r.exitCode !== 0) throw new Error(`Could not copy files into the container: ${r.output.trim()}`);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  }

  async readFile(file: string): Promise<string | null> {
    const r = await docker(["exec", this.name, "cat", file], { timeoutSec: 30 });
    return r.exitCode === 0 ? r.output : null;
  }

  async exportTar(target: string): Promise<Buffer | null> {
    const r = await docker(["cp", `${this.name}:${target}`, "-"], { timeoutSec: 600, binary: true });
    return r.exitCode === 0 ? r.raw : null;
  }

  async importTar(tar: Buffer, parentDir: string): Promise<void> {
    await docker(["exec", this.name, "mkdir", "-p", parentDir], { timeoutSec: 30 });
    const r = await docker(["cp", "-", `${this.name}:${parentDir}`], { timeoutSec: 600, input: tar });
    if (r.exitCode !== 0) throw new Error(`Could not copy the agent's files to the verifier: ${r.output.trim()}`);
  }

  async enableInternet(): Promise<void> {
    await docker(["network", "disconnect", "none", this.name], { timeoutSec: 30 });
    await docker(["network", "connect", "bridge", this.name], { timeoutSec: 30 });
  }

  async destroy(): Promise<void> {
    await docker(["rm", "-f", "-v", this.name], { timeoutSec: 60 });
  }
}

export const dockerRunner: Runner = {
  kind: "docker",

  async selfTest() {
    const r = await docker(["version", "--format", "{{.Server.Version}}"], { timeoutSec: 20 });
    if (r.exitCode !== 0) throw new Error("Docker is not available on this machine. Use the E2B runner instead.");
    return `Docker ${r.output.trim()} is running on this machine.`;
  },

  async build(pkg: TaskPackage, evaluationId: string, log, signal): Promise<Environment> {
    const id = evaluationId.slice(0, 12);
    const images: Partial<Record<"agent" | "verifier", string>> = {};
    const built: string[] = [];
    let counter = 0;

    const buildImage = async (role: "agent" | "verifier", dir: string) => {
      const files = filesUnder(pkg, dir);
      const tag = `chenai-${role}-${id}`;
      const context = await fs.mkdtemp(path.join(os.tmpdir(), "chenai-build-"));
      try {
        await writeTree(context, files);
        log(`Building the ${role} image from ${dir}/Dockerfile`);
        const r = await docker(["build", "-t", tag, context], { timeoutSec: pkg.meta.buildTimeoutSec, signal, onLine: log });
        if (r.timedOut) throw new Error(`The ${role} image did not build within ${pkg.meta.buildTimeoutSec} seconds.`);
        if (r.exitCode !== 0) throw new Error(`docker build failed for ${dir}/Dockerfile.`);
        images[role] = tag;
        built.push(tag);
      } finally {
        await fs.rm(context, { recursive: true, force: true });
      }
    };

    if (pkg.files.some((f) => f.path === "environment/Dockerfile")) await buildImage("agent", "environment");
    else if (pkg.dockerImage) {
      log(`Pulling ${pkg.dockerImage}`);
      const r = await docker(["pull", pkg.dockerImage], { timeoutSec: pkg.meta.buildTimeoutSec, signal, onLine: log });
      if (r.exitCode !== 0) throw new Error(`Could not pull ${pkg.dockerImage}.`);
      images.agent = pkg.dockerImage;
    } else throw new Error("The task has no environment/Dockerfile.");
    if (pkg.meta.separateVerifier) await buildImage("verifier", "tests");

    return {
      async createSandbox(role, opts) {
        const name = `chenai-${id}-${role}-${++counter}`;
        const args = ["run", "-d", "--name", name, "--label", `chenai=${id}`, "--pids-limit", "4096"];
        if (pkg.meta.cpus) args.push("--cpus", String(pkg.meta.cpus));
        if (pkg.meta.memoryMb) args.push("--memory", `${pkg.meta.memoryMb}m`);
        if (!opts.internet) args.push("--network", "none");
        args.push("--entrypoint", "sleep", images[role] ?? images.agent!, "infinity");
        const r = await docker(args, { timeoutSec: 120 });
        if (r.exitCode !== 0) throw new Error(`Could not start a container: ${r.output.trim().slice(-400)}`);
        const sandbox = new DockerSandbox(name);
        await sandbox.probe();
        return sandbox;
      },
      async dispose() {
        const left = await docker(["ps", "-aq", "--filter", `label=chenai=${id}`], { timeoutSec: 30 });
        const ids = left.output.split("\n").filter(Boolean);
        if (ids.length) await docker(["rm", "-f", "-v", ...ids], { timeoutSec: 120 });
        if (built.length) await docker(["rmi", "-f", ...built], { timeoutSec: 120 });
      },
    };
  },
};
