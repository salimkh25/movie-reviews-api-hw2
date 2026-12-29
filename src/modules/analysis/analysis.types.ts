export const ASPECTS = ['acting', 'plot', 'directing', 'cinematography', 'music'] as const;
export const ASPECT_SENTIMENTS = ['positive', 'negative', 'mixed', 'not_mentioned'] as const;
export const OVERALL_SENTIMENTS = ['positive', 'negative', 'mixed', 'neutral'] as const;
export const STRATEGIES = ['rules', 'basic', 'few_shot', 'steps'] as const;

export type Aspect = (typeof ASPECTS)[number];
export type AspectSentiment = (typeof ASPECT_SENTIMENTS)[number];
export type OverallSentiment = (typeof OVERALL_SENTIMENTS)[number];
export type Strategy = (typeof STRATEGIES)[number];

export interface AspectResult {
  sentiment: AspectSentiment;
  /** Copied from the review itself; null when the aspect is not mentioned. */
  quote: string | null;
}

export interface AnalysisResult {
  aspects: Record<Aspect, AspectResult>;
  spoiler: { isSpoiler: boolean; reason: string };
  overallSentiment: OverallSentiment;
}

export interface AnalysisMeta {
  strategy: Strategy;
  /** null when no model was used */
  model: string | null;
  latencyMs: number;
  promptTokens: number;
  outputTokens: number;
  attempts: number;
  /** Claims removed because their quote is not in the review. */
  droppedQuotes: number;
}

/** Every version of the analysis (keywords or LLM) implements this, so switching is configuration only. */
export interface ReviewAnalyzer {
  readonly strategy: Strategy;
  analyze(text: string): Promise<{ result: AnalysisResult; meta: AnalysisMeta }>;
}

/** Builds one value per aspect. */
export function mapAspects<T>(value: (aspect: Aspect) => T): Record<Aspect, T> {
  return Object.fromEntries(ASPECTS.map((aspect) => [aspect, value(aspect)])) as Record<Aspect, T>;
}
