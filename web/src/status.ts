import type {
  CheckStatus,
  EvalStatus,
  EvaluationSummary,
  Phase,
  Report,
  Run,
  RunStatus,
  Severity,
  TestResult,
  Verdict,
} from "@shared/types";
import type { GlyphName } from "./components/Glyph";

/** Tone drives colour. Every tone is always shown with a glyph and a word too. */
type Tone = "go" | "nogo" | "warn" | "live" | "idle";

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

export const DIFFICULTY_LABEL: Record<Report["difficulty"], string | null> = {
  trivial: "too easy",
  easy: "easy",
  medium: "medium",
  hard: "hard",
  unsolved: null, // the score already says nobody passed
};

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
 * True for an attempt that never started because the battery stopped first,
 * for example when a sanity check failed. Nobody cancelled it, so it must not say "Cancelled".
 */
export function wasNotRun(run: Run, evalStatus: EvalStatus): boolean {
  return run.status === "cancelled" && evalStatus !== "cancelled" && !run.startedAt;
}

const NOT_RUN: StatusLook = { label: "Not run", tone: "idle", glyph: "dash" };
const STOPPED: StatusLook = { label: "Stopped", tone: "idle", glyph: "skip" };

/** The look of one attempt. Needs the battery's status to tell "cancelled" from "never run". */
export function runLook(run: Run, evalStatus: EvalStatus): StatusLook {
  if (run.status !== "cancelled" || evalStatus === "cancelled") return RUN_LOOK[run.status];
  return run.startedAt ? STOPPED : NOT_RUN;
}

const PHASE_TEXT: Record<Phase, string> = {
  queued: "Waiting to start",
  build: "Building the environment",
  checks: "Running the sanity checks",
  agents: "Running the attempts",
  analysis: "Writing the report",
  done: "Writing the report",
};

/** What the battery is doing right now, in plain words. */
export function stepText(ev: EvaluationSummary): string {
  if (ev.phase === "agents") return `Running the attempts: ${ev.finished} of ${ev.total} finished`;
  return PHASE_TEXT[ev.phase] ?? "Running";
}

/** Rough overall progress of a live battery, 0 to 100. */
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

/** One short line and a look for a battery, used in lists. */
export function describeEvaluation(ev: EvaluationSummary): StatusLook & { detail: string | null } {
  const score = `${ev.passed} of ${ev.total} passed`;
  switch (ev.status) {
    case "queued":
      return { label: "Waiting", tone: "idle", glyph: "dash", detail: null };
    case "running":
      return { label: "Running", tone: "live", glyph: "live", detail: stepText(ev) };
    case "done":
      // A broken task usually means the attempts were never run, so "0 of 8 passed" would mislead.
      if (ev.verdict === "broken") return { ...VERDICT_LOOK.broken, detail: ev.passed > 0 ? score : "Fix the task first" };
      if (ev.verdict) return { ...VERDICT_LOOK[ev.verdict], detail: score };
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
