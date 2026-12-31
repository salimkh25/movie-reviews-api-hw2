/** UNAVAILABLE may pass by itself. REJECTED won't: the server refused the request itself, so a retry gets the same answer. */
export type LLMErrorCode = 'UNAVAILABLE' | 'REJECTED' | 'TIMEOUT' | 'INVALID_RESPONSE';

export class LLMError extends Error {
  constructor(
    public readonly code: LLMErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'LLMError';
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMResponse {
  content: string;
  promptTokens: number;
  outputTokens: number;
}

/** The only thing the rest of the code knows about a model. Implement it to use another provider. */
export interface LLMClient {
  readonly model: string;
  /** Resolves with the model's raw answer; rejects with LLMError. The caller must still validate the content. */
  chat(messages: ChatMessage[], jsonSchema: Record<string, unknown>): Promise<LLMResponse>;
}
