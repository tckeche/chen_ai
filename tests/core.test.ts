import AdmZip from "adm-zip";
import { beforeAll, describe, expect, it } from "vitest";

beforeAll(() => {
  process.env.CHEN_SECRET = "test-secret-test-secret-test-secret-1234";
});

function zipOf(files: Record<string, string>, prefix = ""): Buffer {
  const zip = new AdmZip();
  for (const [name, body] of Object.entries(files)) zip.addFile(prefix + name, Buffer.from(body));
  return zip.toBuffer();
}

const GOOD = {
  "instruction.md": "Write the report. ".repeat(60),
  "task.toml": '[agent]\ntimeout_sec = 1200\n[verifier]\ntimeout_sec = 90\nenvironment_mode = "separate"\n[environment]\nmemory = "4G"\ncpus = 2\nallow_internet = false\n',
  "environment/Dockerfile": "FROM python:3.12-slim\nWORKDIR /srv/work\n",
  "solution/solve.sh": "echo ok",
  "tests/test.sh": "echo 1 > /logs/verifier/reward.txt",
  "tests/Dockerfile": "FROM python:3.12-slim\n",
};

describe("task zip reader", () => {
  it("reads a task nested inside folders and applies task.toml", async () => {
    const { readTaskZip } = await import("../server/task/package.js");
    const pkg = readTaskZip(zipOf(GOOD, "bundle/task/"), "fallback");
    expect(pkg.meta).toMatchObject({
      name: "fallback", agentTimeoutSec: 1200, verifierTimeoutSec: 90, memoryMb: 4096, cpus: 2,
      allowInternet: false, workdir: "/srv/work", hasSolution: true, separateVerifier: true,
    });
    expect(pkg.files.map((f) => f.path)).toContain("tests/test.sh");
    expect(pkg.warnings.filter((w) => w.severity === "blocker")).toEqual([]);
  });

  it("rejects a zip that is not a task, with a plain reason", async () => {
    const { readTaskZip, TaskPackageError } = await import("../server/task/package.js");
    expect(() => readTaskZip(zipOf({ "notes.txt": "hi" }), "x")).toThrow(TaskPackageError);
    expect(() => readTaskZip(Buffer.from("not a zip"), "x")).toThrow(/not a readable zip/);
  });

  it("flags a Dockerfile that leaks the tests and a missing solution", async () => {
    const { readTaskZip } = await import("../server/task/package.js");
    const { "solution/solve.sh": _dropped, ...rest } = GOOD;
    const pkg = readTaskZip(zipOf({ ...rest, "environment/Dockerfile": "FROM x:latest\nCOPY tests /tests\n" }), "x");
    const titles = pkg.warnings.map((w) => w.title).join(" | ");
    expect(titles).toMatch(/copies tests or the solution/);
    expect(titles).toMatch(/solve\.sh is missing/);
    expect(titles).toMatch(/latest tag/);
  });
  it("flags report keys and files the tests read but the instruction never names", async () => {
    const { readTaskZip } = await import("../server/task/package.js");
    const tests = 'r = json.load(open("/app/output/report.json"))\nassert r["base_volume_mm3"] > 0\nassert r.get("raise_mm") == 10\n';
    const named = readTaskZip(zipOf({ ...GOOD, "instruction.md": "Write report.json with base_volume_mm3 and raise_mm. ".repeat(20), "tests/test_outputs.py": tests }), "x");
    expect(named.warnings.map((w) => w.title).join()).not.toMatch(/never mentions/);
    const unnamed = readTaskZip(zipOf({ ...GOOD, "instruction.md": "Write report.json with base_volume_mm3. ".repeat(30), "tests/test_outputs.py": tests }), "x");
    const hit = unnamed.warnings.find((w) => /never mentions/.test(w.title))!;
    expect(hit.severity).toBe("major");
    expect(hit.detail).toContain("raise_mm");
    expect(hit.detail).not.toContain("base_volume_mm3");
  });
});

describe("current Realm packaging rules", () => {
  it("accepts a task with a separate verifier and an allowlist", async () => {
    const { readTaskZip } = await import("../server/task/package.js");
    const pkg = readTaskZip(zipOf({ ...GOOD, "task.toml": 'artifacts = ["/srv/work/out"]\n[verifier]\nenvironment_mode = "separate"\n[environment]\nnetwork_mode = "allowlist"\nallowlist = []\n' }), "t");
    expect(pkg.warnings.filter((w) => w.severity !== "minor" || !/words/.test(w.title))).toEqual([]);
    expect(pkg.meta.allowInternet).toBe(false);
    expect(pkg.meta.separateVerifier).toBe(true);
  });

  it("flags a missing separate verifier, the retired network setting and an over-long instruction", async () => {
    const { readTaskZip } = await import("../server/task/package.js");
    const pkg = readTaskZip(zipOf({ ...GOOD, "instruction.md": "word ".repeat(520), "task.toml": "[environment]\nallow_internet = true\n" }), "t");
    const titles = pkg.warnings.map((w) => w.title);
    expect(titles).toContain("The task does not use a separate verifier");
    expect(titles).toContain("task.toml uses the retired allow_internet setting");
    expect(titles).toContain("Instruction is 520 words");
    expect(pkg.warnings.find((w) => w.title === "Instruction is 520 words")!.severity).toBe("major");
  });

  it("opens the network when the allowlist names a host", async () => {
    const { readTaskZip } = await import("../server/task/package.js");
    const pkg = readTaskZip(zipOf({ ...GOOD, "task.toml": '[environment]\nnetwork_mode = "allowlist"\nallowlist = ["pypi.org"]\n' }), "t");
    expect(pkg.meta.allowInternet).toBe(true);
  });
});

describe("secrets", () => {
  it("generates 24 character passwords and verifies only the right one", async () => {
    const { generatePassword, hashPassword, verifyPassword } = await import("../server/crypto.js");
    const password = generatePassword();
    expect(password).toMatch(/^[A-HJ-NP-Za-km-z2-9]{24}$/);
    expect(generatePassword()).not.toBe(password);
    const hash = hashPassword(password);
    expect(hash).not.toContain(password);
    expect(verifyPassword(password, hash)).toBe(true);
    expect(verifyPassword(password + "x", hash)).toBe(false);
  });

  it("seals API keys so the stored form does not contain them, and redacts them from text", async () => {
    const { seal, unseal, redact } = await import("../server/crypto.js");
    const key = "sk-ant-api03-EXAMPLEEXAMPLEEXAMPLE";
    const sealed = seal(key);
    expect(sealed).not.toContain("EXAMPLE");
    expect(unseal(sealed)).toBe(key);
    expect(redact(`401 for ${key} and sk-proj-abcdefghijklmnopqrstu`, [key])).toBe("401 for [redacted] and [redacted]");
  });
});

describe("scoring helpers", () => {
  it("reads test results from pytest output", async () => {
    const { fromPytestOutput } = await import("../server/engine/verify.js");
    const out = "tests/test_outputs.py::test_volume PASSED\ntests/test_outputs.py::test_raise FAILED\nFAILED tests/test_outputs.py::test_raise - assert 9 == 10\n";
    expect(fromPytestOutput(out)).toEqual([
      { name: "test_volume", status: "passed", message: null },
      { name: "test_raise", status: "failed", message: "assert 9 == 10" },
    ]);
  });

  it("parses a debrief even when the model wraps it in prose", async () => {
    const { parseDebrief, clip } = await import("../server/agents/loop.js");
    const d = parseDebrief('Sure:\n{"summary":"did it","easy":["a"],"hard":[],"unclear":["b"],"confidence":1.4}');
    expect(d).toEqual({ summary: "did it", easy: ["a"], hard: [], unclear: ["b"], confidence: 1 });
    expect(clip("x".repeat(50_000)).length).toBeLessThan(17_000);
  });
});

describe("rules report on the Realm ladder", () => {
  const STAGE: Record<string, number> = { luna: 1, haiku: 1, sol: 2, opus: 3 };
  /** One run. `how` is "pass", "fail", "error" (no score) or "skip" (stage stayed locked). */
  const run = (label: string, attempt: number, how: string, failed: string[] = ["t2"]) => {
    const status = { pass: "passed", fail: "failed", error: "error", skip: "skipped" }[how]!;
    const scored = how === "pass" || how === "fail";
    return {
      id: `${label}${attempt}`, evaluationId: "e", stage: STAGE[label.toLowerCase()], slot: label.toLowerCase(), label, attempt, provider: "mock", model: "m", status,
      reward: scored ? (how === "pass" ? 1 : 0) : null, startedAt: null, finishedAt: null, turns: 5, commands: 9, inputTokens: 0, outputTokens: 0,
      tests: scored ? ["t1", "t2", "t3", "t4"].map((name) => ({ name, status: how === "fail" && failed.includes(name) ? "failed" : "passed", message: null })) : [],
      debrief: null, error: how === "error" ? "The sandbox died." : null, tries: 1, lastActivity: null,
      review: how === "skip" ? null : { verdict: how === "pass" ? "true_pass" : how === "fail" ? "true_fail" : "invalid", why: "w", evidence: null, flags: [], by: "m", suggested: null },
    };
  };
  /** "pfff" for Luna means run 1 passed and runs 2 to 4 failed. */
  const cohort = (label: string, marks: string) => [...marks].map((m, i) => run(label, i + 1, { p: "pass", f: "fail", e: "error", s: "skip" }[m]!));
  const ladder = (luna: string, haiku: string, sol = "ssssssss", opus = "ssss") => [...cohort("Luna", luna), ...cohort("Haiku", haiku), ...cohort("Sol", sol), ...cohort("Opus", opus)] as any;
  const checks = (oracle: string) => [
    { key: "build", label: "Environment builds", status: "passed" },
    { key: "oracle", label: "Reference solution scores 1, twice", status: oracle, detail: "Scored 0. It should score 1." },
    { key: "noop", label: "Doing nothing scores 0", status: "passed" },
  ] as any;
  const pkg = { warnings: [], unstated: [], meta: { difficulty: null } } as any;

  it("calls a task broken when the oracle fails", async () => {
    const { rulesReport } = await import("../server/engine/analyst.js");
    const report = rulesReport(pkg, checks("failed"), []);
    expect(report.verdict).toBe("broken");
    expect(report.findings[0].severity).toBe("blocker");
  });

  it("qualifies the highest tier the stages confirm", async () => {
    const { rulesReport } = await import("../server/engine/analyst.js");
    const hard = rulesReport(pkg, checks("passed"), ladder("ppff", "pfff", "ppppffff", "ppff"));
    expect([hard.tier, hard.verdict, hard.genuinePasses]).toEqual(["hard", "ready", 9]);
    expect(hard.headline).toBe("Qualifies as Hard.");
    expect(hard.plain).toMatch(/^The task itself is sound/);
    expect(hard.plain).toMatch(/9 were real passes and 11 were fair failures/);
    expect(hard.plain).toMatch(/the task is ready and qualifies as Hard/);

    const medium = rulesReport(pkg, checks("passed"), ladder("ppff", "pfff", "pppppfff", "pppf"));
    expect([medium.tier, medium.verdict]).toEqual(["medium", "ready"]);
    expect(medium.ladder[2].state).toBe("not_met");

    const easy = rulesReport(pkg, checks("passed"), ladder("pppf", "ppff", "ppppppff"));
    expect([easy.tier, easy.verdict]).toEqual(["easy", "ready"]);
  });

  it("refuses stage 1 when one model passes every run, even inside the combined limit", async () => {
    const { rulesReport } = await import("../server/engine/analyst.js");
    const report = rulesReport(pkg, checks("passed"), ladder("pppp", "ffff"));
    expect(report.ladder[0].state).toBe("not_met");
    expect([report.tier, report.verdict]).toEqual(["none", "needs_work"]);
    expect(report.headline).toBe("Too easy for Realm. Luna passed 4 of 4 in stage 1.");
    expect(rulesReport(pkg, checks("passed"), ladder("pppf", "pppf")).headline).toBe("Too easy for Realm. 6 of 8 passed in stage 1.");
  });

  it("does not accept a task that no model passed", async () => {
    const { rulesReport } = await import("../server/engine/analyst.js");
    const report = rulesReport(pkg, checks("passed"), ladder("ffff", "ffff", "ffffffff", "ffff"));
    expect(report.tier).toBe("hard"); // the counts qualify, the task still cannot be submitted
    expect(report.verdict).toBe("needs_work");
    expect(report.headline).toBe("No model passed. Realm needs at least one genuine pass.");
    expect(report.findings.map((f) => f.title)).toContain("No model passed");
  });

  it("does not count a run with no score as a model failure", async () => {
    const { rulesReport } = await import("../server/engine/analyst.js");
    const report = rulesReport(pkg, checks("passed"), ladder("pffe", "pfff"));
    expect(report.ladder[0]).toMatchObject({ state: "incomplete", valid: 7, passed: 2 });
    expect([report.tier, report.verdict]).toEqual(["unknown", "needs_work"]);
    expect(report.findings.find((f) => f.title === "1 run gave no usable score")!.severity).toBe("major");
  });

  it("will not call a task ready while a run is judged unfair, and follows a changed verdict", async () => {
    const { rulesReport, rejudge } = await import("../server/engine/analyst.js");
    const runs = ladder("ppff", "pfff", "pppppppp");
    expect(rulesReport(pkg, checks("passed"), runs).verdict).toBe("ready");
    runs[2].review.verdict = "false_fail";
    const report = rejudge(pkg, checks("passed"), runs, null);
    expect(report.verdict).toBe("needs_work");
    expect(report.headline).toBe("1 run looks wrongly scored. Fix the task, then run the ladder again.");
    expect(report.findings.map((f) => f.title)).toContain("1 failure looks unfair");
  });

  it("points at a single test behind most failures", async () => {
    const { rulesReport } = await import("../server/engine/analyst.js");
    const report = rulesReport(pkg, checks("passed"), ladder("ppff", "pfff", "ppppffff", "ppff"));
    expect(report.findings.map((f) => f.title)).toContain("One test causes most failures: t2");
    expect(report.testMatrix.find((t) => t.name === "t1")!.passRate).toBe(1);
  });
});

describe("trace review rules", () => {
  const base = { id: "r", label: "Luna", attempt: 1, status: "failed", reward: 0, commands: 12, turns: 6, debrief: null, error: null, tests: [{ name: "test_stroke", status: "failed", message: "KeyError: 'stroke_mm'" }] } as any;
  const pkg = { unstated: ["stroke_mm"] } as any;

  it("suspects an unfair failure when the failed test turns on a name the instruction never states", async () => {
    const { rulesReview } = await import("../server/engine/review.js");
    expect(rulesReview(pkg, base, { shortened: false }).verdict).toBe("false_fail");
    expect(rulesReview({ unstated: [] } as any, base, { shortened: false }).verdict).toBe("true_fail");
  });

  it("throws out runs with no score and runs this app stopped early", async () => {
    const { rulesReview } = await import("../server/engine/review.js");
    expect(rulesReview(pkg, { ...base, status: "error", reward: null }, { shortened: false }).verdict).toBe("invalid");
    expect(rulesReview(pkg, { ...base, status: "timeout" }, { shortened: true }).verdict).toBe("invalid");
    expect(rulesReview({ unstated: [] } as any, { ...base, status: "timeout" }, { shortened: false }).verdict).toBe("true_fail");
  });

  it("flags a pass that took almost no work", async () => {
    const { rulesReview } = await import("../server/engine/review.js");
    const review = rulesReview(pkg, { ...base, status: "passed", reward: 1, commands: 1, tests: [] }, { shortened: false });
    expect(review.verdict).toBe("true_pass");
    expect(review.flags[0]).toMatch(/almost no work/);
  });
});

describe("model retry", () => {
  it("stops waiting and sends nothing more when cancelled during a retry wait", async () => {
    const { sendWithRetry } = await import("../server/agents/loop.js");
    const abort = new AbortController();
    let sends = 0;
    const session = {
      send: async () => {
        sends++;
        setTimeout(() => abort.abort(), 20);
        throw Object.assign(new Error("rate limited"), { status: 429 });
      },
    };
    const started = Date.now();
    await expect(sendWithRetry({ session, signal: abort.signal, emit: async () => undefined } as any, { text: "hi" }, [30])).rejects.toThrow("rate limited");
    expect(sends).toBe(1);
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe("spending estimates", () => {
  it("prices cached input lower and reports an unknown model as unpriced", async () => {
    const { tokenCost, sandboxCost } = await import("../server/prices.js");
    // 1M input of which 800k cached, 100k output on Sol: 0.2 x $2 + 0.8 x $0.20 + 0.1 x $10
    expect(tokenCost("gpt-6-sol", 1_000_000, 800_000, 100_000)).toBeCloseTo(1.56, 6);
    expect(tokenCost("gpt-6-sol-2026-09-22", 1_000_000, 0, 0)).toBeCloseTo(2, 6);
    expect(tokenCost("some-new-model", 10, 0, 10)).toBeNull();
    expect(tokenCost("mock-good", 5000, 0, 500)).toBe(0);
    expect(sandboxCost("e2b", 3600, 2, 1024)).toBeCloseTo(0.117, 3);
    expect(sandboxCost("docker", 3600, 2, 1024)).toBe(0);
  });
});
