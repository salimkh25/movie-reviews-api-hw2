import {
  ASPECTS,
  ASPECT_SENTIMENTS,
  type AnalysisMeta,
  type AnalysisResult,
} from '../src/modules/analysis/analysis.types';
import { ratingMismatch } from '../src/modules/analysis/ratingMismatch';
import type { EvalCase } from './dataset';

/** One answer to one case. `output` is null when the analysis failed. */
export interface CaseRun {
  caseId: string;
  run: number;
  output: AnalysisResult | null;
  errorCode: string | null;
  meta: AnalysisMeta | null;
}

/**
 * Rates are between 0 and 1. A failed answer counts as wrong in every quality metric except quoteGroundedRate,
 * which describes only the valid answers, so read it together with validRate.
 */
export interface Metrics {
  validRate: number;
  aspectAccuracy: number;
  aspectMacroF1: number;
  quoteGroundedRate: number;
  spoilerPrecision: number;
  spoilerRecall: number;
  spoilerF1: number;
  mismatchF1: number;
  overallAccuracy: number;
  stability: number;
  latencyP50Ms: number;
  latencyP95Ms: number;
  /** Kept apart, because writing a token takes much longer than reading one. */
  meanPromptTokens: number;
  meanOutputTokens: number;
}

const ratio = (part: number, whole: number, ifEmpty = 0) => (whole === 0 ? ifEmpty : part / whole);
const share = (values: boolean[]) => ratio(values.filter(Boolean).length, values.length);
const mean = (values: number[]) =>
  ratio(
    values.reduce((a, b) => a + b, 0),
    values.length,
  );

/** Nearest-rank percentile. */
function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
}

function precisionRecallF1(pairs: { expected: boolean; predicted: boolean }[]) {
  const hits = pairs.filter((p) => p.expected && p.predicted).length;
  const precision = ratio(hits, pairs.filter((p) => p.predicted).length);
  const recall = ratio(hits, pairs.filter((p) => p.expected).length);
  return { precision, recall, f1: ratio(2 * precision * recall, precision + recall) };
}

/** The part of an answer that is compared with the labels (quotes and reasons are free text). */
export function labelsOf(output: AnalysisResult | null): string {
  if (!output) return 'failed';
  const aspects = ASPECTS.map((a) => output.aspects[a].sentiment);
  return [...aspects, output.spoiler.isSpoiler, output.overallSentiment].join('|');
}

export function computeMetrics(cases: EvalCase[], runs: CaseRun[]): Metrics {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const items = runs.map((run) => {
    const evalCase = byId.get(run.caseId);
    if (!evalCase) throw new Error(`Unknown case ${run.caseId}`);
    return { evalCase, expected: evalCase.expected, output: run.output, meta: run.meta };
  });

  const aspectPairs = items.flatMap(({ expected, output }) =>
    ASPECTS.map((a) => ({ expected: expected.aspects[a], predicted: output?.aspects[a].sentiment ?? null })),
  );
  const classF1 = ASPECT_SENTIMENTS.filter((s) => aspectPairs.some((p) => p.expected === s || p.predicted === s)).map(
    (s) => precisionRecallF1(aspectPairs.map((p) => ({ expected: p.expected === s, predicted: p.predicted === s }))).f1,
  );

  const spoiler = precisionRecallF1(
    items.map(({ expected, output }) => ({
      expected: expected.isSpoiler,
      predicted: output?.spoiler.isSpoiler ?? false,
    })),
  );
  const mismatch = precisionRecallF1(
    items.map(({ evalCase, expected, output }) => ({
      expected: expected.isMismatch,
      predicted: output !== null && ratingMismatch(evalCase.rating, output.overallSentiment).isMismatch,
    })),
  );

  const metas = items.flatMap(({ meta }) => (meta ? [meta] : []));
  const latencies = metas.map((m) => m.latencyMs);
  const dropped = metas.reduce((sum, m) => sum + m.droppedQuotes, 0);
  const kept = items.reduce((sum, i) => sum + ASPECTS.filter((a) => i.output?.aspects[a].quote).length, 0);

  return {
    validRate: share(items.map((i) => i.output !== null)),
    aspectAccuracy: share(aspectPairs.map((p) => p.expected === p.predicted)),
    aspectMacroF1: mean(classF1),
    quoteGroundedRate: ratio(kept, kept + dropped, 1),
    spoilerPrecision: spoiler.precision,
    spoilerRecall: spoiler.recall,
    spoilerF1: spoiler.f1,
    mismatchF1: mismatch.f1,
    overallAccuracy: share(items.map((i) => i.output?.overallSentiment === i.expected.overallSentiment)),
    stability: share(
      cases.map((c) => new Set(runs.filter((r) => r.caseId === c.id).map((r) => labelsOf(r.output))).size === 1),
    ),
    latencyP50Ms: percentile(latencies, 50),
    latencyP95Ms: percentile(latencies, 95),
    meanPromptTokens: mean(metas.map((m) => m.promptTokens)),
    meanOutputTokens: mean(metas.map((m) => m.outputTokens)),
  };
}

export type Minimums = Partial<Record<keyof Metrics, number>>;

/** Decided before the test set was ever run. */
export const LLM_MINIMUMS: Minimums = {
  validRate: 0.95,
  quoteGroundedRate: 0.9,
  aspectAccuracy: 0.8,
  spoilerF1: 0.7,
  mismatchF1: 0.7,
};

export function gateProblems(metrics: Metrics, minimums: Minimums): string[] {
  return (Object.entries(minimums) as [keyof Metrics, number][])
    .filter(([name, minimum]) => metrics[name] < minimum)
    .map(([name, minimum]) => `${name} is ${metrics[name].toFixed(3)}, below ${minimum.toFixed(3)}`);
}
