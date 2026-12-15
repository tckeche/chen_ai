import type { ModelPrice } from "../shared/types.js";

// List prices in US dollars per million tokens, as published in late 2026. They are used only to
// estimate spending on the Spending page; the providers' own bills are the real figures.
// Claude prices are Anthropic's. The GPT-6 prices come from coverage of OpenAI's launch post.
const PRICES: ModelPrice[] = [
  { model: "claude-haiku-5-5", input: 0.1, cached: 0.01, output: 0.5 },
  { model: "claude-opus-5-5", input: 4, cached: 0.2, output: 20 },
  { model: "claude-sonnet-5-5", input: 2, cached: 0.1, output: 10 },
  { model: "gpt-6-luna", input: 0.1, cached: 0.01, output: 0.5 },
  { model: "gpt-6-sol", input: 2, cached: 0.2, output: 10 },
  { model: "gpt-6-astra", input: 10, cached: 1, output: 50 },
];

/** E2B bills the size a sandbox was given, for every second it is up. */
const E2B_PER_CPU_SECOND = 0.000014;
const E2B_PER_GIB_SECOND = 0.0000045;

export const priceList = (): ModelPrice[] => PRICES;

/** The price for a model id. A dated or suffixed id ("gpt-6-sol-2026-09-22") uses its family's price. */
export function priceOf(model: string): ModelPrice | null {
  return PRICES.find((p) => p.model === model) ?? PRICES.find((p) => model.startsWith(p.model)) ?? null;
}

/** Dollars for one conversation. `input` includes the cached tokens. Null when the model has no price. */
export function tokenCost(model: string, input: number, cached: number, output: number): number | null {
  if (model.startsWith("mock-")) return 0;
  const price = priceOf(model);
  if (!price) return null;
  const fresh = Math.max(0, input - cached);
  return (fresh * price.input + cached * price.cached + output * price.output) / 1_000_000;
}

export function sandboxCost(runner: string, seconds: number, cpus: number | null, memoryMb: number | null): number {
  if (runner !== "e2b" || seconds <= 0) return 0;
  return ((cpus ?? 2) * E2B_PER_CPU_SECOND + ((memoryMb ?? 1024) / 1024) * E2B_PER_GIB_SECOND) * seconds;
}
