import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const isProd = process.env.NODE_ENV === "production";
const dataDir = path.resolve(process.env.CHEN_DATA_DIR ?? "data");

/** The secret that encrypts stored API keys. Required in production; generated once for local use. */
function loadSecret(): string {
  const fromEnv = process.env.CHEN_SECRET?.trim();
  if (fromEnv) {
    if (fromEnv.length < 32) throw new Error("CHEN_SECRET must be at least 32 characters.");
    return fromEnv;
  }
  if (isProd) throw new Error("CHEN_SECRET is not set. Add a 32+ character random value to your secrets.");
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, "dev-secret");
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
  return fs.readFileSync(file, "utf8").trim();
}

export const config = {
  isProd,
  port: Number(process.env.PORT ?? 5000),
  dataDir,
  databaseUrl: process.env.DATABASE_URL?.trim() || null,
  secret: loadSecret(),
  adminUsername: (process.env.ADMIN_USERNAME ?? "admin").trim().toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD?.trim() || null,
  defaultRunner: (process.env.CHEN_RUNNER ?? "docker") as "docker" | "e2b" | "mock",
  maxUploadBytes: 200 * 1024 * 1024,
};
