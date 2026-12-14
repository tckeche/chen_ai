import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import type { User } from "../shared/types.js";
import { config } from "./config.js";
import { generatePassword, hashPassword, newToken, sha256, verifyPassword } from "./crypto.js";
import { iso, one, q } from "./db.js";

const COOKIE = "chen_sid";
const SESSION_DAYS = 14;

export const toUser = (row: any): User => ({
  id: row.id,
  username: row.username,
  role: row.role,
  disabled: row.disabled,
  createdAt: iso(row.created_at)!,
  lastLoginAt: iso(row.last_login_at),
});

declare module "express-serve-static-core" {
  interface Request {
    user?: User;
  }
}

/** Creates the superadmin on first start. Its password comes from ADMIN_PASSWORD, or is generated and printed once. */
export async function ensureAdmin(): Promise<void> {
  const existing = await one("select id from users where role = 'admin' limit 1");
  if (existing) return;
  const password = config.adminPassword ?? generatePassword();
  await q("insert into users (id, username, role, pass_hash) values ($1, $2, 'admin', $3)", [
    crypto.randomUUID(), config.adminUsername, hashPassword(password),
  ]);
  if (!config.adminPassword) {
    console.log(`\nFirst start: superadmin created.\n  username: ${config.adminUsername}\n  password: ${password}\nThis is shown once. Set ADMIN_PASSWORD to choose your own.\n`);
  } else console.log(`Superadmin "${config.adminUsername}" created from ADMIN_PASSWORD.`);
}

// Ten wrong passwords for one username or one address in 15 minutes locks that pair out for the rest of the window.
const failures = new Map<string, { count: number; until: number }>();
const WINDOW_MS = 15 * 60 * 1000;
function blocked(key: string): boolean {
  const f = failures.get(key);
  if (f && f.until < Date.now()) failures.delete(key);
  return (failures.get(key)?.count ?? 0) >= 10;
}
function fail(key: string): void {
  const f = failures.get(key) ?? { count: 0, until: Date.now() + WINDOW_MS };
  f.count++;
  failures.set(key, f);
}

export async function attachUser(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const token = req.cookies?.[COOKIE];
  if (token) {
    const row = await one(
      "select u.* from sessions s join users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now() and not u.disabled",
      [sha256(token)],
    );
    if (row) req.user = toUser(row);
  }
  next();
}

export function requireUser(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) return void res.status(401).json({ error: "Please sign in." });
  next();
}
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) return void res.status(401).json({ error: "Please sign in." });
  if (req.user.role !== "admin") return void res.status(403).json({ error: "Only the administrator can do that." });
  next();
}

/** Browsers send Origin on cross-site writes. Refuse any write whose Origin is not this site. */
export function sameOrigin(req: Request, res: Response, next: NextFunction): void {
  const origin = req.get("origin");
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && origin) {
    const host = req.get("x-forwarded-host") ?? req.get("host");
    if (new URL(origin).host !== host && !(!config.isProd && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(new URL(origin).host)))
      return void res.status(403).json({ error: "That request came from another site." });
  }
  next();
}

export const authRouter = Router();

authRouter.post("/login", async (req, res) => {
  const username = String(req.body?.username ?? "").trim().toLowerCase();
  const password = String(req.body?.password ?? "").trim();
  const keys = [`u:${username}`, `ip:${req.ip}`];
  if (keys.some(blocked)) return void res.status(429).json({ error: "Too many wrong attempts. Wait 15 minutes and try again." });
  const row = await one("select * from users where username = $1", [username]);
  // Hash even when the user does not exist, so timing does not reveal which usernames are real.
  const ok = verifyPassword(password, row?.pass_hash ?? hashPassword("placeholder")) && !!row && !row.disabled;
  if (!ok) {
    keys.forEach(fail);
    return void res.status(401).json({ error: "Wrong username or password." });
  }
  const token = newToken();
  await q("delete from sessions where expires_at < now()");
  await q(`insert into sessions (token_hash, user_id, expires_at) values ($1, $2, now() + interval '${SESSION_DAYS} days')`, [sha256(token), row.id]);
  await q("update users set last_login_at = now() where id = $1", [row.id]);
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: config.isProd, maxAge: SESSION_DAYS * 86400_000, path: "/" });
  res.json({ user: toUser({ ...row, last_login_at: new Date() }) });
});

authRouter.post("/logout", async (req, res) => {
  const token = req.cookies?.[COOKIE];
  if (token) await q("delete from sessions where token_hash = $1", [sha256(token)]);
  res.clearCookie(COOKIE, { path: "/" });
  res.json({ ok: true });
});

authRouter.get("/me", requireUser, (req, res) => void res.json({ user: req.user }));
