import type {
  CheckStatus,
  EvalStatus,
  EvaluationSummary,
  RunStatus,
  Severity,
  TestResult,
  Verdict,
} from "@shared/types";
import type { GlyphName } from "./components/Glyph";

/** Tone drives colour. Every tone is always shown with a glyph and a word too. */
export type Tone = "go" | "nogo" | "warn" | "live" | "idle";

export interface StatusLook {
  label: string;
  tone: Tone;
  glyph: GlyphName;
}

export const RUN_LOOK: Record<RunStatus, StatusLook> = {
  queued: { label: "Waiting", tone: "idle", glyph: "dash" },
  running: { label: "Running", tone: "live", glyph: "live" },
  verifying: { label: "Testing", tone: "live", glyph: "live" },
  passed: { label: "Passed", tone: "go", glyph: "check" },
  failed: { label: "Failed", tone: "nogo", glyph: "cross" },
  error: { label: "Error", tone: "warn", glyph: "bang" },
  timeout: { label: "Timed out", tone: "warn", glyph: "clock" },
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

export function isLiveEval(status: EvalStatus): boolean {
  return status === "queued" || status === "running";
}

export function isLiveRun(status: RunStatus): boolean {
  return status === "running" || status === "verifying";
}

export function isOpenRun(status: RunStatus): boolean {
  return status === "queued" || isLiveRun(status);
}

/** What the battery is doing right now, in plain words. */
export function stepText(ev: EvaluationSummary): string {
  switch (ev.phase) {
    case "queued":
      return "Waiting to start";
    case "build":
      return "Building the environment";
    case "checks":
      return "Checking the task itself";
    case "agents":
      return `Agents are working: ${ev.finished} of ${ev.total} finished`;
    case "analysis":
    case "done":
      return "Writing the report";
  }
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
      return Math.round(20 + 70 * (ev.total > 0 ? ev.finished / ev.total : 0));
    case "analysis":
      return 94;
    case "done":
      return 100;
  }
}

/** One short line and a look for a battery, used in lists. */
export function describeEvaluation(ev: EvaluationSummary): StatusLook & { detail: string | null } {
  const score = `${ev.passed} of ${ev.total} passed`;
  switch (ev.status) {
    case "queued":
      return { label: "Waiting", tone: "idle", glyph: "dash", detail: "Waiting to start" };
    case "running":
      return { label: "Running", tone: "live", glyph: "live", detail: stepText(ev) };
    case "done":
      if (ev.verdict) return { ...VERDICT_LOOK[ev.verdict], detail: score };
      return { label: "Finished", tone: "idle", glyph: "check", detail: score };
    case "failed":
      return { label: "Stopped", tone: "nogo", glyph: "cross", detail: ev.total > 0 && ev.finished > 0 ? score : null };
    case "cancelled":
      return { label: "Cancelled", tone: "idle", glyph: "skip", detail: ev.finished > 0 ? score : null };
  }
}
