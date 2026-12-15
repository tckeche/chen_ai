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

/** One row of the battery: a model and how many independent attempts it gets. */
export interface LineupSlot {
  slot: string; // stable key, e.g. "haiku"
  label: string; // display name, e.g. "Haiku"
  provider: Provider;
  model: string; // provider model id
  count: number; // attempts, 0 to 5
  effort: Effort;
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
  lineup?: LineupSlot[];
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
  total: number; // attempts planned
  verdict: Verdict | null;
}

export type Verdict = "ready" | "needs_work" | "broken";
export type Severity = "blocker" | "major" | "minor" | "note";

export interface Finding {
  severity: Severity;
  title: string;
  detail: string;
  /** What to change in the task package. */
  fix: string | null;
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
  | "timeout"
  | "cancelled";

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

export interface Run {
  id: string;
  evaluationId: string;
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
  inputTokens: number;
  outputTokens: number;
  tests: TestResult[];
  debrief: Debrief | null;
  error: string | null;
  /** What the agent is doing right now, for the live view. */
  lastActivity: string | null;
}

export interface TestMatrixRow {
  name: string;
  /** runId to status */
  results: Record<string, TestResult["status"]>;
  passRate: number;
}

export interface Report {
  verdict: Verdict;
  headline: string;
  /** Tier the results point to. */
  difficulty: "trivial" | "easy" | "medium" | "hard" | "unsolved";
  summary: string;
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
  attempts: number;
  lineup: string; // "2 Haiku, 2 Luna, 2 Sol, 1 Opus, 1 Astra"
}

export interface ApiError {
  error: string;
}
