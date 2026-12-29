import { z } from 'zod/v4';
import { LLMError } from '../../llm/LLMClient';
import { ASPECT_SENTIMENTS, OVERALL_SENTIMENTS, mapAspects, type AnalysisResult } from './analysis.types';
import { groundQuote } from './groundQuote';

// The model writes fields in this order, so the evidence comes before each verdict.
const aspectSchema = z.object({ quote: z.string(), sentiment: z.enum(ASPECT_SENTIMENTS) });

const llmOutputSchema = z.object({
  ...mapAspects(() => aspectSchema),
  spoiler: z.object({ reason: z.string().trim().min(1), isSpoiler: z.boolean() }),
  overallSentiment: z.enum(OVERALL_SENTIMENTS),
});

export type LlmOutput = z.infer<typeof llmOutputSchema>;

/** Sent to the model as the required output format. */
export const LLM_JSON_SCHEMA = z.toJSONSchema(llmOutputSchema) as Record<string, unknown>;

/** The model's answer is untrusted input: anything that doesn't match the schema is rejected. */
export function parseLlmOutput(content: string): LlmOutput {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    throw new LLMError('INVALID_RESPONSE', 'The answer is not valid JSON');
  }
  const parsed = llmOutputSchema.safeParse(json);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.') || 'answer'}: ${i.message}`).join('; ');
    throw new LLMError('INVALID_RESPONSE', `The answer does not match the schema (${problems})`);
  }
  return parsed.data;
}

/** Keeps only claims backed by a quote that really appears in the review. */
export function toAnalysisResult(output: LlmOutput, text: string): { result: AnalysisResult; droppedQuotes: number } {
  let droppedQuotes = 0;
  const aspects = mapAspects((aspect): AnalysisResult['aspects'][typeof aspect] => {
    const { sentiment, quote } = output[aspect];
    if (sentiment === 'not_mentioned') return { sentiment, quote: null };
    const grounded = groundQuote(text, quote);
    if (grounded === null) {
      droppedQuotes += 1;
      return { sentiment: 'not_mentioned', quote: null };
    }
    return { sentiment, quote: grounded };
  });
  const { isSpoiler, reason } = output.spoiler;
  return {
    result: { aspects, spoiler: { isSpoiler, reason }, overallSentiment: output.overallSentiment },
    droppedQuotes,
  };
}
