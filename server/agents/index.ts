import { getKey } from "../settings.js";
import { anthropicSession } from "./anthropic.js";
import { mockSession } from "./mock.js";
import { openaiSession } from "./openai.js";
import { MissingKeyError, type ModelSession, type SessionOptions } from "./types.js";

export async function createSession(opts: Omit<SessionOptions, "apiKey">): Promise<ModelSession> {
  if (opts.provider === "mock") return mockSession({ ...opts, apiKey: null });
  const apiKey = await getKey(opts.provider);
  if (!apiKey) {
    const name = opts.provider === "anthropic" ? "Anthropic" : "OpenAI";
    throw new MissingKeyError(`No ${name} API key is saved. Add it in Settings.`);
  }
  return opts.provider === "anthropic" ? anthropicSession({ ...opts, apiKey }) : openaiSession({ ...opts, apiKey });
}
