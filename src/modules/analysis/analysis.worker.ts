import { env } from '../../config/env';
import { LLMError } from '../../llm/LLMClient';
import { Review, type ReviewDoc } from '../reviews/review.model';
import type { StoredAnalysis } from './analysis.model';
import type { ReviewAnalyzer } from './analysis.types';
import { ratingMismatch } from './ratingMismatch';

/** retry: will be tried again later. stale: the review changed or disappeared meanwhile, so the result was dropped. */
export type Outcome = 'done' | 'failed' | 'retry' | 'stale' | 'idle';

const RETRY_MINUTES = [1, 5, 30]; // the last one repeats
const MAX_TRIES = 3;
const DEFAULT_POLL_MS = 30_000;

/** Analyzes the review that has waited longest. MongoDB is the queue, so a restart loses nothing. */
export async function processNext(analyzer: ReviewAnalyzer, now = new Date()): Promise<Outcome> {
  const review = await Review.findOne({
    'analysis.status': 'pending',
    'analysis.nextAttemptAt': { $lte: now },
  }).sort({ 'analysis.nextAttemptAt': 1, _id: 1 });
  if (!review) return 'idle';

  let update: Partial<StoredAnalysis>;
  let outcome: Outcome;
  try {
    const { result, meta } = await analyzer.analyze(review.text);
    const mismatch = ratingMismatch(review.rating, result.overallSentiment);
    update = { status: 'done', result, meta, ratingMismatch: mismatch, analyzedAt: new Date(), errorCode: null };
    outcome = 'done';
    log(
      `${meta.strategy} ${meta.model ?? 'no model'} ${meta.latencyMs}ms ${meta.promptTokens}+${meta.outputTokens} tokens`,
    );
  } catch (err) {
    update = afterFailure(review.analysis, err, now);
    outcome = update.status === 'failed' ? 'failed' : 'retry';
    log(`${analyzer.strategy} ${update.errorCode}: ${(err as Error).message}`);
  }
  const saved = await saveIfUnchanged(review, update);
  log(`review ${review.id} ${saved ? outcome : 'stale'}`);
  return saved ? outcome : 'stale';
}

function afterFailure(previous: StoredAnalysis, err: unknown, now: Date): Partial<StoredAnalysis> {
  const errorCode = err instanceof LLMError ? err.code : 'INTERNAL';
  const attempts = previous.errorCode === errorCode ? previous.attempts + 1 : 1;
  // A model that is down says nothing about this review, so keep trying. A timeout or a refused request may be about
  // the review or about a wrong setting, so a few tries leave time to fix the setting before the queue fails.
  const canRetry = errorCode === 'UNAVAILABLE' || (['TIMEOUT', 'REJECTED'].includes(errorCode) && attempts < MAX_TRIES);
  if (!canRetry) return { status: 'failed', errorCode, attempts };
  const minutes = RETRY_MINUTES[Math.min(attempts, RETRY_MINUTES.length) - 1];
  return { errorCode, attempts, nextAttemptAt: new Date(now.getTime() + minutes * 60_000) };
}

/** Writes only if the review is still the version that was analyzed. */
async function saveIfUnchanged(review: ReviewDoc, update: Partial<StoredAnalysis>): Promise<boolean> {
  const { matchedCount } = await Review.updateOne(
    {
      _id: review._id,
      text: review.text,
      rating: review.rating,
      'analysis.status': 'pending',
      'analysis.revision': review.analysis.revision,
    },
    { $set: Object.fromEntries(Object.entries(update).map(([key, value]) => [`analysis.${key}`, value])) },
    { timestamps: false }, // updatedAt is about the author's edits
  );
  return matchedCount === 1;
}

/** Queues reviews that were saved before this feature existed. */
export async function backfillAnalysis(): Promise<number> {
  const { modifiedCount } = await Review.updateMany(
    { analysis: { $exists: false } },
    { $set: { analysis: { status: 'pending' } } },
    { timestamps: false },
  );
  return modifiedCount;
}

let wake: (() => void) | null = null;

/** Tells the running worker, if any, that there is something new to analyze. */
export function wakeAnalysisWorker(): void {
  wake?.();
}

/**
 * Analyzes reviews one at a time in the background: a single local model gains little from parallel calls.
 * Returns a function that stops it after the current review.
 */
export function startAnalysisWorker(analyzer: ReviewAnalyzer, pollMs = DEFAULT_POLL_MS): () => Promise<void> {
  let stopped = false;
  let signalled = false; // a wake-up that arrives while a review is being analyzed must not be lost
  let endPause = () => {};
  const signal = () => {
    signalled = true;
    endPause();
  };

  const pause = () =>
    new Promise<void>((resolve) => {
      if (signalled) return resolve();
      const timer = setTimeout(resolve, pollMs);
      endPause = () => {
        clearTimeout(timer);
        resolve();
      };
    });

  const run = async () => {
    while (!stopped) {
      signalled = false;
      const outcome = await processNext(analyzer).catch((err: unknown): Outcome => {
        console.error('The analysis worker could not process a review', err);
        return 'idle';
      });
      if (outcome === 'idle' || outcome === 'retry') await pause();
    }
  };

  wake = signal;
  const finished = run();
  return () => {
    stopped = true;
    if (wake === signal) wake = null;
    signal();
    return finished;
  };
}

function log(message: string): void {
  if (env.NODE_ENV !== 'test') console.log(`[analysis] ${message}`);
}
