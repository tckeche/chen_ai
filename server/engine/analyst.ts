import type { Check, Finding, Report, Run, Settings, TestMatrixRow, Verdict } from "../../shared/types.js";
import { createSession } from "../agents/index.js";
import { parseJsonObject } from "../agents/loop.js";
import type { TaskPackage } from "../task/package.js";

const ATTEMPTED = new Set(["passed", "failed", "timeout"]);
const SEVERITY_ORDER = { blocker: 0, major: 1, minor: 2, note: 3 } as const;
const name = (r: Run) => `${r.label} ${r.attempt}`;
const uniq = (items: string[], max: number) => [...new Set(items.map((s) => s.trim()).filter(Boolean))].slice(0, max);

function matrix(runs: Run[]): TestMatrixRow[] {
  const rows = new Map<string, TestMatrixRow>();
  for (const run of runs)
    for (const test of run.tests) {
      const row = rows.get(test.name) ?? { name: test.name, results: {}, passRate: 0 };
      row.results[run.id] = test.status;
      rows.set(test.name, row);
    }
  for (const row of rows.values()) {
    const statuses = Object.values(row.results).filter((s) => s !== "skipped");
    row.passRate = statuses.length ? statuses.filter((s) => s === "passed").length / statuses.length : 0;
  }
  return [...rows.values()];
}

const join = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** "Sol and Opus passed. Haiku, Luna and Astra did not." Says more than a count the page already shows. */
function whoPassed(runs: Run[], attempted: Run[]): string {
  const labels = [...new Set(attempted.map((r) => r.label))];
  const won = labels.filter((l) => attempted.some((r) => r.label === l && r.status === "passed"));
  const lost = labels.filter((l) => !won.includes(l));
  if (!won.length) return "No model passed.";
  if (!lost.length) return "Every model passed.";
  return `${join(won)} passed. ${join(lost)} did not.`;
}

/** The report that needs no model: straight from the numbers. Always produced, and the fallback. */
export function rulesReport(pkg: TaskPackage, checks: Check[], runs: Run[]): Report {
  const findings: Finding[] = [];
  const attempted = runs.filter((r) => ATTEMPTED.has(r.status));
  const passed = attempted.filter((r) => r.status === "passed");
  const unfinished = runs.filter((r) => r.status === "error");
  const testMatrix = matrix(attempted);

  for (const check of checks.filter((c) => c.status === "failed")) {
    const fix = {
      build: "Fix environment/Dockerfile until it builds from a clean machine.",
      oracle: "Either solution/solve.sh is wrong or the tests reject a correct answer. Run the solution by hand and read the failing test.",
      noop: "The tests give credit for doing nothing. Make every test depend on something the agent must produce.",
    }[check.key];
    findings.push({ severity: "blocker", title: `${check.label} failed`, detail: check.detail ?? "", fix });
  }
  findings.push(...pkg.warnings.filter((w) => w.severity === "blocker" || w.severity === "major"));

  if (attempted.length) {
    if (passed.length === attempted.length)
      findings.push({
        severity: "major",
        title: "Every attempt passed, including the weakest models",
        detail: `${passed.length} of ${attempted.length} attempts scored 1. A Hard task should stop the small models.`,
        fix: "Make the engineering harder, not the list of requirements longer.",
      });
    if (!passed.length)
      findings.push({
        severity: "major",
        title: "No attempt passed",
        detail: "Not one model scored 1. That is either real difficulty or a requirement the tests grade but the instruction never states.",
        fix: "Compare each always-failing test with the instruction, line by line.",
      });
    for (const row of testMatrix.filter((t) => t.passRate === 0 && passed.length === 0 && testMatrix.some((o) => o.passRate > 0)))
      findings.push({
        severity: "major",
        title: `Every attempt failed ${row.name}`,
        detail: "Other tests were passed by some attempts, so the agents understood the task but all missed this one check.",
        fix: "Check that the instruction states this requirement with its exact value and tolerance.",
      });
    const bySlot = new Map<string, Run[]>();
    for (const run of attempted) bySlot.set(run.slot, [...(bySlot.get(run.slot) ?? []), run]);
    for (const group of bySlot.values())
      if (new Set(group.map((r) => r.status === "passed")).size > 1)
        findings.push({
          severity: "note",
          title: `${group[0].label} passed one attempt and failed another`,
          detail: "The task sits at the edge of what this model can do, or one requirement is easy to miss.",
          fix: null,
        });
  }

  // Models are listed weakest first. A weaker model passing where a stronger one failed is worth a look.
  const order = [...new Set(runs.map((r) => r.slot))];
  const rateOf = (slot: string) => {
    const group = attempted.filter((r) => r.slot === slot);
    return group.length ? group.filter((r) => r.status === "passed").length / group.length : null;
  };
  for (let weak = 0; weak < order.length; weak++)
    for (let strong = order.length - 1; strong > weak; strong--) {
      const a = rateOf(order[weak]);
      const b = rateOf(order[strong]);
      if (a === null || b === null || !(a === 1 && b === 0)) continue;
      const label = (slot: string) => runs.find((r) => r.slot === slot)!.label;
      findings.push({
        severity: "minor",
        title: `${label(order[weak])} passed but ${label(order[strong])} failed`,
        detail: "A weaker model beat a stronger one. That usually means the result turns on an assumption rather than on skill.",
        fix: "Open both attempts and compare what each assumed. Then state that point in the instruction.",
      });
      weak = order.length; // one such finding is enough
      break;
    }

  const capped = runs.filter((r) => r.status === "timeout");
  if (capped.length)
    findings.push({
      severity: "note",
      title: `${capped.length} ${capped.length === 1 ? "attempt" : "attempts"} ran out of time or turns`,
      detail: uniq(capped.map((r) => `${name(r)}: ${r.error ?? "stopped at the limit"}`), 8).join(" "),
      fix: "If the limit here is lower than the task's own, raise it in Settings, Advanced before reading this as a real failure.",
    });

  const unclear = new Map<string, string[]>();
  for (const run of runs) for (const item of run.debrief?.unclear ?? []) unclear.set(item, [...(unclear.get(item) ?? []), name(run)]);
  for (const [item, who] of [...unclear].slice(0, 6))
    findings.push({ severity: "minor", title: `Unclear to ${who.join(", ")}`, detail: item, fix: "Say it outright in the instruction if the tests depend on it." });

  if (unfinished.length)
    findings.push({
      severity: "note",
      title: `${unfinished.length} ${unfinished.length === 1 ? "attempt" : "attempts"} did not finish`,
      detail: uniq(unfinished.map((r) => `${name(r)}: ${r.error ?? "unknown error"}`), 8).join(" "),
      fix: "This is about the run, not the task. Check the API keys and model names in Settings, then run again.",
    });

  const rate = attempted.length ? passed.length / attempted.length : 0;
  const difficulty: Report["difficulty"] = !attempted.length || rate === 0 ? "unsolved" : rate === 1 ? "trivial" : rate >= 0.75 ? "easy" : rate >= 0.4 ? "medium" : "hard";
  // Does it land where task.toml says it should?
  const tiers = ["easy", "medium", "hard"];
  const target = tiers.indexOf(pkg.meta?.difficulty ?? "");
  const landed = { trivial: 0, easy: 0, medium: 1, hard: 2, unsolved: 3 }[difficulty];
  if (attempted.length >= 4 && target >= 0 && Math.abs(landed - target) >= 1)
    findings.push({
      severity: Math.abs(landed - target) >= 2 ? "major" : "note",
      title: `Marked ${tiers[target]} in task.toml, but it reads as ${difficulty}`,
      detail: `${passed.length} of ${attempted.length} attempts passed.`,
      fix: landed > target ? "Check nothing is hidden from the agents, or raise the tier in task.toml." : "Make the engineering harder, or lower the tier in task.toml.",
    });

  const broken = checks.some((c) => c.status === "failed") || findings.some((f) => f.severity === "blocker");
  const verdict: Verdict = broken ? "broken" : findings.some((f) => f.severity === "major") || !attempted.length ? "needs_work" : "ready";
  const headline = broken
    ? "The task is not sound yet. Fix the blockers before spending more runs."
    : attempted.length
      ? whoPassed(runs, attempted)
      : "No attempt finished, so there is nothing to judge yet.";

  return {
    verdict,
    headline,
    difficulty,
    summary: attempted.length
      ? `${headline} By model, weakest first: ${order.map((slot) => {
          const group = attempted.filter((r) => r.slot === slot);
          return group.length ? `${group[0].label} ${group.filter((r) => r.status === "passed").length} of ${group.length}` : null;
        }).filter(Boolean).join(", ")}.`
      : headline,
    findings: findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]),
    easy: uniq(runs.flatMap((r) => r.debrief?.easy ?? []), 6),
    hard: uniq(runs.flatMap((r) => r.debrief?.hard ?? []), 6),
    testMatrix,
    writtenBy: "rules",
  };
}

const ANALYST_SYSTEM = `You review a benchmark task before its author submits it. The task was just attempted by several AI agents of different strength in its own container, and scored by its own tests. Your job is to find faults in the TASK, not in the agents.

What a good task looks like here:
- It is Hard because of the engineering, not because of a long list of separate requirements.
- It has exactly one correct result. Every changed value is stated exactly; where two readings are possible the instruction says which.
- Everything the tests grade is stated in the instruction, with its tolerance as a number. Nothing is graded that the instruction does not say.
- Small models should fail and the strongest should pass only some of the time.

Look hardest for: a test that checks something the instruction never states or states differently; a tolerance or file name that differs between instruction and tests; a test every agent fails for the same avoidable reason; agents of different strength all making the same assumption; a pass that the tests should not have allowed; and signs the environment got in the way (missing tools, network, timeouts) rather than the problem.

Reply with only a JSON object, no code fence:
{
  "verdict": "ready" | "needs_work" | "broken",
  "headline": "one plain sentence a busy author reads first",
  "difficulty": "trivial" | "easy" | "medium" | "hard" | "unsolved",
  "summary": "three to five plain sentences: how the attempts went and why",
  "findings": [{"severity": "blocker" | "major" | "minor" | "note", "title": "short", "detail": "the evidence, naming attempts and tests", "fix": "what to change in the task, or null"}],
  "easy": ["what agents found easy"],
  "hard": ["what agents found hard"]
}
Use "broken" only when the task cannot be trusted as it stands. Write plainly, with short sentences and no dashes. Do not use the bash tool.`;

/**
 * Failed checks and static faults in the zip are facts, not opinions. They stay in the report
 * even if the analyst model leaves them out.
 */
function withFacts(fromModel: Finding[], fromRules: Finding[]): Finding[] {
  const facts = fromRules.filter((f) => f.severity === "blocker" || /tests look for names|solve\.sh is missing|reward file/.test(f.title));
  const have = new Set(fromModel.map((f) => f.title.toLowerCase()));
  return [...facts.filter((f) => !have.has(f.title.toLowerCase())), ...fromModel];
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n[cut]` : s);

/** Asks the analyst model to read everything. Falls back to the rules report on any failure. */
export async function writeReport(pkg: TaskPackage, checks: Check[], runs: Run[], analyst: Settings["analyst"], demo: boolean): Promise<Report> {
  const base = rulesReport(pkg, checks, runs);
  if (demo || analyst.provider === "mock" || !runs.some((r) => ATTEMPTED.has(r.status))) return base;

  const tests = pkg.files
    .filter((f) => f.path.startsWith("tests/") && /\.(py|sh|json|toml|txt|md)$/.test(f.path) && f.data.length < 200_000)
    .map((f) => `--- ${f.path} ---\n${f.data.toString("utf8")}`)
    .join("\n\n");
  const brief = {
    task: pkg.meta,
    instruction: pkg.instruction,
    checks: checks.map((c) => ({ check: c.label, status: c.status, detail: c.detail })),
    attempts: runs.map((r) => ({
      attempt: name(r),
      model: r.model,
      status: r.status,
      reward: r.reward,
      turns: r.turns,
      commands: r.commands,
      failedTests: r.tests.filter((t) => t.status === "failed").map((t) => ({ name: t.name, message: t.message })),
      passedTests: r.tests.filter((t) => t.status === "passed").map((t) => t.name),
      debrief: r.debrief,
      error: r.error,
    })),
    automaticFindings: base.findings,
  };

  try {
    const session = await createSession({ provider: analyst.provider, model: analyst.model, effort: "high", system: ANALYST_SYSTEM });
    const reply = await session.send({
      text: `Attempts are listed weakest model first.\n\n${JSON.stringify(brief, null, 1)}\n\nThe task's test files:\n\n${cut(tests, 60_000)}`,
    });
    const obj = parseJsonObject(reply.text);
    if (!obj) return base;
    const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T) => (allowed.includes(v as T) ? (v as T) : fallback);
    const findings = (Array.isArray(obj.findings) ? obj.findings : [])
      .map((f: any) => ({
        severity: oneOf(f?.severity, ["blocker", "major", "minor", "note"] as const, "minor"),
        title: String(f?.title ?? "").trim(),
        detail: String(f?.detail ?? "").trim(),
        fix: f?.fix ? String(f.fix).trim() : null,
      }))
      .filter((f: Finding) => f.title)
      .slice(0, 20);
    // A failed check is a fact, so the model cannot talk the verdict up past it.
    const verdict = base.verdict === "broken" ? "broken" : oneOf(obj.verdict, ["ready", "needs_work", "broken"] as const, base.verdict);
    const strings = (v: unknown, fallback: string[]) => (Array.isArray(v) && v.length ? uniq(v.map(String), 8) : fallback);
    return {
      verdict,
      headline: String(obj.headline ?? base.headline),
      difficulty: oneOf(obj.difficulty, ["trivial", "easy", "medium", "hard", "unsolved"] as const, base.difficulty),
      summary: String(obj.summary ?? base.summary),
      findings: withFacts(findings.length ? findings : base.findings, base.findings).sort((a: Finding, b: Finding) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]),
      easy: strings(obj.easy, base.easy),
      hard: strings(obj.hard, base.hard),
      testMatrix: base.testMatrix,
      writtenBy: analyst.model,
    };
  } catch {
    return base;
  }
}
