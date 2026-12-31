import { JUDGE_JSON_SCHEMA, agreement, claimsOf, judgeAll, judgeItem, passRates, type Claim } from '../../evals/judge';
import { LLMError } from '../../src/llm/LLMClient';
import { ASPECTS, type AnalysisResult } from '../../src/modules/analysis/analysis.types';
import { stubLlm } from '../helpers/stubLlm';

const REVIEW = 'The acting was superb.';
const none = { sentiment: 'not_mentioned' as const, quote: null };
const OUTPUT: AnalysisResult = {
  aspects: {
    acting: { sentiment: 'positive', quote: 'acting was superb' },
    plot: none,
    directing: none,
    cinematography: none,
    music: none,
  },
  spoiler: { isSpoiler: false, reason: 'Nothing is revealed.' },
  overallSentiment: 'positive',
};
const claim = (id: string, strategy: string): Claim => ({ id, strategy, review: REVIEW, claim: 'c', evidence: 'e' });
const PASS = JSON.stringify({ reasoning: 'The quote is praise.', pass: true });
const FAIL = JSON.stringify({ reasoning: 'The quote is neutral.', pass: false });

describe('claimsOf', () => {
  it('makes one claim per mentioned aspect and one for the spoiler decision', () => {
    const claims = claimsOf('few_shot', { caseId: 'test-01', review: REVIEW, output: OUTPUT });
    expect(claims.map((c) => c.id)).toEqual(['few_shot/test-01/acting', 'few_shot/test-01/spoiler']);
    expect(claims[0]).toMatchObject({ review: REVIEW, evidence: 'acting was superb' });
    expect(claims[0].claim).toContain('acting');
    expect(claims[0].claim).toContain('positive');
    expect(claims[1].evidence).toBe('Nothing is revealed.');
    expect(ASPECTS).toHaveLength(5);
  });

  it('has nothing to judge when the model gave no valid answer', () => {
    expect(claimsOf('basic', { caseId: 'test-01', review: REVIEW, output: null })).toEqual([]);
  });
});

describe('judgeItem', () => {
  it('returns the verdict with its reasoning', async () => {
    await expect(judgeItem(stubLlm(FAIL), claim('a', 'basic'))).resolves.toEqual({
      reasoning: 'The quote is neutral.',
      pass: false,
    });
  });

  it('makes the judge reason before it decides', () => {
    expect(Object.keys(JUDGE_JSON_SCHEMA.properties as object)).toEqual(['reasoning', 'pass']);
  });

  it('never tells the judge which strategy or case it is judging', async () => {
    const llm = stubLlm(PASS);
    await judgeItem(llm, claim('few_shot/test-01/acting', 'few_shot'));
    const prompt = JSON.stringify(llm.calls);
    expect(prompt).not.toContain('few_shot');
    expect(prompt).not.toContain('test-01');
  });
});

describe('judgeAll', () => {
  it.each(['not json', '{"pass":"yes"}', '{"pass":true}'])(
    'marks %s as not judged instead of passed',
    async (reply) => {
      const [verdict] = await judgeAll(stubLlm(reply), [claim('a', 'basic')]);
      expect(verdict).toMatchObject({ id: 'a', pass: null });
    },
  );

  it('stops when the judge is not running', async () => {
    for (const code of ['UNAVAILABLE', 'REJECTED'] as const) {
      const llm = stubLlm(new LLMError(code, 'down'));
      await expect(judgeAll(llm, [claim('a', 'basic')])).rejects.toMatchObject({ code });
    }
  });
});

describe('scores', () => {
  const verdicts = [
    { ...claim('a', 'basic'), pass: true, reasoning: '' },
    { ...claim('b', 'basic'), pass: false, reasoning: '' },
    { ...claim('c', 'basic'), pass: null, reasoning: '' },
    { ...claim('d', 'steps'), pass: true, reasoning: '' },
  ];

  it('counts pass rates per strategy and leaves out what was not judged', () => {
    expect(passRates(verdicts)).toEqual({
      basic: { passed: 1, judged: 2, notJudged: 1, rate: 0.5 },
      steps: { passed: 1, judged: 1, notJudged: 0, rate: 1 },
    });
  });

  it('measures agreement only over items both a person and the judge decided', () => {
    const human = { claim: 'c', evidence: 'e', pass: true };
    expect(agreement(verdicts, { a: human, b: human, c: human } as any)).toEqual({ agreed: 1, compared: 2, rate: 0.5 });
  });

  it('skips a human verdict that was given on another claim or quote', () => {
    const human = {
      a: { claim: 'the opposite', evidence: 'e', pass: false },
      d: { claim: 'c', evidence: 'another quote', pass: false },
    };
    expect(agreement(verdicts, human as any)).toEqual({ agreed: 0, compared: 0, rate: 0 });
  });
});
