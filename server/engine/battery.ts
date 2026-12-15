import crypto from "node:crypto";
import type { Check, Evaluation, LineupSlot, Run, RunStatus, RunVerdict, Settings } from "../../shared/types.js";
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
import { rejudge, writeReport } from "./analyst.js";
import { LADDER, stageResult, whyNotMet } from "./ladder.js";
import { reviewRun } from "./review.js";
import { addEvent, createEvaluation, getEvaluation, getFullTranscript, getRun, patchEvaluation, saveRun } from "./store.js";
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

/**
 * Scripted stand-ins, one per attempt, so the demo shows a whole ladder: stage 1 inside its limit
 * (Luna 2 of 4, Haiku 1 of 4), Sol 4 of 8, Opus 2 of 4.
 */
const DEMO_CAST: Record<string, string[]> = {
  luna: ["mock-sloppy", "mock-good", "mock-sloppy", "mock-good"],
  haiku: ["mock-lazy", "mock-sloppy", "mock-sloppy", "mock-good"],
  sol: ["mock-good", "mock-sloppy", "mock-good", "mock-sloppy", "mock-good", "mock-sloppy", "mock-good", "mock-sloppy"],
  opus: ["mock-good", "mock-good", "mock-sloppy", "mock-sloppy"],
};
const demoLineup = (lineup: LineupSlot[]): LineupSlot[] => lineup.map((slot) => ({ ...slot, provider: "mock" }));

function planRuns(evaluationId: string, lineup: LineupSlot[]): Run[] {
  const runs: Run[] = [];
  for (const slot of lineup)
    for (let attempt = 1; attempt <= slot.count; attempt++)
      runs.push({
        id: crypto.randomUUID(),
        evaluationId,
        stage: slot.stage,
        slot: slot.slot,
        label: slot.label,
        attempt,
        provider: slot.provider,
        model: slot.provider === "mock" ? (DEMO_CAST[slot.slot]?.[attempt - 1] ?? "mock-sloppy") : slot.model,
        status: "queued",
        reward: null,
        startedAt: null,
        finishedAt: null,
        turns: 0,
        commands: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        reviewUsage: null,
        tests: [],
        debrief: null,
        error: null,
        review: null,
        tries: 0,
        lastActivity: null,
      });
  return runs;
}

const CHECKS: Check[] = [
  { key: "build", label: "Environment builds", status: "pending", detail: null, reward: null, durationMs: null, log: null },
  { key: "oracle", label: "Reference solution scores 1, twice", status: "pending", detail: null, reward: null, durationMs: null, log: null },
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
  const slots = s.lineup.filter((slot) => slot.count > 0 && slot.provider !== "mock");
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
        run.status = status === "cancelled" ? "cancelled" : "skipped";
        run.error = run.error ?? (status === "cancelled" ? "Cancelled." : "Not run, because an earlier step failed.");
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
      // One clean container: optionally run the solution, then score it with the task's tests.
      const once = async () => {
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
          return { ...result, log: solveLog + result.log };
        } finally {
          await sandbox.destroy().catch(() => undefined);
        }
      };
      try {
        // The solution is run twice. Two different scores mean the tests are not stable, and
        // Realm does not let any run result stand on an unstable verifier.
        const results = await Promise.all(key === "oracle" ? [once(), once()] : [once()]);
        const result = results[0]!;
        const want = key === "oracle" ? 1 : 0;
        const good = (reward: number | null) => reward !== null && (key === "oracle" ? reward >= 1 : reward === 0);
        const unstable = results.length > 1 && good(results[0]!.reward) !== good(results[1]!.reward);
        const worst = results.find((r) => !good(r.reward)) ?? result;
        c.reward = worst.reward;
        c.log = unstable ? results.map((r, i) => `--- run ${i + 1}: reward ${r.reward} ---\n${r.log}`).join("\n\n") : worst.log;
        const ok = results.every((r) => good(r.reward));
        c.status = ok ? "passed" : "failed";
        c.detail = unstable
          ? `The same solution scored ${results[0]!.reward} once and ${results[1]!.reward} once. The tests give a different result each time.`
          : (worst.problem ?? (ok ? `Scored ${result.reward}${results.length > 1 ? " both times" : ""}, as it should.` : `Scored ${worst.reward}. It should score ${want}.`));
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
        await saveChecks();
      }
    };
    await Promise.all([sanity("oracle"), sanity("noop")]);
    if (signal.aborted) return await finish("cancelled", null);
    if (checks.some((c) => c.status === "failed"))
      return await finish("done", "The task failed a sanity check, so the attempts were not run. Fix the task first.");

    // 3. The Realm ladder, one stage at a time. A stage runs only when the one before met its limit.
    await patchEvaluation(id, { phase: "agents" });
    for (const rule of LADDER) {
      const queue = runs.filter((r) => r.stage === rule.stage);
      const mine = [...queue];
      const worker = async () => {
        for (let run = queue.shift(); run && !signal.aborted; run = queue.shift()) {
          const slot = lineup.find((s) => s.slot === run!.slot)!;
          await attempt(run, slot, task, environment, settings, signal);
        }
      };
      await Promise.all(Array.from({ length: Math.min(settings.limits.concurrency, mine.length) }, worker));
      if (signal.aborted) break;
      const result = stageResult(rule, runs);
      if (result.state === "met") continue;
      const reason =
        result.state === "not_met"
          ? `Not run. ${rule.label} was over its limit (${whyNotMet(result)}), so this stage stays locked.`
          : `Not run. ${rule.label} had runs with no score, so this stage stays locked.`;
      for (const later of runs.filter((r) => r.stage > rule.stage)) {
        later.status = "skipped";
        later.error = reason;
        await saveRun(later);
      }
      break;
    }
    await finish(signal.aborted ? "cancelled" : "done", null);
  } catch (err) {
    await finish("failed", await clean(err)).catch(() => undefined);
  } finally {
    await env?.dispose().catch(() => undefined);
  }
}

/**
 * One run of the ladder: the attempt itself, one replacement if it broke for a reason that is not
 * the model's fault (Realm: replace invalid runs, they are not model failures), then the trace review.
 */
async function attempt(run: Run, slot: LineupSlot, pkg: TaskPackage, env: Environment, settings: Settings, signal: AbortSignal): Promise<void> {
  const emit = (kind: Parameters<typeof addEvent>[1], text: string, exitCode: number | null = null) => addEvent(run.id, kind, text, exitCode);
  let shortened = false;
  for (let tries = 1; tries <= 2; tries++) {
    run.tries = tries;
    shortened = await attemptOnce(run, slot, pkg, env, settings, signal);
    if (run.status !== "error" || signal.aborted || tries === 2 || /declined to work/.test(run.error ?? "")) break;
    await emit("system", "This run broke before it could be scored. That is not the model's fault, so it is being run once more from a clean container.");
    Object.assign(run, { status: "queued", reward: null, tests: [], debrief: null, error: null, turns: 0, commands: 0, finishedAt: null });
  }
  if (run.status === "cancelled") return;
  run.lastActivity = "Reviewing the trace";
  await saveRun(run);
  const reviewed = await reviewRun(pkg, run, await getFullTranscript(run.id), settings.analyst, { shortened, demo: settings.runner === "mock", signal });
  run.review = reviewed.review;
  run.reviewUsage = reviewed.usage;
  run.lastActivity = null;
  await saveRun(run);
}

/** Returns true when Chen-AI's own time cap was lower than the task's. */
async function attemptOnce(run: Run, slot: LineupSlot, pkg: TaskPackage, env: Environment, settings: Settings, signal: AbortSignal): Promise<boolean> {
  const emit = (kind: Parameters<typeof addEvent>[1], text: string, exitCode: number | null = null) => addEvent(run.id, kind, text, exitCode);
  run.status = "running";
  run.startedAt = new Date().toISOString();
  await saveRun(run);
  let sandbox;
  let capped = false;
  // A second try adds to what the first one spent: both were paid for.
  const before = { input: run.inputTokens, output: run.outputTokens, cached: run.cachedTokens };
  try {
    sandbox = await env.createSandbox("agent", { internet: pkg.meta.allowInternet });
    if (sandbox instanceof SimulatedSandbox) sandbox.outcome = mockOutcome(run.model);
    const session = await createSession({ provider: run.provider, model: run.model, effort: slot.effort, system: agentSystemPrompt(pkg.meta.workdir) });
    // On E2B a machine may live one hour on the free plan, and the tests need part of that.
    const hostCap = settings.runner === "e2b" ? Math.max(300, 3600 - pkg.meta.verifierTimeoutSec - 300) : Infinity;
    const seconds = Math.min(pkg.meta.agentTimeoutSec, settings.limits.maxAgentMinutes * 60, hostCap);
    capped = seconds < pkg.meta.agentTimeoutSec;
    const shortened = capped ? ` The task itself allows ${Math.round(pkg.meta.agentTimeoutSec / 60)} minutes.` : "";
    await emit("system", `${run.label} attempt ${run.attempt} started with ${run.model}. Time limit ${Math.round(seconds / 60)} minutes, ${settings.limits.maxTurns} turns.`);

    const spent = () => ({ inputTokens: before.input + session.usage.input, outputTokens: before.output + session.usage.output, cachedTokens: before.cached + session.usage.cached });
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
        Object.assign(run, patch, spent());
        await saveRun(run);
      },
    });
    Object.assign(run, { turns: result.turns, commands: result.commands, debrief: result.debrief }, spent());

    if (result.stop === "cancelled") {
      run.status = "cancelled";
      run.error = "Cancelled.";
      return capped;
    }
    if (result.stop === "refused") {
      run.status = "error";
      run.error = "The model declined to work on this task.";
      await emit("error", run.error);
      return capped;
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
  return capped;
}

/**
 * The author's own verdict on a run. It replaces the suggestion, and the ladder and the report
 * are worked out again from the new facts. Only possible once the battery has stopped.
 */
export async function setRunVerdict(runId: string, verdict: RunVerdict, note: string | null): Promise<Evaluation> {
  const run = await getRun(runId);
  if (!run) throw Object.assign(new Error("Run not found."), { status: 404 });
  const evaluation = (await getEvaluation(run.evaluationId))!;
  if (evaluation.status === "queued" || evaluation.status === "running")
    throw Object.assign(new Error("Wait until the battery has finished before changing a verdict."), { status: 409 });
  const scored = ["passed", "failed", "timeout"].includes(run.status) && run.reward !== null;
  const passed = run.status === "passed";
  if (verdict !== "invalid" && (!scored || passed !== verdict.endsWith("pass")))
    throw Object.assign(new Error(!scored ? "This run gave no score, so it can only be marked as not counting." : passed ? "The tests passed this run, so it is either a True Pass or a False Pass." : "The tests failed this run, so it is either a True Fail or a False Fail."), { status: 400 });
  const before = run.review;
  run.review = {
    verdict,
    why: note?.trim().slice(0, 1000) || (before?.verdict === verdict ? before.why : "Set by you."),
    evidence: before?.verdict === verdict ? before.evidence : null,
    flags: before?.flags ?? [],
    by: "you",
    suggested: before ? (before.by === "you" ? before.suggested : before.verdict) : null,
  };
  await saveRun(run);
  const row = await one<{ zip: Buffer; name: string }>("select zip, name from tasks where id = $1", [evaluation.taskId]);
  if (row) {
    const pkg = readTaskZip(Buffer.from(row.zip), row.name);
    const runs = evaluation.runs.map((r) => (r.id === run.id ? run : r));
    await patchEvaluation(evaluation.id, { report: rejudge(pkg, evaluation.checks, runs, evaluation.report) });
  }
  return (await getEvaluation(evaluation.id))!;
}

export { MOCK_MODELS };
