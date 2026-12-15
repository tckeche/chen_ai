import type { Check, Evaluation, EvaluationSummary, Report, Run, RunnerKind, TranscriptEvent, TranscriptKind } from "../../shared/types.js";
import { iso, j, one, q } from "../db.js";

const PASSED = new Set(["passed"]);
/** Attempts that actually ran to an end. A cancelled or skipped attempt is over, but it did not finish. */
const FINISHED = new Set(["passed", "failed", "error", "timeout"]);
const OVER = new Set([...FINISHED, "cancelled", "skipped"]);

function summarise(row: any, runs: Run[]): EvaluationSummary {
  return {
    id: row.id,
    taskId: row.task_id,
    status: row.status,
    phase: row.phase,
    createdAt: iso(row.created_at)!,
    finishedAt: iso(row.finished_at),
    passed: runs.filter((r) => PASSED.has(r.status)).length,
    finished: runs.filter((r) => FINISHED.has(r.status)).length,
    // A ladder stage that stayed locked was never going to run, so it is not part of the total.
    total: runs.filter((r) => r.status !== "skipped").length,
    verdict: (row.report as Report | null)?.verdict ?? null,
    tier: (row.report as Report | null)?.tier ?? null,
  };
}

async function runsOf(evaluationId: string): Promise<Run[]> {
  const rows = await q<{ data: Run }>("select data from runs where evaluation_id = $1 order by ord", [evaluationId]);
  return rows.map((r) => r.data);
}

export async function createEvaluation(id: string, taskId: string, runner: RunnerKind, checks: Check[], runs: Run[]): Promise<void> {
  await q("insert into evaluations (id, task_id, status, phase, runner, checks) values ($1, $2, 'queued', 'queued', $3, $4::jsonb)", [
    id, taskId, runner, j(checks),
  ]);
  for (const [ord, run] of runs.entries())
    await q("insert into runs (id, evaluation_id, ord, data) values ($1, $2, $3, $4::jsonb)", [run.id, id, ord, j(run)]);
}

export async function patchEvaluation(
  id: string,
  patch: Partial<{ status: string; phase: string; checks: Check[]; report: Report | null; error: string | null; finished: boolean }>,
): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [id];
  const set = (column: string, value: unknown, cast = "") => {
    params.push(value);
    sets.push(`${column} = $${params.length}${cast}`);
  };
  if (patch.status !== undefined) set("status", patch.status);
  if (patch.phase !== undefined) set("phase", patch.phase);
  if (patch.checks !== undefined) set("checks", j(patch.checks), "::jsonb");
  if (patch.report !== undefined) set("report", j(patch.report), "::jsonb");
  if (patch.error !== undefined) set("error", patch.error);
  if (patch.finished) sets.push("finished_at = now()");
  if (sets.length) await q(`update evaluations set ${sets.join(", ")} where id = $1`, params);
}

export async function saveRun(run: Run): Promise<void> {
  await q("update runs set data = $2::jsonb where id = $1", [run.id, j(run)]);
}

const seqs = new Map<string, number>();
export async function addEvent(runId: string, kind: TranscriptKind, text: string, exitCode: number | null = null): Promise<void> {
  const seq = (seqs.get(runId) ?? 0) + 1;
  seqs.set(runId, seq);
  await q("insert into events (run_id, seq, kind, text, exit_code) values ($1, $2, $3, $4, $5)", [runId, seq, kind, text, exitCode]);
}

export async function getTranscript(runId: string, after: number): Promise<TranscriptEvent[]> {
  const rows = await q("select seq, at, kind, text, exit_code from events where run_id = $1 and seq > $2 order by seq limit 2000", [runId, after]);
  return rows.map((r) => ({ seq: r.seq, at: iso(r.at)!, kind: r.kind, text: r.text, exitCode: r.exit_code }));
}

/** The whole trace of one run, for the review. */
export async function getFullTranscript(runId: string): Promise<TranscriptEvent[]> {
  const all: TranscriptEvent[] = [];
  for (;;) {
    const page = await getTranscript(runId, all.length ? all[all.length - 1].seq : 0);
    all.push(...page);
    if (page.length < 2000) return all;
  }
}

export async function getRun(runId: string): Promise<Run | null> {
  const row = await one<{ data: Run }>("select data from runs where id = $1", [runId]);
  return row?.data ?? null;
}

export async function getEvaluation(id: string): Promise<(Evaluation & { ownerId: string }) | null> {
  const row = await one(
    "select e.*, t.name as task_name, t.owner_id from evaluations e join tasks t on t.id = e.task_id where e.id = $1",
    [id],
  );
  if (!row) return null;
  const runs = await runsOf(id);
  return {
    ...summarise(row, runs),
    taskName: row.task_name,
    runner: row.runner,
    checks: row.checks,
    runs,
    report: row.report,
    error: row.error,
    ownerId: row.owner_id,
  };
}

export async function listEvaluations(taskId: string): Promise<EvaluationSummary[]> {
  const rows = await q("select * from evaluations where task_id = $1 order by created_at desc", [taskId]);
  return Promise.all(rows.map(async (row) => summarise(row, await runsOf(row.id))));
}

export async function runOwner(runId: string): Promise<string | null> {
  const row = await one(
    "select t.owner_id from runs r join evaluations e on e.id = r.evaluation_id join tasks t on t.id = e.task_id where r.id = $1",
    [runId],
  );
  return row?.owner_id ?? null;
}

/** After a restart nothing is running any more, so say so instead of showing a spinner forever. */
export async function failInterrupted(): Promise<void> {
  const stuck = await q<{ id: string }>("select id from evaluations where status in ('queued', 'running')");
  for (const { id } of stuck) {
    for (const run of await runsOf(id)) {
      if (OVER.has(run.status)) continue;
      await saveRun({ ...run, status: "cancelled", error: "The server restarted during this battery.", lastActivity: null });
    }
    const row = await one<{ checks: Check[] }>("select checks from evaluations where id = $1", [id]);
    const checks = (row?.checks ?? []).map((c) => (c.status === "pending" || c.status === "running" ? { ...c, status: "skipped" as const } : c));
    await patchEvaluation(id, { status: "failed", phase: "done", checks, error: "The server restarted during this battery. Run it again.", finished: true });
  }
}
