import { Schema, model, type HydratedDocument, type InferSchemaType, type Types } from 'mongoose';
import { toJSONOptions } from '../../utils/toJSON';
import { analysisSchema, toAnalysisDTO, type AnalysisDTO, type StoredAnalysis } from '../analysis/analysis.model';

const reviewSchema = new Schema(
  {
    movie: { type: Schema.Types.ObjectId, ref: 'Movie', required: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    rating: { type: Number, required: true, min: 1, max: 10 },
    // Stored as the user wrote it (trimmed only): the analysis quotes it word for word.
    text: { type: String, required: true, trim: true, maxlength: 2000 },
    // Saved together with the review, so a review can never be stored without being queued for analysis.
    analysis: { type: analysisSchema, default: () => ({}) },
  },
  { timestamps: true, toJSON: toJSONOptions },
);

reviewSchema.index({ movie: 1, user: 1 }, { unique: true }); // one review per user per movie
reviewSchema.index({ movie: 1, createdAt: -1 });
// V2 readiness: find a movie's reviews changed since its AI summary was generated.
reviewSchema.index({ movie: 1, updatedAt: -1 });

// The worker looks for the oldest review that is due.
reviewSchema.index({ 'analysis.status': 1, 'analysis.nextAttemptAt': 1 });

export type ReviewFields = Omit<InferSchemaType<typeof reviewSchema>, 'analysis'> & { analysis: StoredAnalysis };
export type ReviewDoc = HydratedDocument<ReviewFields>;
export const Review = model<ReviewFields>('Review', reviewSchema);

export interface ReviewDTO {
  id: string;
  movie: string;
  /** id is null if the author's account no longer exists */
  user: { id: string | null; username: string };
  rating: number;
  text: string;
  analysis: AnalysisDTO;
  createdAt: Date;
  updatedAt: Date;
}

/** Expects `user` to be populated with `username`. */
export function toReviewDTO(doc: ReviewDoc): ReviewDTO {
  // populate() leaves null when the author no longer exists.
  const user = doc.user as unknown as { _id: Types.ObjectId; username: string } | null;
  return {
    id: doc.id,
    movie: String(doc.movie),
    user: user ? { id: String(user._id), username: user.username } : { id: null, username: '[deleted]' },
    rating: doc.rating,
    text: doc.text,
    analysis: toAnalysisDTO(doc.toObject().analysis),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}
