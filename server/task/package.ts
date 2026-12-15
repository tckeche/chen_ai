import AdmZip from "adm-zip";
import path from "node:path";
import { parse as parseToml } from "smol-toml";
import type { Finding, TaskFile, TaskMeta } from "../../shared/types.js";

export class TaskPackageError extends Error {}

export interface PackageFile {
  path: string; // relative to the task root, forward slashes
  data: Buffer;
  mode: number;
}

export interface TaskPackage {
  meta: TaskMeta;
  instruction: string;
  files: PackageFile[];
  warnings: Finding[];
  /** Verifier artifact paths from task.toml, when the verifier runs in its own container. */
  artifacts: string[];
  /** A prebuilt image named in task.toml, used when there is no Dockerfile. */
  dockerImage: string | null;
  /** Report keys and file names the tests read but instruction.md never mentions. */
  unstated: string[];
}

const MAX_ENTRIES = 20_000;
const MAX_UNPACKED = 1024 * 1024 * 1024;

const first = (...values: unknown[]) => values.find((v) => v !== undefined && v !== null && v !== "");
const num = (v: unknown, fallback: number) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : fallback);

/** "4G", "512M", 4096 (MB) all become megabytes. */
function toMb(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v === "number") return v;
  const m = /^([\d.]+)\s*([kmgt])?i?b?$/i.exec(String(v).trim());
  if (!m) return null;
  const scale = { k: 1 / 1024, m: 1, g: 1024, t: 1024 * 1024 }[(m[2] ?? "m").toLowerCase() as "k" | "m" | "g" | "t"];
  return Math.round(Number(m[1]) * scale);
}

/**
 * Reads a Realm task zip (the Harbor / Terminal-Bench layout: instruction.md, task.toml,
 * environment/, solution/, tests/). The task may sit at the zip root or one or two folders down.
 */
export function readTaskZip(zip: Buffer, fallbackName: string): TaskPackage {
  let entries;
  try {
    entries = new AdmZip(zip).getEntries();
  } catch {
    throw new TaskPackageError("That file is not a readable zip.");
  }
  if (entries.length > MAX_ENTRIES) throw new TaskPackageError("The zip has too many files to be a single task.");

  const names = entries.filter((e) => !e.isDirectory).map((e) => e.entryName.replace(/\\/g, "/"));
  const instructionPaths = names
    .filter((n) => path.posix.basename(n) === "instruction.md" && !n.includes("__MACOSX"))
    .sort((a, b) => a.split("/").length - b.split("/").length);
  const rootEntry = instructionPaths.find((p) => names.includes(path.posix.join(path.posix.dirname(p), "task.toml")));
  if (!rootEntry) {
    throw new TaskPackageError(
      "No task found in the zip. A task folder needs instruction.md and task.toml side by side.",
    );
  }
  const root = path.posix.dirname(rootEntry) === "." ? "" : path.posix.dirname(rootEntry) + "/";

  const files: PackageFile[] = [];
  let unpacked = 0;
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const name = entry.entryName.replace(/\\/g, "/");
    if (!name.startsWith(root) || name.includes("__MACOSX") || name.endsWith(".DS_Store")) continue;
    const rel = path.posix.normalize(name.slice(root.length));
    if (rel.startsWith("..") || path.posix.isAbsolute(rel)) throw new TaskPackageError("The zip contains an unsafe file path.");
    const data = entry.getData();
    unpacked += data.length;
    if (unpacked > MAX_UNPACKED) throw new TaskPackageError("The task unpacks to more than 1 GB.");
    const unixMode = (entry.header.attr >>> 16) & 0o777;
    files.push({ path: rel, data, mode: unixMode || (rel.endsWith(".sh") ? 0o755 : 0o644) });
  }

  const get = (p: string) => files.find((f) => f.path === p)?.data.toString("utf8") ?? null;
  const has = (p: string) => files.some((f) => f.path === p);
  const instruction = get("instruction.md") ?? "";

  let toml: Record<string, any> = {};
  const warnings: Finding[] = [];
  try {
    toml = parseToml(get("task.toml") ?? "") as Record<string, any>;
  } catch (err) {
    warnings.push({
      severity: "blocker",
      title: "task.toml does not parse",
      detail: String((err as Error).message).split("\n")[0],
      fix: "Fix the TOML syntax, then upload again. Default timeouts were used meanwhile.",
    });
  }
  const md = toml.metadata ?? {};
  const env = toml.environment ?? {};
  const agent = toml.agent ?? {};
  const verifier = toml.verifier ?? {};

  const dockerfile = get("environment/Dockerfile");
  const workdirMatches = dockerfile ? [...dockerfile.matchAll(/^\s*WORKDIR\s+(\S+)/gim)] : [];
  const workdir = workdirMatches.length ? workdirMatches[workdirMatches.length - 1][1] : "/app";
  const legacyInternet = first(env.allow_internet, env.network_access, env.internet, toml.allow_internet);
  // Realm's current setting is network_mode = "allowlist" with the permitted hosts listed. An empty
  // list means no network. Containers here cannot filter by host, so a non-empty list opens the network.
  const networkMode = String(first(env.network_mode, agent.network_mode, toml.network_mode) ?? "").toLowerCase();
  const allowlist = [env.allowlist, env.allowed_hosts, env.network_allowlist, env.allowed_domains, toml.allowlist, toml.allowed_hosts].find(Array.isArray) as unknown[] | undefined;
  const internet =
    networkMode === "allowlist"
      ? (allowlist ?? []).length > 0
      : networkMode === "public"
        ? true
        : networkMode === "none" || networkMode === "offline"
          ? false
          : legacyInternet === undefined
            ? true
            : legacyInternet === true || legacyInternet === "true";
  const verifierMode = String(first(verifier.environment_mode, toml.environment_mode) ?? "").toLowerCase();
  const separateVerifier = verifierMode === "separate" && has("tests/Dockerfile");
  const artifactList = [toml.artifacts, verifier.artifacts, env.artifacts].find(Array.isArray) as unknown[] | undefined;

  const meta: TaskMeta = {
    name: String(first(toml.name, md.name, toml.task?.name, fallbackName)),
    category: (first(md.category, toml.category) as string) ?? null,
    difficulty: first(md.difficulty, toml.difficulty) ? String(first(md.difficulty, toml.difficulty)).toLowerCase() : null,
    agentTimeoutSec: num(first(agent.timeout_sec, toml.max_agent_timeout_sec), 900),
    verifierTimeoutSec: num(first(verifier.timeout_sec, toml.max_test_timeout_sec), 600),
    buildTimeoutSec: num(env.build_timeout_sec, 1800),
    cpus: Number(first(env.cpus, env.cpu_count)) || null,
    memoryMb: toMb(first(env.memory_mb, env.memory)),
    allowInternet: internet,
    workdir,
    hasSolution: has("solution/solve.sh"),
    separateVerifier,
  };

  // Static checks: things that are wrong before any model runs.
  const add = (severity: Finding["severity"], title: string, detail: string, fix: string | null) =>
    warnings.push({ severity, title, detail, fix });

  if (!instruction.trim()) add("blocker", "instruction.md is empty", "Agents would have nothing to do.", "Write the instruction.");
  if (!dockerfile && !env.docker_image)
    add("blocker", "No environment to build", "There is no environment/Dockerfile and task.toml names no docker_image.", "Add environment/Dockerfile.");
  if (!has("tests/test.sh"))
    add("blocker", "tests/test.sh is missing", "Nothing can score an attempt.", "Add tests/test.sh that writes the reward.");
  else if (!/reward/.test(get("tests/test.sh") ?? ""))
    add("major", "test.sh never mentions a reward file", "The verifier reads /logs/verifier/reward.txt. This script does not appear to write it.", "End test.sh by writing 1 or 0 to /logs/verifier/reward.txt.");
  if (!meta.hasSolution)
    add("major", "solution/solve.sh is missing", "The oracle check cannot prove the task is solvable.", "Add the reference solution.");
  if (dockerfile && /^\s*(COPY|ADD)\s+[^\n]*\b(tests|solution)\b/im.test(dockerfile))
    add("blocker", "The Dockerfile copies tests or the solution into the image", "An agent could read the answers inside its container.", "Remove that COPY line. Tests and solution are mounted only when needed.");
  if (dockerfile && /^\s*FROM\s+\S+:latest\b/im.test(dockerfile))
    add("minor", "Base image uses the latest tag", "The environment can change between builds.", "Pin the base image to a version or digest.");
  const words = instruction.split(/\s+/).filter(Boolean).length;
  if (words > 499)
    add("major", `Instruction is ${words} words`, "Realm allows 499 words at most for a new task.", "Trim it without dropping a graded requirement.");
  else if (words > 0 && (words < 150 || words > 300))
    add("minor", `Instruction is ${words} words`, "The house rule is 150 to 300 words, about 250.", words < 150 ? "Check every graded requirement is stated." : "Trim it without dropping a graded requirement.");
  if (/[–—]/.test(instruction))
    add("minor", "Instruction contains long dashes", "Em and en dashes read as machine written.", "Replace them with commas or full stops.");
  // House rule: nothing is graded that the instruction does not say. Report keys and output file
  // names are the cheapest part of that to check before any money is spent.
  const testSource = files
    .filter((f) => f.path.startsWith("tests/") && /\.(py|sh)$/.test(f.path) && f.data.length < 500_000)
    .map((f) => f.data.toString("utf8"))
    .join("\n");
  const graded = new Set<string>();
  for (const m of testSource.matchAll(/\[\s*["']([a-z][a-z0-9]*(?:_[a-z0-9]+)+)["']\s*\]|\.get\(\s*["']([a-z][a-z0-9]*(?:_[a-z0-9]+)+)["']/g)) graded.add(m[1] ?? m[2]);
  for (const m of testSource.matchAll(/["'/]([A-Za-z0-9_-]+\.(?:json|step|stp|FCStd|stl|csv|txt|iges|igs|brep))["']/g)) graded.add(m[1]);
  const unnamed = [...graded].filter((name) => !instruction.includes(name) && !/^(reward|ctrf|test_|conftest)/.test(name)).slice(0, 12);
  if (instruction.trim() && unnamed.length)
    add(
      "major",
      "The tests look for names the instruction never mentions",
      `Found in tests/ but not in instruction.md: ${unnamed.join(", ")}.`,
      "If an agent must produce these, name them exactly in the instruction. If they are internal to the tests, ignore this.",
    );
  // Realm rules that changed in November 2026.
  const missing = [
    verifierMode !== "separate" ? 'environment_mode = "separate" under [verifier]' : null,
    !has("tests/Dockerfile") ? "tests/Dockerfile" : null,
    !artifactList?.length ? "a top-level artifacts list naming the outputs the tests read" : null,
  ].filter(Boolean);
  if (missing.length)
    add(
      "major",
      "The task does not use a separate verifier",
      `Realm requires it for new tasks. Missing: ${missing.join("; ")}.`,
      "Add them, put the test dependencies in tests/Dockerfile, and check the solution still scores 1. A task already submitted to Realm can keep its old setup.",
    );
  if (networkMode !== "allowlist")
    add(
      "minor",
      legacyInternet !== undefined ? "task.toml uses the retired allow_internet setting" : networkMode === "public" ? "The task opens the whole internet" : "task.toml sets no network_mode",
      'Realm asks for network_mode = "allowlist" with only the hosts the task needs. An empty list is right when nothing outside is needed.',
      "Switch to the allowlist setting, then check the solution still scores 1.",
    );
  if (/ground rules|anti.?cheat|do not (cheat|tamper|look at the tests|read the tests|modify the tests)/i.test(instruction))
    add("minor", "Instruction carries generic ground rules", "Realm asks for generic Ground Rules and anti-cheating text to be removed.", "Delete that part. Keep only what this task needs.");
  const leaked = files.filter((f) => f.path.startsWith("environment/") && /(^|\/)(sources?|citations?|provenance|answers?|solution)[^/]*\.(md|txt|json|bib)$/i.test(f.path)).map((f) => f.path);
  if (leaked.length)
    add("major", "Source or answer notes sit inside environment/", `${leaked.slice(0, 5).join(", ")}. Anything under environment/ can end up where the agent reads it, and source notes can give the answer away.`, "Move them out of environment/ and record sources in Realm's Environment source field.");
  if (toml.task_id === "" || md.task_id === "")
    add("note", "task_id is still empty in task.toml", "Realm needs the id from the task URL before you submit.", "Fill it in after creating the task in Realm.");

  const artifacts = artifactList;
  return {
    meta,
    instruction,
    files,
    warnings,
    artifacts: (artifacts ?? []).map((a) => (typeof a === "string" ? a : (a as any)?.path)).filter(Boolean),
    dockerImage: env.docker_image ? String(env.docker_image) : null,
    unstated: instruction.trim() ? unnamed : [],
  };
}

export function listFiles(pkg: TaskPackage): TaskFile[] {
  return pkg.files.map((f) => ({ path: f.path, size: f.data.length })).sort((a, b) => a.path.localeCompare(b.path));
}

export function filesUnder(pkg: TaskPackage, dir: string): PackageFile[] {
  const prefix = dir.replace(/\/$/, "") + "/";
  return pkg.files.filter((f) => f.path.startsWith(prefix)).map((f) => ({ ...f, path: f.path.slice(prefix.length) }));
}
