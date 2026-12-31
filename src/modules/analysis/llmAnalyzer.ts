import { LLMError, type ChatMessage, type LLMClient } from '../../llm/LLMClient';
import type { ReviewAnalyzer } from './analysis.types';
import { LLM_JSON_SCHEMA, parseLlmOutput, toAnalysisResult } from './llmOutput';
import { buildMessages, type LlmStrategy } from './prompts';

const MAX_ATTEMPTS = 2;

/**
 * Versions B and C: one model call returns every field. An invalid answer gets one more try that includes
 * the error, because at temperature 0 asking the same question again would give the same answer.
 */
export function createLlmAnalyzer(client: LLMClient, strategy: LlmStrategy): ReviewAnalyzer {
  return {
    strategy,
    async analyze(text) {
      const startedAt = performance.now();
      let messages = buildMessages(strategy, text);
      let promptTokens = 0;
      let outputTokens = 0;

      for (let attempts = 1; ; attempts += 1) {
        let content = '';
        try {
          const reply = await client.chat(messages, LLM_JSON_SCHEMA);
          content = reply.content;
          promptTokens += reply.promptTokens;
          outputTokens += reply.outputTokens;
          const { result, droppedQuotes } = toAnalysisResult(parseLlmOutput(content), text);
          const latencyMs = Math.round(performance.now() - startedAt);
          return {
            result,
            meta: { strategy, model: client.model, latencyMs, promptTokens, outputTokens, attempts, droppedQuotes },
          };
        } catch (err) {
          const canRetry = err instanceof LLMError && err.code === 'INVALID_RESPONSE' && attempts < MAX_ATTEMPTS;
          if (!canRetry) throw err;
          messages = [...messages, ...correction(content, err.message)];
        }
      }
    },
  };
}

function correction(content: string, problem: string): ChatMessage[] {
  return [
    { role: 'assistant', content },
    { role: 'user', content: `Your answer was rejected: ${problem}. Answer again with JSON that matches the schema.` },
  ];
}
