import path from "node:path";
import type { TestResult } from "../../shared/types.js";
import { SimulatedSandbox } from "../runner/mock.js";
import type { Environment, Sandbox } from "../runner/types.js";
import { filesUnder, type TaskPackage } from "../task/package.js";

export interface Verdict {
  reward: number | null;
  tests: TestResult[];
  log: string;
  problem: string | null; // set when the tests themselves could not produce a score
}

const SIM_TESTS = ["test_report_exists", "test_completed_orders", "test_total_revenue", "test_top_product"];

/** Reads CTRF (the JSON test report Harbor tasks usually write) if the task produced one. */
function fromCtrf(text: string | null): TestResult[] {
  if (!text) return [];
  try {
    const tests = JSON.parse(text)?.results?.tests;
    if (!Array.isArray(tests)) return [];
    return tests.map((t: any) => ({
      name: String(t.name ?? "").split("::").pop() || "unnamed",
      status: t.status === "passed" ? "passed" : t.status === "skipped" || t.status === "pending" ? "skipped" : "failed",
      message: t.message ? String(t.message).slice(0, 600) : null,
    }));
  } catch {
    return [];
  }
}

/** Falls back to pytest's own lines: "tests/test_x.py::test_name PASSED" or "FAILED tests/...::test_name - reason". */
export function fromPytestOutput(output: string): TestResult[] {
  const seen = new Map<string, TestResult>();
  const put = (name: string, status: TestResult["status"], message: string | null) => {
    const prev = seen.get(name);
    seen.set(name, { name, status, message: message ?? prev?.message ?? null });
  };
  for (const line of output.split("\n")) {
    let m = /^(\S+)::(\w[\w\[\]\-.]*)\s+(PASSED|FAILED|ERROR|SKIPPED)/.exec(line.trim());
    if (m) put(m[2], m[3] === "PASSED" ? "passed" : m[3] === "SKIPPED" ? "skipped" : "failed", null);
    m = /^(PASSED|FAILED|ERROR|SKIPPED)\s+(?:\S+::)?(\w[\w\[\]\-.]*)(?:\s+-\s+(.*))?$/.exec(line.trim());
    if (m) put(m[2], m[1] === "PASSED" ? "passed" : m[1] === "SKIPPED" ? "skipped" : "failed", m[3]?.slice(0, 600) ?? null);
  }
  return [...seen.values()];
}

function parseReward(txt: string | null, json: string | null): number | null {
  const fromTxt = Number.parseFloat((txt ?? "").trim());
  if (Number.isFinite(fromTxt)) return fromTxt;
  try {
    const value = JSON.parse(json ?? "");
    const reward = typeof value === "number" ? value : Number(value?.reward ?? value?.score);
    return Number.isFinite(reward) ? reward : null;
  } catch {
    return null;
  }
}

/**
 * Scores whatever is in `source` with the task's own tests, the way Harbor does:
 * tests go to /tests, test.sh runs, the reward is read from /logs/verifier.
 */
export async function verify(env: Environment, pkg: TaskPackage, source: Sandbox): Promise<Verdict> {
  if (source instanceof SimulatedSandbox) {
    const { reward, failed } = source.outcome;
    return {
      reward,
      tests: SIM_TESTS.map((name) => ({ name, status: failed.includes(name) ? "failed" : "passed", message: failed.includes(name) ? "Simulated failure (demo runner)." : null })),
      log: "Demo runner: the tests were not really run.",
      problem: null,
    };
  }

  // Tests often download their own tools, so they need the network even when the agent had none.
  // Where the network cannot be switched on afterwards, or the task asks for a separate verifier,
  // the agent's files are carried into a fresh container instead.
  const fresh = pkg.meta.separateVerifier || (!pkg.meta.allowInternet && !source.enableInternet);
  let target = source;
  try {
    if (fresh) {
      target = await env.createSandbox(pkg.meta.separateVerifier ? "verifier" : "agent", { internet: true });
      for (const artifact of pkg.artifacts.length ? pkg.artifacts : [pkg.meta.workdir]) {
        const tar = await source.exportTar(artifact);
        if (tar) await target.importTar(tar, path.posix.dirname(artifact));
      }
    } else if (!pkg.meta.allowInternet) {
      await source.enableInternet!();
    }

    await target.upload(filesUnder(pkg, "tests"), "/tests");
    await target.exec("mkdir -p /logs/verifier /logs/agent && chmod +x /tests/test.sh", { timeoutSec: 30 });
    const run = await target.exec("bash /tests/test.sh", { timeoutSec: pkg.meta.verifierTimeoutSec, cwd: pkg.meta.workdir });
    const reward = parseReward(await target.readFile("/logs/verifier/reward.txt"), await target.readFile("/logs/verifier/reward.json"));
    const ctrf = fromCtrf(await target.readFile("/logs/verifier/ctrf.json"));
    const tests = ctrf.length ? ctrf : fromPytestOutput(run.output);
    const log = run.output.slice(-6000);
    const problem = run.timedOut
      ? `The tests did not finish within ${pkg.meta.verifierTimeoutSec} seconds.`
      : reward === null
        ? "test.sh finished without writing /logs/verifier/reward.txt."
        : null;
    return { reward, tests, log, problem };
  } finally {
    if (target !== source) await target.destroy().catch(() => undefined);
  }
}
