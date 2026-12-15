import type { Check, EvaluationSpend, Report, Run, RunSpend, Spend, TaskMeta, TokenUsage } from "../../shared/types.js";
import { iso, q } from "../db.js";
import { priceList, sandboxCost, tokenCost } from "../prices.js";

const usageCost = (u: TokenUsage | null | undefined) => (u ? tokenCost(u.model, u.input, u.cached, u.output) : 0);
const seconds = (from: string | null, to: string | null) => (from && to ? Math.max(0, (Date.parse(to) - Date.parse(from)) / 1000) : 0);

/**
 * What the runs cost, newest first. Every figure is an estimate: tokens times list price, plus
 * sandbox seconds times E2B's rate. `ownerId` limits it to one person's tasks; null means everyone.
 */
export async function getSpend(ownerId: string | null): Promise<Spend> {
  const rows = await q<any>(
    `select e.id, e.task_id, e.status, e.runner, e.created_at, e.checks, e.report, t.name as task_name, t.meta, u.username
       from evaluations e join tasks t on t.id = e.task_id join users u on u.id = t.owner_id
      ${ownerId ? "where t.owner_id = $1" : ""} order by e.created_at desc limit 200`,
    ownerId ? [ownerId] : [],
  );
  const runRows = rows.length
    ? await q<{ evaluation_id: string; data: Run }>(`select evaluation_id, data from runs where evaluation_id = any($1) order by ord`, [rows.map((r) => r.id)])
    : [];
  const unpriced = new Set<string>();
  const evaluations: EvaluationSpend[] = rows.map((row) => {
    const meta = row.meta as TaskMeta;
    const box = (secs: number) => sandboxCost(row.runner, secs, meta?.cpus ?? null, meta?.memoryMb ?? null);
    const runs: RunSpend[] = runRows
      .filter((r) => r.evaluation_id === row.id && r.data.startedAt)
      .map(({ data: run }) => {
        const modelUsd = tokenCost(run.model, run.inputTokens ?? 0, run.cachedTokens ?? 0, run.outputTokens ?? 0);
        if (modelUsd === null && (run.inputTokens || run.outputTokens)) unpriced.add(run.model);
        const reviewUsd = usageCost(run.reviewUsage);
        if (reviewUsd === null) unpriced.add(run.reviewUsage!.model);
        const sandboxUsd = box(seconds(run.startedAt, run.finishedAt));
        return {
          id: run.id,
          label: run.label,
          attempt: run.attempt,
          stage: run.stage ?? 1,
          model: run.model,
          status: run.status,
          inputTokens: run.inputTokens ?? 0,
          outputTokens: run.outputTokens ?? 0,
          modelUsd,
          reviewUsd,
          sandboxUsd,
          totalUsd: (modelUsd ?? 0) + (reviewUsd ?? 0) + sandboxUsd,
        };
      });
    // The sanity checks use sandboxes too (the solution is scored twice), and the report may use the analyst model.
    const checkSeconds = ((row.checks ?? []) as Check[]).reduce((sum, c) => sum + (c.key === "build" ? 0 : ((c.durationMs ?? 0) / 1000) * (c.key === "oracle" ? 2 : 1)), 0);
    const otherUsd = box(checkSeconds) + (usageCost((row.report as Report | null)?.usage) ?? 0);
    return {
      id: row.id,
      taskId: row.task_id,
      taskName: row.task_name,
      uploadedBy: row.username,
      createdAt: iso(row.created_at)!,
      status: row.status,
      runner: row.runner,
      otherUsd,
      totalUsd: otherUsd + runs.reduce((sum, r) => sum + r.totalUsd, 0),
      runs,
    };
  });
  const since = (ms: number) => evaluations.filter((e) => Date.parse(e.createdAt) >= ms).reduce((sum, e) => sum + e.totalUsd, 0);
  const midnight = new Date();
  midnight.setUTCHours(0, 0, 0, 0);
  return {
    totalUsd: since(0),
    last30DaysUsd: since(Date.now() - 30 * 24 * 3600 * 1000),
    todayUsd: since(midnight.getTime()),
    evaluations,
    prices: priceList(),
    unpriced: [...unpriced],
  };
}
