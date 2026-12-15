import type { Effort, Provider } from "../../shared/types.js";

export interface ToolCall {
  id: string;
  command: string | null; // null when the model sent something that is not a command
  restart: boolean;
}

export interface Turn {
  text: string;
  calls: ToolCall[];
  /** tools: wants commands run. done: finished talking. refused or cut: the provider stopped it. */
  stop: "tools" | "done" | "refused" | "cut";
}

export interface SendInput {
  text?: string;
  results?: { id: string; output: string }[];
}

/** One conversation with one model. The loop in loop.ts is the same for every provider. */
export interface ModelSession {
  send(input: SendInput): Promise<Turn>;
  /** Token counts so far. `input` includes `cached`, the part re-read from the provider's cache at a lower price. */
  usage: { input: number; output: number; cached: number };
}

export interface SessionOptions {
  provider: Provider;
  model: string;
  effort: Effort;
  system: string;
  apiKey: string | null;
}

export class MissingKeyError extends Error {}
