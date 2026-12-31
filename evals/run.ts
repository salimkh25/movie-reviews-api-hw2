/**
 * Runs the analyzers over the labelled dataset and compares them. Uses exactly the analyzers the server uses.
 *
 *   npm run eval -- --split dev --strategy all            every strategy, 3 runs each
 *   npm run eval -- --split dev --strategy steps --runs 1 --limit 5
 *   npm run eval -- --split dev --strategy rules --gate   exit code 1 if the quality dropped (used in CI)
 */
import { createHash } from 'crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { parseArgs } from 'util';
import { z } from 'zod';
import { LLMError, type LLMClient } from '../src/llm/LLMClient';
import { OllamaClient, REQUEST_SETTINGS } from '../src/llm/OllamaClient';
import { ASPECTS, STRATEGIES, type ReviewAnalyzer, type Strategy } from '../src/modules/analysis/analysis.types';
import { createAnalyzer } from '../src/modules/analysis/createAnalyzer';
import { LLM_JSON_SCHEMA } from '../src/modules/analysis/llmOutput';
import { buildMessages } from '../src/modules/analysis/prompts';
import { SPLITS, loadDataset, type EvalCase } from './dataset';
import { LLM_MINIMUMS, computeMetrics, gateProblems, labelsOf, type CaseRun, type Metrics } from './metrics';

const RESULTS_DIR = path.join(__dirname, 'results');
/** How far the rules may fall below their saved score before CI fails. */
const RULES_TOLERANCE = 0.02;

export interface StrategyResult {
  strategy: Strategy;
  model: string | null;
  runs: number;
  metrics: Metrics;
  /** The first answer to every case; `stable` tells whether the other runs gave the same labels. */
  answers: { caseId: string; output: CaseRun['output']; errorCode: string | null; stable: boolean }[];
}
export type ResultsFile = Record<string, StrategyResult>;

const nameOf = (strategy: Strategy, model: string | null) => (model ? `${strategy} (${model})` : strategy);
const resultsPath = (split: string) => path.join(RESULTS_DIR, `${split}.json`);

export function readResults(split: string): ResultsFile {
  const file = resultsPath(split);
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as ResultsFile) : {};
}

/** Answers are kept in a git-ignored file, so an interrupted evaluation continues where it stopped. */
class AnswerCache {
  private readonly file = path.join(RESULTS_DIR, 'cache.jsonl');
  private readonly answers = new Map<string, CaseRun>();

  constructor() {
    mkdirSync(RESULTS_DIR, { recursive: true });
    const lines = existsSync(this.file) ? readFileSync(this.file, 'utf8').split('\n').filter(Boolean) : [];
    for (const line of lines) {
      const { key, answer } = JSON.parse(line) as { key: string; answer: CaseRun };
      this.answers.set(key, answer);
    }
  }

  get(key: string): CaseRun | undefined {
    return this.answers.get(key);
  }

  set(key: string, answer: CaseRun): void {
    this.answers.set(key, answer);
    appendFileSync(this.file, `${JSON.stringify({ key, answer })}\n`);
  }
}

/** The code that turns a model's reply into the saved answer. */
const PROCESSING_VERSION = ['llmAnalyzer', 'llmOutput', 'groundQuote']
  .map((name) => readFileSync(path.join(__dirname, `../src/modules/analysis/${name}.ts`), 'utf8'))
  .join('\n');

/** Changes with anything that affects the answer: prompt, model, settings, schema, review, or how the reply is processed. */
export function cacheKey(
  strategy: Exclude<Strategy, 'rules'>,
  model: string,
  evalCase: EvalCase,
  run: number,
  processing = PROCESSING_VERSION,
): string {
  const messages = buildMessages(strategy, evalCase.text);
  const input = JSON.stringify([model, messages, LLM_JSON_SCHEMA, REQUEST_SETTINGS, processing, run]);
  return createHash('sha256').update(input).digest('hex');
}

async function answer(analyzer: ReviewAnalyzer, evalCase: EvalCase, run: number): Promise<CaseRun> {
  try {
    const { result, meta } = await analyzer.analyze(evalCase.text);
    return { caseId: evalCase.id, run, output: result, errorCode: null, meta };
  } catch (err) {
    // An invalid answer is a result worth measuring; a model that isn't running or refuses the request is not.
    if (!(err instanceof LLMError) || ['UNAVAILABLE', 'REJECTED'].includes(err.code)) throw err;
    return { caseId: evalCase.id, run, output: null, errorCode: err.code, meta: null };
  }
}

export async function evaluate(
  strategy: Strategy,
  client: LLMClient,
  cases: EvalCase[],
  runs: number,
  cache: Pick<AnswerCache, 'get' | 'set'>,
): Promise<StrategyResult> {
  const analyzer = createAnalyzer(strategy, client);
  const results: CaseRun[] = [];
  for (let run = 1; run <= runs; run += 1) {
    for (const evalCase of cases) {
      if (strategy === 'rules') {
        results.push(await answer(analyzer, evalCase, run));
        continue;
      }
      const key = cacheKey(strategy, client.model, evalCase, run);
      let result = cache.get(key);
      if (!result) {
        result = await answer(analyzer, evalCase, run);
        // A timeout is about how busy the computer was, so the next eval asks again.
        if (result.errorCode !== 'TIMEOUT') cache.set(key, result);
      }
      results.push({ ...result, caseId: evalCase.id, run });
      process.stderr.write(`\r${strategy}: ${results.length}/${cases.length * runs} `);
    }
  }
  if (strategy !== 'rules') process.stderr.write('\n');
  return {
    strategy,
    model: strategy === 'rules' ? null : client.model,
    runs,
    metrics: computeMetrics(cases, results),
    answers: cases.map((c) => {
      const own = results.filter((r) => r.caseId === c.id);
      return {
        caseId: c.id,
        output: own[0].output,
        errorCode: own[0].errorCode,
        stable: new Set(own.map((r) => labelsOf(r.output))).size === 1,
      };
    }),
  };
}

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

function printMetrics(results: ResultsFile): void {
  const rows = Object.entries(results).map(([name, { metrics: m }]) => [
    name,
    {
      valid: percent(m.validRate),
      'aspect acc.': percent(m.aspectAccuracy),
      'aspect F1': percent(m.aspectMacroF1),
      'real quotes': percent(m.quoteGroundedRate),
      'spoiler P/R': `${percent(m.spoilerPrecision)} / ${percent(m.spoilerRecall)}`,
      'spoiler F1': percent(m.spoilerF1),
      'mismatch F1': percent(m.mismatchF1),
      'overall acc.': percent(m.overallAccuracy),
      stable: percent(m.stability),
      'p50 / p95 ms': `${m.latencyP50Ms} / ${m.latencyP95Ms}`,
      'tokens in / out': `${Math.round(m.meanPromptTokens)} / ${Math.round(m.meanOutputTokens)}`,
    },
  ]);
  console.table(Object.fromEntries(rows));
}

/** Lists what each strategy got wrong, which is where the strategies differ. */
function printMistakes(results: ResultsFile, cases: EvalCase[]): void {
  for (const c of cases) {
    const mistakes = Object.entries(results).flatMap(([name, result]) => {
      const answer = result.answers.find((a) => a.caseId === c.id);
      const output = answer?.output;
      if (!output) return [`  ${name}: no valid answer`];
      const wrong = ASPECTS.filter((a) => output.aspects[a].sentiment !== c.expected.aspects[a]).map(
        (a) => `${a}=${output.aspects[a].sentiment} (expected ${c.expected.aspects[a]})`,
      );
      if (output.spoiler.isSpoiler !== c.expected.isSpoiler) wrong.push(`isSpoiler=${output.spoiler.isSpoiler}`);
      if (output.overallSentiment !== c.expected.overallSentiment) {
        wrong.push(`overall=${output.overallSentiment} (expected ${c.expected.overallSentiment})`);
      }
      if (!answer.stable) wrong.push('the labels differ between runs');
      return wrong.length ? [`  ${name}: ${wrong.join(', ')}`] : [];
    });
    if (mistakes.length) console.log(`${c.id} "${c.text.slice(0, 80)}"\n${mistakes.join('\n')}`);
  }
}

const argsSchema = z.object({
  split: z.enum(SPLITS),
  strategy: z.enum([...STRATEGIES, 'all']),
  runs: z.coerce.number().int().positive(),
  limit: z.coerce.number().int().positive().optional(),
  gate: z.boolean(),
  mistakes: z.boolean(),
});

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      split: { type: 'string', default: 'dev' },
      strategy: { type: 'string', default: 'all' },
      runs: { type: 'string', default: '3' },
      limit: { type: 'string' },
      gate: { type: 'boolean', default: false },
      mistakes: { type: 'boolean', default: false },
    },
  });
  const args = argsSchema.parse(values);
  const cases = loadDataset(args.split).slice(0, args.limit);
  const strategies = args.strategy === 'all' ? [...STRATEGIES] : [args.strategy];
  const unverified = cases.filter((c) => !c.verified).length;
  if (unverified)
    console.warn(`Warning: the labels of ${unverified} of ${cases.length} cases were not checked by a person`);

  const client = new OllamaClient({
    baseUrl: process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434',
    model: process.env.OLLAMA_MODEL ?? 'gemma4:12b',
    timeoutMs: 120_000,
  });
  // Load the model first, so the loading time isn't counted as the response time of the first review.
  if (strategies.some((s) => s !== 'rules')) await createAnalyzer('basic', client).analyze('Warm-up.');

  const cache = new AnswerCache();
  const results: ResultsFile = {};
  for (const strategy of strategies) {
    const result = await evaluate(strategy, client, cases, args.runs, cache);
    results[nameOf(strategy, result.model)] = result;
  }
  printMetrics(results);
  if (args.mistakes) printMistakes(results, cases);

  if (args.gate) {
    const saved = readResults(args.split).rules?.metrics.aspectAccuracy;
    const problems = Object.entries(results).flatMap(([name, { strategy, metrics }]) => {
      const rulesMinimums = saved === undefined ? {} : { aspectAccuracy: saved - RULES_TOLERANCE };
      return gateProblems(metrics, strategy === 'rules' ? rulesMinimums : LLM_MINIMUMS).map((p) => `${name}: ${p}`);
    });
    if (problems.length) throw new Error(`The quality gate failed:\n${problems.join('\n')}`);
    console.log('The quality gate passed.');
  } else if (!args.limit) {
    writeFileSync(resultsPath(args.split), `${JSON.stringify({ ...readResults(args.split), ...results }, null, 2)}\n`);
    console.log(`Saved to evals/results/${args.split}.json`);
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
