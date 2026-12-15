import Anthropic from "@anthropic-ai/sdk";
import type { ModelSession, SendInput, SessionOptions, Turn } from "./types.js";

/** Claude through the Messages API, with the built-in bash tool and a loop we host ourselves. */
export function anthropicSession(opts: SessionOptions): ModelSession {
  const client = new Anthropic({ apiKey: opts.apiKey!, maxRetries: 4 });
  const messages: Anthropic.MessageParam[] = [];
  const usage = { input: 0, output: 0, cached: 0 };

  return {
    usage,
    async send(input: SendInput): Promise<Turn> {
      const content: Anthropic.ContentBlockParam[] = [];
      // Every tool_use must be answered in the very next user message, before any text.
      for (const r of input.results ?? []) content.push({ type: "tool_result", tool_use_id: r.id, content: r.output || "(no output)" });
      if (input.text) content.push({ type: "text", text: input.text });
      const outgoing: Anthropic.MessageParam[] = [...messages, { role: "user", content }];

      const message = await client.messages
        .stream({
          model: opts.model,
          max_tokens: 32000,
          system: opts.system,
          tools: [{ type: "bash_20250124", name: "bash" }],
          thinking: { type: "adaptive" },
          output_config: { effort: opts.effort },
          cache_control: { type: "ephemeral" }, // the growing transcript is re-read from cache each turn
          messages: outgoing,
        })
        .finalMessage();

      usage.input +=
        message.usage.input_tokens + (message.usage.cache_creation_input_tokens ?? 0) + (message.usage.cache_read_input_tokens ?? 0);
      usage.output += message.usage.output_tokens;
      usage.cached += message.usage.cache_read_input_tokens ?? 0;
      // The whole content goes back, thinking blocks included, or the next request is rejected.
      messages.push(outgoing[outgoing.length - 1], { role: "assistant", content: message.content });

      const text = message.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("\n").trim();
      const calls = message.content
        .filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use")
        .map((b) => {
          const args = (b.input ?? {}) as { command?: unknown; restart?: unknown };
          return { id: b.id, command: typeof args.command === "string" ? args.command : null, restart: args.restart === true };
        });
      const stop: Turn["stop"] =
        message.stop_reason === "refusal" ? "refused" : calls.length ? "tools" : message.stop_reason === "max_tokens" ? "cut" : "done";
      return { text, calls, stop };
    },
  };
}

export async function testAnthropicKey(apiKey: string): Promise<string[]> {
  const client = new Anthropic({ apiKey, maxRetries: 1 });
  const ids: string[] = [];
  for await (const model of client.models.list({ limit: 100 })) ids.push(model.id);
  return ids;
}
