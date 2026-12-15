import type { Debrief, TranscriptKind } from "../../shared/types.js";
import type { Sandbox } from "../runner/types.js";
import type { ModelSession, SendInput, Turn } from "./types.js";

export function agentSystemPrompt(workdir: string): string {
  return [
    `You are working alone in a Linux container. Your working directory is ${workdir}.`,
    "Use the bash tool to inspect files, write code and run it. Each command runs in a fresh shell, so `cd` and exported variables do not carry over between commands.",
    "Nobody can answer questions, so where the task leaves a choice open, make the most reasonable one and carry on.",
    "The task below is the whole brief. Your work is graded afterwards by automated tests you cannot see, so check your own results before you stop.",
    "When the task is complete, reply with a short final message and no tool call.",
  ].join("\n");
}

const DEBRIEF_PROMPT = `The attempt is over and no more commands will run. You have not been told your score.
Reply with only a JSON object, no code fence, describing the attempt honestly:
{
  "summary": "two or three sentences on what you did and where you ended up",
  "easy": ["parts of the task that were straightforward"],
  "hard": ["parts that were difficult, and why"],
  "unclear": ["places where the instruction was ambiguous, contradicted the files, or left out something you needed; say what you assumed"],
  "confidence": 0.0
}
"confidence" is your probability from 0 to 1 that hidden tests would pass your work. Use empty arrays where you have nothing to say.`;

const KEEP = 8000;
/** Long output keeps its start and its end, which is where errors usually are. */
export function clip(output: string): string {
  if (output.length <= KEEP * 2) return output;
  return `${output.slice(0, KEEP)}\n\n[... ${output.length - KEEP * 2} characters left out ...]\n\n${output.slice(-KEEP)}`;
}

export interface LoopContext {
  session: ModelSession;
  sandbox: Sandbox;
  instruction: string;
  workdir: string;
  maxTurns: number;
  deadline: number; // epoch ms
  signal: AbortSignal;
  emit(kind: TranscriptKind, text: string, exitCode?: number | null): Promise<void>;
  progress(patch: { turns: number; commands: number; lastActivity: string | null }): Promise<void>;
}

export interface LoopResult {
  stop: "done" | "timeout" | "turns" | "refused" | "cancelled";
  turns: number;
  commands: number;
  debrief: Debrief | null;
}

const RETRY_WAITS_SEC = [10, 30, 60, 120];

/** Rate limits and overloads are normal when eight agents run at once. Wait and try again. */
function isTransient(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  if (status === 429 || status === 408 || status === 409 || (typeof status === "number" && status >= 500)) return true;
  return status === undefined && /timeout|timed out|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|socket|network|overloaded/i.test(String((err as Error)?.message));
}

export async function sendWithRetry(ctx: Pick<LoopContext, "session" | "signal" | "emit">, input: SendInput, waits = RETRY_WAITS_SEC): Promise<Turn> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await ctx.session.send(input);
    } catch (err) {
      if (!isTransient(err) || attempt >= waits.length || ctx.signal.aborted) throw err;
      await ctx.emit("system", `The model's API was busy. Waiting ${waits[attempt]} seconds, then trying again.`);
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          ctx.signal.removeEventListener("abort", done);
          resolve();
        };
        const timer = setTimeout(done, waits[attempt] * 1000);
        ctx.signal.addEventListener("abort", done, { once: true });
      });
      // Cancelled while waiting: do not start another paid request.
      if (ctx.signal.aborted) throw err;
    }
  }
}

const secondsLeft = (deadline: number) => Math.floor((deadline - Date.now()) / 1000);

export async function runAgent(ctx: LoopContext): Promise<LoopResult> {
  let turns = 0;
  let commands = 0;
  let stop: LoopResult["stop"] = "done";
  let pending: { id: string; output: string }[] = [];
  let turn: Turn = await sendWithRetry(ctx, { text: ctx.instruction });

  for (;;) {
    turns++;
    if (turn.text) await ctx.emit("assistant", turn.text);
    if (turn.stop === "refused") {
      stop = "refused";
      break;
    }
    if (turn.stop === "done") break;
    if (turn.stop === "cut" && !turn.calls.length) {
      // The reply hit the output cap mid-thought. Let it carry on.
      if (turns >= ctx.maxTurns) {
        stop = "turns";
        break;
      }
      turn = await sendWithRetry(ctx, { text: "Your last message was cut off. Continue from where you stopped." });
      continue;
    }

    pending = [];
    for (const call of turn.calls) {
      const left = secondsLeft(ctx.deadline);
      if (ctx.signal.aborted || left <= 0) {
        pending.push({ id: call.id, output: "Not run: the attempt's time is up." });
        continue;
      }
      if (call.restart) {
        pending.push({ id: call.id, output: "Shell restarted." });
        continue;
      }
      if (call.command === null) {
        pending.push({ id: call.id, output: "Error: the bash tool needs a string field named command." });
        continue;
      }
      commands++;
      await ctx.emit("command", call.command);
      await ctx.progress({ turns, commands, lastActivity: call.command.split("\n")[0].slice(0, 160) });
      const result = await ctx.sandbox.exec(call.command, { timeoutSec: Math.min(left, 1800), cwd: ctx.workdir });
      const body = clip(result.output.replace(/\u0000/g, ""));
      const status = result.timedOut ? "[the command ran out of time and was stopped]" : `[exit code ${result.exitCode}]`;
      await ctx.emit("output", body, result.exitCode);
      pending.push({ id: call.id, output: `${body}\n${status}`.trim() });
    }

    if (ctx.signal.aborted) {
      stop = "cancelled";
      break;
    }
    if (secondsLeft(ctx.deadline) <= 0) {
      stop = "timeout";
      break;
    }
    if (turns >= ctx.maxTurns) {
      stop = "turns";
      break;
    }
    turn = await sendWithRetry(ctx, { results: pending });
    pending = [];
  }

  await ctx.progress({ turns, commands, lastActivity: null });
  if (stop === "cancelled" || stop === "refused") return { stop, turns, commands, debrief: null };

  // Ask for the debrief before the score is known, so it is the agent's own impression.
  let debrief: Debrief | null = null;
  try {
    const reply = await sendWithRetry(ctx, { results: pending, text: DEBRIEF_PROMPT }, [10, 30]);
    debrief = parseDebrief(reply.text);
    if (debrief) await ctx.emit("debrief", debrief.summary);
  } catch {
    /* a missing debrief must not sink a finished attempt */
  }
  return { stop, turns, commands, debrief };
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).slice(0, 12) : []);

export function parseJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(text.slice(start, end + 1));
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

export function parseDebrief(text: string): Debrief | null {
  const obj = parseJsonObject(text);
  if (!obj) return text.trim() ? { summary: text.trim().slice(0, 1200), easy: [], hard: [], unclear: [], confidence: null } : null;
  const c = Number(obj.confidence);
  return {
    summary: String(obj.summary ?? "").trim(),
    easy: list(obj.easy),
    hard: list(obj.hard),
    unclear: list(obj.unclear),
    confidence: Number.isFinite(c) ? Math.min(1, Math.max(0, c)) : null,
  };
}
