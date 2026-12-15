import cookieParser from "cookie-parser";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { attachUser, authRouter, ensureAdmin, requireAdmin, requireUser, sameOrigin } from "./auth.js";
import { config } from "./config.js";
import { initDb } from "./db.js";
import { failInterrupted } from "./engine/store.js";
import { adminRouter } from "./routes/admin.js";
import { seedDefaultSettings } from "./settings.js";
import { tasksRouter } from "./routes/tasks.js";

export async function createApp() {
  await initDb();
  await seedDefaultSettings();
  await ensureAdmin();
  await failInterrupted();

  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "same-origin");
    next();
  });
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use("/api", sameOrigin, attachUser);

  app.get("/api/health", (_req, res) => void res.json({ ok: true }));
  app.use("/api/auth", authRouter);
  app.use("/api/admin", requireAdmin, adminRouter);
  app.use("/api", requireUser, tasksRouter);
  app.use("/api", (_req, res) => void res.status(404).json({ error: "No such endpoint." }));

  // The built web app, with every other path falling through to it so page reloads work.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const web = [path.resolve(here, "../web"), path.resolve(here, "../dist/web")].find((p) => fs.existsSync(path.join(p, "index.html")) && p.includes("dist"));
  if (web) {
    app.use(express.static(web, { index: false, maxAge: "1h" }));
    app.use((_req, res) => void res.sendFile(path.join(web, "index.html")));
  }

  // Errors never carry request bodies or keys to the log, only the message.
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error("request failed:", err.message);
    res.status(500).json({ error: "Something went wrong on the server." });
  });
  return app;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  createApp()
    .then((app) => app.listen(config.port, "0.0.0.0", () => console.log(`Chen-AI is listening on port ${config.port}`)))
    .catch((err) => {
      console.error("Chen-AI could not start:", err.message);
      process.exit(1);
    });
}
