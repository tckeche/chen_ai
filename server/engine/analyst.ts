import type { Check, Finding, Report, Run, Settings, TestMatrixRow, Verdict } from "../../shared/types.js";
import { createSession } from "../agents/index.js";
import { parseJsonObject } from "../agents/loop.js";
import type { TaskPackage } from "../task/package.js";
import { isPass, isValid, ladderOf, tierOf, whyNotMet } from "./ladder.js";

const SEVERITY_ORDER = { blocker: 0, major: 1, minor: 2, note: 3 } as const;
const name = (r: Run) => `${r.label} ${r.attempt}`;
const names = (runs: Run[]) => join(runs.map(name));
const uniq = (items: string[], max: number) => [...new Set(items.map((s) => s.trim()).filter(Boolean))].slice(0, max);
const join = (parts: string[]) => (parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const TIER_NAME = { hard: "Hard", medium: "Medium", easy: "Easy", none: "no tier", unknown: "not settled" } as const;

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

/**
 * Realm's failure pattern review: do not stop at single runs, look across all of them.
 * Each pattern here can point at the task rather than at the models, so each is worded as
 * something to look into, not as a fault already proven.
 */
function patterns(runs: Run[], testMatrix: TestMatrixRow[]): Finding[] {
  const out: Finding[] = [];
  const valid = runs.filter(isValid);
  const fails = valid.filter((r) => !isPass(r));
  const passes = valid.filter(isPass);
  const failedTests = (r: Run) => r.tests.filter((t) => t.status === "failed").map((t) => t.name);

  if (fails.length >= 3) {
    // The same test is responsible for most failures.
    const counts = new Map<string, Run[]>();
    for (const run of fails) for (const test of failedTests(run)) counts.set(test, [...(counts.get(test) ?? []), run]);
    const [top] = [...counts].sort((a, b) => b[1].length - a[1].length);
    const others = testMatrix.filter((t) => t.name !== top?.[0]);
    // Only when it stands out: if most of the checks fail together, no single one is to blame.
    const alsoHigh = [...counts.values()].filter((group) => group.length / fails.length >= 0.75).length;
    if (top && others.length && top[1].length / fails.length >= 0.75 && alsoHigh <= Math.max(1, testMatrix.length / 3)) {
      const only = top[1].filter((r) => failedTests(r).length === 1).length;
      const models = new Set(top[1].map((r) => r.label)).size;
      out.push({
        severity: "minor",
        title: `One test causes most failures: ${top[0]}`,
        detail: `${top[1].length} of ${fails.length} failed runs failed it, across ${plural(models, "model")}${only ? `, and for ${only} it was the only failed check` : ""}. That is either the real hard part of the task or a detail the instruction does not pin down.`,
        fix: "Read that test beside the instruction. The value, format and tolerance it checks must all be stated.",
      });
    }
    // Several models fail in exactly the same way.
    const shapes = new Map<string, Run[]>();
    for (const run of fails) {
      const key = failedTests(run).sort().join(" | ");
      if (key) shapes.set(key, [...(shapes.get(key) ?? []), run]);
    }
    const same = [...shapes.values()].find((group) => group.length >= 3 && new Set(group.map((r) => r.label)).size >= 2 && group.length / fails.length >= 0.6);
    if (same && testMatrix.length > 1)
      out.push({
        severity: "minor",
        title: "Different models fail in exactly the same way",
        detail: `${names(same.slice(0, 6))} failed the same checks (${failedTests(same[0]).slice(0, 4).join(", ")}). Realm treats repeated identical failures as a red flag.`,
        fix: "Open two of these runs side by side. If they made the same reasonable assumption, state that point in the instruction.",
      });
  }
  // Failures before meaningful exploration.
  const early = fails.filter((r) => r.commands <= 2);
  if (early.length >= 2 && early.length / fails.length >= 0.5)
    out.push({
      severity: "minor",
      title: `${plural(early.length, "run")} failed before any real exploration`,
      detail: `${names(early.slice(0, 6))} ran two commands or fewer. That can mean the start of the task is confusing, or something the agent needs is missing.`,
      fix: "Read how those runs begin. Check the files and tools the instruction mentions are really there.",
    });
  // Very short passing runs: trivial, or a shortcut.
  const quick = passes.filter((r) => r.commands <= 2);
  if (quick.length && quick.length === passes.length)
    out.push({
      severity: "minor",
      title: "Every pass took almost no work",
      detail: `${names(quick.slice(0, 6))} passed with two commands or fewer. The task may be trivial, or the tests may accept a shortcut.`,
      fix: "Check the tests would reject a plausible wrong answer and an empty one.",
    });
  // Multiple runs misunderstand the same part of the instruction.
  const unclear = new Map<string, Run[]>();
  for (const run of runs) for (const item of run.debrief?.unclear ?? []) unclear.set(item.trim(), [...(unclear.get(item.trim()) ?? []), run]);
  for (const [item, who] of [...unclear].sort((a, b) => b[1].length - a[1].length).slice(0, 5))
    out.push({
      severity: who.length >= 3 ? "minor" : "note",
      title: `Unclear to ${who.length > 3 ? plural(who.length, "run") : names(who)}`,
      detail: item,
      fix: "Say it outright in the instruction if the tests depend on it.",
    });
  return out;
}

/** The report that needs no model: straight from the checks, the ladder and the run verdicts. */
export function rulesReport(pkg: TaskPackage, checks: Check[], runs: Run[]): Report {
  const findings: Finding[] = [];
  const valid = runs.filter(isValid);
  const testMatrix = matrix(valid);
  const ladder = ladderOf(runs);
  const tier = tierOf(ladder);
  const verdictOf = (v: string) => runs.filter((r) => r.review?.verdict === v);
  const truePasses = verdictOf("true_pass");
  const falsePasses = verdictOf("false_pass");
  const falseFails = verdictOf("false_fail");
  const invalid = runs.filter((r) => !["skipped", "cancelled", "queued", "running", "verifying"].includes(r.status) && !isValid(r));

  for (const check of checks.filter((c) => c.status === "failed")) {
    const fix = {
      build: "Fix environment/Dockerfile until it builds from a clean machine.",
      oracle: "Either solution/solve.sh is wrong, or the tests reject a correct answer, or they give a different result each time. Run the solution by hand and read the failing test.",
      noop: "The tests give credit for doing nothing. Make every test depend on something the agent must produce.",
    }[check.key];
    findings.push({ severity: "blocker", title: `${check.label} failed`, detail: check.detail ?? "", fix });
  }
  findings.push(...pkg.warnings.filter((w) => w.severity === "blocker" || w.severity === "major"));

  if (falsePasses.length)
    findings.push({
      severity: "major",
      title: `${plural(falsePasses.length, "pass", "passes")} should not have passed`,
      detail: `${names(falsePasses)}. ${falsePasses[0].review!.why}`,
      fix: "Strengthen the tests so the same shortcut fails, without tying them to one solution. Then run the ladder again on the fixed zip.",
    });
  if (falseFails.length)
    findings.push({
      severity: "major",
      title: `${plural(falseFails.length, "failure")} ${falseFails.length === 1 ? "looks" : "look"} unfair`,
      detail: `${names(falseFails)}. ${falseFails[0].review!.why}`,
      fix: "Fix the tests, the instruction or the environment, then run the ladder again on the fixed zip. Realm does not let an unfair failure stand, even when it helps the tier.",
    });
  for (const stage of ladder.filter((s) => s.state === "not_met"))
    findings.push({
      severity: stage.stage === 1 ? "major" : "note",
      title: stage.stage === 1 ? `Stage 1 is over its limit: ${whyNotMet(stage)}` : `${stage.label} is over its limit, so ${stage.unlocks} is out: ${whyNotMet(stage)}`,
      detail: `The rule: ${stage.rule.toLowerCase()}.${stage.stage === 1 ? " A task that misses stage 1 qualifies for no tier." : ""}`,
      fix: stage.stage === 1 ? "Make the engineering harder. Do not add ambiguity or small traps to get there." : null,
    });
  if (invalid.length)
    findings.push({
      severity: ladder.some((s) => s.state === "incomplete") ? "major" : "note",
      title: `${plural(invalid.length, "run")} gave no usable score`,
      detail: `${uniq(invalid.map((r) => `${name(r)}: ${r.review?.why ?? r.error ?? "no score"}`), 6).join(" ")} These are not model failures and do not count.`,
      fix: "This is about the run, not the task. Check the keys and model names in Settings, then run the ladder again.",
    });
  if (valid.length && !valid.some(isPass) && ladder.every((s) => s.state !== "running"))
    findings.push({
      severity: "major",
      title: "No model passed",
      detail: "Realm does not accept a task with no genuine pass, even when the reference solution passes. A task nobody can pass is more likely unfair than hard.",
      fix: "Compare each always-failing test with the instruction, line by line, and repair the task. Do not rerun the same zip hoping for a pass.",
    });
  findings.push(...patterns(runs, testMatrix));
  const unread = valid.filter((r) => r.review?.by === "rules");
  if (unread.length)
    findings.push({
      severity: "note",
      title: unread.length === valid.length ? "No model read the traces" : `${plural(unread.length, "trace")} ${unread.length === 1 ? "was" : "were"} not read by a model`,
      detail: "Those verdicts come from the score alone. Realm wants every run, passes included, checked against its trace.",
      fix: "Open each of those runs and confirm or change its verdict.",
    });

  const capped = valid.filter((r) => r.status === "timeout");
  if (capped.length)
    findings.push({
      severity: "note",
      title: `${plural(capped.length, "run")} ran out of time or turns`,
      detail: `${names(capped.slice(0, 8))}. A timeout needs a look at the trace: stuck on the problem is a real failure, stuck on the environment is not.`,
      fix: null,
    });
  const tiers = ["easy", "medium", "hard"];
  const target = tiers.indexOf(pkg.meta?.difficulty ?? "");
  if (target >= 0 && tiers.includes(tier) && tiers.indexOf(tier) !== target && ladder.every((s) => s.state !== "running"))
    findings.push({
      severity: "note",
      title: `task.toml says ${tiers[target]}, the runs say ${tier}`,
      detail: "Realm sets the tier from the runs, the highest one the task qualifies for.",
      fix: null,
    });

  const scored = valid.length > 0;
  const summary = scored
    ? ladder
        .filter((s) => s.state !== "locked")
        .map((s) => `${s.counts.map((c) => `${c.label} ${c.passed} of ${c.valid}`).join(", ")}`)
        .join(". ") + `. ${plural(truePasses.length, "genuine pass", "genuine passes")}.`
    : "No run gave a score.";
  return finish({
    verdict: "needs_work",
    headline: "",
    tier,
    ladder,
    genuinePasses: truePasses.length,
    plain: "",
    usage: null,
    summary,
    analysis: null,
    findings,
    easy: uniq(runs.flatMap((r) => r.debrief?.easy ?? []), 6),
    hard: uniq(runs.flatMap((r) => r.debrief?.hard ?? []), 6),
    testMatrix,
    writtenBy: "rules",
  }, checks, runs);
}

/**
 * The verdict and the headline always come from facts: the checks, the ladder, the run verdicts
 * and the findings. Called again whenever a run's verdict is changed by hand.
 */
function finish(report: Report, checks: Check[], runs: Run[]): Report {
  const findings = [...report.findings].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const { ladder, tier } = report;
  const valid = runs.filter(isValid);
  const unfair = runs.filter((r) => r.review?.verdict === "false_pass" || r.review?.verdict === "false_fail");
  const broken = checks.some((c) => c.status === "failed") || findings.some((f) => f.severity === "blocker");
  const settled = ladder[0].state === "met" && ladder.every((s) => s.state === "met" || s.state === "not_met" || s.state === "locked");
  const verdict: Verdict = broken ? "broken" : settled && report.genuinePasses > 0 && !unfair.length && !findings.some((f) => f.severity === "major") ? "ready" : "needs_work";
  const notMet = ladder.find((s) => s.state === "not_met");
  const headline = broken
    ? "The task is not sound yet. Fix the blockers before spending more runs."
    : !valid.length
      ? "No run gave a score, so there is nothing to judge yet."
      : unfair.length
        ? `${plural(unfair.length, "run")} ${unfair.length === 1 ? "looks" : "look"} wrongly scored. Fix the task, then run the ladder again.`
        : ladder[0].state === "not_met"
          ? `Too easy for Realm. ${whyNotMet(ladder[0])} in stage 1.`
          : ladder.some((s) => s.state === "incomplete")
            ? "Some runs gave no score, so the ladder is not settled. Run it again."
            : !valid.some(isPass)
              ? "No model passed. Realm needs at least one genuine pass."
              : tier === "unknown"
                ? "The ladder did not finish."
                : `Qualifies as ${TIER_NAME[tier]}.${notMet ? ` ${notMet.label} was over its limit (${whyNotMet(notMet)}), so ${notMet.unlocks} is out.` : ""}${verdict === "ready" ? "" : " There are still points to fix first."}`;
  return { ...report, verdict, headline, findings, plain: plainSummary(report, verdict, checks, runs, findings) };
}

/** The whole story in words anyone can follow. No jargon, no test names. */
function plainSummary(report: Report, verdict: Verdict, checks: Check[], runs: Run[], findings: Finding[]): string {
  const out: string[] = [];
  const failedCheck = checks.find((c) => c.status === "failed");
  const ran = runs.filter((r) => !["skipped", "cancelled", "queued"].includes(r.status));
  const count = (v: string) => runs.filter((r) => r.review?.verdict === v).length;
  if (failedCheck) {
    out.push(
      { build: "The task's environment could not be built, so nothing could be run.", oracle: "The task's own answer did not pass the task's own tests. That means the tests or the answer are wrong.", noop: "The tests gave a pass to an agent that did nothing at all. That means the tests are too weak." }[failedCheck.key],
      "No models were run, because their results would mean nothing until this is fixed.",
    );
  } else if (!ran.length) {
    out.push("The task's own answer passed and doing nothing failed, which is right. No model runs finished, so there is nothing more to say yet.");
  } else {
    out.push(`The task itself is sound: its own answer passed and doing nothing failed. Then ${ran.length} model runs tried it.`);
    const words = ["The two small models, Luna and Haiku,", "The middle model, Sol,", "The strongest model, Opus,"];
    for (const stage of report.ladder) {
      if (stage.state === "locked" || !stage.valid) continue;
      const verb = { met: "That is few enough", not_met: "That is too many", incomplete: "Some runs gave no score, so this step is not settled", running: "This step did not finish", locked: "" }[stage.state];
      out.push(`${words[stage.stage - 1]} passed ${stage.passed} of ${stage.valid} runs. ${verb}${stage.state === "met" ? `, so the task counts as ${stage.unlocks}${stage.stage < 3 ? " or better" : ""}.` : stage.state === "not_met" ? (stage.stage === 1 ? ", so the task is too easy for Realm as it stands." : `, so the task does not reach ${stage.unlocks}.`) : "."}`);
    }
    const good = count("true_pass");
    const fair = count("true_fail");
    const unfair = count("false_pass") + count("false_fail");
    const none = count("invalid");
    out.push(
      `Of the runs, ${plural(good, "was a real pass", "were real passes")} and ${plural(fair, "was a fair failure", "were fair failures")}, which is what a good task should produce.` +
        (unfair ? ` ${plural(unfair, "run was", "runs were")} scored wrongly: the task, not the model, was at fault.` : "") +
        (none ? ` ${plural(none, "run", "runs")} broke before scoring and ${none === 1 ? "does" : "do"} not count.` : ""),
    );
    if (!good && !none && !unfair) out.push("Nobody passed at all. Realm does not take a task that no model can pass.");
  }
  const majors = findings.filter((f) => f.severity === "blocker" || f.severity === "major").length;
  const tier = TIER_NAME[report.tier];
  out.push(
    verdict === "ready"
      ? `Overall: the task is ready and qualifies as ${tier}. Check each run's verdict yourself, write your Realm comments in your own words, then submit.`
      : verdict === "broken"
        ? "Overall: the task is broken. Fix the blockers listed above, upload the new zip and run it again."
        : `Overall: the task is not ready yet. ${majors ? `There ${majors === 1 ? "is 1 important point" : `are ${majors} important points`} to fix above.` : "See the points above."} Fix them, upload the new zip and run it again.`,
  );
  return out.filter(Boolean).join(" ");
}

/** Applies fresh facts (after a verdict was changed by hand) while keeping what the analyst model wrote. */
export function rejudge(pkg: TaskPackage, checks: Check[], runs: Run[], stored: Report | null): Report {
  const base = rulesReport(pkg, checks, runs);
  const kept = (stored?.findings ?? []).filter((f) => f.from === "analyst");
  if (!stored || stored.writtenBy === "rules") return base;
  return finish({ ...base, findings: [...base.findings, ...kept], analysis: stored.analysis, usage: stored.usage, easy: stored.easy, hard: stored.hard, writtenBy: stored.writtenBy }, checks, runs);
}

const ANALYST_SYSTEM = `You do the failure pattern review of a benchmark task before its author submits it. The task was attempted by AI agents on a fixed ladder (4 GPT-6 Luna and 4 Claude Haiku runs, then 8 Sol, then 4 Opus) in its own container, and scored by its own tests. Each run has already been given a verdict: true_pass, false_pass, true_fail, false_fail, or invalid. Your job is to look ACROSS the runs for faults in the TASK, not in the agents.

The rules the task must meet:
- Difficulty is measured after correctness. It must come from meaningful reasoning, exploration and terminal work, not from ambiguity, broken infrastructure or narrow edge cases.
- Everything the tests grade is stated in the instruction, with units, formats and tolerances. Equivalent valid answers must pass. A plausible wrong answer and an empty one must fail.
- A low pass rate only means something when the task is fair, the environment works and the verifier is correct.

Pay particular attention when: several models fail on the same requirement; several runs misunderstand the same part of the instruction; failures happen before meaningful exploration begins; the same test is responsible for most failures; successful runs exploit the same shortcut; agents repeatedly get very close but fail on an undocumented detail; equivalent runs get different results.

You are given findings that rules already worked out. Do not repeat them. Add only what you can support from the runs and the test files.

Reply with only a JSON object, no code fence:
{
  "summary": "three to five plain sentences: the main failure pattern across the runs, and whether it looks like a genuine skill gap or a fault in the task",
  "findings": [{"severity": "major" | "minor" | "note", "title": "short", "detail": "the evidence, naming runs and tests", "fix": "what to change in the task, or null"}],
  "easy": ["what agents found easy"],
  "hard": ["what agents found hard"]
}
Use "major" only for something that makes a result unfair or wrong. Write plainly, with short sentences and no dashes. Do not use the bash tool.`;

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n[cut]` : s);

/** Adds the analyst model's cross-run reading to the rules report. Falls back to the rules alone on any failure. */
export async function writeReport(pkg: TaskPackage, checks: Check[], runs: Run[], analyst: Settings["analyst"], demo: boolean): Promise<Report> {
  const base = rulesReport(pkg, checks, runs);
  if (demo || analyst.provider === "mock" || !analyst.model || !runs.some(isValid)) return base;

  const tests = pkg.files
    .filter((f) => f.path.startsWith("tests/") && /\.(py|sh|json|toml|txt|md)$/.test(f.path) && f.data.length < 200_000)
    .map((f) => `--- ${f.path} ---\n${f.data.toString("utf8")}`)
    .join("\n\n");
  const brief = {
    instruction: pkg.instruction,
    checks: checks.map((c) => ({ check: c.label, status: c.status, detail: c.detail })),
    ladder: base.ladder.map((s) => ({ stage: s.label, rule: s.rule, state: s.state, passed: s.passed, valid: s.valid })),
    runs: runs
      .filter((r) => r.status !== "skipped" && r.status !== "cancelled")
      .map((r) => ({
        run: name(r),
        model: r.model,
        status: r.status,
        reward: r.reward,
        verdict: r.review?.verdict ?? null,
        why: r.review?.why ?? null,
        flags: r.review?.flags ?? [],
        turns: r.turns,
        commands: r.commands,
        failedTests: r.tests.filter((t) => t.status === "failed").map((t) => ({ name: t.name, message: t.message })),
        debrief: r.debrief,
        error: r.error,
      })),
    findingsAlreadyMade: base.findings.map((f) => ({ title: f.title, detail: f.detail })),
  };

  try {
    const session = await createSession({ provider: analyst.provider, model: analyst.model, effort: "high", system: ANALYST_SYSTEM });
    const reply = await session.send({ text: `${JSON.stringify(brief, null, 1)}\n\nThe task's test files:\n\n${cut(tests, 60_000)}` });
    const obj = parseJsonObject(reply.text);
    if (!obj) return base;
    const have = new Set(base.findings.map((f) => f.title.toLowerCase()));
    const extra: Finding[] = (Array.isArray(obj.findings) ? obj.findings : [])
      .map((f: any) => ({
        severity: (["major", "minor", "note"].includes(f?.severity) ? f.severity : "minor") as Finding["severity"],
        title: String(f?.title ?? "").trim(),
        detail: String(f?.detail ?? "").trim(),
        fix: f?.fix ? String(f.fix).trim() : null,
        from: "analyst" as const,
      }))
      .filter((f: Finding) => f.title && !have.has(f.title.toLowerCase()))
      .slice(0, 12);
    const strings = (v: unknown, fallback: string[]) => (Array.isArray(v) && v.length ? uniq(v.map(String), 8) : fallback);
    return finish(
      {
        ...base,
        findings: [...base.findings, ...extra],
        analysis: obj.summary ? String(obj.summary).trim() : null,
        usage: { model: analyst.model, ...session.usage },
        easy: strings(obj.easy, base.easy),
        hard: strings(obj.hard, base.hard),
        writtenBy: analyst.model,
      },
      checks,
      runs,
    );
  } catch {
    return base;
  }
}
