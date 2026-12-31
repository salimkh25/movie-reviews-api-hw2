import { ASPECTS } from '../../src/modules/analysis/analysis.types';
import { rulesAnalyzer } from '../../src/modules/analysis/rulesAnalyzer';

const analyze = async (text: string) => (await rulesAnalyzer.analyze(text)).result;

describe('rulesAnalyzer', () => {
  it('finds each aspect with the sentence that mentions it', async () => {
    const result = await analyze('The acting was superb. The plot was boring.');
    expect(result.aspects).toEqual({
      acting: { sentiment: 'positive', quote: 'The acting was superb.' },
      plot: { sentiment: 'negative', quote: 'The plot was boring.' },
      directing: { sentiment: 'not_mentioned', quote: null },
      cinematography: { sentiment: 'not_mentioned', quote: null },
      music: { sentiment: 'not_mentioned', quote: null },
    });
    expect(result.overallSentiment).toBe('mixed');
  });

  it('judges the two sides of a "but" separately', async () => {
    const { aspects } = await analyze('The acting was superb, but the plot was boring');
    expect(aspects.acting).toEqual({ sentiment: 'positive', quote: 'The acting was superb' });
    expect(aspects.plot).toEqual({ sentiment: 'negative', quote: 'the plot was boring' });
  });

  it.each(['though', 'although', 'while'])('judges the two sides of "%s" separately', async (word) => {
    const { aspects } = await analyze(`The acting is wooden, ${word} the soundtrack is excellent.`);
    expect([aspects.acting.sentiment, aspects.music.sentiment]).toEqual(['negative', 'positive']);
  });

  it.each(['The acting was not good.', "The acting wasn't good.", 'The acting wasn’t very good.'])(
    'understands the negation in %j',
    async (text) => {
      expect((await analyze(text)).aspects.acting.sentiment).toBe('negative');
    },
  );

  it('calls an aspect mixed when it is both praised and criticized', async () => {
    const { aspects } = await analyze('Great acting at first. Later the acting is terrible.');
    expect(aspects.acting).toEqual({ sentiment: 'mixed', quote: 'Great acting at first.' });
  });

  it('does not report an aspect that is named without an opinion', async () => {
    expect((await analyze('The plot follows two brothers.')).aspects.plot).toEqual({
      sentiment: 'not_mentioned',
      quote: null,
    });
  });

  it('matches whole words only', async () => {
    // "plotting" is not "plot", and "badge" is not "bad"
    expect((await analyze('Great plotting. The acting badge.')).aspects).toMatchObject({
      plot: { sentiment: 'not_mentioned' },
      acting: { sentiment: 'not_mentioned' },
    });
  });

  it.each([
    ['The butler turns out to be the killer.', true],
    ['Spoiler-free: go see it.', false],
  ])('decides whether %j is a spoiler, with a reason', async (text, expected) => {
    const { spoiler } = await analyze(text);
    expect(spoiler.isSpoiler).toBe(expected);
    expect(spoiler.reason).not.toBe('');
  });

  it.each(['👍', 'סרט', '...'])('handles %j, which has no known words', async (text) => {
    const result = await analyze(text);
    expect(ASPECTS.map((a) => result.aspects[a].sentiment)).toEqual(Array(5).fill('not_mentioned'));
    expect(result.overallSentiment).toBe('neutral');
  });

  it('reports that no model was used', async () => {
    const { meta } = await rulesAnalyzer.analyze('Great acting.');
    expect(meta).toMatchObject({
      strategy: 'rules',
      model: null,
      promptTokens: 0,
      outputTokens: 0,
      attempts: 1,
      droppedQuotes: 0,
    });
  });
});
