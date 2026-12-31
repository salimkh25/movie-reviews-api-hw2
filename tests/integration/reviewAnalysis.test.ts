import { Types } from 'mongoose';
import { Review } from '../../src/modules/reviews/review.model';
import { getReviewById, listReviewsForMovie, updateReview } from '../../src/modules/reviews/reviews.service';
import { useTestDb } from '../helpers/db';
import { analysisResult, markAnalyzed } from '../helpers/analysis';
import { createUser, seedMovie, seedReview } from '../helpers/factories';

useTestDb();

const PENDING = {
  status: 'pending',
  aspects: null,
  spoiler: null,
  ratingMismatch: null,
  strategy: null,
  model: null,
  analyzedAt: null,
};

async function reviewWithRating(rating: number) {
  const { actor } = await createUser();
  const movie = await seedMovie(actor);
  return { actor, movie, review: await seedReview(movie.id, actor, rating, 'The acting was superb.') };
}

const revisionOf = async (id: string) => (await Review.findById(id).orFail()).analysis.revision;

it('saves a new review as waiting for analysis', async () => {
  const { review } = await reviewWithRating(9);
  expect(review.analysis).toEqual(PENDING);
  expect(await Review.countDocuments({ 'analysis.status': 'pending', 'analysis.revision': 1 })).toBe(1);
});

it('returns a finished analysis with the review, alone and in the list', async () => {
  const { review, movie } = await reviewWithRating(9);
  await markAnalyzed(review.id, analysisResult({ acting: 'positive' }));
  const { analysis } = await getReviewById(review.id);
  expect(analysis).toEqual({
    status: 'done',
    aspects: analysisResult({ acting: 'positive' }).aspects,
    spoiler: { isSpoiler: false, reason: 'Nothing is revealed.' },
    ratingMismatch: { isMismatch: false, reason: null },
    strategy: 'basic',
    model: 'fake-model',
    analyzedAt: expect.any(Date),
  });
  expect((await listReviewsForMovie(movie.id, { page: 1, limit: 20 })).data[0].analysis).toEqual(analysis);
});

describe('editing a review', () => {
  it('throws away the analysis of the old text and queues the new text', async () => {
    const { actor, review } = await reviewWithRating(9);
    await markAnalyzed(review.id, analysisResult({ acting: 'positive' }));
    const updated = await updateReview(review.id, { text: 'The acting was awful.' }, actor);
    expect(updated.analysis).toEqual(PENDING);
    const { analysis } = await Review.findById(review.id).orFail();
    expect(analysis.revision).toBe(2);
    expect(analysis.result).toBeNull();
  });

  it('only recalculates the mismatch when just the rating changes', async () => {
    const { actor, review } = await reviewWithRating(9);
    await markAnalyzed(review.id, analysisResult({ acting: 'positive' }));
    const { analysis } = await updateReview(review.id, { rating: 2 }, actor);
    expect(analysis).toMatchObject({
      status: 'done',
      aspects: { acting: { sentiment: 'positive' } },
      ratingMismatch: { isMismatch: true, reason: 'The rating is 2 out of 10, but the text is positive.' },
    });
    expect(await revisionOf(review.id)).toBe(1);
  });

  it('restarts an analysis that has not finished when the rating changes', async () => {
    const { actor, review } = await reviewWithRating(9);
    expect((await updateReview(review.id, { rating: 2 }, actor)).analysis.status).toBe('pending');
    expect(await revisionOf(review.id)).toBe(2);
  });

  it('keeps the analysis when the same text is sent again', async () => {
    const { actor, review } = await reviewWithRating(9);
    await markAnalyzed(review.id, analysisResult({ acting: 'positive' }));
    const updated = await updateReview(review.id, { text: ' The acting was superb. ', rating: 9 }, actor);
    expect(updated.analysis.status).toBe('done');
    expect(await revisionOf(review.id)).toBe(1);
  });
});

it('shows reviews saved before this feature existed as pending', async () => {
  const { movie } = await reviewWithRating(9);
  const other = await createUser();
  const { insertedId } = await Review.collection.insertOne({
    movie: new Types.ObjectId(movie.id),
    user: new Types.ObjectId(other.user.id),
    rating: 5,
    text: 'An old review.',
    createdAt: new Date(),
    updatedAt: new Date(),
  } as any);
  expect((await getReviewById(String(insertedId))).analysis).toEqual(PENDING);
});

describe('an edit that overlaps with another change', () => {
  /** Runs `change` after the edit has read the review and before it saves it. */
  const beforeSave = (change: () => Promise<unknown>) => {
    const save = Review.prototype.save;
    jest.spyOn(Review.prototype, 'save').mockImplementationOnce(async function (this: any, ...args: any[]) {
      await change();
      return save.apply(this, args as any);
    });
  };
  afterEach(() => jest.restoreAllMocks());

  it('compares the new rating with the new text, not with the one it read', async () => {
    const { actor, review } = await reviewWithRating(5);
    await markAnalyzed(review.id, analysisResult({}, { overallSentiment: 'negative' }));
    beforeSave(async () => {
      await updateReview(review.id, { text: 'The acting was great.' }, actor);
      await markAnalyzed(review.id, analysisResult({}, { overallSentiment: 'positive' }));
    });
    const updated = await updateReview(review.id, { rating: 9 }, actor);
    expect(updated).toMatchObject({ rating: 9, text: 'The acting was great.' });
    expect(updated.analysis.ratingMismatch).toEqual({ isMismatch: false, reason: null });
    expect((await getReviewById(review.id)).analysis).toEqual(updated.analysis);
  });

  it('answers 404 when the review is deleted meanwhile', async () => {
    const { actor, review } = await reviewWithRating(5);
    beforeSave(() => Review.deleteOne({ _id: review.id }));
    await expect(updateReview(review.id, { rating: 9 }, actor)).rejects.toMatchObject({ status: 404 });
  });
});
