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

describe("rules report", () => {
  const run = (label: string, attempt: number, status: string, failed: string[] = []) => ({
    id: `${label}${attempt}`, evaluationId: "e", slot: label.toLowerCase(), label, attempt, provider: "mock", model: "m", status,
    reward: status === "passed" ? 1 : 0, startedAt: null, finishedAt: null, turns: 1, commands: 1, inputTokens: 0, outputTokens: 0,
    tests: ["t1", "t2"].map((name) => ({ name, status: failed.includes(name) ? "failed" : "passed", message: null })),
    debrief: null, error: null, lastActivity: null,
  });
  const checks = (oracle: string) => [
    { key: "build", label: "Environment builds", status: "passed" },
    { key: "oracle", label: "Reference solution scores 1", status: oracle, detail: "Scored 0. It should score 1." },
    { key: "noop", label: "Doing nothing scores 0", status: "passed" },
  ];
  const pkg = { warnings: [] } as any;

  it("calls a task broken when the oracle fails", async () => {
    const { rulesReport } = await import("../server/engine/analyst.js");
    const report = rulesReport(pkg, checks("failed") as any, []);
    expect(report.verdict).toBe("broken");
    expect(report.findings[0].severity).toBe("blocker");
  });

  it("flags a test nobody passes and a task everyone passes", async () => {
    const { rulesReport } = await import("../server/engine/analyst.js");
    const stuck = rulesReport(pkg, checks("passed") as any, [run("Haiku", 1, "failed", ["t2"]), run("Opus", 1, "failed", ["t2"])] as any);
    expect(stuck.verdict).toBe("needs_work");
    expect(stuck.difficulty).toBe("unsolved");
    expect(stuck.findings.map((f) => f.title)).toContain("Every attempt failed t2");
    expect(stuck.testMatrix.find((t) => t.name === "t1")!.passRate).toBe(1);

    const mixed = rulesReport({ warnings: [], meta: { difficulty: "easy" } } as any, checks("passed") as any, [
      run("Haiku", 1, "passed"), run("Luna", 1, "failed", ["t2"]), run("Sol", 1, "failed", ["t2"]), run("Opus", 1, "failed", ["t2"]),
    ] as any);
    expect(mixed.headline).toBe("Haiku passed. Luna, Sol and Opus did not.");
    expect(mixed.findings.map((f) => f.title)).toContain("Haiku passed but Opus failed");
    expect(mixed.findings.map((f) => f.title)).toContain("Marked easy in task.toml, but it reads as hard");

    const easy = rulesReport(pkg, checks("passed") as any, [run("Haiku", 1, "passed"), run("Opus", 1, "passed")] as any);
    expect(easy.difficulty).toBe("trivial");
    expect(easy.findings[0].title).toMatch(/Every attempt passed/);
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
