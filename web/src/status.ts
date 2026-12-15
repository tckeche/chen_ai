import type {
  CheckStatus,
  EvalStatus,
  EvaluationSummary,
  Phase,
  Run,
  RunStatus,
  RunVerdict,
  Severity,
  StageResult,
  TestResult,
  Tier,
  Verdict,
} from "@shared/types";
import type { GlyphName } from "./components/Glyph";

/** Tone drives colour. Every tone is always shown with a glyph and a word too. */
type Tone = "go" | "nogo" | "warn" | "live" | "idle" | "prime";

export interface StatusLook {
  label: string;
  tone: Tone;
  glyph: GlyphName;
}

const RUN_LOOK: Record<RunStatus, StatusLook> = {
  queued: { label: "Waiting", tone: "idle", glyph: "dash" },
  running: { label: "Running", tone: "live", glyph: "live" },
  verifying: { label: "Testing", tone: "live", glyph: "live" },
  passed: { label: "Passed", tone: "go", glyph: "check" },
  failed: { label: "Failed", tone: "nogo", glyph: "cross" },
  error: { label: "Did not finish", tone: "warn", glyph: "bang" },
  timeout: { label: "Out of time", tone: "warn", glyph: "clock" },
  cancelled: { label: "Cancelled", tone: "idle", glyph: "skip" },
  skipped: { label: "Not run", tone: "idle", glyph: "dash" },
};

export const CHECK_LOOK: Record<CheckStatus, StatusLook> = {
  pending: { label: "Waiting", tone: "idle", glyph: "dash" },
  running: { label: "Running", tone: "live", glyph: "live" },
  passed: { label: "Passed", tone: "go", glyph: "check" },
  failed: { label: "Failed", tone: "nogo", glyph: "cross" },
  skipped: { label: "Skipped", tone: "idle", glyph: "skip" },
};

export const TEST_LOOK: Record<TestResult["status"], StatusLook> = {
  passed: { label: "Passed", tone: "go", glyph: "check" },
  failed: { label: "Failed", tone: "nogo", glyph: "cross" },
  skipped: { label: "Skipped", tone: "idle", glyph: "skip" },
};

export const VERDICT_LOOK: Record<Verdict, StatusLook> = {
  ready: { label: "Ready", tone: "go", glyph: "check" },
  needs_work: { label: "Needs work", tone: "warn", glyph: "bang" },
  broken: { label: "Broken", tone: "nogo", glyph: "cross" },
};

export const SEVERITY_ORDER: Severity[] = ["blocker", "major", "minor", "note"];
export const SEVERITY_LOOK: Record<Severity, StatusLook> = {
  blocker: { label: "Blocker", tone: "nogo", glyph: "cross" },
  major: { label: "Major", tone: "warn", glyph: "bang" },
  minor: { label: "Minor", tone: "live", glyph: "dot" },
  note: { label: "Note", tone: "idle", glyph: "dash" },
};

/**
 * Realm's four verdicts on one run, in the colours the owner asked for. A good thing is always
 * green: a True Fail is a fair failure, which is what a hard task is meant to produce. A True Pass
 * is purple. A False Pass or False Fail is a fault in the task, so it is red.
 */
export const RUN_VERDICT_LOOK: Record<RunVerdict, StatusLook> = {
  true_pass: { label: "True Pass", tone: "prime", glyph: "check" },
  false_pass: { label: "False Pass", tone: "nogo", glyph: "bang" },
  true_fail: { label: "True Fail", tone: "go", glyph: "check" },
  false_fail: { label: "False Fail", tone: "nogo", glyph: "bang" },
  invalid: { label: "Does not count", tone: "idle", glyph: "dash" },
};

/** The tier in one word. Null when it is not known yet. */
export const TIER_LABEL: Record<Tier, string | null> = {
  hard: "Hard",
  medium: "Medium",
  easy: "Easy",
  none: "No tier",
  unknown: null,
};

/** A stage as the page shows it. "waiting" only exists here: the stage before it is still going. */
export type LadderRow = Omit<StageResult, "state"> & { state: StageResult["state"] | "waiting" };

export const STAGE_STATE_LOOK: Record<LadderRow["state"], StatusLook> = {
  waiting: { label: "Waiting", tone: "idle", glyph: "dash" },
  met: { label: "Within the limit", tone: "go", glyph: "check" },
  not_met: { label: "Over the limit", tone: "warn", glyph: "bang" },
  incomplete: { label: "Not settled", tone: "idle", glyph: "dash" },
  running: { label: "Running", tone: "live", glyph: "live" },
  locked: { label: "Locked", tone: "idle", glyph: "skip" },
};

/** Runs whose verdict the author can set: they finished, one way or another. */
export function canJudge(status: RunStatus): boolean {
  return status === "passed" || status === "failed" || status === "timeout" || status === "error";
}

export function isLiveEval(status: EvalStatus): boolean {
  return status === "queued" || status === "running";
}

export function isLiveRun(status: RunStatus): boolean {
  return status === "running" || status === "verifying";
}

export function isOpenRun(status: RunStatus): boolean {
  return status === "queued" || isLiveRun(status);
}

/**
 * True for a run that never started: an earlier check failed, or its stage stayed locked.
 * Nobody cancelled it, so it must not say "Cancelled".
 */
export function wasNotRun(run: Run, evalStatus: EvalStatus): boolean {
  if (run.status === "skipped") return true;
  // Older results stored these as cancelled.
  return run.status === "cancelled" && evalStatus !== "cancelled" && !run.startedAt;
}

const NOT_RUN: StatusLook = { label: "Not run", tone: "idle", glyph: "dash" };
const STOPPED: StatusLook = { label: "Stopped", tone: "idle", glyph: "skip" };

/** The look of one run. Needs the evaluation's status to tell "cancelled" from "never run". */
export function runLook(run: Run, evalStatus: EvalStatus): StatusLook {
  if (run.status !== "cancelled" || evalStatus === "cancelled") return RUN_LOOK[run.status] ?? NOT_RUN;
  return run.startedAt ? STOPPED : NOT_RUN;
}

/**
 * The ladder worked out from the runs alone, for when the server has not written a report yet.
 * It cannot know the limits, so a finished stage is shown as not settled.
 */
export function ladderFromRuns(runs: Run[]): LadderRow[] {
  const stages = [...new Set(runs.map((run) => run.stage))].sort((a, b) => a - b);
  return stages.map((stage) => {
    const mine = runs.filter((run) => run.stage === stage);
    const labels = [...new Set(mine.map((run) => run.label))];
    const counts = labels.map((label) => {
      const group = mine.filter((run) => run.label === label);
      return {
        label,
        passed: group.filter((run) => run.status === "passed").length,
        valid: group.filter((run) => run.reward !== null).length,
        planned: group.length,
        limit: group.length,
      };
    });
    const state: LadderRow["state"] = mine.every((run) => run.status === "skipped")
      ? "locked"
      : mine.every((run) => run.status === "queued")
        ? "waiting"
        : mine.some((run) => isOpenRun(run.status))
        ? "running"
        : "incomplete";
    return {
      stage,
      label: labels.join(" + "),
      rule: "",
      state,
      passed: counts.reduce((sum, count) => sum + count.passed, 0),
      valid: counts.reduce((sum, count) => sum + count.valid, 0),
      planned: mine.length,
      counts,
      unlocks: "",
    };
  });
}

const PHASE_TEXT: Record<Phase, string> = {
  queued: "Waiting to start",
  build: "Building the environment",
  checks: "Running the sanity checks",
  agents: "Running the models",
  analysis: "Writing the report",
  done: "Writing the report",
};

/** What the evaluation is doing right now, in plain words. */
export function stepText(ev: EvaluationSummary): string {
  if (ev.phase === "agents") return `Running the models: ${ev.finished} of ${ev.total} runs finished`;
  return PHASE_TEXT[ev.phase] ?? "Running";
}

/** Rough overall progress while it is live, 0 to 100. */
export function stepPercent(ev: EvaluationSummary): number {
  switch (ev.phase) {
    case "queued":
      return 2;
    case "build":
      return 6;
    case "checks":
      return 14;
    case "agents":
      return Math.round(20 + 70 * (ev.total > 0 ? Math.min(1, ev.finished / ev.total) : 0));
    case "analysis":
      return 94;
    case "done":
      return 100;
    default:
      return 2;
  }
}

/** One short line and a look for an evaluation, used in lists. */
export function describeEvaluation(ev: EvaluationSummary): StatusLook & { detail: string | null } {
  const score = `${ev.passed} of ${ev.total} passed`;
  switch (ev.status) {
    case "queued":
      return { label: "Waiting", tone: "idle", glyph: "dash", detail: null };
    case "running":
      return { label: "Running", tone: "live", glyph: "live", detail: stepText(ev) };
    case "done":
      // A broken task usually means the models were never run, so "0 of 0 passed" would mislead.
      if (ev.verdict === "broken") return { ...VERDICT_LOOK.broken, detail: ev.passed > 0 ? score : "Fix the task first" };
      if (ev.verdict) {
        const look = VERDICT_LOOK[ev.verdict];
        const tier = ev.tier ? TIER_LABEL[ev.tier] : null;
        return { ...look, label: tier ? `${look.label}, ${tier}` : look.label, detail: score };
      }
      return { label: "Finished", tone: "idle", glyph: "check", detail: score };
    case "failed":
      if (ev.verdict === "broken") return { ...VERDICT_LOOK.broken, detail: "Fix the task first" };
      return { label: "Did not finish", tone: "nogo", glyph: "cross", detail: null };
    case "cancelled":
      return { label: "Cancelled", tone: "idle", glyph: "skip", detail: ev.passed > 0 ? `${ev.passed} passed before that` : null };
    default:
      return { label: "Unknown", tone: "idle", glyph: "dash", detail: null };
  }
}
