import { loadDataset } from '../../evals/dataset';
import { ASPECTS } from '../../src/modules/analysis/analysis.types';
import { FEW_SHOT_EXAMPLES } from '../../src/modules/analysis/prompts';
import { ratingMismatch } from '../../src/modules/analysis/ratingMismatch';
import { createReviewSchema } from '../../src/modules/reviews/reviews.schemas';

const dev = loadDataset('dev');
const test = loadDataset('test');
const all = [...dev, ...test];

describe('evaluation dataset', () => {
  it('has 20 cases for tuning and 40 for the final measurement', () => {
    expect([dev.length, test.length]).toEqual([20, 40]);
  });

  it('never repeats a review, also not one the model was shown as an example', () => {
    const texts = [...all.map((c) => c.text), ...FEW_SHOT_EXAMPLES.map((e) => e.review)];
    expect(new Set(texts).size).toBe(texts.length);
    expect(new Set(all.map((c) => c.id)).size).toBe(all.length);
  });

  it.each(all)(
    '$id is a review the API would accept, with a consistent mismatch label',
    ({ rating, text, expected }) => {
      expect(createReviewSchema.parse({ rating, text })).toEqual({ rating, text });
      expect(expected.isMismatch).toBe(ratingMismatch(rating, expected.overallSentiment).isMismatch);
    },
  );

  it.each(ASPECTS)('tests every kind of opinion on %s', (aspect) => {
    const count = (sentiment: string) => test.filter((c) => c.expected.aspects[aspect] === sentiment).length;
    expect(count('positive')).toBeGreaterThanOrEqual(5);
    expect(count('negative')).toBeGreaterThanOrEqual(5);
    expect(count('mixed')).toBeGreaterThanOrEqual(3);
  });

  it('tests enough spoilers and mismatches', () => {
    expect(test.filter((c) => c.expected.isSpoiler).length).toBeGreaterThanOrEqual(10);
    expect(test.filter((c) => c.expected.isMismatch).length).toBeGreaterThanOrEqual(8);
  });

  it.each(['sarcasm', 'negation', 'injection', 'hebrew', 'short', 'long', 'no_aspects', 'premise_not_spoiler'])(
    'tests the edge case "%s" at least twice',
    (tag) => {
      expect(test.filter((c) => c.tags.includes(tag)).length).toBeGreaterThanOrEqual(2);
    },
  );
});
