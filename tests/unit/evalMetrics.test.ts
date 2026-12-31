import type { EvalCase } from '../../evals/dataset';
import { computeMetrics, gateProblems, type CaseRun } from '../../evals/metrics';
import {
  mapAspects,
  type AnalysisResult,
  type Aspect,
  type AspectSentiment,
  type OverallSentiment,
} from '../../src/modules/analysis/analysis.types';

type Labels = Partial<Record<Aspect, AspectSentiment>>;

function evalCase(id: string, aspects: Labels = {}, extra: Partial<EvalCase['expected']> = {}, rating = 6): EvalCase {
  return {
    id,
    tags: [],
    rating,
    text: 'text',
    verified: true,
    expected: {
      aspects: mapAspects((a) => aspects[a] ?? 'not_mentioned'),
      isSpoiler: false,
      overallSentiment: 'positive',
      isMismatch: false,
      ...extra,
    },
  };
}

function run(
  caseId: string,
  aspects: Labels = {},
  { spoiler = false, overall = 'positive' as OverallSentiment, no = 1, latencyMs = 100, droppedQuotes = 0 } = {},
): CaseRun {
  const output: AnalysisResult = {
    aspects: mapAspects((a) => ({ sentiment: aspects[a] ?? 'not_mentioned', quote: aspects[a] ? 'q' : null })),
    spoiler: { isSpoiler: spoiler, reason: 'r' },
    overallSentiment: overall,
  };
  const meta = {
    strategy: 'basic' as const,
    model: 'm',
    latencyMs,
    promptTokens: 80,
    outputTokens: 20,
    attempts: 1,
    droppedQuotes,
  };
  return { caseId, run: no, output, errorCode: null, meta };
}

const failed = (caseId: string): CaseRun => ({
  caseId,
  run: 1,
  output: null,
  errorCode: 'INVALID_RESPONSE',
  meta: null,
});

describe('computeMetrics', () => {
  it('gives a perfect score to perfect answers', () => {
    const cases = [
      evalCase('a', { acting: 'positive', plot: 'negative' }, { isSpoiler: true }),
      evalCase('b', { music: 'mixed' }, { overallSentiment: 'negative', isMismatch: true }, 9),
    ];
    const runs = [
      run('a', { acting: 'positive', plot: 'negative' }, { spoiler: true }),
      run('b', { music: 'mixed' }, { overall: 'negative' }),
    ];
    expect(computeMetrics(cases, runs)).toEqual({
      validRate: 1,
      aspectAccuracy: 1,
      aspectMacroF1: 1,
      quoteGroundedRate: 1,
      spoilerPrecision: 1,
      spoilerRecall: 1,
      spoilerF1: 1,
      mismatchF1: 1,
      overallAccuracy: 1,
      stability: 1,
      latencyP50Ms: 100,
      latencyP95Ms: 100,
      meanPromptTokens: 80,
      meanOutputTokens: 20,
    });
  });

  it('counts one wrong aspect out of ten', () => {
    const metrics = computeMetrics(
      [evalCase('a', { acting: 'positive' }), evalCase('b')],
      [run('a', { acting: 'negative' }), run('b')],
    );
    expect(metrics.aspectAccuracy).toBeCloseTo(0.9);
    // not_mentioned: 9 of 9 right (F1 = 1); positive and negative: F1 = 0; mixed never occurs, so it is left out
    expect(metrics.aspectMacroF1).toBeCloseTo(1 / 3);
  });

  it('counts a failed answer as wrong everywhere', () => {
    const metrics = computeMetrics([evalCase('a', {}, { isSpoiler: true }), evalCase('b')], [failed('a'), run('b')]);
    expect(metrics).toMatchObject({ validRate: 0.5, aspectAccuracy: 0.5, overallAccuracy: 0.5, spoilerRecall: 0 });
  });

  it('calculates spoiler precision, recall and F1', () => {
    const cases = ['a', 'b', 'c'].map((id) => evalCase(id, {}, { isSpoiler: true })).concat(evalCase('d'));
    const runs = [
      run('a', {}, { spoiler: true }),
      run('b', {}, { spoiler: true }),
      run('c'),
      run('d', {}, { spoiler: true }),
    ];
    const metrics = computeMetrics(cases, runs);
    expect(metrics.spoilerPrecision).toBeCloseTo(2 / 3);
    expect(metrics.spoilerRecall).toBeCloseTo(2 / 3);
    expect(metrics.spoilerF1).toBeCloseTo(2 / 3);
  });

  it('scores 0, not NaN, when spoilers exist but none is predicted', () => {
    const metrics = computeMetrics([evalCase('a', {}, { isSpoiler: true })], [run('a')]);
    expect(metrics).toMatchObject({ spoilerPrecision: 0, spoilerRecall: 0, spoilerF1: 0 });
  });

  it('measures how many cases get the same labels in every run', () => {
    const runs = [
      run('a', { plot: 'mixed' }, { no: 1 }),
      run('a', { plot: 'mixed' }, { no: 2 }),
      run('b', { plot: 'mixed' }, { no: 1 }),
      run('b', { plot: 'negative' }, { no: 2 }),
    ];
    expect(computeMetrics([evalCase('a'), evalCase('b')], runs).stability).toBe(0.5);
  });

  it('measures the share of quotes that really are in the review', () => {
    const runs = [run('a', { plot: 'mixed', acting: 'positive', music: 'negative' }, { droppedQuotes: 1 })];
    expect(computeMetrics([evalCase('a')], runs).quoteGroundedRate).toBe(0.75);
  });

  it('reports the median and the 95th percentile of the response time', () => {
    const cases = Array.from({ length: 20 }, (_, i) => evalCase(`c${i}`));
    const runs = cases.map((c, i) => run(c.id, {}, { latencyMs: (i + 1) * 10 }));
    expect(computeMetrics(cases, runs)).toMatchObject({ latencyP50Ms: 100, latencyP95Ms: 190 });
  });
});

it('gateProblems names every metric below its minimum', () => {
  const metrics = computeMetrics([evalCase('a', {}, { isSpoiler: true })], [run('a')]);
  expect(gateProblems(metrics, { validRate: 0.95, spoilerF1: 0.7 })).toEqual(['spoilerF1 is 0.000, below 0.700']);
});
