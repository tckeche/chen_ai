import crypto from "node:crypto";
import { Router } from "express";
import multer from "multer";
import type { TaskDetail, TaskSummary } from "../../shared/types.js";
import { config } from "../config.js";
import { iso, j, one, q } from "../db.js";
import { cancelEvaluation, setRunVerdict, setupProblems, startEvaluation } from "../engine/battery.js";
import { LINEUP_TEXT } from "../engine/ladder.js";
import { getSpend } from "../engine/spend.js";
import { getSettings } from "../settings.js";
import { getEvaluation, getTranscript, listEvaluations, runOwner } from "../engine/store.js";
import { listFiles, readTaskZip, TaskPackageError } from "../task/package.js";

export const tasksRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 1 } });

const COLUMNS = "t.id, t.name, t.created_at, t.size_bytes, t.owner_id, u.username as uploaded_by";

async function summary(row: any): Promise<TaskSummary> {
  const evaluations = await listEvaluations(row.id);
  return { id: row.id, name: row.name, uploadedBy: row.uploaded_by, createdAt: iso(row.created_at)!, sizeBytes: Number(row.size_bytes), latest: evaluations[0] ?? null };
}

/** A user may touch their own tasks. The admin may touch any. */
const mayAccess = (req: any, ownerId: string) => req.user.role === "admin" || req.user.id === ownerId;

async function detail(id: string): Promise<(TaskDetail & { ownerId: string }) | null> {
  const row = await one(`select ${COLUMNS}, t.meta, t.instruction, t.files, t.warnings from tasks t join users u on u.id = t.owner_id where t.id = $1`, [id]);
  if (!row) return null;
  const base = await summary(row);
  return {
    ...base,
    meta: row.meta,
    instruction: row.instruction,
    instructionWords: String(row.instruction).split(/\s+/).filter(Boolean).length,
    files: row.files,
    warnings: row.warnings,
    evaluations: await listEvaluations(id),
    ownerId: row.owner_id,
  };
}
const strip = <T extends { ownerId: string }>({ ownerId: _ownerId, ...rest }: T) => rest;

/** What the first screen needs to know before anyone uploads: can a battery actually run? */
tasksRouter.get("/status", async (_req, res) => {
  const settings = await getSettings();
  const problems = await setupProblems(settings);
  const attempts = settings.lineup.reduce((sum, slot) => sum + slot.count, 0);
  res.json({ status: { ready: problems.length === 0, problems, demo: settings.runner === "mock", attempts, lineup: LINEUP_TEXT } });
});

tasksRouter.get("/tasks", async (req, res) => {
  const admin = req.user!.role === "admin";
  const rows = await q(
    `select ${COLUMNS} from tasks t join users u on u.id = t.owner_id ${admin ? "" : "where t.owner_id = $1"} order by t.created_at desc limit 200`,
    admin ? [] : [req.user!.id],
  );
  res.json({ tasks: await Promise.all(rows.map(summary)) });
});

tasksRouter.post("/tasks", (req, res) => {
  upload.single("file")(req, res, async (err) => {
    try {
      if (err) return void res.status(400).json({ error: err.code === "LIMIT_FILE_SIZE" ? "That zip is over 200 MB." : "The upload did not arrive in one piece. Try again." });
      if (!req.file) return void res.status(400).json({ error: "Choose a .zip file to upload." });
      const fallback = req.file.originalname.replace(/\.zip$/i, "");
      const pkg = readTaskZip(req.file.buffer, fallback);
      const id = crypto.randomUUID();
      await q(
        "insert into tasks (id, name, owner_id, size_bytes, meta, instruction, files, warnings, zip) values ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, $8::jsonb, $9)",
        [id, pkg.meta.name, req.user!.id, req.file.size, j(pkg.meta), pkg.instruction, j(listFiles(pkg)), j(pkg.warnings), req.file.buffer],
      );
      res.json({ task: strip((await detail(id))!) });
    } catch (e) {
      if (e instanceof TaskPackageError) return void res.status(400).json({ error: e.message });
      console.error("upload failed:", (e as Error).message);
      res.status(500).json({ error: "The task could not be saved." });
    }
  });
});

tasksRouter.get("/tasks/:id", async (req, res) => {
  const task = await detail(req.params.id);
  if (!task || !mayAccess(req, task.ownerId)) return void res.status(404).json({ error: "Task not found." });
  res.json({ task: strip(task) });
});

tasksRouter.delete("/tasks/:id", async (req, res) => {
  const task = await detail(req.params.id);
  if (!task || !mayAccess(req, task.ownerId)) return void res.status(404).json({ error: "Task not found." });
  for (const e of task.evaluations) cancelEvaluation(e.id);
  await q("delete from tasks where id = $1", [req.params.id]);
  res.json({ ok: true });
});

tasksRouter.post("/tasks/:id/evaluations", async (req, res) => {
  const task = await detail(req.params.id);
  if (!task || !mayAccess(req, task.ownerId)) return void res.status(404).json({ error: "Task not found." });
  try {
    res.json({ evaluation: strip((await startEvaluation(task.id)) as any) });
  } catch (err) {
    res.status((err as any).status ?? 500).json({ error: (err as Error).message });
  }
});

tasksRouter.get("/evaluations/:id", async (req, res) => {
  const evaluation = await getEvaluation(req.params.id);
  if (!evaluation || !mayAccess(req, evaluation.ownerId)) return void res.status(404).json({ error: "Battery not found." });
  res.json({ evaluation: strip(evaluation) });
});

tasksRouter.post("/evaluations/:id/cancel", async (req, res) => {
  const evaluation = await getEvaluation(req.params.id);
  if (!evaluation || !mayAccess(req, evaluation.ownerId)) return void res.status(404).json({ error: "Battery not found." });
  cancelEvaluation(evaluation.id);
  res.json({ ok: true });
});

tasksRouter.get("/runs/:id/transcript", async (req, res) => {
  const owner = await runOwner(req.params.id);
  if (!owner || !mayAccess(req, owner)) return void res.status(404).json({ error: "Attempt not found." });
  res.json({ events: await getTranscript(req.params.id, Number(req.query.after) || 0) });
});

/** The author's own verdict on one run: true_pass, false_pass, true_fail, false_fail or invalid. */
tasksRouter.put("/runs/:id/verdict", async (req, res) => {
  const owner = await runOwner(req.params.id);
  if (!owner || !mayAccess(req, owner)) return void res.status(404).json({ error: "Run not found." });
  const verdict = String(req.body?.verdict ?? "");
  if (!["true_pass", "false_pass", "true_fail", "false_fail", "invalid"].includes(verdict)) return void res.status(400).json({ error: "Choose one of the four verdicts." });
  try {
    const evaluation = await setRunVerdict(req.params.id, verdict as any, typeof req.body?.note === "string" ? req.body.note : null);
    res.json({ evaluation: strip(evaluation as any) });
  } catch (err) {
    res.status((err as any).status ?? 500).json({ error: (err as Error).message });
  }
});

/** Estimated spending per run. The admin sees every task, anyone else their own. */
tasksRouter.get("/spend", async (req, res) => {
  res.json({ spend: await getSpend(req.user!.role === "admin" ? null : req.user!.id) });
});
