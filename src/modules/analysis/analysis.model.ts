import { Schema } from 'mongoose';
import {
  ASPECT_SENTIMENTS,
  OVERALL_SENTIMENTS,
  STRATEGIES,
  mapAspects,
  type AnalysisMeta,
  type AnalysisResult,
  type Strategy,
} from './analysis.types';
import type { RatingMismatch } from './ratingMismatch';

export const ANALYSIS_STATUSES = ['pending', 'done', 'failed'] as const;
export type AnalysisStatus = (typeof ANALYSIS_STATUSES)[number];

/** The `analysis` part of a review document. It also serves as the worker's queue entry. */
export interface StoredAnalysis {
  status: AnalysisStatus;
  /** Goes up whenever the review must be analyzed again, so a late result for the old version is recognized. */
  revision: number;
  /** Failed tries of this revision. */
  attempts: number;
  nextAttemptAt: Date;
  errorCode: string | null;
  result: AnalysisResult | null;
  ratingMismatch: RatingMismatch | null;
  meta: AnalysisMeta | null;
  analyzedAt: Date | null;
}

const noId = { _id: false } as const;

const aspectSchema = new Schema(
  { sentiment: { type: String, enum: ASPECT_SENTIMENTS, required: true }, quote: { type: String, default: null } },
  noId,
);

const resultSchema = new Schema(
  {
    aspects: new Schema(
      mapAspects(() => ({ type: aspectSchema, required: true })),
      noId,
    ),
    spoiler: new Schema(
      { isSpoiler: { type: Boolean, required: true }, reason: { type: String, required: true } },
      noId,
    ),
    overallSentiment: { type: String, enum: OVERALL_SENTIMENTS, required: true },
  },
  noId,
);

const metaSchema = new Schema(
  {
    strategy: { type: String, enum: STRATEGIES, required: true },
    model: { type: String, default: null },
    latencyMs: Number,
    promptTokens: Number,
    outputTokens: Number,
    attempts: Number,
    droppedQuotes: Number,
  },
  noId,
);

export const analysisSchema = new Schema<StoredAnalysis>(
  {
    status: { type: String, enum: ANALYSIS_STATUSES, default: 'pending' },
    revision: { type: Number, default: 1 },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: Date.now },
    errorCode: { type: String, default: null },
    result: { type: resultSchema, default: null },
    ratingMismatch: {
      type: new Schema({ isMismatch: Boolean, reason: { type: String, default: null } }, noId),
      default: null,
    },
    meta: { type: metaSchema, default: null },
    analyzedAt: { type: Date, default: null },
  },
  noId,
);

export interface AnalysisDTO {
  status: AnalysisStatus;
  /** null until the analysis is done, like every field below */
  aspects: AnalysisResult['aspects'] | null;
  spoiler: AnalysisResult['spoiler'] | null;
  ratingMismatch: RatingMismatch | null;
  strategy: Strategy | null;
  model: string | null;
  analyzedAt: Date | null;
}

export function toAnalysisDTO(analysis: StoredAnalysis): AnalysisDTO {
  const { status, result, ratingMismatch, meta, analyzedAt } = analysis;
  if (status !== 'done' || !result) {
    return {
      status,
      aspects: null,
      spoiler: null,
      ratingMismatch: null,
      strategy: null,
      model: null,
      analyzedAt: null,
    };
  }
  return {
    status,
    aspects: result.aspects,
    spoiler: result.spoiler,
    ratingMismatch,
    strategy: meta?.strategy ?? null,
    model: meta?.model ?? null,
    analyzedAt,
  };
}
