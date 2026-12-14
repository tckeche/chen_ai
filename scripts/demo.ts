// End-to-end proof without API keys: starts Chen-AI on a throwaway database, signs in, uploads the
// sample task and runs a battery of scripted agents in real Docker containers (or simulated ones
// with CHEN_RUNNER=mock). Prints what a user would see. Usage: npm run demo
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "chenai-demo-"));
process.env.CHEN_DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = "demo-password-not-for-real-use";
process.env.DATABASE_URL = "";
const runner = process.env.CHEN_RUNNER ?? "docker";

const { createApp } = await import("../server/index.js");
const { buildSampleZip } = await import("./make-sample.js");

const app = await createApp();
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as any).port}/api`;
let cookie = "";

async function call(method: string, url: string, body?: unknown, form?: FormData) {
  const res = await fetch(base + url, {
    method,
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: form ?? (body ? JSON.stringify(body) : undefined),
  });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  const json = (await res.json()) as any;
  if (!res.ok) throw new Error(`${method} ${url}: ${json.error}`);
  return json;
}

try {
  await call("POST", "/auth/login", { username: "admin", password: process.env.ADMIN_PASSWORD });
  const created = await call("POST", "/admin/users", { username: "tester" });
  console.log(`Created user "tester" with a ${created.password.length} character password.`);

  await call("PUT", "/admin/settings", {
    runner,
    analyst: { provider: "mock", model: "rules" },
    limits: { concurrency: 4 },
    lineup: [
      { slot: "haiku", label: "Haiku", provider: "mock", model: "mock-lazy", count: 2, effort: "medium" },
      { slot: "luna", label: "Luna", provider: "mock", model: "mock-sloppy", count: 2, effort: "medium" },
      { slot: "sol", label: "Sol", provider: "mock", model: "mock-good", count: 2, effort: "medium" },
      { slot: "opus", label: "Opus", provider: "mock", model: "mock-good", count: 1, effort: "medium" },
      { slot: "astra", label: "Astra", provider: "mock", model: "mock-sloppy", count: 1, effort: "medium" },
    ],
  });

  // Upload as the ordinary user, the way the site is meant to be used.
  await call("POST", "/auth/logout");
  await call("POST", "/auth/login", { username: "tester", password: created.password });
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(buildSampleZip())], { type: "application/zip" }), "sales-report.zip");
  const { task } = await call("POST", "/tasks", undefined, form);
  console.log(`Uploaded "${task.name}": ${task.files.length} files, ${task.warnings.length} static warnings.`);

  let { evaluation } = await call("POST", `/tasks/${task.id}/evaluations`);
  console.log(`Battery started on the ${evaluation.runner} runner with ${evaluation.total} attempts.`);
  let phase = "";
  while (evaluation.status === "queued" || evaluation.status === "running") {
    await new Promise((r) => setTimeout(r, 1000));
    ({ evaluation } = await call("GET", `/evaluations/${evaluation.id}`));
    if (evaluation.phase !== phase) console.log(`  phase: ${(phase = evaluation.phase)}`);
  }

  console.log(`\nStatus: ${evaluation.status}${evaluation.error ? ` (${evaluation.error})` : ""}`);
  for (const c of evaluation.checks) console.log(`  check  ${c.label.padEnd(30)} ${c.status.padEnd(8)} ${c.detail ?? ""}`);
  for (const r of evaluation.runs) {
    const failed = r.tests.filter((t: any) => t.status === "failed").map((t: any) => t.name);
    console.log(`  ${`${r.label} ${r.attempt}`.padEnd(9)} ${r.status.padEnd(8)} reward ${r.reward}  ${r.commands} commands  ${failed.length ? `failed: ${failed.join(", ")}` : ""}${r.error ? ` error: ${r.error}` : ""}`);
  }
  const report = evaluation.report;
  console.log(`\nVerdict: ${report.verdict}. ${report.headline} Difficulty reads as ${report.difficulty}.`);
  for (const f of report.findings) console.log(`  [${f.severity}] ${f.title}: ${f.detail}`);
  const transcript = await call("GET", `/runs/${evaluation.runs[2].id}/transcript`);
  console.log(`\nTranscript of ${evaluation.runs[2].label} 1 has ${transcript.events.length} events.`);

  const passed = evaluation.runs.filter((r: any) => r.status === "passed").length;
  const expected = evaluation.status === "done" && passed === 3 && evaluation.checks.every((c: any) => c.status === "passed");
  console.log(expected ? "\nEND TO END OK: 3 of 8 passed, as the scripted agents should." : "\nEND TO END FAILED: unexpected result.");
  process.exitCode = expected ? 0 : 1;
} catch (err) {
  console.error("Demo failed:", (err as Error).message);
  process.exitCode = 1;
} finally {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
  setTimeout(() => process.exit(), 500).unref();
}
