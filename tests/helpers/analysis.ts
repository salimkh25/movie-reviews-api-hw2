import {
  mapAspects,
  type AnalysisMeta,
  type AnalysisResult,
  type Aspect,
  type AspectResult,
} from '../../src/modules/analysis/analysis.types';
import { ratingMismatch } from '../../src/modules/analysis/ratingMismatch';
import { Review } from '../../src/modules/reviews/review.model';

/** An analysis result where only the given aspects are mentioned. */
export function analysisResult(
  aspects: Partial<Record<Aspect, AspectResult['sentiment']>> = {},
  overrides: Partial<Omit<AnalysisResult, 'aspects'>> = {},
): AnalysisResult {
  return {
    aspects: mapAspects((aspect) => ({
      sentiment: aspects[aspect] ?? 'not_mentioned',
      quote: aspects[aspect] ? `about ${aspect}` : null,
    })),
    spoiler: { isSpoiler: false, reason: 'Nothing is revealed.' },
    overallSentiment: 'positive',
    ...overrides,
  };
}

export const META: AnalysisMeta = {
  strategy: 'basic',
  model: 'fake-model',
  latencyMs: 5,
  promptTokens: 100,
  outputTokens: 10,
  attempts: 1,
  droppedQuotes: 0,
};

/** Puts a review in the state the worker leaves it in. */
export async function markAnalyzed(reviewId: string, result: AnalysisResult): Promise<void> {
  const review = await Review.findById(reviewId).orFail();
  await Review.updateOne(
    { _id: reviewId },
    {
      'analysis.status': 'done',
      'analysis.result': result,
      'analysis.ratingMismatch': ratingMismatch(review.rating, result.overallSentiment),
      'analysis.meta': META,
      'analysis.analyzedAt': new Date(),
    },
  );
}
