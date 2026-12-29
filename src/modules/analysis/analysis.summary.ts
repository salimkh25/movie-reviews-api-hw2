import { Types } from 'mongoose';
import { Review } from '../reviews/review.model';
import { ASPECTS, mapAspects, type Aspect, type AspectSentiment } from './analysis.types';

export interface AspectCounts {
  positive: number;
  negative: number;
  mixed: number;
  notMentioned: number;
  /** For display, e.g. "Acting: 14 positive, 3 negative" */
  text: string;
}

export interface AnalysisSummary {
  totalReviews: number;
  /** Reviews still waiting, or whose analysis failed, are not part of the counts below. */
  analyzedReviews: number;
  spoilerReviews: number;
  mismatchedReviews: number;
  aspects: Record<Aspect, AspectCounts>;
}

const countIf = (condition: unknown) => ({ $sum: { $cond: [condition, 1, 0] } });
const done = { $eq: ['$analysis.status', 'done'] };
const doneAnd = (field: string, value: unknown) => ({ $and: [done, { $eq: [`$analysis.${field}`, value] }] });

/** Calculated on every read of the movie details, so it is never out of date. */
export async function summarizeMovieAnalysis(movieId: string): Promise<AnalysisSummary> {
  const perAspect = ASPECTS.flatMap((aspect) =>
    (['positive', 'negative', 'mixed', 'not_mentioned'] satisfies AspectSentiment[]).map((sentiment) => [
      `${aspect}_${sentiment}`,
      countIf(doneAnd(`result.aspects.${aspect}.sentiment`, sentiment)),
    ]),
  );
  const [counts] = await Review.aggregate<Record<string, number>>([
    { $match: { movie: new Types.ObjectId(movieId) } },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        analyzed: countIf(done),
        spoilers: countIf(doneAnd('result.spoiler.isSpoiler', true)),
        mismatches: countIf(doneAnd('ratingMismatch.isMismatch', true)),
        ...Object.fromEntries(perAspect),
      },
    },
  ]);
  const count = (key: string) => counts?.[key] ?? 0;
  return {
    totalReviews: count('total'),
    analyzedReviews: count('analyzed'),
    spoilerReviews: count('spoilers'),
    mismatchedReviews: count('mismatches'),
    aspects: mapAspects((aspect) => {
      const positive = count(`${aspect}_positive`);
      const negative = count(`${aspect}_negative`);
      const mixed = count(`${aspect}_mixed`);
      const notMentioned = count(`${aspect}_not_mentioned`);
      return { positive, negative, mixed, notMentioned, text: describe(aspect, { positive, negative, mixed }) };
    }),
  };
}

function describe(aspect: Aspect, counts: Record<string, number>): string {
  const parts = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([name, n]) => `${n} ${name}`);
  return `${aspect[0].toUpperCase()}${aspect.slice(1)}: ${parts.join(', ') || 'not mentioned'}`;
}
