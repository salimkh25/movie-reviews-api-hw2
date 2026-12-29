import { readFileSync } from 'fs';
import path from 'path';
import { z } from 'zod';
import { ASPECT_SENTIMENTS, OVERALL_SENTIMENTS, mapAspects } from '../src/modules/analysis/analysis.types';

export const SPLITS = ['dev', 'test'] as const;
export type Split = (typeof SPLITS)[number];

const caseSchema = z
  .object({
    id: z.string(),
    tags: z.array(z.string()),
    rating: z.number().int(),
    text: z.string(),
    /** true only after a person has checked the labels (see LABELING.md) */
    verified: z.boolean(),
    expected: z
      .object({
        aspects: z.object(mapAspects(() => z.enum(ASPECT_SENTIMENTS))).strict(),
        isSpoiler: z.boolean(),
        overallSentiment: z.enum(OVERALL_SENTIMENTS),
        isMismatch: z.boolean(),
      })
      .strict(),
  })
  .strict();

export type EvalCase = z.infer<typeof caseSchema>;

export const datasetPath = (split: Split) => path.join(__dirname, 'dataset', `${split}.json`);

export function loadDataset(split: Split): EvalCase[] {
  return z.array(caseSchema).parse(JSON.parse(readFileSync(datasetPath(split), 'utf8')));
}
