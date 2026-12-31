import {
  mapAspects,
  type Aspect,
  type AspectResult,
  type OverallSentiment,
  type ReviewAnalyzer,
} from './analysis.types';

/**
 * Version A: keywords and rules, no model. The baseline the LLM versions are compared with.
 * English only, and blind to sarcasm and paraphrase.
 */
const KEYWORDS: Record<Aspect, string[]> = {
  acting: [
    'acting',
    'acted',
    'act',
    'actor',
    'actors',
    'actress',
    'cast',
    'performance',
    'performances',
    'performed',
    'played',
    'plays',
  ],
  plot: [
    'plot',
    'story',
    'storyline',
    'script',
    'screenplay',
    'writing',
    'ending',
    'twist',
    'twists',
    'narrative',
    'dialogue',
    'pace',
    'pacing',
  ],
  directing: ['directing', 'direction', 'director', 'directed'],
  cinematography: [
    'cinematography',
    'camera',
    'camerawork',
    'visuals',
    'visually',
    'shots',
    'shot',
    'photography',
    'image',
    'images',
    'lighting',
  ],
  music: ['music', 'score', 'soundtrack', 'songs', 'song'],
};

const POSITIVE = new Set(
  `adorable amazing beautiful beautifully best bold brilliant brilliantly captivating catchy charming clever compelling convincing
  delightful enjoyable enjoyed excellent excellently exceptional fantastic fine flawless fun good gorgeous great
  gripping haunting impressive incredible love loved lovely magnificent masterful memorable moving outstanding
  perfect perfectly powerful recommend remarkable smart solid stellar strong stunning superb terrific touching
  unforgettable warm well wit wonderful wonderfully worth wow`.split(/\s+/),
);
const NEGATIVE = new Set(
  `annoying awful bad badly bland boring cheated clumsy confusing disappointed disappointing dreadful dull filler flat forced
  forgettable generic hate hated holes horrible incoherent lazy lifeless mediocre mess messy murky overlong painful pointless poor poorly
  predictable ridiculous shallow silly sloppy slow stiff stupid terrible terribly tedious ugly unbearable unconvincing uneven uninspired
  unwatchable waste wasted weak wooden worse worst`.split(/\s+/),
);
const NEGATORS = new Set(['not', 'never', 'no', "isn't", "wasn't", "aren't", "weren't", "didn't", "doesn't", "don't"]);
const NEGATION_REACH = 3; // "not a very good" still negates "good"

const SPOILER =
  /\b(turns out|dies|is killed|gets killed|the killer is|in the end|at the end|twist is|was dead all along|last scene|credits roll|final scene)\b/i;

/** Sentences, also split at "but" and similar words, which usually separate praise from criticism. */
function splitClauses(text: string): string[] {
  return text
    .split(/(?<=[.!?;])\s+|\n+|,?\s+(?:but|though|although|while)\s+/i)
    .map((clause) => clause.trim())
    .filter(Boolean);
}

const toWords = (clause: string) =>
  clause
    .toLowerCase()
    .replace(/’/g, "'")
    .match(/[\p{L}']+/gu) ?? [];

/** Positive words minus negative words; a negation shortly before a word flips it. */
function polarity(words: string[]): number {
  return words.reduce((sum, word, i) => {
    const value = POSITIVE.has(word) ? 1 : NEGATIVE.has(word) ? -1 : 0;
    const negated = words.slice(Math.max(0, i - NEGATION_REACH), i).some((w) => NEGATORS.has(w));
    return sum + (negated ? -value : value);
  }, 0);
}

interface Clause {
  text: string;
  words: string[];
  polarity: number;
}

function combine(clauses: Clause[]): 'positive' | 'negative' | 'mixed' | null {
  const praised = clauses.some((c) => c.polarity > 0);
  const criticized = clauses.some((c) => c.polarity < 0);
  if (praised && criticized) return 'mixed';
  if (praised) return 'positive';
  return criticized ? 'negative' : null;
}

function judgeAspect(aspect: Aspect, clauses: Clause[]): AspectResult {
  const relevant = clauses.filter((c) => c.polarity !== 0 && c.words.some((w) => KEYWORDS[aspect].includes(w)));
  const sentiment = combine(relevant);
  return sentiment ? { sentiment, quote: relevant[0].text } : { sentiment: 'not_mentioned', quote: null };
}

export const rulesAnalyzer: ReviewAnalyzer = {
  strategy: 'rules',
  async analyze(text) {
    const startedAt = performance.now();
    const clauses = splitClauses(text).map((clause): Clause => {
      const words = toWords(clause);
      return { text: clause, words, polarity: polarity(words) };
    });
    const spoiler = SPOILER.exec(text);
    const overallSentiment: OverallSentiment = combine(clauses) ?? 'neutral';
    return {
      result: {
        aspects: mapAspects((aspect) => judgeAspect(aspect, clauses)),
        spoiler: {
          isSpoiler: spoiler !== null,
          reason: spoiler
            ? `The phrase "${spoiler[0]}" usually introduces a plot reveal.`
            : 'No phrase that usually introduces a plot reveal was found.',
        },
        overallSentiment,
      },
      meta: {
        strategy: 'rules',
        model: null,
        latencyMs: Math.round(performance.now() - startedAt),
        promptTokens: 0,
        outputTokens: 0,
        attempts: 1,
        droppedQuotes: 0,
      },
    };
  },
};
