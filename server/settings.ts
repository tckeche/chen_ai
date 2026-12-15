import type { LineupSlot, Settings, SettingsUpdate } from "../shared/types.js";
import { j, one, q } from "./db.js";

export type KeyName = "anthropic" | "openai" | "e2b";
const KEY_NAMES: KeyName[] = ["anthropic", "openai", "e2b"];
const ENV_KEYS: Record<KeyName, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  e2b: "E2B_API_KEY",
};

/** Weakest first, the order Tamuka named: 2 Haiku, 2 Luna, 2 Sol, 1 Opus, 1 Astra. */
export const DEFAULT_LINEUP: LineupSlot[] = [
  { slot: "haiku", label: "Haiku", provider: "anthropic", model: "claude-haiku-5-5", count: 2, effort: "medium" },
  { slot: "luna", label: "Luna", provider: "openai", model: "gpt-6-luna", count: 2, effort: "medium" },
  { slot: "sol", label: "Sol", provider: "openai", model: "gpt-6-sol", count: 2, effort: "medium" },
  { slot: "opus", label: "Opus", provider: "anthropic", model: "claude-opus-5-5", count: 1, effort: "medium" },
  { slot: "astra", label: "Astra", provider: "openai", model: "gpt-6-astra", count: 1, effort: "medium" },
];

const DEFAULTS = {
  runner: "e2b" as Settings["runner"],
  lineup: DEFAULT_LINEUP,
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

export async function getSettings(): Promise<Settings> {
  const keys = {} as Settings["keys"];
  for (const name of KEY_NAMES) {
    const key = await getKey(name);
    keys[name] = { set: !!key, hint: null };
  }
  return {
    keys,
    runner: await read("runner", DEFAULTS.runner),
    lineup: await read("lineup", DEFAULTS.lineup),
    analyst: await read("analyst", DEFAULTS.analyst),
    limits: { ...DEFAULTS.limits, ...(await read("limits", {})) },
  };
}

const clamp = (n: unknown, lo: number, hi: number, fallback: number) =>
  Number.isFinite(Number(n)) ? Math.min(hi, Math.max(lo, Math.round(Number(n)))) : fallback;

export async function updateSettings(update: SettingsUpdate): Promise<Settings> {
  if (update.runner && ["docker", "e2b", "mock"].includes(update.runner)) await write("runner", update.runner);
  if (update.lineup) {
    const seen = new Set<string>();
    const lineup = update.lineup.slice(0, 12).map((s, i) => {
      let slot = String(s.slot || s.label || `slot-${i + 1}`).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32) || `slot-${i + 1}`;
      while (seen.has(slot)) slot += "-x";
      seen.add(slot);
      return {
        slot,
        label: String(s.label || slot).slice(0, 40),
        provider: (["anthropic", "openai", "mock"].includes(s.provider) ? s.provider : "mock") as LineupSlot["provider"],
        model: String(s.model ?? "").trim().slice(0, 100),
        count: clamp(s.count, 0, 5, 1),
        effort: (["low", "medium", "high"].includes(s.effort) ? s.effort : "medium") as LineupSlot["effort"],
      };
    });
    await write("lineup", lineup);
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
