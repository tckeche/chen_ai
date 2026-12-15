import OpenAI from "openai";
import type { ModelSession, SendInput, SessionOptions, Turn } from "./types.js";

const BASH_TOOL: OpenAI.Responses.FunctionTool = {
  type: "function",
  name: "bash",
  description:
    "Run one bash command in the task container and get back its combined stdout and stderr with the exit code. Each call is a fresh shell, so cd and exported variables do not carry over.",
  strict: true,
  parameters: {
    type: "object",
    properties: { command: { type: "string", description: "The bash command to run." } },
    required: ["command"],
    additionalProperties: false,
  },
};

/** OpenAI models through the Responses API. The server keeps the conversation; we send only what is new. */
export function openaiSession(opts: SessionOptions): ModelSession {
  const client = new OpenAI({ apiKey: opts.apiKey!, maxRetries: 4 });
  const usage = { input: 0, output: 0, cached: 0 };
  let previous: string | undefined;

  return {
    usage,
    async send(input: SendInput): Promise<Turn> {
      const items: OpenAI.Responses.ResponseInputItem[] = [];
      for (const r of input.results ?? []) items.push({ type: "function_call_output", call_id: r.id, output: r.output || "(no output)" });
      if (input.text) items.push({ role: "user", content: input.text });

      const response = await client.responses.create({
        model: opts.model,
        instructions: opts.system,
        input: items,
        tools: [BASH_TOOL],
        reasoning: { effort: opts.effort },
        previous_response_id: previous,
        store: true,
      });
      previous = response.id;
      usage.input += response.usage?.input_tokens ?? 0;
      usage.output += response.usage?.output_tokens ?? 0;
      usage.cached += response.usage?.input_tokens_details?.cached_tokens ?? 0;

      const calls = response.output
        .filter((item): item is OpenAI.Responses.ResponseFunctionToolCall => item.type === "function_call")
        .map((item) => {
          let command: string | null = null;
          try {
            const args = JSON.parse(item.arguments) as { command?: unknown };
            if (typeof args.command === "string") command = args.command;
          } catch {
            /* reported back to the model as a bad call */
          }
          return { id: item.call_id, command, restart: false };
        });
      const refused = response.output.some(
        (item) => item.type === "message" && item.content.some((c) => c.type === "refusal"),
      );
      const stop: Turn["stop"] = refused ? "refused" : calls.length ? "tools" : response.status === "incomplete" ? "cut" : "done";
      return { text: (response.output_text ?? "").trim(), calls, stop };
    },
  };
}

export async function testOpenAIKey(apiKey: string): Promise<string[]> {
  const client = new OpenAI({ apiKey, maxRetries: 1 });
  const ids: string[] = [];
  for await (const model of client.models.list()) ids.push(model.id);
  return ids.sort();
}
