import crypto from "node:crypto";
import type { Check, Evaluation, LineupSlot, Run, RunStatus, Settings } from "../../shared/types.js";
import { createSession } from "../agents/index.js";
import { agentSystemPrompt, runAgent } from "../agents/loop.js";
import { MOCK_MODELS, mockOutcome } from "../agents/mock.js";
import { redact } from "../crypto.js";
import { one } from "../db.js";
import { getRunner } from "../runner/index.js";
import { SimulatedSandbox } from "../runner/mock.js";
import type { Environment } from "../runner/types.js";
import { getKey, getSettings } from "../settings.js";
import { filesUnder, readTaskZip, type TaskPackage } from "../task/package.js";
import { writeReport } from "./analyst.js";
import { addEvent, createEvaluation, getEvaluation, patchEvaluation, saveRun } from "./store.js";
import { verify } from "./verify.js";

const active = new Map<string, AbortController>();
const tail = (text: string, n = 4000) => (text.length > n ? text.slice(-n) : text);

async function secrets(): Promise<(string | null)[]> {
  return Promise.all([getKey("anthropic"), getKey("openai"), getKey("e2b")]);
}
async function clean(err: unknown): Promise<string> {
  const message = err instanceof Error ? err.message : String(err);
  return redact(message, await secrets()).slice(0, 600);
}

/** With the demo runner every slot is played by a scripted agent, weakest slots doing worst. */
function demoLineup(lineup: LineupSlot[]): LineupSlot[] {
  const order = ["mock-lazy", "mock-sloppy", "mock-sloppy", "mock-good", "mock-good"];
  return lineup.map((slot, i) => ({ ...slot, provider: "mock", model: order[Math.min(i, order.length - 1)] }));
}

function planRuns(evaluationId: string, lineup: LineupSlot[]): Run[] {
  const runs: Run[] = [];
  for (const slot of lineup)
    for (let attempt = 1; attempt <= slot.count; attempt++)
      runs.push({
        id: crypto.randomUUID(),
        evaluationId,
        slot: slot.slot,
        label: slot.label,
        attempt,
        provider: slot.provider,
        model: slot.model,
        status: "queued",
        reward: null,
        startedAt: null,
        finishedAt: null,
        turns: 0,
        commands: 0,
        inputTokens: 0,
        outputTokens: 0,
        tests: [],
        debrief: null,
        error: null,
        lastActivity: null,
      });
  return runs;
}

const CHECKS: Check[] = [
  { key: "build", label: "Environment builds", status: "pending", detail: null, reward: null, durationMs: null, log: null },
  { key: "oracle", label: "Reference solution scores 1", status: "pending", detail: null, reward: null, durationMs: null, log: null },
  { key: "noop", label: "Doing nothing scores 0", status: "pending", detail: null, reward: null, durationMs: null, log: null },
];

/**
 * Everything that would make a battery fail before it tells you anything about the task.
 * Checked before a single container is built, and shown on the first screen.
 */
export async function setupProblems(settings?: Settings): Promise<string[]> {
  const s = settings ?? (await getSettings());
  const problems: string[] = [];
  if (s.runner === "mock") return problems; // the demo runner needs nothing
  const slots = s.lineup.filter((slot) => slot.count > 0);
  if (!slots.length) problems.push("The lineup has no attempts.");
  for (const [provider, envName] of [["anthropic", "ANTHROPIC_API_KEY"], ["openai", "OPENAI_API_KEY"]] as const)
    if (slots.some((slot) => slot.provider === provider) && !s.keys[provider].set)
      problems.push(`${envName} is missing, so ${slots.filter((slot) => slot.provider === provider).map((slot) => slot.label).join(", ")} cannot run.`);
  if (slots.some((slot) => !slot.model)) problems.push("A lineup row has no model name.");
  if (s.runner === "e2b" && !s.keys.e2b.set) problems.push("E2B_API_KEY is missing, so no task container can be started.");
  if (s.runner === "docker") await getRunner("docker").selfTest().catch((err) => problems.push((err as Error).message));
  return problems;
}

export async function startEvaluation(taskId: string): Promise<Evaluation> {
  const busy = await one("select id from evaluations where task_id = $1 and status in ('queued', 'running')", [taskId]);
  if (busy) throw Object.assign(new Error("A battery is already running for this task."), { status: 409 });
  const settings = await getSettings();
  const problems = await setupProblems(settings);
  if (problems.length) throw Object.assign(new Error(`Chen-AI is not set up to run yet. ${problems.join(" ")}`), { status: 409 });
  const lineup = settings.runner === "mock" ? demoLineup(settings.lineup) : settings.lineup;
  const id = crypto.randomUUID();
  const runs = planRuns(id, lineup);
  if (!runs.length) throw Object.assign(new Error("The lineup has no attempts. Add at least one in Settings."), { status: 400 });
  await createEvaluation(id, taskId, settings.runner, structuredClone(CHECKS), runs);
  const controller = new AbortController();
  active.set(id, controller);
  void execute(id, taskId, settings, lineup, runs, controller.signal).finally(() => active.delete(id));
  return (await getEvaluation(id))!;
}

export function cancelEvaluation(id: string): boolean {
  const controller = active.get(id);
  controller?.abort();
  return !!controller;
}

async function execute(id: string, taskId: string, settings: Settings, lineup: LineupSlot[], runs: Run[], signal: AbortSignal): Promise<void> {
  const checks = structuredClone(CHECKS);
  const check = (key: Check["key"]) => checks.find((c) => c.key === key)!;
  const saveChecks = () => patchEvaluation(id, { checks });
  const demo = settings.runner === "mock";
  let env: Environment | null = null;
  let pkg: TaskPackage | null = null;

  const finish = async (status: "done" | "failed" | "cancelled", error: string | null) => {
    for (const run of runs)
      if (["queued", "running", "verifying"].includes(run.status)) {
        run.status = "cancelled";
        run.error = run.error ?? (status === "cancelled" ? "Cancelled." : "Skipped because an earlier step failed.");
        run.lastActivity = null;
        await saveRun(run);
      }
    for (const c of checks) if (c.status === "pending" || c.status === "running") c.status = "skipped";
    await patchEvaluation(id, { checks, phase: "analysis" });
    const report = pkg ? await writeReport(pkg, checks, runs, settings.analyst, demo || status !== "done") : null;
    await patchEvaluation(id, { status, phase: "done", report, error, finished: true });
  };

  try {
    const row = await one<{ zip: Buffer; name: string }>("select zip, name from tasks where id = $1", [taskId]);
    if (!row) throw new Error("The task was deleted.");
    pkg = readTaskZip(Buffer.from(row.zip), row.name);
    const task = pkg;
    const runner = getRunner(settings.runner);

    // 1. Build the environment once.
    await patchEvaluation(id, { status: "running", phase: "build" });
    const build = check("build");
    build.status = "running";
    await saveChecks();
    const started = Date.now();
    const lines: string[] = [];
    try {
      env = await runner.build(task, id, (line) => void lines.push(line), signal);
      build.status = "passed";
      build.detail = demo ? "Demo runner: nothing was built." : "The image built.";
    } catch (err) {
      build.status = "failed";
      build.detail = await clean(err);
    }
    build.durationMs = Date.now() - started;
    build.log = redact(tail(lines.join("\n")), await secrets());
    await saveChecks();
    if (signal.aborted) return await finish("cancelled", null);
    if (!env) return await finish("failed", "The environment did not build, so nothing could be run.");
    const environment = env;
    signal.addEventListener("abort", () => void environment.dispose().catch(() => undefined), { once: true });

    // 2. Sanity checks, the same two rv runs: the solution must pass and an untouched container must not.
    await patchEvaluation(id, { phase: "checks" });
    const sanity = async (key: "oracle" | "noop") => {
      const c = check(key);
      if (key === "oracle" && !task.meta.hasSolution) {
        c.status = "skipped";
        c.detail = "There is no solution/solve.sh in the zip.";
        return;
      }
      c.status = "running";
      await saveChecks();
      const t0 = Date.now();
      const sandbox = await environment.createSandbox("agent", { internet: task.meta.allowInternet });
      try {
        let solveLog = "";
        if (sandbox instanceof SimulatedSandbox) sandbox.outcome = key === "oracle" ? { reward: 1, failed: [] } : mockOutcome("mock-lazy");
        if (key === "oracle") {
          await sandbox.upload(filesUnder(task, "solution"), "/solution");
          const solved = await sandbox.exec("bash /solution/solve.sh", { timeoutSec: task.meta.agentTimeoutSec, cwd: task.meta.workdir });
          solveLog = `$ bash /solution/solve.sh\n${tail(solved.output, 2500)}\n\n`;
          if (solved.timedOut) solveLog += `[solve.sh did not finish within ${task.meta.agentTimeoutSec} seconds]\n\n`;
        }
        const result = await verify(environment, task, sandbox);
        c.reward = result.reward;
        c.log = solveLog + result.log;
        const want = key === "oracle" ? 1 : 0;
        const ok = result.reward !== null && (key === "oracle" ? result.reward >= 1 : result.reward === 0);
        c.status = ok ? "passed" : "failed";
        c.detail = result.problem ?? (ok ? `Scored ${result.reward}, as it should.` : `Scored ${result.reward}. It should score ${want}.`);
      } catch (err) {
        c.status = "failed";
        c.detail = await clean(err);
      } finally {
        // A cancel tears the container down mid-check; that says nothing about the task.
        if (signal.aborted) {
          c.status = "skipped";
          c.detail = "Cancelled before this check finished.";
          c.reward = null;
        }
        c.durationMs = Date.now() - t0;
        await sandbox.destroy().catch(() => undefined);
        await saveChecks();
      }
    };
    await Promise.all([sanity("oracle"), sanity("noop")]);
    if (signal.aborted) return await finish("cancelled", null);
    if (checks.some((c) => c.status === "failed"))
      return await finish("done", "The task failed a sanity check, so the attempts were not run. Fix the task first.");

    // 3. The battery itself.
    await patchEvaluation(id, { phase: "agents" });
    const queue = [...runs];
    const worker = async () => {
      for (let run = queue.shift(); run && !signal.aborted; run = queue.shift()) {
        const slot = lineup.find((s) => s.slot === run!.slot)!;
        await attempt(run, slot, task, environment, settings, signal);
      }
    };
    await Promise.all(Array.from({ length: Math.min(settings.limits.concurrency, runs.length) }, worker));
    await finish(signal.aborted ? "cancelled" : "done", null);
  } catch (err) {
    await finish("failed", await clean(err)).catch(() => undefined);
  } finally {
    await env?.dispose().catch(() => undefined);
  }
}

async function attempt(run: Run, slot: LineupSlot, pkg: TaskPackage, env: Environment, settings: Settings, signal: AbortSignal): Promise<void> {
  const emit = (kind: Parameters<typeof addEvent>[1], text: string, exitCode: number | null = null) => addEvent(run.id, kind, text, exitCode);
  run.status = "running";
  run.startedAt = new Date().toISOString();
  await saveRun(run);
  let sandbox;
  try {
    sandbox = await env.createSandbox("agent", { internet: pkg.meta.allowInternet });
    if (sandbox instanceof SimulatedSandbox) sandbox.outcome = mockOutcome(run.model);
    const session = await createSession({ provider: run.provider, model: run.model, effort: slot.effort, system: agentSystemPrompt(pkg.meta.workdir) });
    // On E2B a machine may live one hour on the free plan, and the tests need part of that.
    const hostCap = settings.runner === "e2b" ? Math.max(300, 3600 - pkg.meta.verifierTimeoutSec - 300) : Infinity;
    const seconds = Math.min(pkg.meta.agentTimeoutSec, settings.limits.maxAgentMinutes * 60, hostCap);
    const shortened = seconds < pkg.meta.agentTimeoutSec ? ` The task itself allows ${Math.round(pkg.meta.agentTimeoutSec / 60)} minutes.` : "";
    await emit("system", `${run.label} attempt ${run.attempt} started with ${run.model}. Time limit ${Math.round(seconds / 60)} minutes, ${settings.limits.maxTurns} turns.`);

    const result = await runAgent({
      session,
      sandbox,
      instruction: pkg.instruction,
      workdir: pkg.meta.workdir,
      maxTurns: settings.limits.maxTurns,
      deadline: Date.now() + seconds * 1000,
      signal,
      emit: (kind, text, exitCode) => emit(kind, text, exitCode ?? null),
      progress: async (patch) => {
        Object.assign(run, patch, { inputTokens: session.usage.input, outputTokens: session.usage.output });
        await saveRun(run);
      },
    });
    Object.assign(run, { turns: result.turns, commands: result.commands, debrief: result.debrief, inputTokens: session.usage.input, outputTokens: session.usage.output });

    if (result.stop === "cancelled") {
      run.status = "cancelled";
      run.error = "Cancelled.";
      return;
    }
    if (result.stop === "refused") {
      run.status = "error";
      run.error = "The model declined to work on this task.";
      await emit("error", run.error);
      return;
    }
    const limitNote =
      result.stop === "timeout"
        ? `Stopped at the ${Math.round(seconds / 60)} minute limit.${shortened}`
        : result.stop === "turns"
          ? `Stopped at the ${settings.limits.maxTurns} turn limit.`
          : null;
    if (limitNote) await emit("system", `${limitNote} Scoring whatever is there.`);

    run.status = "verifying";
    await saveRun(run);
    const verdict = await verify(env, pkg, sandbox);
    run.reward = verdict.reward;
    run.tests = verdict.tests;
    await emit("verifier", `${verdict.log}\n\nReward: ${verdict.reward ?? "none"}`);
    let status: RunStatus = verdict.reward !== null && verdict.reward >= 1 ? "passed" : limitNote ? "timeout" : "failed";
    if (status === "timeout") run.error = limitNote;
    if (verdict.problem) {
      status = "error";
      run.error = verdict.problem;
    }
    run.status = status;
  } catch (err) {
    run.status = signal.aborted ? "cancelled" : "error";
    run.error = signal.aborted ? "Cancelled." : await clean(err);
    await emit("error", run.error).catch(() => undefined);
  } finally {
    run.finishedAt = new Date().toISOString();
    run.lastActivity = null;
    await saveRun(run);
    await sandbox?.destroy().catch(() => undefined);
  }
}

export { MOCK_MODELS };
