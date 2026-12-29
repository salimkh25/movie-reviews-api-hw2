import type { ChatMessage, LLMClient } from '../../src/llm/LLMClient';

/** A fake model: answers with the given replies in order (an Error is thrown), then repeats the last one. */
export function stubLlm(...replies: (string | Error)[]): LLMClient & { calls: ChatMessage[][] } {
  const calls: ChatMessage[][] = [];
  return {
    model: 'stub',
    calls,
    async chat(messages) {
      calls.push(messages);
      const reply = replies[Math.min(calls.length, replies.length) - 1];
      if (reply instanceof Error) throw reply;
      return { content: reply, promptTokens: 100, outputTokens: 10 };
    },
  };
}
