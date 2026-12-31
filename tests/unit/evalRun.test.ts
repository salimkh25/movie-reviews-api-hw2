import * as run from '../../evals/run';
import type { EvalCase } from '../../evals/dataset';
import { LLMError } from '../../src/llm/LLMClient';
import { stubLlm } from '../helpers/stubLlm';

const { evaluate, cacheKey } = run as any;
const none = 'not_mentioned' as const;
const CASE: EvalCase = {
  id: 'a',
  tags: [],
  rating: 5,
  text: 'Fine.',
  verified: true,
  expected: {
    aspects: { acting: none, plot: none, directing: none, cinematography: none, music: none },
    isSpoiler: false,
    overallSentiment: 'neutral',
    isMismatch: false,
  },
};

describe('the answer cache of the eval', () => {
  beforeEach(() => jest.spyOn(process.stderr, 'write').mockReturnValue(true));
  afterEach(() => jest.restoreAllMocks());

  it('keeps an invalid answer, but asks again after a timeout', async () => {
    const cache = new Map();
    const timedOut = await evaluate('basic', stubLlm(new LLMError('TIMEOUT', 'slow')), [CASE], 1, cache);
    expect(timedOut.answers[0].errorCode).toBe('TIMEOUT');
    expect(cache.size).toBe(0);
    await evaluate('basic', stubLlm('not json'), [CASE], 1, cache);
    expect(cache.size).toBe(1);
  });

  it('has another key when the code that processes the answer changes', () => {
    const key = (version: string) => cacheKey('basic', 'm', CASE, 1, version);
    expect(key('v1')).toBe(key('v1'));
    expect(key('v1')).not.toBe(key('v2'));
  });
});
