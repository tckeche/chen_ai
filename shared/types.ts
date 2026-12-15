// The contract between the server and the web app. Both import from here.

export type Role = "admin" | "user";
export interface User {
  id: string;
  username: string;
  role: Role;
  disabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export type Provider = "anthropic" | "openai" | "mock";
export type RunnerKind = "docker" | "e2b" | "mock";
export type Effort = "low" | "medium" | "high";

/**
 * One model on the Realm rollout ladder. The ladder itself is fixed by Realm's rules:
 * stage 1 is 4 Luna + 4 Haiku, stage 2 is 8 Sol, stage 3 is 4 Opus. Only the model id
 * and effort can be changed in Settings.
 */
export interface LineupSlot {
  slot: string; // "luna" | "haiku" | "sol" | "opus"
  label: string; // display name, e.g. "Haiku"
  provider: Provider;
  model: string; // provider model id
  count: number; // attempts, fixed by the ladder
  effort: Effort;
  stage: number; // 1, 2 or 3
}

export interface KeyStatus {
  set: boolean;
  hint: string | null; // last 4 characters only
}

export interface Settings {
  keys: { anthropic: KeyStatus; openai: KeyStatus; e2b: KeyStatus };
  runner: RunnerKind;
  lineup: LineupSlot[];
  analyst: { provider: Provider; model: string };
  limits: {
    maxTurns: number; // model turns per attempt
    concurrency: number; // attempts running at once
    maxAgentMinutes: number; // hard cap, even if task.toml allows longer
  };
}

export interface SettingsUpdate {
  runner?: RunnerKind;
  /** Only slot, model and effort are read. The ladder's shape cannot be changed. */
  lineup?: Pick<LineupSlot, "slot" | "model" | "effort">[];
  analyst?: Settings["analyst"];
  limits?: Partial<Settings["limits"]>;
}

export interface TaskMeta {
  name: string;
  category: string | null;
  difficulty: string | null;
  agentTimeoutSec: number;
  verifierTimeoutSec: number;
  buildTimeoutSec: number;
  cpus: number | null;
  memoryMb: number | null;
  allowInternet: boolean;
  workdir: string;
  hasSolution: boolean;
  separateVerifier: boolean;
}

export interface TaskFile {
  path: string;
  size: number;
}

export interface TaskSummary {
  id: string;
  name: string;
  uploadedBy: string;
  createdAt: string;
  sizeBytes: number;
  latest: EvaluationSummary | null;
}

export interface TaskDetail extends TaskSummary {
  meta: TaskMeta;
  instruction: string;
  instructionWords: number;
  files: TaskFile[];
  /** Static problems found in the package before anything is run. */
  warnings: Finding[];
  evaluations: EvaluationSummary[];
}

export type EvalStatus = "queued" | "running" | "done" | "failed" | "cancelled";
export type Phase = "queued" | "build" | "checks" | "agents" | "analysis" | "done";

export interface EvaluationSummary {
  id: string;
  taskId: string;
  status: EvalStatus;
  phase: Phase;
  createdAt: string;
  finishedAt: string | null;
  passed: number; // attempts with reward 1
  finished: number; // attempts finished
  total: number; // attempts that ran or will run (stages that stayed locked are left out)
  verdict: Verdict | null;
  tier: Tier | null;
}

export type Verdict = "ready" | "needs_work" | "broken";
export type Severity = "blocker" | "major" | "minor" | "note";

/**
 * The Realm tier the runs qualify for. "none" means stage 1 let too many passes through.
 * "unknown" means the ladder is not settled (still running, or runs gave no score).
 */
export type Tier = "hard" | "medium" | "easy" | "none" | "unknown";

export interface Finding {
  severity: Severity;
  title: string;
  detail: string;
  /** What to change in the task package. */
  fix: string | null;
  /** Set on findings the analyst model wrote. The rest are facts worked out by rules. */
  from?: "analyst";
}

export type CheckStatus = "pending" | "running" | "passed" | "failed" | "skipped";
export interface Check {
  key: "build" | "oracle" | "noop";
  label: string;
  status: CheckStatus;
  /** One sentence on what happened. */
  detail: string | null;
  reward: number | null;
  durationMs: number | null;
  log: string | null; // tail of the output
}

export type RunStatus =
  | "queued"
  | "running" // agent is working
  | "verifying" // the task's tests are running
  | "passed"
  | "failed" // finished, reward below 1
  | "error" // could not finish (API error, sandbox died)
  | "timeout" // stopped at the time or turn limit, then scored
  | "cancelled" // the user stopped the battery
  | "skipped"; // never started: an earlier check failed or its ladder stage stayed locked

export interface TestResult {
  name: string;
  status: "passed" | "failed" | "skipped";
  message: string | null;
}

/** The agent's own account of the attempt, written after it stops. */
export interface Debrief {
  summary: string;
  easy: string[];
  hard: string[];
  /** Places where the instruction could be read more than one way, or left something out. */
  unclear: string[];
  /** 0 to 1, how sure the agent was that its answer would pass. */
  confidence: number | null;
}

export interface TokenUsage {
  model: string;
  input: number; // includes cached
  cached: number;
  output: number;
}

/** Realm's four verdicts, plus "invalid" for a run that gave no usable score. */
export type RunVerdict = "true_pass" | "false_pass" | "true_fail" | "false_fail" | "invalid";

/** The trace review of one run: does the score reflect what the agent actually did? */
export interface RunReview {
  verdict: RunVerdict;
  /** Two or three short sentences. */
  why: string;
  /** The action or output that decides it, or null. */
  evidence: string | null;
  /** Things worth a look even if the verdict stands, e.g. "Passed with almost no work." */
  flags: string[];
  /** "rules" (no model read the trace), a model id, or "you" once the user has set it. */
  by: string;
  /** What the app suggested before the user changed it. */
  suggested: RunVerdict | null;
}

export interface Run {
  id: string;
  evaluationId: string;
  /** Ladder stage: 1 (Luna + Haiku), 2 (Sol), 3 (Opus). */
  stage: number;
  slot: string;
  label: string; // "Haiku"
  attempt: number; // 1-based within the slot
  provider: Provider;
  model: string;
  status: RunStatus;
  reward: number | null;
  startedAt: string | null;
  finishedAt: string | null;
  turns: number;
  commands: number;
  /** Tokens the agent used, over every try. inputTokens includes cachedTokens. */
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  /** Tokens the trace review of this run used, or null when no model read it. */
  reviewUsage: TokenUsage | null;
  tests: TestResult[];
  debrief: Debrief | null;
  error: string | null;
  review: RunReview | null;
  /** How many times this attempt was started. 2 means the first try broke and was replaced. */
  tries: number;
  /** What the agent is doing right now, for the live view. */
  lastActivity: string | null;
}

export interface TestMatrixRow {
  name: string;
  /** runId to status */
  results: Record<string, TestResult["status"]>;
  passRate: number;
}

export interface StageCount {
  label: string; // "Luna"
  passed: number;
  /** Runs that gave a usable score. Only these count. */
  valid: number;
  planned: number;
  limit: number; // most passes allowed
}

export interface StageResult {
  stage: number;
  label: string; // "Luna + Haiku"
  /** The rule in plain words, e.g. "At most 5 of 8 pass, and at most 3 of 4 for each model". */
  rule: string;
  /** met: within the limit. not_met: too many passes. incomplete: runs gave no score. locked: never ran. */
  state: "met" | "not_met" | "incomplete" | "running" | "locked";
  passed: number;
  valid: number;
  planned: number;
  counts: StageCount[];
  /** What this stage unlocks when met: "Easy", "Medium", "Hard". */
  unlocks: string;
}

export interface Report {
  verdict: Verdict;
  headline: string;
  tier: Tier;
  ladder: StageResult[];
  /** Runs judged a True Pass. Realm needs at least one. */
  genuinePasses: number;
  /** What happened overall, in very simple words. Shown after the findings. */
  plain: string;
  /** Tokens the analyst model used to write its part of the report. */
  usage: TokenUsage | null;
  /** The counts in one line. */
  summary: string;
  /** The analyst model's reading of the failure pattern across runs, or null when no model wrote one. */
  analysis: string | null;
  findings: Finding[];
  easy: string[];
  hard: string[];
  testMatrix: TestMatrixRow[];
  writtenBy: string; // model id, or "rules" when no analyst model was available
}

export interface Evaluation extends EvaluationSummary {
  taskName: string;
  runner: RunnerKind;
  checks: Check[];
  runs: Run[];
  report: Report | null;
  error: string | null;
}

export type TranscriptKind = "system" | "assistant" | "command" | "output" | "verifier" | "debrief" | "error";
export interface TranscriptEvent {
  seq: number;
  at: string;
  kind: TranscriptKind;
  text: string;
  /** exit code for "output" */
  exitCode?: number | null;
}

/** Whether a battery can run right now, for the first screen. */
export interface SetupStatus {
  ready: boolean;
  /** Plain sentences saying what is missing. Empty when ready. */
  problems: string[];
  /** True when the demo runner is on: attempts are simulated, nothing is really run. */
  demo: boolean;
  attempts: number; // the most a full ladder can use
  lineup: string; // "4 Luna and 4 Haiku, then 8 Sol, then 4 Opus"
}

/** US dollars per million tokens. */
export interface ModelPrice {
  model: string;
  input: number;
  cached: number;
  output: number;
}

/** What one run cost. Every figure is an estimate from token counts and list prices. */
export interface RunSpend {
  id: string;
  label: string;
  attempt: number;
  stage: number;
  model: string;
  status: RunStatus;
  inputTokens: number;
  outputTokens: number;
  /** The agent's own tokens. Null when the model has no known price. */
  modelUsd: number | null;
  /** The trace review of this run. */
  reviewUsd: number | null;
  /** Cloud sandbox time. 0 when the runs were not on E2B. */
  sandboxUsd: number;
  totalUsd: number;
}

export interface EvaluationSpend {
  id: string;
  taskId: string;
  taskName: string;
  uploadedBy: string;
  createdAt: string;
  status: EvalStatus;
  runner: RunnerKind;
  /** Sanity checks and report writing, which belong to no single run. */
  otherUsd: number;
  totalUsd: number;
  runs: RunSpend[];
}

export interface Spend {
  totalUsd: number;
  last30DaysUsd: number;
  todayUsd: number;
  evaluations: EvaluationSpend[];
  prices: ModelPrice[];
  /** Model ids that were used but have no known price, so their tokens are not in the totals. */
  unpriced: string[];
}

export interface ApiError {
  error: string;
}
