import { getMovieById } from '../../src/modules/movies/movies.service';
import { updateReview } from '../../src/modules/reviews/reviews.service';
import { analysisResult, markAnalyzed } from '../helpers/analysis';
import { useTestDb } from '../helpers/db';
import { createUser, seedMovie, seedReview } from '../helpers/factories';

useTestDb();

async function movieWithReviews(...results: (ReturnType<typeof analysisResult> | null)[]) {
  const owner = await createUser();
  const movie = await seedMovie(owner.actor);
  const reviews = [];
  for (const result of results) {
    const { actor } = await createUser();
    const review = await seedReview(movie.id, actor, 9);
    if (result) await markAnalyzed(review.id, result);
    reviews.push({ id: review.id, actor });
  }
  return { movie, reviews };
}

const summaryOf = async (movieId: string) => (await getMovieById(movieId)).analysisSummary;

it('counts the opinions on each aspect over the analyzed reviews', async () => {
  const { movie } = await movieWithReviews(
    analysisResult({ acting: 'positive', plot: 'mixed' }),
    analysisResult({ acting: 'positive' }, { spoiler: { isSpoiler: true, reason: 'He dies.' } }),
    analysisResult({ acting: 'negative', music: 'negative' }, { overallSentiment: 'negative' }),
    null, // still waiting
  );
  await movieWithReviews(analysisResult({ acting: 'positive' })); // another movie

  const summary = await summaryOf(movie.id);
  expect(summary).toMatchObject({ totalReviews: 4, analyzedReviews: 3, spoilerReviews: 1, mismatchedReviews: 1 });
  expect(summary.aspects).toEqual({
    acting: { positive: 2, negative: 1, mixed: 0, notMentioned: 0, text: 'Acting: 2 positive, 1 negative' },
    plot: { positive: 0, negative: 0, mixed: 1, notMentioned: 2, text: 'Plot: 1 mixed' },
    directing: { positive: 0, negative: 0, mixed: 0, notMentioned: 3, text: 'Directing: not mentioned' },
    cinematography: { positive: 0, negative: 0, mixed: 0, notMentioned: 3, text: 'Cinematography: not mentioned' },
    music: { positive: 0, negative: 1, mixed: 0, notMentioned: 2, text: 'Music: 1 negative' },
  });
});

it('is all zeros for a movie without reviews', async () => {
  const { movie } = await movieWithReviews();
  expect(await summaryOf(movie.id)).toMatchObject({
    totalReviews: 0,
    analyzedReviews: 0,
    spoilerReviews: 0,
    mismatchedReviews: 0,
    aspects: { acting: { positive: 0, notMentioned: 0, text: 'Acting: not mentioned' } },
  });
});

it('stops counting a review as soon as its text is edited', async () => {
  const { movie, reviews } = await movieWithReviews(analysisResult({ acting: 'positive' }));
  await updateReview(reviews[0].id, { text: 'Changed.' }, reviews[0].actor);
  expect(await summaryOf(movie.id)).toMatchObject({
    totalReviews: 1,
    analyzedReviews: 0,
    aspects: { acting: { positive: 0 } },
  });
});
