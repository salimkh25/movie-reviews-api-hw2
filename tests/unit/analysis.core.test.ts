import { ASPECTS, type OverallSentiment } from '../../src/modules/analysis/analysis.types';
import { groundQuote } from '../../src/modules/analysis/groundQuote';
import { LLM_JSON_SCHEMA, parseLlmOutput, toAnalysisResult } from '../../src/modules/analysis/llmOutput';
import { ratingMismatch } from '../../src/modules/analysis/ratingMismatch';

const REVIEW = 'The acting was superb, but the plot drags.';

const none = () => ({ quote: '', sentiment: 'not_mentioned' });

function validOutput(overrides: Record<string, unknown> = {}): any {
  return {
    acting: { quote: 'acting was superb', sentiment: 'positive' },
    plot: { quote: 'the plot drags', sentiment: 'negative' },
    directing: none(),
    cinematography: none(),
    music: none(),
    spoiler: { reason: 'No plot event is revealed.', isSpoiler: false },
    overallSentiment: 'mixed',
    ...overrides,
  };
}

const parse = (output: unknown) => parseLlmOutput(JSON.stringify(output));

describe('groundQuote', () => {
  it.each([
    ['Great acting, dull plot.', 'great ACTING', 'Great acting'],
    ['It’s “bold” work', `It's "bold" work`, 'It’s “bold” work'],
    [`It's "bold" work`, 'It’s “bold” work', `It's "bold" work`],
    ['The score\n  soars', 'The score soars', 'The score\n  soars'],
    ['המשחק מצוין, העלילה חלשה', 'המשחק מצוין', 'המשחק מצוין'],
    ['Loved it (really)!', '(really)', '(really)'],
    ['Great acting.', '  Great acting ', 'Great acting'],
    // Hebrew writes "and" as a letter attached to the next word
    ['משחק חלש והמוזיקה מרגשת', 'המוזיקה מרגשת', 'המוזיקה מרגשת'],
    ['In fact, the act drags', 'act', 'act'],
  ])('finds the quote in %j', (text, quote, expected) => {
    expect(groundQuote(text, quote)).toBe(expected);
  });

  it.each(['', '  ', ':  ', '...', 'superb performances'])('rejects %j', (quote) => {
    expect(groundQuote('The acting was superb...', quote)).toBeNull();
  });

  it.each(['act', 'plot was bor'])('rejects %j when it is only a part of a word', (quote) => {
    expect(groundQuote('In fact, the plot was boring.', quote)).toBeNull();
  });
});

describe('ratingMismatch', () => {
  it.each([
    [7, 'negative', true],
    [6, 'negative', false],
    [4, 'positive', true],
    [5, 'positive', false],
    [10, 'mixed', false],
    [1, 'neutral', false],
    [9, 'positive', false],
  ])('rating %i with %s text -> mismatch %s', (rating, overall, expected) => {
    const mismatch = ratingMismatch(rating, overall as OverallSentiment);
    expect(mismatch.isMismatch).toBe(expected);
    expect(mismatch.reason === null).toBe(!expected);
  });

  it('names the rating and the opinion in the reason', () => {
    expect(ratingMismatch(9, 'negative').reason).toBe('The rating is 9 out of 10, but the text is negative.');
  });
});

describe('parseLlmOutput', () => {
  it('accepts a complete answer', () => {
    expect(parse(validOutput())).toEqual(validOutput());
  });

  it.each([
    ['text that is not JSON', 'not json'],
    ['an empty object', '{}'],
    ['an unknown sentiment', JSON.stringify(validOutput({ music: { quote: 'x', sentiment: 'great' } }))],
    ['a missing aspect', JSON.stringify(validOutput({ plot: undefined }))],
    ['an empty spoiler reason', JSON.stringify(validOutput({ spoiler: { reason: ' ', isSpoiler: true } }))],
  ])('rejects %s', (_name, content) => {
    expect(() => parseLlmOutput(content)).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));
  });
});

describe('toAnalysisResult', () => {
  it('keeps claims whose quote is in the review, in the words of the review', () => {
    const { result, droppedQuotes } = toAnalysisResult(
      parse(validOutput({ acting: { quote: 'ACTING was superb', sentiment: 'positive' } })),
      REVIEW,
    );
    expect(droppedQuotes).toBe(0);
    expect(result.aspects.acting).toEqual({ sentiment: 'positive', quote: 'acting was superb' });
    expect(result.spoiler).toEqual({ isSpoiler: false, reason: 'No plot event is revealed.' });
    expect(result.overallSentiment).toBe('mixed');
  });

  it('drops a claim whose quote is not in the review', () => {
    const { result, droppedQuotes } = toAnalysisResult(
      parse(validOutput({ music: { quote: 'a haunting score', sentiment: 'positive' } })),
      REVIEW,
    );
    expect(result.aspects.music).toEqual({ sentiment: 'not_mentioned', quote: null });
    expect(droppedQuotes).toBe(1);
  });

  it('ignores a quote given for an aspect that is not mentioned, without counting it as dropped', () => {
    const { result, droppedQuotes } = toAnalysisResult(
      parse(validOutput({ music: { quote: 'superb', sentiment: 'not_mentioned' } })),
      REVIEW,
    );
    expect(result.aspects.music).toEqual({ sentiment: 'not_mentioned', quote: null });
    expect(droppedQuotes).toBe(0);
  });
});

it('asks the model for the evidence before the verdict', () => {
  const properties = LLM_JSON_SCHEMA.properties as Record<string, any>;
  expect(Object.keys(properties)).toEqual([...ASPECTS, 'spoiler', 'overallSentiment']);
  expect(Object.keys(properties.acting.properties)).toEqual(['quote', 'sentiment']);
  expect(Object.keys(properties.spoiler.properties)).toEqual(['reason', 'isSpoiler']);
});
