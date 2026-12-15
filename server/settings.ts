import type { LineupSlot, Settings, SettingsUpdate } from "../shared/types.js";
import { DEFAULT_LINEUP } from "./engine/ladder.js";

export { DEFAULT_LINEUP };
import { j, one, q } from "./db.js";

export type KeyName = "anthropic" | "openai" | "e2b";
const KEY_NAMES: KeyName[] = ["anthropic", "openai", "e2b"];
const ENV_KEYS: Record<KeyName, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  e2b: "E2B_API_KEY",
};

/**
 * The ladder is stored under its own key. An older "lineup" row (2 Haiku, 2 Luna, 2 Sol, 1 Opus,
 * 1 Astra) may still sit in the database from before Realm's ladder was built in; it is ignored.
 */
const DEFAULTS = {
  runner: "e2b" as Settings["runner"],
  ladder: DEFAULT_LINEUP,
  analyst: { provider: "openai", model: "gpt-6-sol" } as Settings["analyst"],
  limits: { maxTurns: 150, concurrency: 4, maxAgentMinutes: 60 },
};

/** Fill only missing non-secret settings; existing production choices remain authoritative. */
export async function seedDefaultSettings(): Promise<void> {
  for (const [key, value] of Object.entries(DEFAULTS)) {
    await q(
      "insert into settings (key, value) values ($1, $2::jsonb) on conflict (key) do nothing",
      [key, j(value)],
    );
  }
}

async function read<T>(key: string, fallback: T): Promise<T> {
  const row = await one<{ value: T }>("select value from settings where key = $1", [key]);
  return row ? row.value : fallback;
}
async function write(key: string, value: unknown): Promise<void> {
  await q(
    "insert into settings (key, value) values ($1, $2::jsonb) on conflict (key) do update set value = excluded.value",
    [key, j(value)],
  );
}

/** Provider keys come only from environment variables. Never send them to a client or log. */
export async function getKey(name: KeyName): Promise<string | null> {
  return process.env[ENV_KEYS[name]]?.trim() || null;
}

/** The stored model ids and efforts, laid over the fixed ladder so its shape can never drift. */
async function readLineup(): Promise<LineupSlot[]> {
  const stored = await read<Partial<LineupSlot>[]>("ladder", []);
  return DEFAULT_LINEUP.map((slot) => {
    const saved = Array.isArray(stored) ? stored.find((s) => s?.slot === slot.slot) : undefined;
    return { ...slot, provider: saved?.provider ?? slot.provider, model: saved?.model || slot.model, effort: saved?.effort ?? slot.effort };
  });
}

export async function getSettings(): Promise<Settings> {
  const keys = {} as Settings["keys"];
  for (const name of KEY_NAMES) {
    const key = await getKey(name);
    keys[name] = { set: !!key, hint: null };
  }
  return {
    keys,
    runner: await read("runner", DEFAULTS.runner),
    lineup: await readLineup(),
    analyst: await read("analyst", DEFAULTS.analyst),
    limits: { ...DEFAULTS.limits, ...(await read("limits", {})) },
  };
}

const clamp = (n: unknown, lo: number, hi: number, fallback: number) =>
  Number.isFinite(Number(n)) ? Math.min(hi, Math.max(lo, Math.round(Number(n)))) : fallback;

export async function updateSettings(update: SettingsUpdate): Promise<Settings> {
  if (update.runner && ["docker", "e2b", "mock"].includes(update.runner)) await write("runner", update.runner);
  if (Array.isArray(update.lineup)) {
    // Realm fixes which models run and how many times. Only the model id and effort can change.
    const current = await readLineup();
    const lineup = current.map((slot) => {
      const wanted = update.lineup!.find((u) => u?.slot === slot.slot);
      if (!wanted) return slot;
      const model = String(wanted.model ?? "").trim().slice(0, 100);
      const provider = model.startsWith("mock-") ? "mock" : DEFAULT_LINEUP.find((d) => d.slot === slot.slot)!.provider;
      return {
        ...slot,
        provider: provider as LineupSlot["provider"],
        model: model || slot.model,
        effort: (["low", "medium", "high"].includes(wanted.effort) ? wanted.effort : slot.effort) as LineupSlot["effort"],
      };
    });
    await write("ladder", lineup);
  }
  if (update.analyst && (update.analyst.model?.trim() || update.analyst.provider === "mock")) await write("analyst", { provider: update.analyst.provider, model: (update.analyst.model ?? "").trim() });
  if (update.limits) {
    const current = (await getSettings()).limits;
    await write("limits", {
      maxTurns: clamp(update.limits.maxTurns, 1, 1000, current.maxTurns),
      concurrency: clamp(update.limits.concurrency, 1, 32, current.concurrency),
      maxAgentMinutes: clamp(update.limits.maxAgentMinutes, 1, 720, current.maxAgentMinutes),
    });
  }
  return getSettings();
}
