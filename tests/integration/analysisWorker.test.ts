import request from 'supertest';
import { createApp } from '../../src/app';
import { LLMError } from '../../src/llm/LLMClient';
import type { ReviewAnalyzer } from '../../src/modules/analysis/analysis.types';
import { backfillAnalysis, processNext, startAnalysisWorker } from '../../src/modules/analysis/analysis.worker';
import { Review } from '../../src/modules/reviews/review.model';
import { deleteReview, getReviewById, requeueAnalysis, updateReview } from '../../src/modules/reviews/reviews.service';
import { META, analysisResult } from '../helpers/analysis';
import { useTestDb } from '../helpers/db';
import { authHeader, createUser, seedMovie, seedReview } from '../helpers/factories';

useTestDb();

/** An analyzer whose behaviour the test decides; it records the texts it was given. */
function fakeAnalyzer(behaviour: (text: string) => unknown = () => undefined): ReviewAnalyzer & { texts: string[] } {
  const texts: string[] = [];
  return {
    strategy: 'basic',
    texts,
    async analyze(text) {
      texts.push(text);
      await behaviour(text);
      return { result: analysisResult({ acting: 'positive' }), meta: META };
    },
  };
}

const failing = (error: Error) =>
  fakeAnalyzer(() => {
    throw error;
  });

async function pendingReview(rating = 9, text = 'The acting was superb.') {
  const { actor } = await createUser();
  const movie = await seedMovie(actor);
  return { actor, movie, review: await seedReview(movie.id, actor, rating, text) };
}

const later = (from: Date, minutes: number) => new Date(from.getTime() + minutes * 60_000);

const waitFor = async (condition: () => Promise<boolean>) => {
  for (let i = 0; i < 100; i += 1) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('The condition was not met in time');
};
const isDone = (id: string) => async () => (await getReviewById(id)).analysis.status === 'done';

describe('processNext', () => {
  it('saves the analysis and the mismatch without touching updatedAt', async () => {
    const { review } = await pendingReview(2);
    expect(await processNext(fakeAnalyzer())).toBe('done');
    const stored = await getReviewById(review.id);
    expect(stored.analysis).toMatchObject({
      status: 'done',
      aspects: { acting: { sentiment: 'positive', quote: 'about acting' } },
      ratingMismatch: { isMismatch: true },
      strategy: 'basic',
    });
    expect(stored.updatedAt).toEqual(review.updatedAt);
    expect((await Review.findById(review.id).orFail()).analysis.meta).toMatchObject(META);
  });

  it('is idle when nothing is waiting', async () => {
    expect(await processNext(fakeAnalyzer())).toBe('idle');
  });

  it('takes the review that has waited longest', async () => {
    await pendingReview(5, 'first');
    await pendingReview(5, 'second');
    const analyzer = fakeAnalyzer();
    await processNext(analyzer);
    await processNext(analyzer);
    expect(analyzer.texts).toEqual(['first', 'second']);
  });

  it.each([
    ['text', { text: 'The acting was awful.' }],
    ['rating', { rating: 1 }],
  ] as [string, { text?: string; rating?: number }][])(
    'discards the result if the %s was edited meanwhile, and analyzes again',
    async (_name, patch) => {
      const { actor, review } = await pendingReview();
      expect(await processNext(fakeAnalyzer(() => updateReview(review.id, patch, actor)))).toBe('stale');
      expect((await getReviewById(review.id)).analysis.status).toBe('pending');

      const analyzer = fakeAnalyzer();
      expect(await processNext(analyzer)).toBe('done');
      expect(analyzer.texts).toEqual([patch.text ?? review.text]);
    },
  );

  it('never saves the analysis of an old text when two edits overlapped and got the same revision', async () => {
    const { review } = await pendingReview();
    const overlappingEdit = async () => {
      await Review.updateOne({ _id: review.id }, { text: 'The acting was awful.' });
    };
    expect(await processNext(fakeAnalyzer(overlappingEdit))).toBe('stale');
    expect((await getReviewById(review.id)).analysis.status).toBe('pending');
  });

  it('copes with a review deleted meanwhile', async () => {
    const { actor, review } = await pendingReview();
    expect(await processNext(fakeAnalyzer(() => deleteReview(review.id, actor)))).toBe('stale');
    expect(await Review.countDocuments()).toBe(0);
  });

  it('never gives up while the model is unavailable, waiting 1, 5 and then 30 minutes', async () => {
    await pendingReview();
    const down = failing(new LLMError('UNAVAILABLE', 'down'));
    let now = later(new Date(), 1);
    for (const minutes of [1, 5, 30, 30]) {
      expect(await processNext(down, now)).toBe('retry');
      expect(await processNext(down, later(now, minutes - 0.1))).toBe('idle');
      now = later(now, minutes);
    }
    expect(await processNext(fakeAnalyzer(), now)).toBe('done');
  });

  // A refused request is often a wrong setting, so it must not fail the whole queue at once.
  it.each(['TIMEOUT', 'REJECTED'] as const)('gives up on a review after the third %s', async (code) => {
    const { review } = await pendingReview();
    const slow = failing(new LLMError(code, 'slow'));
    const start = new Date();
    expect(await processNext(slow, later(start, 1))).toBe('retry');
    expect(await processNext(slow, later(start, 100))).toBe('retry');
    expect(await processNext(slow, later(start, 200))).toBe('failed');
    expect((await getReviewById(review.id)).analysis).toMatchObject({ status: 'failed', aspects: null });
  });

  it('does not count an earlier outage as a timeout', async () => {
    await pendingReview();
    const start = new Date();
    const down = failing(new LLMError('UNAVAILABLE', 'down'));
    for (const minutes of [1, 100, 200]) await processNext(down, later(start, minutes));
    expect(await processNext(failing(new LLMError('TIMEOUT', 'slow')), later(start, 300))).toBe('retry');
  });

  it.each([
    [new LLMError('INVALID_RESPONSE', 'nonsense'), 'INVALID_RESPONSE'],
    [new Error('bug'), 'INTERNAL'],
  ])('marks a review that fails with "%s" and moves on to the next', async (error, errorCode) => {
    const { review: bad } = await pendingReview(5, 'bad');
    const { review: good } = await pendingReview(5, 'good');
    const analyzer = fakeAnalyzer((text) => {
      if (text === 'bad') throw error;
    });
    expect(await processNext(analyzer)).toBe('failed');
    expect(await processNext(analyzer)).toBe('done');
    expect((await Review.findById(bad.id).orFail()).analysis).toMatchObject({ status: 'failed', errorCode });
    expect((await getReviewById(good.id)).analysis.status).toBe('done');
  });
});

it('requeueAnalysis sends a failed review back to the queue', async () => {
  const { review } = await pendingReview();
  await processNext(failing(new Error('bug')));
  expect((await requeueAnalysis(review.id)).analysis.status).toBe('pending');
  expect(await processNext(fakeAnalyzer())).toBe('done');
});

it('backfillAnalysis queues only reviews that have no analysis', async () => {
  const { review: analyzed } = await pendingReview();
  await processNext(fakeAnalyzer());
  const { review: old } = await pendingReview();
  await Review.collection.updateOne({ text: 'The acting was superb.', 'analysis.status': 'pending' }, {
    $unset: { analysis: '' },
  } as any);
  expect(await processNext(fakeAnalyzer())).toBe('idle');

  expect(await backfillAnalysis()).toBe(1);
  expect(await processNext(fakeAnalyzer())).toBe('done');
  expect((await getReviewById(old.id)).analysis.status).toBe('done');
  expect((await getReviewById(analyzed.id)).analysis.status).toBe('done');
});

describe('startAnalysisWorker', () => {
  let stop: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await stop?.();
    stop = undefined;
  });

  it('analyzes what is waiting, and then new and edited reviews as they arrive', async () => {
    const { review: waiting } = await pendingReview();
    const analyzer = fakeAnalyzer();
    stop = startAnalysisWorker(analyzer);
    await waitFor(isDone(waiting.id));

    const { actor, review: fresh } = await pendingReview();
    await waitFor(isDone(fresh.id));
    await updateReview(fresh.id, { text: 'Edited.' }, actor);
    await waitFor(isDone(fresh.id));
    expect(analyzer.texts.at(-1)).toBe('Edited.');
  });

  it('checks again after a while for reviews whose retry time has come', async () => {
    let calls = 0;
    const { review } = await pendingReview();
    const analyzer = fakeAnalyzer(() => {
      calls += 1;
      if (calls === 1) throw new LLMError('UNAVAILABLE', 'down');
    });
    stop = startAnalysisWorker(analyzer, 20);
    await waitFor(async () => calls === 1);
    await Review.updateOne({ _id: review.id }, { 'analysis.nextAttemptAt': new Date() });
    await waitFor(isDone(review.id));
  });

  it('saves a review at once even if the model never answers', async () => {
    let release = () => {};
    const { movie } = await pendingReview();
    const analyzer = fakeAnalyzer(() => new Promise<void>((resolve) => (release = resolve)));
    const stopWorker = startAnalysisWorker(analyzer);
    await waitFor(async () => analyzer.texts.length === 1);
    const { token } = await createUser();
    const res = await request(createApp())
      .post(`/api/movies/${movie.id}/reviews`)
      .set(authHeader(token))
      .send({ rating: 7, text: 'Saved.' });
    expect(res.status).toBe(201);
    expect(res.body.analysis.status).toBe('pending');
    const stopped = stopWorker();
    release();
    await stopped;
  });

  it('finishes the current review when stopped and starts no other', async () => {
    const { review: first } = await pendingReview(5, 'first');
    await pendingReview(5, 'second');
    let release = () => {};
    const analyzer = fakeAnalyzer(() => new Promise<void>((resolve) => (release = resolve)));
    const stopWorker = startAnalysisWorker(analyzer);
    await waitFor(async () => analyzer.texts.length === 1);
    const stopped = stopWorker();
    release();
    await stopped;
    expect((await getReviewById(first.id)).analysis.status).toBe('done');
    expect(analyzer.texts).toEqual(['first']);
  });
});
