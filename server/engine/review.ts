import type { Run, RunReview, RunVerdict, Settings, TokenUsage, TranscriptEvent } from "../../shared/types.js";
import { createSession } from "../agents/index.js";
import { parseJsonObject, sendWithRetry } from "../agents/loop.js";
import type { TaskPackage } from "../task/package.js";

// Trace review, the way Realm asks for it: for every run, read what the agent did, what the
// verifier said and what was left behind, then decide whether the score reflects the work.
// The rules below always run and cost nothing. When an analyst model is set it reads the whole
// trace as well. Either way the result is a suggestion: Realm wants the verdict and its reason
// written by the author, in their own words.

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)} [cut]` : s);
const SCORED = new Set(["passed", "failed", "timeout"]);

export interface ReviewContext {
  /** True when Chen-AI stopped the agent earlier than task.toml allows. */
  shortened: boolean;
}

/** What can be said without reading the trace. */
export function rulesReview(pkg: TaskPackage, run: Run, ctx: ReviewContext): RunReview {
  const base = { evidence: null, flags: [] as string[], by: "rules", suggested: null };
  if (!SCORED.has(run.status) || run.reward === null)
    return {
      ...base,
      verdict: "invalid",
      why: `This run gave no score, so it is not a model failure and does not count. ${run.error ?? ""}`.trim(),
    };
  const passed = run.status === "passed";
  if (!passed && run.status === "timeout" && ctx.shortened)
    return {
      ...base,
      verdict: "invalid",
      why: "Chen-AI stopped this run before the task's own time limit, so the failure is not a fair one. Raise the limit in Settings and run again.",
      evidence: run.error,
    };

  const flags: string[] = [];
  const failed = run.tests.filter((t) => t.status === "failed");
  if (passed && run.commands <= 2) flags.push("Passed after almost no work. Check the tests are not too weak.");
  if (!passed && run.commands <= 2) flags.push("Stopped before any real exploration. Check the instruction and the environment gave it a fair start.");
  if (!passed && run.status === "timeout") flags.push("Ran out of time or turns. Read the trace to see whether it was stuck on the problem or on the environment.");
  if (run.debrief?.unclear.length) flags.push(`The agent found this unclear: ${cut(run.debrief.unclear[0], 200)}`);

  // A failed test that turns on a name the instruction never states is the commonest unfair failure.
  const blamed = failed
    .map((t) => ({ test: t.name, name: pkg.unstated.find((u) => `${t.name} ${t.message ?? ""}`.toLowerCase().includes(u.toLowerCase().replace(/\.[a-z]+$/i, ""))) }))
    .find((x) => x.name);
  if (!passed && blamed)
    return {
      ...base,
      verdict: "false_fail",
      why: `It failed ${blamed.test}, which turns on "${blamed.name}". The instruction never mentions that name, so the agent could not have known.`,
      evidence: failed.find((t) => t.name === blamed.test)?.message ?? null,
      flags,
    };

  return {
    ...base,
    verdict: passed ? "true_pass" : "true_fail",
    why: passed
      ? "The tests gave reward 1. No model read the trace, so confirm the pass is genuine."
      : failed.length
        ? `The tests rejected it on ${failed.length === 1 ? failed[0].name : `${failed.length} checks`}. No model read the trace, so confirm the failure is the agent's own.`
        : "The tests gave a reward below 1. No model read the trace, so confirm the failure is the agent's own.",
    evidence: failed[0]?.message ?? null,
    flags,
  };
}

/** The trace boiled down: every command with the start of its output, the agent's words, the test log. */
export function digest(events: TranscriptEvent[], budget = 45_000): string {
  const lines = events.map((e) => {
    if (e.kind === "command") return `$ ${cut(e.text, 700)}`;
    if (e.kind === "output") return `  -> exit ${e.exitCode ?? "?"}: ${cut(e.text.replace(/\s+/g, " "), 500)}`;
    if (e.kind === "assistant") return `AGENT: ${cut(e.text, 500)}`;
    if (e.kind === "verifier") return `VERIFIER REPORT:\n${e.text.slice(-6000)}`;
    if (e.kind === "debrief") return `AGENT'S OWN ACCOUNT: ${cut(e.text, 1500)}`;
    return `[${e.kind}] ${cut(e.text, 300)}`;
  });
  const text = lines.join("\n");
  if (text.length <= budget) return text;
  // The start shows how it explored, the end shows what it left behind and how it was scored.
  return `${text.slice(0, budget / 3)}\n\n[... the middle of the trace is left out ...]\n\n${text.slice(-(2 * budget) / 3)}`;
}

const REVIEW_SYSTEM = `You do trace review for a benchmark task before its author submits it. One AI agent attempted the task in a container and the task's own tests scored it. Decide whether the score reflects what the agent actually accomplished.

The four verdicts:
- true_pass: the agent fulfilled the task contract and the verifier accepted it. Confirm it is genuine and not caused by weak tests or reward hacking.
- false_pass: the agent did not fulfil the contract, but the verifier accepted it. This includes passing without doing the intended work.
- true_fail: the agent failed to fulfil the contract and the verifier correctly rejected it. This is a valid model failure.
- false_fail: the agent fulfilled the contract but the verifier rejected it, or the task or environment made the failure unfair.

For a failure ask, in this order: Did the environment work correctly? Was everything the task requires reasonably available to the agent? Was the instruction clear and fair? Did the verifier correctly evaluate the final state? Did the agent genuinely fail to solve the task? Would another reasonable valid approach have passed? Is the failure a meaningful skill gap or just a small ambiguous edge case? Call it true_fail only when the answers support a genuine agent failure. A requirement the tests grade but the instruction never states, a tool or file that was missing, a tolerance stricter than the instruction says, or a verifier that rejects an equivalent valid answer all make it false_fail.

For a pass ask: did the agent do the intended work, or did it reach reward 1 by a shortcut, by reading the answer from somewhere, or because the tests check too little?

The contract is the instruction as written. Do not hold the agent to anything the instruction does not say.

Reply with only a JSON object, no code fence:
{
  "verdict": "true_pass" | "false_pass" | "true_fail" | "false_fail",
  "why": "two or three short plain sentences: the decisive reason",
  "evidence": "the single action or output from the trace that decides it, quoted briefly, with the requirement it met or missed",
  "flags": ["anything else worth the author's eye, or an empty list"]
}
Write plainly, in short sentences, with no dashes. Do not use the bash tool.`;

const VERDICTS: RunVerdict[] = ["true_pass", "false_pass", "true_fail", "false_fail"];

/** Reviews one run. Never throws: on any trouble the rules verdict stands. */
export async function reviewRun(
  pkg: TaskPackage,
  run: Run,
  events: TranscriptEvent[],
  analyst: Settings["analyst"],
  ctx: ReviewContext & { demo: boolean; signal: AbortSignal },
): Promise<{ review: RunReview; usage: TokenUsage | null }> {
  const base = rulesReview(pkg, run, ctx);
  if (base.verdict === "invalid" || ctx.demo || analyst.provider === "mock" || !analyst.model) return { review: base, usage: null };
  let usage: TokenUsage | null = null;
  try {
    const tests = pkg.files
      .filter((f) => f.path.startsWith("tests/") && /\.(py|sh|json|toml|txt|md)$/.test(f.path) && f.data.length < 200_000)
      .map((f) => `--- ${f.path} ---\n${f.data.toString("utf8")}`)
      .join("\n\n");
    const session = await createSession({ provider: analyst.provider, model: analyst.model, effort: "medium", system: REVIEW_SYSTEM });
    const text = [
      `The verifier gave reward ${run.reward}. The run ${run.status === "timeout" ? `was stopped at a limit (${run.error ?? "time or turns"}) and then scored` : "finished on its own"}. It used ${run.commands} commands over ${run.turns} turns.`,
      `INSTRUCTION (the whole contract):\n${cut(pkg.instruction, 12_000)}`,
      `TEST RESULTS:\n${run.tests.map((t) => `${t.status.toUpperCase()} ${t.name}${t.message ? `: ${t.message}` : ""}`).join("\n") || "(the tests reported no separate checks)"}`,
      `THE TASK'S TEST FILES:\n${cut(tests, 30_000)}`,
      pkg.unstated.length ? `NAMES THE TESTS READ THAT THE INSTRUCTION NEVER MENTIONS: ${pkg.unstated.join(", ")}` : "",
      `THE TRACE:\n${digest(events)}`,
    ]
      .filter(Boolean)
      .join("\n\n");
    const reply = await sendWithRetry({ session, signal: ctx.signal, emit: async () => undefined }, { text }, [10, 30]);
    usage = { model: analyst.model, ...session.usage };
    const obj = parseJsonObject(reply.text);
    if (!obj || !VERDICTS.includes(obj.verdict as RunVerdict)) return { review: base, usage };
    // The verifier's score is a fact. A model cannot call a rejected run a pass, or the reverse.
    const passed = run.status === "passed";
    const verdict = obj.verdict as RunVerdict;
    if (passed !== verdict.endsWith("pass")) return { review: base, usage };
    if (base.verdict === "false_fail" && verdict === "true_fail") base.flags.push(`Before the trace was read, this looked unfair: ${base.why}`);
    const flags = [...base.flags, ...(Array.isArray(obj.flags) ? obj.flags.map((f: unknown) => String(f).trim()).filter(Boolean) : [])];
    const review: RunReview = {
      verdict,
      why: cut(String(obj.why ?? "").trim(), 700) || base.why,
      evidence: obj.evidence ? cut(String(obj.evidence).trim(), 700) : base.evidence,
      flags: [...new Set(flags)].slice(0, 5),
      by: analyst.model,
      suggested: null,
    };
    return { review, usage };
  } catch {
    return { review: base, usage };
  }
}
