import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CommandExitError, Sandbox as E2B, Template, TimeoutError } from "e2b";
import { getKey } from "../settings.js";
import type { PackageFile, TaskPackage } from "../task/package.js";
import { filesUnder } from "../task/package.js";
import { OUTPUT_CAP, type Environment, type ExecResult, type Runner, type Sandbox } from "./types.js";

// Cloud sandboxes for hosts that cannot run Docker (Replit). The task's Dockerfile is built
// into an E2B template once per evaluation, and every attempt gets its own sandbox from it.

const HOUR_MS = 3600 * 1000;
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

async function requireKey(): Promise<string> {
  const key = await getKey("e2b");
  if (!key) throw new Error("E2B_API_KEY is not set in Replit Secrets.");
  return key;
}

class E2BSandbox implements Sandbox {
  constructor(private box: E2B) {}

  async exec(command: string, opts: { timeoutSec: number; cwd?: string }): Promise<ExecResult> {
    const clip = (s: string) => (s.length > OUTPUT_CAP ? s.slice(0, OUTPUT_CAP) : s);
    try {
      const r = await this.box.commands.run(`bash -c ${q(command)} 2>&1`, {
        cwd: opts.cwd,
        user: "root",
        timeoutMs: Math.ceil(opts.timeoutSec) * 1000,
        requestTimeoutMs: (Math.ceil(opts.timeoutSec) + 30) * 1000,
      });
      return { exitCode: r.exitCode, output: clip(r.stdout + (r.stderr ?? "")), timedOut: false };
    } catch (err) {
      if (err instanceof CommandExitError) return { exitCode: err.exitCode, output: clip(err.stdout + err.stderr), timedOut: false };
      if (err instanceof TimeoutError) return { exitCode: null, output: "", timedOut: true };
      throw err;
    }
  }

  async upload(files: PackageFile[], destDir: string): Promise<void> {
    await this.exec(`mkdir -p ${q(destDir)}`, { timeoutSec: 30 });
    for (const file of files) {
      const target = path.posix.join(destDir, file.path);
      const body = file.data.buffer.slice(file.data.byteOffset, file.data.byteOffset + file.data.byteLength) as ArrayBuffer;
      await this.box.files.write(target, body, { user: "root" });
      if (file.mode & 0o111) await this.exec(`chmod +x ${q(target)}`, { timeoutSec: 30 });
    }
  }

  async readFile(file: string): Promise<string | null> {
    const r = await this.exec(`cat ${q(file)}`, { timeoutSec: 30 });
    return r.exitCode === 0 ? r.output : null;
  }

  async exportTar(target: string): Promise<Buffer | null> {
    const tmp = `/tmp/chenai-export-${Date.now()}.tar`;
    const r = await this.exec(`tar -C ${q(path.posix.dirname(target))} -cf ${tmp} ${q(path.posix.basename(target))}`, { timeoutSec: 600 });
    if (r.exitCode !== 0) return null;
    const bytes = await this.box.files.read(tmp, { format: "bytes", user: "root" });
    return Buffer.from(bytes);
  }

  async importTar(tar: Buffer, parentDir: string): Promise<void> {
    const tmp = `/tmp/chenai-import-${Date.now()}.tar`;
    const body = tar.buffer.slice(tar.byteOffset, tar.byteOffset + tar.byteLength) as ArrayBuffer;
    await this.box.files.write(tmp, body, { user: "root" });
    const r = await this.exec(`mkdir -p ${q(parentDir)} && tar -C ${q(parentDir)} -xf ${tmp}`, { timeoutSec: 600 });
    if (r.exitCode !== 0) throw new Error(`Could not copy the agent's files to the verifier: ${r.output.trim()}`);
  }

  async destroy(): Promise<void> {
    await this.box.kill().catch(() => undefined);
  }
}

export const e2bRunner: Runner = {
  kind: "e2b",

  async selfTest() {
    const apiKey = await requireKey();
    const box = await E2B.create({ apiKey, timeoutMs: 60_000 });
    try {
      const r = await box.commands.run("echo ready");
      return `E2B started a sandbox and it answered "${r.stdout.trim()}".`;
    } finally {
      await box.kill().catch(() => undefined);
    }
  },

  async build(pkg: TaskPackage, evaluationId: string, log): Promise<Environment> {
    const apiKey = await requireKey();
    const id = evaluationId.slice(0, 12).toLowerCase();
    const templates: Partial<Record<"agent" | "verifier", string>> = {};
    const open = new Set<E2BSandbox>();
    // A sandbox must outlive the agent, the tests and some slack. E2B's free tier caps this at one hour.
    const lifetimeMs = Math.min((pkg.meta.agentTimeoutSec + pkg.meta.verifierTimeoutSec + 900) * 1000, 24 * 3600 * 1000);

    const buildTemplate = async (role: "agent" | "verifier", dir: string) => {
      const files = filesUnder(pkg, dir);
      const dockerfile = files.find((f) => f.path === "Dockerfile");
      if (!dockerfile) throw new Error(`${dir}/Dockerfile is missing.`);
      const context = await fs.mkdtemp(path.join(os.tmpdir(), "chenai-e2b-"));
      try {
        for (const file of files) {
          const target = path.join(context, file.path);
          await fs.mkdir(path.dirname(target), { recursive: true });
          await fs.writeFile(target, file.data, { mode: file.mode });
        }
        const name = `chenai-${role}-${id}`;
        log(`Building the ${role} template on E2B from ${dir}/Dockerfile`);
        const template = Template({ fileContextPath: context }).fromDockerfile(dockerfile.data.toString("utf8"));
        await Template.build(template, name, {
          apiKey,
          cpuCount: pkg.meta.cpus ?? 2,
          memoryMB: pkg.meta.memoryMb ?? 4096,
          onBuildLogs: (entry) => log(String(entry.message ?? entry)),
        });
        templates[role] = name;
      } finally {
        await fs.rm(context, { recursive: true, force: true });
      }
    };

    await buildTemplate("agent", "environment");
    if (pkg.meta.separateVerifier) await buildTemplate("verifier", "tests");

    return {
      async createSandbox(role, opts) {
        const start = (timeoutMs: number) =>
          E2B.create(templates[role] ?? templates.agent!, { apiKey, timeoutMs, allowInternetAccess: opts.internet });
        // The free E2B plan refuses machines that live longer than an hour. Fall back to one hour
        // instead of failing; the attempt's own time limit is shortened to match in battery.ts.
        const box = await start(lifetimeMs).catch((err) => {
          if (lifetimeMs <= HOUR_MS) throw err;
          return start(HOUR_MS);
        });
        const sandbox = new E2BSandbox(box);
        open.add(sandbox);
        return sandbox;
      },
      async dispose() {
        await Promise.all([...open].map((s) => s.destroy()));
        // Templates are per battery. Remove them so they do not pile up in the E2B account.
        for (const name of Object.values(templates)) await Template.delete(name, { apiKey }).catch(() => undefined);
      },
    };
  },
};
