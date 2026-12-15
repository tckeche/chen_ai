import type { LineupSlot, Run, StageResult, Tier } from "../../shared/types.js";

// Realm's rollout ladder, as its Agent Runs and Trace Review rules stand in December 2026:
//   Stage 1: 4 GPT-6 Luna + 4 Claude Haiku 5.5. At most 5 of 8 pass, and at most 3 of 4 for each
//            model, so both models must fail at least once. Meeting it qualifies the task as Easy.
//   Stage 2: 8 GPT-6.2 Sol, run only when stage 1 is met. At most 5 of 8 pass qualifies Medium.
//   Stage 3: 4 Claude Opus 5.5, run only when Sol is met. At most 2 of 4 pass qualifies Hard.
// Only runs that gave a usable score count. A run that broke for a setup or provider reason is
// not a model failure, so a stage with such runs is "incomplete" rather than met.

interface StageRule {
  stage: number;
  label: string;
  slots: string[];
  maxCombined: number;
  /** Most passes any one model may have, when the stage mixes models. */
  maxEach: number | null;
  rule: string;
  unlocks: string;
}

export const LADDER: StageRule[] = [
  { stage: 1, label: "Luna + Haiku", slots: ["luna", "haiku"], maxCombined: 5, maxEach: 3, rule: "At most 5 of 8 pass, and at most 3 of 4 for each model", unlocks: "Easy" },
  { stage: 2, label: "Sol", slots: ["sol"], maxCombined: 5, maxEach: null, rule: "At most 5 of 8 pass", unlocks: "Medium" },
  { stage: 3, label: "Opus", slots: ["opus"], maxCombined: 2, maxEach: null, rule: "At most 2 of 4 pass", unlocks: "Hard" },
];

/** Weakest first within a stage, the order Realm names them. */
export const DEFAULT_LINEUP: LineupSlot[] = [
  { slot: "luna", label: "Luna", provider: "openai", model: "gpt-6-luna", count: 4, effort: "medium", stage: 1 },
  { slot: "haiku", label: "Haiku", provider: "anthropic", model: "claude-haiku-5-5", count: 4, effort: "medium", stage: 1 },
  { slot: "sol", label: "Sol", provider: "openai", model: "gpt-6-sol", count: 8, effort: "medium", stage: 2 },
  { slot: "opus", label: "Opus", provider: "anthropic", model: "claude-opus-5-5", count: 4, effort: "medium", stage: 3 },
];

export const LINEUP_TEXT = "4 Luna and 4 Haiku, then 8 Sol, then 4 Opus";

const SCORED = new Set(["passed", "failed", "timeout"]);
const LIVE = new Set(["queued", "running", "verifying"]);

/** A run counts only when the tests scored it and the review did not throw it out. */
export const isValid = (r: Run) => SCORED.has(r.status) && r.reward !== null && r.review?.verdict !== "invalid";
/** The verifier gave reward 1. Whether that pass is genuine is the review's call. */
export const isPass = (r: Run) => isValid(r) && r.status === "passed";

export function stageResult(rule: StageRule, runs: Run[]): StageResult {
  const mine = runs.filter((r) => r.stage === rule.stage);
  const counts = rule.slots
    .map((slot) => {
      const group = mine.filter((r) => r.slot === slot);
      return {
        label: group[0]?.label ?? slot,
        passed: group.filter(isPass).length,
        valid: group.filter(isValid).length,
        planned: group.length,
        limit: rule.maxEach ?? rule.maxCombined,
      };
    })
    .filter((c) => c.planned > 0);
  const passed = counts.reduce((n, c) => n + c.passed, 0);
  const valid = counts.reduce((n, c) => n + c.valid, 0);
  const tooMany = passed > rule.maxCombined || (rule.maxEach !== null && counts.some((c) => c.passed > rule.maxEach!));
  const state: StageResult["state"] =
    !mine.length || mine.every((r) => r.status === "skipped")
      ? "locked"
      : tooMany
        ? "not_met" // more runs cannot bring a pass count back down
        : mine.some((r) => LIVE.has(r.status))
          ? "running"
          : valid < mine.length
            ? "incomplete"
            : "met";
  return { stage: rule.stage, label: rule.label, rule: rule.rule, state, passed, valid, planned: mine.length, counts, unlocks: rule.unlocks };
}

export const ladderOf = (runs: Run[]): StageResult[] => LADDER.map((rule) => stageResult(rule, runs));

/** The highest tier the finished stages confirm. */
export function tierOf(ladder: StageResult[]): Tier {
  const [one, two, three] = ladder;
  if (one.state === "not_met") return "none";
  if (one.state !== "met") return "unknown";
  if (two.state !== "met") return "easy";
  return three.state === "met" ? "hard" : "medium";
}

/** Why a stage missed its limit, in words: "Luna passed 4 of 4" or "6 of 8 passed". */
export function whyNotMet(stage: StageResult): string {
  const over = stage.counts.filter((c) => stage.counts.length > 1 && c.passed > c.limit);
  if (over.length) return over.map((c) => `${c.label} passed ${c.passed} of ${c.planned}`).join(" and ");
  return `${stage.passed} of ${stage.planned} passed`;
}
