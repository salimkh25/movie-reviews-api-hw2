import type { OverallSentiment } from './analysis.types';

const HIGH_RATING = 7;
const LOW_RATING = 4;

export interface RatingMismatch {
  isMismatch: boolean;
  reason: string | null;
}

/** Does the 1-10 rating contradict the text? Mixed and neutral texts can go with any rating. */
export function ratingMismatch(rating: number, overall: OverallSentiment): RatingMismatch {
  const isMismatch =
    (rating >= HIGH_RATING && overall === 'negative') || (rating <= LOW_RATING && overall === 'positive');
  return { isMismatch, reason: isMismatch ? `The rating is ${rating} out of 10, but the text is ${overall}.` : null };
}
