import type { LLMClient } from '../../llm/LLMClient';
import type { ReviewAnalyzer, Strategy } from './analysis.types';
import { createLlmAnalyzer } from './llmAnalyzer';
import { rulesAnalyzer } from './rulesAnalyzer';

/** The one place that knows which class implements which strategy. */
export function createAnalyzer(strategy: Strategy, client: LLMClient): ReviewAnalyzer {
  return strategy === 'rules' ? rulesAnalyzer : createLlmAnalyzer(client, strategy);
}
