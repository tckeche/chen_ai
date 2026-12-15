import crypto from "node:crypto";
import { Router } from "express";
import { testAnthropicKey } from "../agents/anthropic.js";
import { testOpenAIKey } from "../agents/openai.js";
import { toUser } from "../auth.js";
import { generatePassword, hashPassword, redact } from "../crypto.js";
import { one, q } from "../db.js";
import { getRunner } from "../runner/index.js";
import { getKey, getSettings, updateSettings } from "../settings.js";

export const adminRouter = Router();

adminRouter.get("/users", async (_req, res) => {
  res.json({ users: (await q("select * from users order by role, username")).map(toUser) });
});

adminRouter.post("/users", async (req, res) => {
  const username = String(req.body?.username ?? "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username))
    return void res.status(400).json({ error: "Usernames are 3 to 32 characters: letters, numbers, dot, dash or underscore." });
  if (await one("select id from users where username = $1", [username]))
    return void res.status(400).json({ error: "That username is taken." });
  const password = generatePassword();
  const id = crypto.randomUUID();
  await q("insert into users (id, username, role, pass_hash) values ($1, $2, 'user', $3)", [id, username, hashPassword(password)]);
  res.json({ user: toUser(await one("select * from users where id = $1", [id])), password });
});

adminRouter.post("/users/:id/reset-password", async (req, res) => {
  const password = generatePassword();
  const rows = await q("update users set pass_hash = $2 where id = $1 returning id", [req.params.id, hashPassword(password)]);
  if (!rows.length) return void res.status(404).json({ error: "No such user." });
  await q("delete from sessions where user_id = $1", [req.params.id]);
  res.json({ password });
});

adminRouter.patch("/users/:id", async (req, res) => {
  if (req.params.id === req.user!.id) return void res.status(400).json({ error: "You cannot disable your own account." });
  const disabled = req.body?.disabled === true;
  const row = await one("update users set disabled = $2 where id = $1 returning *", [req.params.id, disabled]);
  if (!row) return void res.status(404).json({ error: "No such user." });
  if (disabled) await q("delete from sessions where user_id = $1", [req.params.id]);
  res.json({ user: toUser(row) });
});

adminRouter.delete("/users/:id", async (req, res) => {
  if (req.params.id === req.user!.id) return void res.status(400).json({ error: "You cannot delete your own account." });
  await q("delete from users where id = $1", [req.params.id]);
  res.json({ ok: true });
});

adminRouter.get("/settings", async (_req, res) => void res.json({ settings: await getSettings() }));
adminRouter.put("/settings", async (req, res) => void res.json({ settings: await updateSettings(req.body ?? {}) }));

adminRouter.post("/settings/test", async (req, res) => {
  const target = String(req.body?.target ?? "");
  try {
    if (target === "anthropic" || target === "openai") {
      const key = await getKey(target);
      if (!key) return void res.json({ ok: false, detail: `${target === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY"} is not set in Replit Secrets.` });
      const models = target === "anthropic" ? await testAnthropicKey(key) : await testOpenAIKey(key);
      const wanted = (await getSettings()).lineup.filter((s) => s.provider === target && s.count > 0).map((s) => s.model);
      const missing = wanted.filter((m) => !models.includes(m));
      return void res.json({
        ok: missing.length === 0,
        detail: missing.length
          ? `The key works, but it cannot see these lineup models: ${missing.join(", ")}. Pick the right names from the list.`
          : "The key works and can see every model in the lineup.",
        models,
      });
    }
    if (target === "e2b" || target === "docker") return void res.json({ ok: true, detail: await getRunner(target).selfTest() });
    res.status(400).json({ error: "Unknown test target." });
  } catch (err) {
    const keys = await Promise.all([getKey("anthropic"), getKey("openai"), getKey("e2b")]);
    res.json({ ok: false, detail: redact((err as Error).message, keys).slice(0, 400) });
  }
});
