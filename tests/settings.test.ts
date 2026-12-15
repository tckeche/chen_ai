import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

let initDb: typeof import("../server/db.js").initDb;
let q: typeof import("../server/db.js").q;
let seedDefaultSettings: typeof import("../server/settings.js").seedDefaultSettings;
let getSettings: typeof import("../server/settings.js").getSettings;

beforeAll(async () => {
  process.env.CHEN_SECRET = "test-secret-test-secret-test-secret-1234";
  process.env.DATABASE_URL = "";
  process.env.ANTHROPIC_API_KEY = "";
  process.env.OPENAI_API_KEY = "";
  process.env.E2B_API_KEY = "";
  process.env.CHEN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "chen-settings-test-"));

  ({ initDb, q } = await import("../server/db.js"));
  ({ seedDefaultSettings, getSettings } = await import("../server/settings.js"));
  await initDb();
});

describe("default settings setup", () => {
  it("seeds intended non-secret defaults once and preserves saved choices", async () => {
    await seedDefaultSettings();
    const first = await getSettings();
    expect(first.runner).toBe("e2b");
    expect(first.lineup.map(({ slot, count, stage }) => [slot, count, stage])).toEqual([
      ["luna", 4, 1],
      ["haiku", 4, 1],
      ["sol", 8, 2],
      ["opus", 4, 3],
    ]);
    expect(first.analyst).toEqual({ provider: "openai", model: "gpt-6-sol" });
    expect(first.limits).toEqual({ maxTurns: 150, concurrency: 4, maxAgentMinutes: 60 });
    expect(first.keys).toEqual({
      anthropic: { set: false, hint: null },
      openai: { set: false, hint: null },
      e2b: { set: false, hint: null },
    });
    expect((await q<{ key: string }>("select key from settings order by key")).map(({ key }) => key)).toEqual([
      "analyst",
      "ladder",
      "limits",
      "runner",
    ]);

    await q("update settings set value = $2::jsonb where key = $1", ["runner", JSON.stringify("mock")]);
    await q("update settings set value = $2::jsonb where key = $1", [
      "limits",
      JSON.stringify({ maxTurns: 20, concurrency: 2, maxAgentMinutes: 15 }),
    ]);
    await seedDefaultSettings();

    const afterRestart = await getSettings();
    expect(afterRestart.runner).toBe("mock");
    expect(afterRestart.limits).toEqual({ maxTurns: 20, concurrency: 2, maxAgentMinutes: 15 });
  });
});
